import { describe, it } from "vitest";
import { openSave, PARTY, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { deposit, newBank, readBank, reconcile, writeBank, type Bank, type Entry } from "../src/bank";
import { hashBytes, Keeper, type Target } from "../src/keeper";

// thousands of random runs of everything arca does with a save, with disk writes failing and the app dying at random.
// every pokemon gets its own nickname, and after every step each one has to exist exactly once:
// in what a restart would find on disk, in what's in memory, and in what the cloud would get plus the game file

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FILE = "C:/saves/game.sav";

interface World {
  kind: string;
  species: number;
  bankDisk: string | null;
  gameDisk: Uint8Array;
  inbox: Map<string, string>;
  life: number;
  k: Keeper;
  save: SaveFile;
  tokens: Set<string>;
  made: number;
  fail: number;
  log: string[];
}

const tokenOf = (m: Mon) => m.nickname;
const tokensIn = (s: SaveFile) => [...s.all()].map(([m]) => tokenOf(m));
const bankTokens = (b: Bank) => [...b.boxes.flatMap((x) => x.slots), ...(b.held ?? [])].filter((e): e is Entry => !!e).map((e) => e.portable.nickname);

function make(s: SaveFile, w: World, r: () => number): Mon {
  const m = s.blank();
  s.setSpecies(m, 1 + Math.floor(r() * w.species));
  s.setLevel(m, 5 + Math.floor(r() * 50));
  m.nickname = `N${(w.made++).toString(36).toUpperCase()}`;
  m.isNicknamed = true;
  m.dirty = true;
  s.fixup(m);
  return m;
}

function exactlyOnce(found: string[], tokens: Set<string>, where: string, w: World) {
  const seen = new Map<string, number>();
  for (const t of found) seen.set(t, (seen.get(t) ?? 0) + 1);
  const twice = [...seen].filter(([, n]) => n > 1).map(([t]) => t);
  const missing = [...tokens].filter((t) => !seen.has(t));
  const stray = [...seen.keys()].filter((t) => !tokens.has(t));
  if (twice.length || missing.length || stray.length) {
    const odd = new Set([...twice, ...missing, ...stray]);
    const story = w.log.filter((l) => [...odd].some((t) => new RegExp(`\\b${t}\\b`).test(l)) || /^(write|die|died|open|cloud)/.test(l));
    const at = [...odd].slice(0, 3).map((t) => whereIs(w, t)).join("\n");
    throw new Error(`${where}: doubled ${twice.join(",") || "-"} missing ${missing.join(",") || "-"} stray ${stray.join(",") || "-"}\n${story.slice(-40).join("\n")}\n${at}`);
  }
}

// inbox files arca would still take in, the same way it decides that itself
function inboxTokens(w: World, bank: Bank) {
  const ids = new Set([...bank.boxes.flatMap((b) => b.slots), ...(bank.held ?? [])].map((e) => e?.id));
  for (const id of bank.arrived ?? []) ids.add(id);
  return [...w.inbox.values()].map((t) => JSON.parse(t) as Entry).filter((e) => !ids.has(e.id)).map((e) => e.portable.nickname);
}

// what a restart would find right now
async function onDisk(w: World) {
  const bank = w.bankDisk ? readBank(w.bankDisk) : newBank();
  const p = bank.pending;
  const how = reconcile(bank, p?.hash && p.file ? await hashBytes(w.gameDisk) : null);
  if (how === "unsure") throw new Error(`restart couldn't tell what happened\n${w.log.slice(-25).join("\n")}`);
  const game = await openSave(w.gameDisk, "game.sav");
  return { bank, game };
}

// where a pokemon is right now, for the failure message
function whereIs(w: World, t: string) {
  const raw = w.bankDisk ? readBank(w.bankDisk) : newBank();
  const spots = (b: Bank) => [...b.boxes.flatMap((x, i) => x.slots.map((e, j) => (e?.portable.nickname === t ? `${i}/${j}:${e.id.slice(0, 4)}` : null))), ...(b.held ?? []).map((e) => (e.portable.nickname === t ? `held:${e.id.slice(0, 4)}` : null))].filter(Boolean);
  const p = raw.pending;
  return `${t} disk ${JSON.stringify(spots(raw))} pending ${p ? JSON.stringify({ held: p.held.map((h) => `${h.id.slice(0, 4)}@${h.box}/${h.slot}`), placed: p.placed.map((x) => x.slice(0, 4)), hash: !!p.hash }) : "-"} memory bank ${JSON.stringify(spots(w.k.bank))} save ${JSON.stringify([...w.save.all()].filter(([m]) => m.nickname === t).map(([, l]) => `${l.box}/${l.index}`))}`;
}

async function check(w: World) {
  const { bank, game } = await onDisk(w);
  exactlyOnce([...tokensIn(game), ...bankTokens(bank), ...inboxTokens(w, bank)], w.tokens, "after a restart", w);
  if (w.k.saving) return;
  const k = w.k;
  const live = [...k.bank.boxes.flatMap((b) => b.slots), ...(k.bank.held ?? []).filter((e) => !k.held.has(e.id))].filter((e): e is Entry => !!e);
  exactlyOnce([...tokensIn(w.save), ...live.map((e) => e.portable.nickname), ...inboxTokens(w, k.bank)], w.tokens, "in memory", w);
  const cloud = k.settledView();
  exactlyOnce([...tokensIn(game), ...bankTokens(cloud), ...inboxTokens(w, cloud)], w.tokens, "cloud plus game file", w);
}

function storeFor(w: World, r: () => number) {
  const life = w.life;
  return {
    saveBank: async (text: string) => {
      await Promise.resolve();
      if (life !== w.life) throw new Error("this app is gone");
      if (r() < w.fail) throw new Error("disk hiccup");
      w.bankDisk = text;
      return true;
    },
  };
}

async function start(w: World, r: () => number) {
  w.life++;
  const bank = w.bankDisk ? readBank(w.bankDisk) : newBank();
  const p = bank.pending;
  const how = reconcile(bank, p?.hash && p.file ? await hashBytes(w.gameDisk) : null);
  w.k = new Keeper(bank, storeFor(w, r));
  if (how !== "none") await w.k.keep();
  w.save = await openSave(w.gameDisk, "game.sav");
  w.k.opened(await hashBytes(w.gameDisk));
  await w.k.idle();
}

function target(w: World, r: () => number, changed: boolean): Target {
  const life = w.life;
  return {
    file: FILE,
    check: async () => {
      if (changed) throw new Error("the save changed on the console");
    },
    put: async (bytes) => {
      await Promise.resolve();
      if (life !== w.life) throw new Error("this app is gone");
      if (r() < w.fail) throw new Error("couldn't write the game");
      w.gameDisk = bytes;
    },
  };
}

const boxLocs = (s: SaveFile) => s.boxes.flatMap((b, box) => b.slots.map((_, index) => ({ box, index })));
const pick = <T,>(r: () => number, list: T[]) => (list.length ? list[Math.floor(r() * list.length)] : undefined);

async function ticks(r: () => number) {
  for (let i = Math.floor(r() * 12); i > 0; i--) await Promise.resolve();
}

async function step(w: World, r: () => number) {
  const k = w.k;
  const s = w.save;
  const roll = r();
  const empties = () => boxLocs(s).filter((l) => !s.get(l));
  const filled = () => boxLocs(s).filter((l) => s.get(l));
  const bankFilled = () => k.bank.boxes.flatMap((b, box) => b.slots.map((e, slot) => (e ? { box, slot } : null))).filter((x): x is { box: number; slot: number } => !!x);
  const bankFree = () => k.bank.boxes.flatMap((b, box) => b.slots.map((e, slot) => (e ? null : { box, slot }))).filter((x): x is { box: number; slot: number } => !!x);

  if (roll < 0.16) {
    const loc = pick(r, filled());
    const at = r() < 0.5 ? { box: 0, slot: Math.floor(r() * 30) } : pick(r, bankFree().slice(0, 200));
    if (loc && at) {
      const who = s.get(loc)?.nickname;
      w.log.push(`deposit ${who} ${loc.box}/${loc.index} -> ${at.box}/${at.slot}: ${k.deposit(s, loc, at) ?? "ok"}`);
    }
  } else if (roll < 0.32) {
    const at = pick(r, bankFilled());
    const loc = pick(r, empties());
    if (at && loc) {
      const who = k.bank.boxes[at.box].slots[at.slot]?.portable.nickname;
      w.log.push(`withdraw ${who} ${at.box}/${at.slot} -> ${loc.box}/${loc.index}: ${k.withdraw(s, at, loc).error ?? "ok"}`);
    }
  } else if (roll < 0.38) {
    const from = pick(r, bankFilled());
    const to = { box: Math.floor(r() * 3), slot: Math.floor(r() * 30) };
    if (from) w.log.push(`move ${from.box}/${from.slot} -> ${to.box}/${to.slot}: ${k.move(from, to) ?? "ok"}`);
  } else if (roll < 0.44) {
    const box = Math.floor(r() * Math.min(3, s.boxes.length));
    const usesParty = r() < 0.2;
    const locs = usesParty ? s.party.map((_, i) => ({ box: PARTY, index: i })) : s.boxes[box].slots.map((_, index) => ({ box, index }));
    const who = locs.map((l) => s.get(l)?.nickname).filter(Boolean).join(",");
    const res = k.allToArca(s, locs, Math.floor(r() * 3), usesParty);
    w.log.push(`  (${who})`);
    w.log.push(`all to arca ${usesParty ? "party" : box}: ${JSON.stringify(res)}`);
  } else if (roll < 0.5) {
    const box = Math.floor(r() * 3);
    const into = Math.floor(r() * Math.min(3, s.boxes.length));
    const room = (): Loc | null => {
      const i = s.boxes[into].slots.findIndex((m) => !m);
      return i < 0 ? null : { box: into, index: i };
    };
    const who = k.bank.boxes[box].slots.filter(Boolean).map((e) => e!.portable.nickname).join(",");
    const res = k.allToSave(s, box, room);
    w.log.push(`all to save ${box} (${who}) -> ${into}: moved ${res.moved}`);
  } else if (roll < 0.64) {
    const changed = r() < 0.15;
    const dies = r() < 0.25;
    w.log.push(`write${changed ? " (console changed)" : ""}${dies ? " and die" : ""}`);
    const going = k.write(s, target(w, r, changed));
    if (dies) {
      going.catch(() => {});
      await ticks(r);
      w.log.push("died");
      return start(w, r);
    }
    try {
      const { bytes } = await going;
      w.save = await openSave(bytes, "game.sav");
      w.log.push("write ok");
    } catch (e) {
      w.log.push(`write failed: ${(e as Error).message}`);
    }
  } else if (roll < 0.7) {
    w.log.push("open the save again without writing");
    w.save = await openSave(w.gameDisk, "game.sav");
    k.opened(await hashBytes(w.gameDisk));
  } else if (roll < 0.78) {
    const from = await openSave(BUILDERS[w.kind](), "x.sav");
    const m = make(from, w, r);
    const e = deposit(newBank(), from, m, { box: 0, slot: 0 }) as Entry;
    w.tokens.add(m.nickname);
    const name = `${e.id}.json`;
    w.inbox.set(name, JSON.stringify(e));
    const items = [...w.inbox].map(([n, t]) => ({ name: n, entry: JSON.parse(t) as Entry }));
    const dies = r() < 0.2;
    const going = k.addInbox(items);
    if (dies) {
      going.catch(() => {});
      await ticks(r);
      w.log.push(`inbox ${m.nickname} and die`);
      return start(w, r);
    }
    const { done, ok } = await going;
    if (ok) for (const n of done) w.inbox.delete(n);
    w.log.push(`inbox ${m.nickname}: ${ok ? "kept" : "not kept"}`);
  } else if (roll < 0.84) {
    if (k.pending) return;
    const expect = writeBank(k.bank);
    const next = k.settledView();
    const from = await openSave(BUILDERS[w.kind](), "x.sav");
    const m = make(from, w, r);
    deposit(next, from, m, bankFree()[0] ?? { box: 99, slot: 29 });
    const racing = r() < 0.4;
    const going = k.replace(next, expect).then(() => "taken", (e) => (e as Error).message);
    if (racing) {
      await ticks(r);
      const loc = pick(r, filled());
      const at = pick(r, bankFree());
      if (loc && at) w.log.push(`deposit during cloud swap: ${k.deposit(s, loc, at) ?? "ok"}`);
    }
    const how = await going;
    await k.idle();
    if ((w.bankDisk && bankTokens(readBank(w.bankDisk)).includes(m.nickname)) || bankTokens(k.bank).includes(m.nickname)) w.tokens.add(m.nickname);
    w.log.push(`cloud swap with ${m.nickname}: ${how}`);
  } else if (roll < 0.9) {
    w.log.push("die");
    return start(w, r);
  } else {
    await k.idle();
  }
}

async function run(kind: string, species: number, seed: number, steps: number) {
  const r = rng(seed);
  const s = await openSave(BUILDERS[kind](), "game.sav");
  const w = { kind, species, bankDisk: null, inbox: new Map(), life: 0, tokens: new Set<string>(), made: 0, fail: 0.12, log: [] } as unknown as World;
  for (const [m] of s.all()) {
    m.nickname = `N${(w.made++).toString(36).toUpperCase()}`;
    m.isNicknamed = true;
    m.dirty = true;
  }
  if (!s.party.length) s.set({ box: PARTY, index: 0 }, make(s, w, r));
  for (let i = 0; i < 24; i++) {
    const loc = boxLocs(s).find((l) => !s.get(l))!;
    s.set(loc, make(s, w, r));
  }
  for (const m of tokensIn(s)) w.tokens.add(m);
  w.gameDisk = s.export();
  await start(w, r);
  await check(w);
  for (let i = 0; i < steps; i++) {
    await step(w, r);
    await check(w);
  }
  await w.k.idle();
  await check(w);
}

// FUZZ_RUNS=20 makes it twenty times bigger for a proper soak
const SIZE = Number(process.env.FUZZ_RUNS ?? 1);
// FUZZ_SEED shifts every seed, for a soak over sequences that haven't been tried yet
const BASE = Number(process.env.FUZZ_SEED ?? 0);
const seeds = (n: number, from: number) => Array.from({ length: n * SIZE }, (_, i) => i + from + BASE);

describe("nothing lost, nothing doubled", () => {
  it.each(seeds(30, 1))("emerald run %i", (seed) => run("e", 386, seed, 120 + (SIZE > 1 ? 180 : 0)), 600000);
  it.each(seeds(12, 10001))("red run %i", (seed) => run("r", 151, seed, 100 + (SIZE > 1 ? 150 : 0)), 600000);
  it.each(seeds(3, 20001))("let's go run %i", (seed) => run("lgpe", 151, seed, 40), 600000);
});
