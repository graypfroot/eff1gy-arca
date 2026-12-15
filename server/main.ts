import { mkdir } from "node:fs/promises";
import { makeServer } from "./arca-server.mjs";
import { checkBank, warm } from "./check";

const root = process.env.ARCA_DATA ?? "/var/lib/arca";
const port = Number(process.env.ARCA_PORT ?? 3100);
await mkdir(root, { recursive: true });
await warm();
makeServer({ root, check: checkBank }).listen(port, process.env.ARCA_HOST ?? "127.0.0.1", () => console.log(`arca cloud on ${port}`));
