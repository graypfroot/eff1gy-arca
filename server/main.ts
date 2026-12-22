import { mkdir, rename, writeFile } from "node:fs/promises";
import { makeServer } from "./arca-server.mjs";
import { makeStats } from "./stats.mjs";
import { checkBank, checkEntry, warm } from "./check";

const root = process.env.ARCA_DATA ?? "/var/lib/arca";
const port = Number(process.env.ARCA_PORT ?? 3100);
await mkdir(root, { recursive: true });
await warm();
const stats = makeStats({
  root,
  writeAtomic: async (file: string, data: string) => {
    await writeFile(`${file}.tmp`, data);
    await rename(`${file}.tmp`, file);
  },
});
setInterval(() => stats.flush(), 60_000).unref();
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => stats.flush().finally(() => process.exit(0)));
makeServer({ root, check: checkBank, checkEntry, stats }).listen(port, process.env.ARCA_HOST ?? "127.0.0.1", () => console.log(`arca cloud on ${port}`));
