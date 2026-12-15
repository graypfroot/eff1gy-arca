import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIMITS, makeServer } from "../server/arca-server.mjs";
import { cloud, Conflict, keysFor, newNumber, normalize, seal, unseal } from "../src/cloud";

const root = mkdtempSync(join(tmpdir(), "arca-cloud-"));
const server = makeServer({ root, trustProxy: false });
let base = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));

describe("account numbers", () => {
  it("are 24 characters in groups of four and survive sloppy typing", () => {
    const n = newNumber();
    expect(n).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(normalize(n.toLowerCase().replace(/-/g, " "))).toBe(n.replace(/-/g, ""));
    expect(normalize("short")).toBeNull();
    expect(new Set(Array.from({ length: 200 }, newNumber)).size).toBe(200);
  });

  it("lock and unlock with the right number only", async () => {
    const a = await keysFor(newNumber());
    const b = await keysFor(newNumber());
    const sealed = await seal(a.key, new TextEncoder().encode("pikachu"));
    expect(new TextDecoder().decode(await unseal(a.key, sealed))).toBe("pikachu");
    await expect(unseal(b.key, sealed)).rejects.toThrow();
    expect(a.token).not.toBe(b.token);
  });
});

describe("arca cloud", () => {
  it("stores only encrypted data and gets it back", async () => {
    const number = newNumber();
    const c = cloud(await keysFor(number), base);
    const bank = new TextEncoder().encode(JSON.stringify({ app: "eff1gy-arca", secret: "MEWTWO-LV-70" }));
    const etag = await c.put("bank", bank, null);
    const got = await c.get("bank");
    expect(got?.etag).toBe(etag);
    expect(new TextDecoder().decode(got!.data)).toContain("MEWTWO-LV-70");
    for (const f of files(root)) {
      const raw = readFileSync(f, "latin1");
      expect(raw).not.toContain("MEWTWO");
      expect(raw).not.toContain(normalize(number)!);
    }
    expect((await c.list()).map((b) => b.name)).toEqual(["bank"]);
  });

  it("a second computer with the same number sees it, a wrong number sees nothing", async () => {
    const number = newNumber();
    await cloud(await keysFor(number), base).put("bank", new Uint8Array([1, 2, 3]), null);
    expect((await cloud(await keysFor(number), base).get("bank"))?.data).toEqual(new Uint8Array([1, 2, 3]));
    expect(await cloud(await keysFor(newNumber()), base).get("bank")).toBeNull();
  });

  it("catches two computers writing over each other", async () => {
    const keys = await keysFor(newNumber());
    const a = cloud(keys, base);
    const first = await a.put("bank", new Uint8Array([1]), null);
    await a.put("bank", new Uint8Array([2]), first);
    await expect(a.put("bank", new Uint8Array([3]), first)).rejects.toBeInstanceOf(Conflict);
    await expect(a.put("bank", new Uint8Array([3]), null)).rejects.toBeInstanceOf(Conflict);
    expect((await a.get("bank"))?.data).toEqual(new Uint8Array([2]));
  });

  it("refuses plain uploads, oversized ones and junk tokens", async () => {
    const keys = await keysFor(newNumber());
    const raw = (body: BodyInit, token = keys.token) => fetch(`${base}/v1/blobs/bank`, { method: "PUT", body, headers: { authorization: `Bearer ${token}` } });
    expect((await raw("hello this is not encrypted at all, nope")).status).toBe(400);
    const huge = new Uint8Array(LIMITS.blob + 10);
    huge.set(new TextEncoder().encode("ARC1"));
    const status = await raw(huge).then((r) => r.status, () => "refused");
    expect([413, "refused"]).toContain(status);
    expect(await cloud(keys, base).get("bank")).toBeNull();
    expect((await raw("x", "nope")).status).toBe(401);
    expect((await fetch(`${base}/v1/blobs/../../etc`, { headers: { authorization: `Bearer ${keys.token}` } })).status).toBe(404);
  });

  it("forgets an account completely", async () => {
    const c = cloud(await keysFor(newNumber()), base);
    await c.put("bank", new Uint8Array([9]), null);
    await c.forget();
    expect(await c.get("bank")).toBeNull();
    expect(await c.list()).toEqual([]);
  });

  it("limits new accounts from one place", async () => {
    const own = mkdtempSync(join(tmpdir(), "arca-limit-"));
    const s = makeServer({ root: own, trustProxy: false });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
    const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    const results = [];
    for (let i = 0; i < LIMITS.newPerHour + 2; i++) {
      try {
        await cloud(await keysFor(newNumber()), at).put("bank", new Uint8Array([i]), null);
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
});
