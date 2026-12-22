import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

// daily totals only, like how many link sessions there were. nothing about who, from where, or what was in them
export const STATS = new Set([
  "link.switch",
  "link.3ds",
  "link.phone",
  "link.asks",
  "link.kbToConsole",
  "link.kbToPhone",
  "arca.new",
  "arca.uploads",
  "arca.downloads",
  "arca.deleted",
  "trade.opened",
  "trade.joined",
  "trade.done",
  "samle.new",
  "samle.asks",
  "samle.friends",
  "samle.deleted",
]);

export function makeStats({ root, now = () => Date.now(), writeAtomic }) {
  const dir = join(root, "stats");
  const pending = new Map();
  let chain = Promise.resolve();

  const count = (name, n = 1) => {
    if (!STATS.has(name) || !(n > 0)) return;
    const day = new Date(now()).toISOString().slice(0, 10);
    const d = pending.get(day) ?? {};
    d[name] = (d[name] ?? 0) + n;
    pending.set(day, d);
  };

  const write = async () => {
    if (!pending.size) return;
    const days = [...pending];
    pending.clear();
    await mkdir(dir, { recursive: true });
    for (const [day, add] of days) {
      const file = join(dir, `${day}.json`);
      let had = {};
      try {
        had = JSON.parse(await readFile(file, "utf8"));
      } catch {}
      for (const [k, v] of Object.entries(add)) had[k] = Math.round((had[k] ?? 0) + v);
      await writeAtomic(file, JSON.stringify(had));
    }
  };

  const flush = () => (chain = chain.then(write, write).catch(() => {}));

  return { count, flush };
}

export const noStats = { count: () => {}, flush: async () => {} };
