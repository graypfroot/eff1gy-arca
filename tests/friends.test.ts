import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeServer } from "../server/arca-server.mjs";
import { cleanName, cleanProfile, FRIENDS } from "../server/samle-friends.mjs";

const root = mkdtempSync(join(tmpdir(), "arca-friends-"));
let clock = Date.now();
const server = makeServer({ root, check: async () => ({ error: "no" }), trustProxy: false, freeDisk: 1024, now: () => clock });
let base = "";
beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

let n = 0;
const key = () => Buffer.from(`samle test key number ${++n}`.padEnd(32, "x")).toString("base64url");
const dex = (fill = 0) => Buffer.alloc(FRIENDS.dexBytes, fill).toString("base64url");
const call = async (who: string, path: string, method = "GET", body?: unknown) => {
  const res = await fetch(`${base}/v1/samle${path}`, { method, headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const make = async (name: string, fill = 1) => {
  clock += 400_000;
  const who = key();
  const r = await call(who, "/me", "PUT", { name, pic: 3, status: [1], games: ["12", "gold"], dex: dex(fill) });
  expect(r.status).toBe(200);
  return { who, code: r.body.me.code as string };
};

describe("names", () => {
  it("takes normal ones", () => {
    for (const ok of ["Ash", "Red", "Topper", "Cassie", "Bass Pro", "Mr. Mime", "ゆうき", "José", "Shuckle99", "Dickens", "Therapist", "Scunthorpe", "Hancock", "O'Brien", "Raccoon", "Brock", "Hiker 9", "Kirk", "Grape", "Nigeria Ken", "Document", "Accumula", "Reputation", "Cocoon", "Spicy", "Canal", "Essex", "Hello", "Gary", "Kyle", "Skye", "Sasha", "Assunta", "Dieter", "Bob", "Bobby", "As", "Sexton"]) expect(cleanName(ok), ok).toBe(ok);
  });
  it("turns away slurs, sex stuff and tricks to sneak them in", () => {
    for (const bad of ["fuck", "FuCk", "f.u.c.k", "fuuuuck", "phuck you".replace("ph", "f"), "sh1t", "n1gger", "big ass", "a s s", "asss", "kkk", "k k k", "SEX", "s e x", "rape", "f.u.k", "niggger", "booobs", "xXpornXx", "s3x", "hitler", "kys", "Pendejo", "www.site", "bit.ly/x", "call 5551234", "a", "this name is way too long", "<b>hi</b>", "emoji 😀", "‮evil"]) expect(cleanName(bad), bad).toBeNull();
  });
  it("only keeps what a profile can have", () => {
    expect(cleanProfile({ name: "Ash", pic: 0, status: [0, 0, 2], games: ["12", "12"] })).toEqual({ name: "Ash", pic: 0, status: [0, 2], games: ["12"] });
    for (const bad of [{ name: "Ash", pic: -1 }, { name: "Ash", pic: 1.5 }, { name: "Ash", pic: 999 }, { name: "Ash", pic: 0, status: [99] }, { name: "Ash", pic: 0, status: [1, 2, 3, 4] }, { name: "Ash", pic: 0, games: ["<script>"] }, { name: "Ash", pic: 0, dex: "AAAA" }, { name: "Ash", pic: 0, dex: 5 }, null, "x"]) expect(cleanProfile(bad).error, JSON.stringify(bad)).toBeTruthy();
  });
});

describe("friends", () => {
  it("makes a profile with an 8 character code", async () => {
    const { who, code } = await make("Ash");
    expect(code).toMatch(/^[23456789A-HJKMNP-Z]{8}$/);
    const me = (await call(who, "/me")).body;
    expect(me.me).toMatchObject({ code, name: "Ash", pic: 3, status: [1], games: ["12", "gold"] });
    expect(me.friends).toEqual([]);
  });
  it("only ten new profiles an hour from one place", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await call(key(), "/me", "PUT", { name: `Hiker ${i}`, pic: 1 })).status;
    expect(last).toBe(429);
    clock += 3_600_001;
  });
  it("needs a key, and a profile", async () => {
    expect((await fetch(`${base}/v1/samle/me`)).status).toBe(401);
    expect((await call(key(), "/me")).status).toBe(404);
    expect((await call(key(), "/me", "PUT", "{not json")).status).toBe(400);
    expect((await call(key(), "/me", "PUT", { name: "fuck off", pic: 1 })).body.error).toBe("Pick another name");
  });
  it("asks, then shows nothing private until it's accepted", async () => {
    const a = await make("Ash"), b = await make("Misty", 2);
    expect((await call(a.who, "/ask", "POST", { code: b.code.toLowerCase() })).body.asking).toEqual([b.code]);
    const bSees = (await call(b.who, "/me")).body;
    expect(bSees.waiting).toEqual([{ code: a.code, name: "Ash", pic: 3 }]);
    expect(JSON.stringify(bSees)).not.toContain(dex(1));
    expect((await call(a.who, "/me")).body.friends).toEqual([]);
    const after = (await call(b.who, "/answer", "POST", { code: a.code, yes: true })).body;
    expect(after.friends).toHaveLength(1);
    expect(after.friends[0]).toMatchObject({ code: a.code, name: "Ash", dex: dex(1), games: ["12", "gold"] });
    expect((await call(a.who, "/me")).body.friends[0].name).toBe("Misty");
  });
  it("asking someone who asked you just makes you friends", async () => {
    const a = await make("Brock"), b = await make("Gary");
    await call(a.who, "/ask", "POST", { code: b.code });
    expect((await call(b.who, "/ask", "POST", { code: a.code })).body.friends[0].code).toBe(a.code);
  });
  it("ignoring and removing leave both sides clean", async () => {
    const a = await make("Dawn"), b = await make("Barry");
    await call(a.who, "/ask", "POST", { code: b.code });
    await call(b.who, "/answer", "POST", { code: a.code, yes: false });
    expect((await call(a.who, "/me")).body.asking).toEqual([]);
    await call(a.who, "/ask", "POST", { code: b.code });
    await call(b.who, "/answer", "POST", { code: a.code, yes: true });
    await call(a.who, "/drop", "POST", { code: b.code });
    expect((await call(b.who, "/me")).body.friends).toEqual([]);
  });
  it("a block is silent and sticks", async () => {
    const a = await make("Lyra"), b = await make("Silver");
    await call(a.who, "/ask", "POST", { code: b.code });
    await call(b.who, "/block", "POST", { code: a.code });
    const again = (await call(a.who, "/ask", "POST", { code: b.code })).body;
    expect(again.asking).toEqual([b.code]);
    expect((await call(b.who, "/me")).body.waiting).toEqual([]);
  });
  it("won't add yourself or someone made up", async () => {
    const a = await make("Hilda");
    expect((await call(a.who, "/ask", "POST", { code: a.code })).status).toBe(400);
    expect((await call(a.who, "/ask", "POST", { code: "ZZZZZZZZ" })).body.error).toBe("Nobody has that code");
    expect((await call(a.who, "/ask", "POST", { code: "nope" })).status).toBe(400);
    expect((await call(a.who, "/ask", "POST", { code: "../../x" })).status).toBe(400);
  });
  it("deleting a profile takes it off everyone's list for good", async () => {
    const a = await make("Cynthia"), b = await make("Lucas");
    await call(a.who, "/ask", "POST", { code: b.code });
    await call(b.who, "/answer", "POST", { code: a.code, yes: true });
    expect((await call(a.who, "/me", "DELETE")).status).toBe(200);
    expect((await call(a.who, "/me")).status).toBe(404);
    expect((await call(b.who, "/me")).body.friends).toEqual([]);
    expect((await call(b.who, "/ask", "POST", { code: a.code })).body.error).toBe("Nobody has that code");
  });
  it("keeps a lid on how many requests go out", async () => {
    const a = await make("Youngster");
    const targets = [];
    for (let i = 0; i < 3; i++) targets.push((await make(`Lass ${i}`)).code);
    let last = 0;
    for (let i = 0; i < FRIENDS.asksPerDay + 2; i++) last = (await call(a.who, "/ask", "POST", { code: targets[i % 3] })).status;
    expect(last).toBe(429);
    clock += 86_400_001;
    expect((await call(a.who, "/ask", "POST", { code: targets[0] })).status).toBe(200);
  });
});
