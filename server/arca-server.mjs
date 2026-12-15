import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

const MB = 1024 * 1024;
export const LIMITS = {
  blob: 16 * MB,
  account: 16 * MB,
  freeDisk: 20 * 1024 * MB,
  perMinute: 240,
  newPerHour: 10,
};
const NAME = /^bank$/;
const MAGIC = Buffer.from("ARC1");

// the server only ever sees a token derived from the account number, and only keeps a hash of that
const accountOf = (req) => {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "");
  return m ? createHash("sha256").update(Buffer.from(m[1], "base64url")).digest("hex") : null;
};

const etagOf = (buf) => `"${createHash("sha256").update(buf).digest("hex").slice(0, 32)}"`;

export function makeServer({ root, now = () => Date.now(), trustProxy = true }) {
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
      "content-type": isBuf ? "application/octet-stream" : "application/json",
      "cache-control": "no-store",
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
    if (url.pathname === "/v1/ping") return send(res, 200, { app: "eff1gy-arca", v: 1 });
    if (tooMany(hits, ipOf(req), LIMITS.perMinute, 60_000)) return send(res, 429, { error: "slow down" });

    const id = accountOf(req);
    if (!id) return send(res, 401, { error: "no account" });
    const dir = dirOf(id);

    if (url.pathname === "/v1/blobs" && req.method === "GET") {
      const meta = await metaOf(id);
      return send(res, 200, { blobs: Object.entries(meta?.blobs ?? {}).map(([name, b]) => ({ name, ...b })) });
    }

    if (url.pathname === "/v1/account" && req.method === "DELETE") {
      await locked(id, () => rm(dir, { recursive: true, force: true }));
      return send(res, 200, { ok: true });
    }

    const m = /^\/v1\/blobs\/([^/]+)$/.exec(url.pathname);
    if (!m || !NAME.test(m[1])) return send(res, 404, { error: "not found" });
    const name = m[1];
    const file = join(dir, `${name}.bin`);

    if (req.method === "GET") {
      const meta = await metaOf(id);
      const b = meta?.blobs?.[name];
      if (!b) return send(res, 404, { error: "not found" });
      return send(res, 200, await readFile(file), { etag: b.etag });
    }

    if (req.method === "DELETE") {
      return locked(id, async () => {
        const meta = await metaOf(id);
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
      if (body.length < 32 || !body.subarray(0, 4).equals(MAGIC)) return send(res, 400, { error: "that isn't an encrypted arca file" });
      return locked(id, async () => {
        const meta = (await metaOf(id)) ?? { blobs: {} };
        const isNew = !Object.keys(meta.blobs).length;
        const cur = meta.blobs[name];
        const ifMatch = req.headers["if-match"];
        if (ifMatch && ifMatch !== cur?.etag) return send(res, 412, { error: "changed somewhere else", etag: cur?.etag ?? null });
        if (req.headers["if-none-match"] === "*" && cur) return send(res, 412, { error: "already there", etag: cur.etag });
        const used = Object.entries(meta.blobs).reduce((n, [k, b]) => n + (k === name ? 0 : b.size), 0);
        if (used + body.length > LIMITS.account) return send(res, 507, { error: "this account is full" });
        if (isNew) {
          const disk = await statfs(root);
          if (disk.bavail * disk.bsize < LIMITS.freeDisk) return send(res, 507, { error: "the server is full right now" });
          if (tooMany(births, ipOf(req), LIMITS.newPerHour, 3_600_000)) return send(res, 429, { error: "too many new accounts from here, try later" });
        }
        await mkdir(dir, { recursive: true });
        await writeAtomic(file, body);
        const etag = etagOf(body);
        meta.blobs[name] = { etag, size: body.length, at: new Date(now()).toISOString() };
        await writeAtomic(join(dir, "meta.json"), JSON.stringify(meta));
        return send(res, 200, { etag });
      });
    }

    return send(res, 405, { error: "nope" });
  }

  return createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) send(res, e?.status ?? 500, { error: e?.status === 413 ? "too big" : "server error" });
      else res.destroy();
    });
  });
}

if (process.argv[1]?.endsWith("arca-server.mjs")) {
  const root = process.env.ARCA_DATA ?? "/var/lib/arca";
  await mkdir(root, { recursive: true });
  const port = Number(process.env.ARCA_PORT ?? 3100);
  makeServer({ root }).listen(port, process.env.ARCA_HOST ?? "127.0.0.1", () => console.log(`arca cloud on ${port}`));
}
