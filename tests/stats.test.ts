import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeServer } from "../server/arca-server.mjs";
import { FRIENDS } from "../server/samle-friends.mjs";
import { makeStats, STATS } from "../server/stats.mjs";

const writeAtomic = async (file: string, data: string) => {
  await writeFile(`${file}.tmp`, data);
  await rename(`${file}.tmp`, file);
};
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const read = (root: string, day: string) => JSON.parse(readFileSync(join(root, "stats", `${day}.json`), "utf8"));

describe("daily totals", () => {
  it("adds up per day and keeps what an earlier run wrote", async () => {
    const root = mkdtempSync(join(tmpdir(), "arca-stats-"));
    let clock = Date.UTC(2026, 11, 22, 23, 59);
    mkdirSync(join(root, "stats"));
    writeFileSync(join(root, "stats", "2026-12-22.json"), JSON.stringify({ "link.switch": 4 }));
    const s = makeStats({ root, now: () => clock, writeAtomic });
    s.count("link.switch");
    s.count("link.kbToPhone", 0.6);
    s.count("link.kbToPhone", 0.6);
    s.count("made.up");
    s.count("arca.new", -3);
    clock += 120_000;
    s.count("link.switch");
    await s.flush();
    await s.flush();
    expect(read(root, "2026-12-22")).toEqual({ "link.switch": 5, "link.kbToPhone": 1 });
    expect(read(root, "2026-12-23")).toEqual({ "link.switch": 1 });
    rmSync(root, { recursive: true, force: true });
  });
});

describe("what the server counts", () => {
  const root = mkdtempSync(join(tmpdir(), "arca-stats-server-"));
  const clock = Date.now();
  const stats = makeStats({ root, now: () => clock, writeAtomic });
  const entry = { species: 25 };
  const server = makeServer({
    root,
    trustProxy: false,
    freeDisk: 1024,
    now: () => clock,
    stats,
    check: async () => ({ json: JSON.stringify({ v: 1 }), count: 1 }),
    checkEntry: async () => ({ entry }),
  });
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
  });
  const call = (path: string, method = "GET", token?: string, body?: string | Buffer) =>
    fetch(base + path, { method, body: body as BodyInit | undefined, headers: token ? { authorization: `Bearer ${token}`, "content-type": "application/json" } : {} });
  const hex = (n: number) => randomBytes(n).toString("hex");
  const sha = (s: string) => createHash("sha256").update(s).digest("hex");

  it("counts link sessions, phones, requests and data, cloud, trades and friends, and nothing else", async () => {
    const room = hex(16), consoleToken = hex(32), phoneToken = hex(32);
    expect((await call("/v1/link", "POST", undefined, JSON.stringify({ room, console: sha(consoleToken), phone: sha(phoneToken), kind: "Switch" }))).status).toBe(200);
    expect((await call("/v1/link", "POST", undefined, JSON.stringify({ room, console: sha(consoleToken), phone: sha(phoneToken), kind: "Switch" }))).status).toBe(200);
    await call(`/v1/link/${room}`, "GET", phoneToken);
    await call(`/v1/link/${room}`, "GET", phoneToken);
    const waiting = call(`/v1/link/${room}/next`, "GET", consoleToken);
    const { id } = await (await call(`/v1/link/${room}/ask`, "POST", phoneToken, Buffer.alloc(2048, 1))).json();
    await waiting;
    expect((await call(`/v1/link/${room}/answer/${id}`, "POST", consoleToken, Buffer.alloc(10240, 2))).status).toBe(200);
    const r3 = hex(16), c3 = hex(32), p3 = hex(32);
    await call("/v1/link", "POST", undefined, JSON.stringify({ room: r3, console: sha(c3), phone: sha(p3), kind: "3DS" }));

    const account = randomBytes(32).toString("base64url");
    expect((await call("/v1/blobs/bank", "PUT", account, "{}")).status).toBe(200);
    expect((await call("/v1/blobs/bank", "PUT", account, "{}")).status).toBe(200);
    expect((await call("/v1/blobs/bank", "GET", account)).status).toBe(200);
    expect((await call("/v1/account", "DELETE", account)).status).toBe(200);
    expect((await call("/v1/account", "DELETE", account)).status).toBe(200);

    const { code, seat } = await (await call("/v1/trades", "POST")).json();
    const { seat: seat2 } = await (await call(`/v1/trades/${code}/join`, "POST")).json();
    const a = await (await call(`/v1/trades/${code}/offer`, "PUT", seat, "{}")).json();
    const b = await (await call(`/v1/trades/${code}/offer`, "PUT", seat2, "{}")).json();
    await call(`/v1/trades/${code}/confirm`, "POST", seat, JSON.stringify({ theirs: b.sum }));
    expect((await (await call(`/v1/trades/${code}/confirm`, "POST", seat2, JSON.stringify({ theirs: a.sum }))).json()).state).toBe("done");

    const key = () => randomBytes(32).toString("base64url");
    const profile = { name: "Red", pic: 3, status: [1], games: ["12"], dex: Buffer.alloc(FRIENDS.dexBytes).toString("base64url") };
    const ann = key(), bob = key(), cal = key();
    const annCode = (await (await call("/v1/samle/me", "PUT", ann, JSON.stringify(profile))).json()).me.code;
    const bobCode = (await (await call("/v1/samle/me", "PUT", bob, JSON.stringify(profile))).json()).me.code;
    await call("/v1/samle/me", "PUT", cal, JSON.stringify(profile));
    await call("/v1/samle/ask", "POST", ann, JSON.stringify({ code: bobCode }));
    await call("/v1/samle/answer", "POST", bob, JSON.stringify({ code: annCode, yes: true }));
    await call("/v1/samle/ask", "POST", cal, JSON.stringify({ code: annCode }));
    await call("/v1/samle/me", "DELETE", cal);

    await stats.flush();
    const files = readdirSync(join(root, "stats"));
    expect(files).toEqual([`${dayOf(clock)}.json`]);
    const day = read(root, dayOf(clock));
    expect(day).toEqual({
      "link.switch": 1,
      "link.3ds": 1,
      "link.phone": 1,
      "link.asks": 1,
      "link.kbToConsole": 2,
      "link.kbToPhone": 10,
      "arca.new": 1,
      "arca.uploads": 2,
      "arca.downloads": 1,
      "arca.deleted": 1,
      "trade.opened": 1,
      "trade.joined": 1,
      "trade.done": 1,
      "samle.new": 3,
      "samle.asks": 2,
      "samle.friends": 1,
      "samle.deleted": 1,
    });
    for (const [k, v] of Object.entries(day)) {
      expect(STATS.has(k)).toBe(true);
      expect(typeof v).toBe("number");
    }
    const raw = readFileSync(join(root, "stats", files[0]), "utf8");
    for (const secret of [room, r3, account, code, annCode, bobCode, "127.0.0.1"]) expect(raw).not.toContain(secret);
  });
});
