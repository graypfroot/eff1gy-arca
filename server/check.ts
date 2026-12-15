import { openSave, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { BOXES, PER_BOX, type Bank, type Entry } from "../src/bank";
import type { Portable } from "../eff1gy/src/lib/transfer";

const MAX_JSON = 8 * 1024 * 1024;
const MAX_MONS = BOXES * PER_BOX;

let formats: Promise<Map<string, { saves: SaveFile[]; sizes: Set<number> }>> | null = null;

// one blank save per format is enough to decode anything a real game would write
function load() {
  formats ??= (async () => {
    const out = new Map<string, { saves: SaveFile[]; sizes: Set<number> }>();
    for (const [kind, make] of Object.entries(BUILDERS)) {
      const s = await openSave(make(), `${kind}.sav`);
      if (!s.monExt) continue;
      const m = s.blank();
      s.setSpecies(m, 1);
      s.fixup(m);
      const size = s.exportMon(m)?.length;
      const f = out.get(s.monExt) ?? { saves: [], sizes: new Set<number>() };
      f.saves.push(s);
      if (size) f.sizes.add(size);
      out.set(s.monExt, f);
    }
    return out;
  })();
  return formats;
}

class Bad extends Error {}
const no = (why: string): never => {
  throw new Bad(why);
};

const str = (v: unknown, max: number, what: string) => (typeof v === "string" && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) ? v : no(`bad ${what}`));
const optStr = (v: unknown, max: number, what: string) => (v === undefined || v === null ? undefined : str(v, max, what));
const int = (v: unknown, lo: number, hi: number, what: string) => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : no(`bad ${what}`));
const optInt = (v: unknown, lo: number, hi: number, what: string) => (v === null || v === undefined ? null : int(v, lo, hi, what));
const bool = (v: unknown, what: string) => (typeof v === "boolean" ? v : no(`bad ${what}`));
const nums = (v: unknown, n: number, lo: number, hi: number, what: string) =>
  Array.isArray(v) && v.length === n ? v.map((x) => int(x, lo, hi, what)) : no(`bad ${what}`);

function met(m: Record<string, unknown>): NonNullable<Portable["met"]> {
  if (!m || typeof m !== "object") no("bad met data");
  return {
    gen: int(m.gen, 1, 9, "met data"),
    location: int(m.location, 0, 65535, "met data"),
    egg: optInt(m.egg, 0, 65535, "met data"),
    date: Array.isArray(m.date) && m.date.length <= 3 ? m.date.map((x) => int(x, 0, 9999, "met date")) : no("bad met date"),
  };
}

function portable(p: Record<string, unknown>): Portable {
  if (!p || typeof p !== "object" || p.v !== 1) no("bad snapshot");
  const moves = Array.isArray(p.moves) && p.moves.length <= 4 ? p.moves : no("bad moves");
  return {
    v: 1,
    species: int(p.species, 1, 1025, "species"),
    name: str(p.name, 24, "name"),
    form: int(p.form, 0, 255, "form"),
    formLabel: optStr(p.formLabel, 48, "form"),
    nickname: str(p.nickname, 24, "nickname"),
    defaultName: bool(p.defaultName, "nickname flag"),
    level: int(p.level, 1, 100, "level"),
    exp: int(p.exp, 0, 2_000_000, "exp"),
    moves: moves.map((m: Record<string, unknown>) => ({ id: int(m?.id, 0, 2000, "move"), name: optStr(m?.name, 40, "move"), ppUps: int(m?.ppUps, 0, 3, "pp ups") })),
    ivs: nums(p.ivs, 6, 0, 31, "ivs"),
    evs: nums(p.evs, 6, 0, 65535, "evs"),
    gbStats: bool(p.gbStats, "stats flag"),
    otName: str(p.otName, 24, "trainer name"),
    tid: int(p.tid, 0, 65535, "trainer id"),
    sid: optInt(p.sid, 0, 65535, "secret id"),
    otGender: int(p.otGender, 0, 1, "trainer gender"),
    friendship: int(p.friendship, 0, 255, "friendship"),
    metLevel: int(p.metLevel, 0, 100, "met level"),
    ...(p.met === undefined || p.met === null ? {} : { met: met(p.met as Record<string, unknown>) }),
    fateful: bool(p.fateful, "fateful"),
    pokerus: optInt(p.pokerus, 0, 255, "pokerus"),
    language: int(p.language, 0, 15, "language"),
    originGame: int(p.originGame, 0, 255, "game"),
    item: int(p.item, 0, 5000, "item"),
    itemLabel: optStr(p.itemLabel, 48, "item"),
    ballLabel: optStr(p.ballLabel, 48, "ball"),
    nature: int(p.nature, 0, 24, "nature"),
    statNature: optInt(p.statNature, 0, 24, "nature"),
    gender: p.gender === "M" || p.gender === "F" || p.gender === "-" ? p.gender : no("bad gender"),
    shiny: bool(p.shiny, "shiny"),
    abilityLabel: optStr(p.abilityLabel, 48, "ability"),
  };
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

async function entry(e: Record<string, unknown>): Promise<Entry> {
  if (!e || typeof e !== "object") no("bad entry");
  const formats = await load();
  const ext = str(e.ext, 8, "format");
  const f = formats.get(ext) ?? no("unknown format");
  const data = str(e.data, 700, "data");
  if (!B64.test(data)) no("bad data");
  const bytes = Uint8Array.from(Buffer.from(data, "base64"));
  if (!f.sizes.has(bytes.length)) no("wrong size for that format");
  const p = portable(e.portable as Record<string, unknown>);
  // it has to actually decode as a pokemon in a real game of that format, checksum and all
  const mon = f.saves.map((s) => {
    const m = s.importMon(bytes);
    return m && !m.bad && s.data.species[m.species]?.n && m.level >= 1 && m.level <= 100 ? m : null;
  }).find(Boolean);
  if (!mon) no("that isn't a real Pokémon");
  if (mon!.species !== p.species) no("the snapshot doesn't match the Pokémon");
  return {
    id: /^[0-9a-f]{24}$/.test(String(e.id)) ? String(e.id) : no("bad id"),
    ext,
    data,
    game: str(e.game, 48, "game"),
    gen: int(e.gen, 1, 9, "generation"),
    added: /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(String(e.added)) ? String(e.added) : no("bad date"),
    portable: p,
    ...(e.egg === true && mon!.isEgg ? { egg: true } : {}),
  };
}

export async function checkBank(body: Uint8Array): Promise<{ bank: Bank; json: string; count: number } | { error: string }> {
  try {
    if (body.length > MAX_JSON) no("too big");
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      return { error: "that isn't an Arca bank" };
    }
    if (!raw || raw.app !== "eff1gy-arca" || raw.v !== 1 || !Array.isArray(raw.boxes) || raw.boxes.length > BOXES) no("that isn't an Arca bank");
    let count = 0;
    const take = async (e: unknown) => {
      if (e === null) return null;
      if (++count > MAX_MONS + 100) no("too many Pokémon");
      return entry(e as Record<string, unknown>);
    };
    const boxes = [];
    for (const box of raw.boxes as Record<string, unknown>[]) {
      const slots = Array.isArray(box?.slots) && box.slots.length <= PER_BOX ? box.slots : no("bad box");
      boxes.push({ name: str(box.name, 32, "box name"), slots: await Promise.all(slots.map(take)) });
    }
    const held = Array.isArray(raw.held) ? await Promise.all(raw.held.map(take)) : [];
    const bank: Bank = { app: "eff1gy-arca", v: 1, boxes, held: held.filter((x): x is Entry => !!x) };
    return { bank, json: JSON.stringify(bank), count };
  } catch (e) {
    if (e instanceof Bad) return { error: e.message };
    throw e;
  }
}

// one pokemon on its own, what a trade room gets offered. same checks as a bank slot
export async function checkEntry(body: Uint8Array): Promise<{ entry: Entry } | { error: string }> {
  try {
    if (body.length > 4096) no("too big");
    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    } catch {
      return { error: "that isn't a Pokémon" };
    }
    return { entry: await entry(raw as Record<string, unknown>) };
  } catch (e) {
    if (e instanceof Bad) return { error: e.message };
    throw e;
  }
}

export const warm = () => load().then(() => undefined);
