import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSave } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { LIMITS, makeServer } from "../server/arca-server.mjs";
import { checkBank, checkEntry, warm } from "../server/check";
import { deposit, newBank, type Entry } from "../src/bank";

const root = mkdtempSync(join(tmpdir(), "arca-trades-"));
let clock = Date.now();
const server = makeServer({ root, check: checkBank, checkEntry, trustProxy: false, freeDisk: 64 * 1024 * 1024, now: () => clock });
let base = "";

beforeAll(async () => {
  await warm();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 60000);
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

async function pokemon(species: number): Promise<Entry> {
  const s = await openSave(BUILDERS.e(), "e.sav");
  const m = s.blank();
  s.setSpecies(m, species);
  s.setLevel(m, 30);
  m.dirty = true;
  s.fixup(m);
  return deposit(newBank(), s, m, { box: 0, slot: 0 }) as Entry;
}

const call = async (path: string, init: RequestInit & { seat?: string } = {}) => {
  const res = await fetch(base + path, { ...init, headers: { ...(init.seat ? { authorization: `Bearer ${init.seat}` } : {}), ...(init.body ? { "content-type": "application/json" } : {}) } });
  return { status: res.status, body: await res.json() };
};
const open = () => call("/v1/trades", { method: "POST" });
const join_ = (code: string) => call(`/v1/trades/${code}/join`, { method: "POST" });
const offer = (code: string, seat: string, e: unknown) => call(`/v1/trades/${code}/offer`, { method: "PUT", seat, body: JSON.stringify(e) });
const look = (code: string, seat: string) => call(`/v1/trades/${code}`, { seat });
const confirm = (code: string, seat: string, theirs: string) => call(`/v1/trades/${code}/confirm`, { method: "POST", seat, body: JSON.stringify({ theirs }) });

describe("friend trades", () => {
  it("swaps two real pokemon once both confirm the exact one they're getting", async () => {
    const room = (await open()).body;
    expect(room.code).toMatch(/^[23456789A-HJKMNP-Z]{6}$/);
    const guest = (await join_(room.code)).body.seat;
    const a = await pokemon(64);
    const b = await pokemon(25);
    expect((await offer(room.code, room.seat, a)).status).toBe(200);
    expect((await offer(room.code, guest, b)).status).toBe(200);
    const hostSees = (await look(room.code, room.seat)).body;
    expect(hostSees.theirs.portable.species).toBe(25);
    const guestSees = (await look(room.code, guest)).body;
    expect((await confirm(room.code, room.seat, hostSees.theirsSum)).body.state).toBe("open");
    const done = (await confirm(room.code, guest, guestSees.theirsSum)).body;
    expect(done.state).toBe("done");
    expect(done.theirs.portable.species).toBe(64);
    expect((await call(`/v1/trades/${room.code}`, { method: "DELETE", seat: guest })).status).toBe(409);
    expect((await call(`/v1/trades/${room.code}/got`, { method: "POST", seat: room.seat })).status).toBe(200);
    expect((await call(`/v1/trades/${room.code}/got`, { method: "POST", seat: guest })).status).toBe(200);
    expect((await look(room.code, room.seat)).status).toBe(404);
  });

  it("undoes both confirmations when either side changes their offer", async () => {
    const room = (await open()).body;
    const guest = (await join_(room.code)).body.seat;
    await offer(room.code, room.seat, await pokemon(64));
    await offer(room.code, guest, await pokemon(25));
    const before = (await look(room.code, room.seat)).body.theirsSum;
    await confirm(room.code, room.seat, before);
    await offer(room.code, guest, await pokemon(133));
    const now = (await look(room.code, room.seat)).body;
    expect(now.confirmed).toEqual({ me: false, them: false });
    expect((await confirm(room.code, room.seat, before)).status).toBe(409);
    expect((await confirm(room.code, room.seat, now.theirsSum)).status).toBe(200);
  });

  it("only takes real pokemon, and only from the two people in the room", async () => {
    const room = (await open()).body;
    const guest = (await join_(room.code)).body.seat;
    const real = await pokemon(25);
    expect((await offer(room.code, room.seat, { ...real, data: Buffer.from("not a pokemon at all, just some words").toString("base64") })).status).toBe(400);
    expect((await offer(room.code, room.seat, { hello: "there" })).status).toBe(400);
    const big = await fetch(`${base}/v1/trades/${room.code}/offer`, { method: "PUT", headers: { authorization: `Bearer ${room.seat}` }, body: "x".repeat(LIMITS.offer + 10) }).catch(() => null);
    expect(big === null || big.status === 413).toBe(true);
    expect((await join_(room.code)).status).toBe(409);
    expect((await look(room.code, "A".repeat(32))).status).toBe(401);
    expect((await look(room.code, guest)).status).toBe(200);
    expect((await call("/v1/trades/NOPE00")).status).toBe(404);
  });

  it("forgets rooms nobody finished", async () => {
    const room = (await open()).body;
    clock += LIMITS.roomIdle + 1000;
    expect((await join_(room.code)).status).toBe(404);
  });
});
