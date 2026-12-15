import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

const MB = 1024 * 1024;
export const LIMITS = {
  blob: 8 * MB,
  freeDisk: 20 * 1024 * MB,
  perMinute: 240,
  newPerHour: 10,
};
const NAME = /^bank$/;
const LOCKED = Buffer.from("ARC2");

// the server only ever sees a token made from the account number and only keeps a hash of it
const accountOf = (req) => {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "");
  if (!m) return null;
  const token = Buffer.from(m[1], "base64url");
  return { id: createHash("sha256").update(token).digest("hex"), token };
};

// banks on disk are locked with a key that only exists while the owner's request is open
const keyFor = (token) => Buffer.from(hkdfSync("sha256", token, "eff1gy-arca", "at rest v1", 32));
const lock = (token, data) => {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFor(token), iv);
  const ct = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([LOCKED, iv, c.getAuthTag(), ct]);
};
const unlock = (token, buf) => {
  if (!buf.subarray(0, 4).equals(LOCKED)) throw new Error("not locked");
  const d = createDecipheriv("aes-256-gcm", keyFor(token), buf.subarray(4, 16));
  d.setAuthTag(buf.subarray(16, 32));
  return Buffer.concat([d.update(buf.subarray(32)), d.final()]);
};

const etagOf = (buf) => `"${createHash("sha256").update(buf).digest("hex").slice(0, 32)}"`;

export function makeServer({ root, check, now = () => Date.now(), trustProxy = true }) {
  if (typeof check !== "function") throw new Error("the server needs a bank checker");
  const locks = new Map();
  const hits = new Map();
  const births = new Map();

  const locked = (id, fn) => {
    const prev = locks.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(id, next.catch(() => {}));
    return next;
  };

  const ipOf = (req) => (trustProxy && req.headers["cf-connecting-ip"]) || req.socket.remoteAddress || "?";

  const tooMany = (map, key, limit, windowMs) => {
    const t = now();
    const list = (map.get(key) ?? []).filter((x) => t - x < windowMs);
    if (list.length >= limit) {
      map.set(key, list);
      return true;
    }
    list.push(t);
    map.set(key, list);
    if (map.size > 50_000) map.clear();
    return false;
  };

  const dirOf = (id) => join(root, id.slice(0, 2), id);
  const metaOf = async (id) => {
    try {
      return JSON.parse(await readFile(join(dirOf(id), "meta.json"), "utf8"));
    } catch {
      return null;
    }
  };
  const writeAtomic = async (file, data) => {
    const tmp = `${file}.${randomBytes(6).toString("hex")}.tmp`;
    await writeFile(tmp, data, { flush: true });
    await rename(tmp, file);
  };

  const send = (res, status, body, headers = {}) => {
    const isBuf = Buffer.isBuffer(body);
    const data = body === undefined ? "" : isBuf ? body : JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "access-control-allow-origin": "*",
      "access-control-expose-headers": "etag",
      ...headers,
    });
    res.end(data);
  };

  const readBody = (req, max) =>
    new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on("data", (c) => {
        size += c.length;
        if (size > max) {
          reject(Object.assign(new Error("too big"), { status: 413 }));
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });

  async function handle(req, res) {
    if (req.method === "OPTIONS") {
      return send(res, 204, undefined, {
        "access-control-allow-methods": "GET, PUT, DELETE, OPTIONS",
        "access-control-allow-headers": "authorization, content-type, if-match, if-none-match",
        "access-control-max-age": "86400",
      });
    }
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/v1/ping") return send(res, 200, { app: "eff1gy-arca", v: 2 });
    if (tooMany(hits, ipOf(req), LIMITS.perMinute, 60_000)) return send(res, 429, { error: "slow down" });

    const who = accountOf(req);
    if (!who) return send(res, 401, { error: "no account" });
    const dir = dirOf(who.id);

    if (url.pathname === "/v1/blobs" && req.method === "GET") {
      const meta = await metaOf(who.id);
      return send(res, 200, { blobs: Object.entries(meta?.blobs ?? {}).map(([name, b]) => ({ name, ...b })) });
    }

    if (url.pathname === "/v1/account" && req.method === "DELETE") {
      await locked(who.id, () => rm(dir, { recursive: true, force: true }));
      return send(res, 200, { ok: true });
    }

    const m = /^\/v1\/blobs\/([^/]+)$/.exec(url.pathname);
    if (!m || !NAME.test(m[1])) return send(res, 404, { error: "not found" });
    const name = m[1];
    const file = join(dir, `${name}.bin`);

    if (req.method === "GET") {
      const meta = await metaOf(who.id);
      const b = meta?.blobs?.[name];
      if (!b) return send(res, 404, { error: "not found" });
      return send(res, 200, unlock(who.token, await readFile(file)), { etag: b.etag });
    }

    if (req.method === "DELETE") {
      return locked(who.id, async () => {
        const meta = await metaOf(who.id);
        if (!meta?.blobs?.[name]) return send(res, 404, { error: "not found" });
        delete meta.blobs[name];
        await rm(file, { force: true });
        await writeAtomic(join(dir, "meta.json"), JSON.stringify(meta));
        return send(res, 200, { ok: true });
      });
    }

    if (req.method === "PUT") {
      if (Number(req.headers["content-length"] ?? 0) > LIMITS.blob) return send(res, 413, { error: "too big" }, { connection: "close" });
      const body = await readBody(req, LIMITS.blob);
      // nothing gets stored unless every slot decodes as a real pokemon
      const checked = await check(body);
      if (checked.error) return send(res, 400, { error: checked.error });
      const clean = Buffer.from(checked.json);
      return locked(who.id, async () => {
        const meta = (await metaOf(who.id)) ?? { blobs: {} };
        const isNew = !Object.keys(meta.blobs).length;
        const cur = meta.blobs[name];
        const ifMatch = req.headers["if-match"];
        if (ifMatch && ifMatch !== cur?.etag) return send(res, 412, { error: "changed somewhere else", etag: cur?.etag ?? null });
        if (req.headers["if-none-match"] === "*" && cur) return send(res, 412, { error: "already there", etag: cur.etag });
        if (isNew) {
          const disk = await statfs(root);
          if (disk.bavail * disk.bsize < LIMITS.freeDisk) return send(res, 507, { error: "the server is full right now" });
          if (tooMany(births, ipOf(req), LIMITS.newPerHour, 3_600_000)) return send(res, 429, { error: "too many new accounts from here, try later" });
        }
        await mkdir(dir, { recursive: true });
        const etag = etagOf(clean);
        await writeAtomic(file, lock(who.token, clean));
        meta.blobs[name] = { etag, size: clean.length, count: checked.count, at: new Date(now()).toISOString() };
        await writeAtomic(join(dir, "meta.json"), JSON.stringify(meta));
        return send(res, 200, { etag, count: checked.count });
      });
    }

    return send(res, 405, { error: "nope" });
  }

  return createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) send(res, e?.status ?? 500, { error: e?.status === 413 ? "too big" : "server error" });
      else res.destroy();
    });
  });
}
