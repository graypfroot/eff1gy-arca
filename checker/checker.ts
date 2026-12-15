import { openSave, type SaveFile } from "../eff1gy/src/lib";
import { check, loadLearnsets } from "../eff1gy/src/lib/check";
import { eventCard } from "../eff1gy/src/lib/events";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";

export interface Flag {
  id: string;
  issues: { text: string; severe: boolean }[];
  event?: string;
}

// version pairs share rules, so heartgold gets judged like soulsilver and y like x
const PAIRS: [RegExp, string][] = [
  [/ultra/i, "usum"], [/\b(sun|moon)\b/i, "sm"], [/omega|alpha/i, "oras"], [/^(x|y)$/i, "xy"], [/(black|white) 2/i, "b2w2"], [/black|white/i, "bw"],
  [/heartgold|soulsilver/i, "hgss"], [/platinum/i, "pt"], [/brilliant|shining/i, "bdsp"], [/diamond|pearl/i, "dp"], [/firered|leafgreen/i, "frlg"],
  [/emerald/i, "e"], [/ruby|sapphire/i, "rs"], [/crystal/i, "c"], [/gold|silver/i, "gs"], [/let's go/i, "lgpe"], [/sword|shield/i, "swsh"],
  [/scarlet|violet/i, "sv"], [/arceus/i, "pla"], [/z-a/i, "za"], [/red|blue|green|yellow/i, "rby"],
];
const pairOf = (game: string) => PAIRS.find(([re]) => re.test(game))?.[1] ?? game;

let saves: Promise<SaveFile[]> | null = null;
const load = () => (saves ??= Promise.all(Object.entries(BUILDERS).map(([k, make]) => openSave(make(), `${k}.sav`))));

// each pokemon gets judged inside a blank save of the game it came from
export async function checkEntries(list: { id: string; ext: string; data: string; game: string }[]): Promise<Flag[]> {
  const all = await load();
  const out: Flag[] = [];
  for (const e of list) {
    const bytes = Uint8Array.from(atob(e.data), (c) => c.charCodeAt(0));
    const pair = pairOf(e.game);
    const order = [...all.filter((s) => s.monExt === e.ext && pairOf(s.game) === pair), ...all.filter((s) => s.monExt === e.ext && pairOf(s.game) !== pair)];
    let done = false;
    for (const s of order) {
      const m = s.importMon(bytes);
      if (!m || m.bad) continue;
      const learn = await loadLearnsets(s);
      out.push({ id: e.id, issues: check(s, m, learn).map((i) => ({ text: i.text, severe: !!i.severe })), event: eventCard(s, m)?.title });
      done = true;
      break;
    }
    if (!done) out.push({ id: e.id, issues: [{ text: "Can't be read", severe: true }] });
  }
  return out;
}
