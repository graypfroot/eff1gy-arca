import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSave, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { LIMITS, makeServer } from "../server/arca-server.mjs";
import { checkBank, warm } from "../server/check";
import { deposit, newBank, writeBank, type Bank } from "../src/bank";
import { cloud, Conflict, keysFor, newNumber, normalize } from "../src/cloud";

const root = mkdtempSync(join(tmpdir(), "arca-cloud-"));
const server = makeServer({ root, check: checkBank, trustProxy: false, freeDisk: 64 * 1024 * 1024 });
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

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
const open = (kind: string) => openSave(BUILDERS[kind](), `${kind}.sav`);
const enc = (bank: Bank | object) => new TextEncoder().encode(JSON.stringify(bank));

function mon(s: SaveFile, species: number, nick = "Pal") {
  const m = s.blank();
  s.setSpecies(m, species);
  s.setLevel(m, 30);
  m.nickname = s.cleanText(nick, s.nickLen);
  m.isNicknamed = true;
  m.dirty = true;
  s.fixup(m);
  return m;
}

async function bankWith(...kinds: string[]) {
  const bank = newBank();
  for (const [i, kind] of kinds.entries()) {
    const s = await open(kind);
    deposit(bank, s, mon(s, 25 + i, "SECRETMON"), { box: 0, slot: i });
  }
  return bank;
}

describe("account numbers", () => {
  it("are 24 characters in groups of four and survive sloppy typing", () => {
    const n = newNumber();
    expect(n).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(normalize(n.toLowerCase().replace(/-/g, " "))).toBe(n.replace(/-/g, ""));
    expect(normalize("short")).toBeNull();
    expect(new Set(Array.from({ length: 200 }, newNumber)).size).toBe(200);
  });

  it("make different logins for different numbers", async () => {
    expect((await keysFor(newNumber())).token).not.toBe((await keysFor(newNumber())).token);
  });
});

describe("arca cloud", () => {
  it("locks banks on disk and hands them back to the right number", async () => {
    const number = newNumber();
    const c = cloud(await keysFor(number), base);
    const bank = await bankWith("e", "sv", "r", "usum");
    const etag = await c.put("bank", enc(bank), null);
    const got = await c.get("bank");
    expect(got?.etag).toBe(etag);
    expect(JSON.parse(new TextDecoder().decode(got!.data)).boxes[0].slots[1].portable.species).toBe(26);
    for (const f of files(root)) {
      const raw = readFileSync(f, "latin1");
      expect(raw).not.toContain("SECRETMON");
      expect(raw).not.toContain(normalize(number)!);
    }
    expect(await cloud(await keysFor(newNumber()), base).get("bank")).toBeNull();
    expect((await cloud(await keysFor(number), base).list()).map((b) => b.name)).toEqual(["bank"]);
  });

  it("catches two computers writing over each other", async () => {
    const a = cloud(await keysFor(newNumber()), base);
    const one = enc(await bankWith("e"));
    const first = await a.put("bank", one, null);
    const second = await a.put("bank", enc(await bankWith("e", "sv")), first);
    await expect(a.put("bank", one, first)).rejects.toBeInstanceOf(Conflict);
    await expect(a.put("bank", one, null)).rejects.toBeInstanceOf(Conflict);
    expect((await a.get("bank"))?.etag).toBe(second);
  });

  it("forgets an account completely", async () => {
    const c = cloud(await keysFor(newNumber()), base);
    await c.put("bank", enc(await bankWith("e")), null);
    await c.forget();
    expect(await c.get("bank")).toBeNull();
    expect(await c.list()).toEqual([]);
  });
});

describe("only real pokemon get in", () => {
  const put = async (body: BodyInit, token?: string) => {
    const t = token ?? (await keysFor(newNumber())).token;
    return fetch(`${base}/v1/blobs/bank`, { method: "PUT", body, headers: { authorization: `Bearer ${t}`, "if-none-match": "*" } });
  };
  const error = async (body: BodyInit) => {
    const res = await put(body);
    return { status: res.status, error: ((await res.json()) as { error?: string }).error };
  };

  it("refuses files that aren't a bank at all", async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, ...Array(500).fill(7)]);
    expect((await error(jpeg)).status).toBe(400);
    expect((await error("hello")).status).toBe(400);
    expect((await error(JSON.stringify({ app: "eff1gy-arca", v: 1, boxes: "nope" }))).status).toBe(400);
  });

  it("refuses a picture hidden where a pokemon should be", async () => {
    const bank = await bankWith("sv");
    const fake = btoa(String.fromCharCode(...Array.from({ length: 5000 }, (_, i) => i % 251)));
    bank.boxes[0].slots[0]!.data = fake;
    expect(await error(JSON.stringify(bank))).toMatchObject({ status: 400 });
  });

  it("refuses random bytes dressed up as a pokemon", async () => {
    const bank = await bankWith("sv");
    bank.boxes[0].slots[0]!.data = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(344))));
    expect(await error(JSON.stringify(bank))).toEqual({ status: 400, error: "that isn't a real Pokémon" });
    const swapped = await bankWith("e");
    swapped.boxes[0].slots[0]!.portable.species = 150;
    expect((await error(JSON.stringify(swapped))).error).toBe("the snapshot doesn't match the Pokémon");
  });

  it("refuses unknown formats, huge text and too many boxes", async () => {
    const bank = await bankWith("e");
    bank.boxes[0].slots[0]!.ext = "jpg";
    expect((await error(JSON.stringify(bank))).error).toBe("unknown format");
    const long = await bankWith("e");
    long.boxes[1].name = "x".repeat(5000);
    expect((await error(JSON.stringify(long))).status).toBe(400);
    const wide = { ...(await bankWith("e")), boxes: Array.from({ length: 101 }, () => ({ name: "b", slots: [] })) };
    expect((await error(JSON.stringify(wide))).status).toBe(400);
  });

  it("drops anything extra riding along instead of storing it", async () => {
    const keys = await keysFor(newNumber());
    const bank = (await bankWith("e")) as Bank & { stash?: string };
    bank.stash = "x".repeat(10000);
    (bank.boxes[0].slots[0] as unknown as { stash: string }).stash = "hidden";
    (bank.boxes[0].slots[0]!.portable as unknown as { stash: string }).stash = "hidden";
    await cloud(keys, base).put("bank", enc(bank), null);
    const back = new TextDecoder().decode((await cloud(keys, base).get("bank"))!.data);
    expect(back).not.toContain("stash");
    expect(back).not.toContain("hidden");
    expect(JSON.parse(back).boxes[0].slots[0].portable.species).toBe(25);
  });

  it("refuses oversized uploads, junk logins and anything but the bank", async () => {
    const huge = new Uint8Array(LIMITS.blob + 10).fill(32);
    const status = await put(huge).then((r) => r.status, () => "refused");
    expect([413, "refused"]).toContain(status);
    expect((await put("x", "nope")).status).toBe(401);
    const t = (await keysFor(newNumber())).token;
    expect((await fetch(`${base}/v1/blobs/movie.mp4`, { method: "PUT", body: "x", headers: { authorization: `Bearer ${t}` } })).status).toBe(404);
    expect((await fetch(`${base}/v1/blobs/../../etc`, { headers: { authorization: `Bearer ${t}` } })).status).toBe(404);
  });

  it("checks real banks quickly and accepts an empty one", async () => {
    expect(await checkBank(enc(newBank()))).toMatchObject({ count: 0 });
    const big = newBank();
    const s = await open("swsh");
    for (let i = 0; i < 600; i++) deposit(big, s, mon(s, 1 + (i % 800)), { box: Math.floor(i / 30), slot: i % 30 });
    const t = performance.now();
    expect(await checkBank(enc(big))).toMatchObject({ count: 600 });
    expect(performance.now() - t).toBeLessThan(5000);
  });

  it("limits new accounts from one place", async () => {
    const own = mkdtempSync(join(tmpdir(), "arca-limit-"));
    const s = makeServer({ root: own, check: checkBank, trustProxy: false, freeDisk: 64 * 1024 * 1024 });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
    const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const body = writeBank(await bankWith("e"));
    const results = [];
    for (let i = 0; i < LIMITS.newPerHour + 2; i++) {
      try {
        await cloud(await keysFor(newNumber()), at).put("bank", new TextEncoder().encode(body), null);
        results.push("ok");
      } catch (e) {
        results.push((e as Error).message);
      }
    }
    s.close();
    rmSync(own, { recursive: true, force: true });
    expect(results.filter((r) => r === "ok").length).toBe(LIMITS.newPerHour);
    expect(results.at(-1)).toMatch(/too many new accounts/);
  });

  it("turns new accounts away when the disk is close to full", async () => {
    const own = mkdtempSync(join(tmpdir(), "arca-full-"));
    const s = makeServer({ root: own, check: checkBank, trustProxy: false, freeDisk: Number.MAX_SAFE_INTEGER });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
    const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const put = cloud(await keysFor(newNumber()), at).put("bank", new TextEncoder().encode(writeBank(await bankWith("e"))), null);
    await expect(put).rejects.toThrow(/server is full/);
    s.close();
    rmSync(own, { recursive: true, force: true });
  });
});

describe("eggs in the cloud", () => {
  it("keep their egg flag, and only real eggs get it", async () => {
    const s = await open("e");
    const bank = newBank();
    const egg = mon(s, 172);
    egg.isEgg = true;
    egg.dirty = true;
    deposit(bank, s, egg, { box: 0, slot: 0 });
    deposit(bank, s, mon(s, 25), { box: 0, slot: 1 });
    bank.boxes[0].slots[1]!.egg = true;
    const got = await checkBank(enc(bank));
    if ("error" in got) throw new Error(got.error);
    expect(got.bank.boxes[0].slots[0]?.egg).toBe(true);
    expect(got.bank.boxes[0].slots[1]?.egg).toBeUndefined();
  });
});

describe("trade receipts", () => {
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  const put = (token: string, body: string, etag: string | null, receipt?: string) =>
    fetch(`${base}/v1/blobs/bank`, { method: "PUT", body, headers: { authorization: `Bearer ${token}`, ...(etag ? { "if-match": etag } : { "if-none-match": "*" }), ...(receipt ? { "x-arca-receipt": receipt } : {}) } });
  const landed = async (token: string, receipt: string) => {
    const res = await fetch(`${base}/v1/receipts/${receipt}`, { headers: { authorization: `Bearer ${token}` } });
    return res.status === 200 ? ((await res.json()) as { landed: boolean }).landed : res.status;
  };

  it("remembers an upload that landed and never one that got turned down", async () => {
    const { token } = await keysFor(newNumber());
    const body = writeBank(await bankWith("e"));
    const first = rid();
    const res = await put(token, body, null, first);
    expect(res.status).toBe(200);
    const { etag } = (await res.json()) as { etag: string };
    const refused = rid();
    expect((await put(token, body, '"stale"', refused)).status).toBe(412);
    const plain = await put(token, writeBank(await bankWith("e", "frlg")), etag);
    expect(plain.status).toBe(200);
    expect(await landed(token, first)).toBe(true);
    expect(await landed(token, refused)).toBe(false);
    expect(await landed(token, rid())).toBe(false);
  });

  it("only answers the bank's owner, and only for well formed receipts", async () => {
    const mine = (await keysFor(newNumber())).token;
    const theirs = (await keysFor(newNumber())).token;
    const receipt = rid();
    expect((await put(mine, writeBank(await bankWith("e")), null, receipt)).status).toBe(200);
    expect(await landed(mine, receipt)).toBe(true);
    expect(await landed(theirs, receipt)).toBe(false);
    expect(await landed(mine, "nope")).toBe(400);
    expect((await put(mine, writeBank(await bankWith("e")), null, "../../etc")).status).toBe(400);
    expect((await fetch(`${base}/v1/receipts/${receipt}`)).status).toBe(401);
  });
});
