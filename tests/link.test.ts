import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LINK, makeServer } from "../server/arca-server.mjs";
import { checkBank } from "../server/check";

const root = mkdtempSync(join(tmpdir(), "arca-link-"));
let clock = Date.now();
const server = makeServer({ root, check: checkBank, trustProxy: false, freeDisk: 64 * 1024 * 1024, now: () => clock });
let base = "";

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  rmSync(root, { recursive: true, force: true });
});

// the same derivation the console and the web page do, from the code on the console's screen
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const newCode = () => Array.from(randomBytes(8), (b) => ALPHABET[b & 31]).join("");
const mac = (code: string, label: string) => createHmac("sha256", code).update(label).digest();
function derive(code: string) {
  const consoleToken = mac(code, "eff1gy link console").toString("hex");
  const phoneToken = mac(code, "eff1gy link phone").toString("hex");
  return {
    room: mac(code, "eff1gy link room").toString("hex").slice(0, 32),
    key: mac(code, "eff1gy link key"),
    consoleToken,
    phoneToken,
    consoleHash: createHash("sha256").update(consoleToken).digest("hex"),
    phoneHash: createHash("sha256").update(phoneToken).digest("hex"),
  };
}
const seal = (key: Buffer, room: string, dir: string, data: Buffer) => {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(Buffer.from(`eff1gy link ${room} ${dir}`));
  return Buffer.concat([nonce, c.update(data), c.final(), c.getAuthTag()]);
};
const unseal = (key: Buffer, room: string, dir: string, box: Buffer) => {
  const d = createDecipheriv("aes-256-gcm", key, box.subarray(0, 12));
  d.setAAD(Buffer.from(`eff1gy link ${room} ${dir}`));
  d.setAuthTag(box.subarray(box.length - 16));
  return Buffer.concat([d.update(box.subarray(12, box.length - 16)), d.final()]);
};

const call = (path: string, { method = "GET", token, body }: { method?: string; token?: string; body?: Buffer | string } = {}) =>
  fetch(base + path, { method, body: body as BodyInit | undefined, headers: token ? { authorization: `Bearer ${token}` } : {} });

async function open(code = newCode(), kind = "3DS") {
  const d = derive(code);
  const res = await call("/v1/link", { method: "POST", body: JSON.stringify({ room: d.room, console: d.consoleHash, phone: d.phoneHash, kind }) });
  return { code, ...d, status: res.status };
}

describe("remote link relay", () => {
  it("carries a sealed request to the console and its sealed answer back", async () => {
    const s = await open();
    expect(s.status).toBe(200);
    const status = await (await call(`/v1/link/${s.room}`, { token: s.phoneToken })).json();
    expect(status).toEqual({ online: true, kind: "3DS" });

    const waiting = call(`/v1/link/${s.room}/next`, { token: s.consoleToken });
    const asked = await call(`/v1/link/${s.room}/ask`, { method: "POST", token: s.phoneToken, body: seal(s.key, s.room, "ask", Buffer.from("1 LIST\n")) });
    const { id } = (await asked.json()) as { id: string };
    const got = await waiting;
    expect(got.status).toBe(200);
    expect(got.headers.get("x-link-id")).toBe(id);
    expect(unseal(s.key, s.room, "ask", Buffer.from(await got.arrayBuffer())).toString()).toBe("1 LIST\n");

    const later = call(`/v1/link/${s.room}/answer/${id}`, { token: s.phoneToken });
    const save = randomBytes(512 * 1024);
    const answer = Buffer.concat([Buffer.from(`1 OK ${save.length}\n`), save]);
    expect((await call(`/v1/link/${s.room}/answer/${id}`, { method: "POST", token: s.consoleToken, body: seal(s.key, s.room, "answer", answer) })).status).toBe(200);
    const back = await later;
    expect(back.status).toBe(200);
    expect(unseal(s.key, s.room, "answer", Buffer.from(await back.arrayBuffer())).equals(answer)).toBe(true);
    expect((await call(`/v1/link/${s.room}/answer/${id}`, { token: s.phoneToken })).status).toBe(404);
  });

  it("keeps the two sides apart and strangers out", async () => {
    const s = await open();
    const other = await open();
    expect((await call(`/v1/link/${s.room}`, { token: other.phoneToken })).status).toBe(401);
    expect((await call(`/v1/link/${s.room}/next`, { token: s.phoneToken })).status).toBe(405);
    expect((await call(`/v1/link/${s.room}/ask`, { method: "POST", token: s.consoleToken, body: "x" })).status).toBe(405);
    expect((await call(`/v1/link/${s.room}`, { method: "DELETE", token: s.phoneToken })).status).toBe(403);
    expect((await call(`/v1/link/${s.room}/answer/999`, { method: "POST", token: s.consoleToken, body: "x" })).status).toBe(404);
    const hijack = derive(newCode());
    const taken = await call("/v1/link", { method: "POST", body: JSON.stringify({ room: s.room, console: hijack.consoleHash, phone: hijack.phoneHash, kind: "3DS" }) });
    expect(taken.status).toBe(409);
    expect((await call("/v1/link/nothex")).status).toBe(404);
    expect((await open(newCode(), "PlayStation")).status).toBe(400);
  });

  it("turns away anything bigger than a save and more than a few requests at once", async () => {
    const s = await open();
    // claims a size past the limit and sends only a little, so the refusal can be read without a cut-off upload
    const big = await new Promise<number>((done, fail) => {
      const req = request(`${base}/v1/link/${s.room}/ask`, { method: "POST", headers: { authorization: `Bearer ${s.phoneToken}`, "content-length": String(LINK.message + 10) } }, (res) => {
        res.resume();
        done(res.statusCode ?? 0);
      });
      req.on("error", fail);
      req.write("x");
    });
    expect(big).toBe(413);
    const codes = [];
    for (let i = 0; i < LINK.queue + 1; i++) codes.push((await call(`/v1/link/${s.room}/ask`, { method: "POST", token: s.phoneToken, body: "x" })).status);
    expect(codes.slice(0, LINK.queue).every((c) => c === 200)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });

  it("stops answering a place that keeps getting codes wrong", async () => {
    // a fresh hour, the tests before this one got codes wrong on purpose
    clock += 3_600_000 + 1000;
    const s = await open();
    const statuses = [];
    for (let i = 0; i < LINK.missesPerHour + 1; i++) statuses.push((await call(`/v1/link/${derive(newCode()).room}`, { token: s.phoneToken })).status);
    expect(statuses.slice(0, LINK.missesPerHour).every((x) => x === 404)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
    // even the right code waits out the hour from there
    expect((await call(`/v1/link/${s.room}`, { token: s.phoneToken })).status).toBe(429);
    clock += 3_600_000 + 1000;
    const t = await open();
    expect((await call(`/v1/link/${t.room}`, { token: t.phoneToken })).status).toBe(200);
  });

  it("is gone once the console stops asking, or ends it", async () => {
    const s = await open();
    clock += LINK.idle + 1000;
    expect((await call(`/v1/link/${s.room}`, { token: s.phoneToken })).status).toBe(404);
    const t = await open();
    expect((await call(`/v1/link/${t.room}`, { method: "DELETE", token: t.consoleToken })).status).toBe(200);
    expect((await call(`/v1/link/${t.room}`, { token: t.phoneToken })).status).toBe(404);
  });
});
