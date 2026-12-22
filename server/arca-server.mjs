import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { makeRelay } from "./link-relay.mjs";
import { makeFriends } from "./samle-friends.mjs";
import { noStats } from "./stats.mjs";

export { LINK } from "./link-relay.mjs";

const MB = 1024 * 1024;
export const LIMITS = {
  blob: 8 * MB,
  freeDisk: 20 * 1024 * MB,
  perMinute: 240,
  newPerHour: 10,
  offer: 4096,
  rooms: 5000,
  roomsPerHour: 30,
  joinsPerHour: 60,
  roomIdle: 15 * 60_000,
  roomDone: 60 * 60_000,
};
const NAME = /^bank$/;
// a trade from bytte sends a random id with its upload. the server writes it down in the same step as the bank, so later
// "did my upload land?" has a sure answer, whatever other pcs did to the bank since
const RECEIPT = /^[0-9a-f]{24}$/;
const RECEIPTS_KEPT = 200;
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

// friend trades. a room only lives in memory, has a short code to share and two seats with their own secret keys.
// each seat offers one pokemon, both have to confirm the exact one they're getting, then the swap happens all at once
const CODE = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;
const sumOf = (entry) => createHash("sha256").update(JSON.stringify(entry)).digest("hex").slice(0, 32);
const sameKey = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function makeServer({ root, check, checkEntry, now = () => Date.now(), trustProxy = true, freeDisk = LIMITS.freeDisk, stats = noStats }) {
  if (typeof check !== "function") throw new Error("the server needs a bank checker");
  const locks = new Map();
  const hits = new Map();
  const births = new Map();
  const rooms = new Map();
  const opened = new Map();
  const joins = new Map();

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
      "access-control-expose-headers": "etag, x-link-id",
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

  const sweep = () => {
    const t = now();
    for (const [code, r] of rooms) {
      const limit = r.state === "done" ? LIMITS.roomDone : LIMITS.roomIdle;
      if (t - (r.state === "done" ? r.doneAt : r.at) > limit) rooms.delete(code);
    }
  };

  const view = (r, i) => ({
    seat: i,
    partner: !!r.seats[1 - i],
    state: r.state,
    mine: r.offers[i] ? { sum: r.sums[i] } : null,
    theirs: r.offers[1 - i],
    theirsSum: r.sums[1 - i],
    confirmed: { me: !!r.confirmed[i], them: !!r.confirmed[1 - i] },
  });

  async function trades(req, res, url) {
    sweep();
    if (url.pathname === "/v1/trades" && req.method === "POST") {
      if (tooMany(opened, ipOf(req), LIMITS.roomsPerHour, 3_600_000)) return send(res, 429, { error: "too many trades from here, try later" });
      if (rooms.size >= LIMITS.rooms) return send(res, 503, { error: "the trade server is busy, try again in a bit" });
      let code;
      do code = Array.from({ length: 6 }, () => CODE[randomInt(CODE.length)]).join("");
      while (rooms.has(code));
      const seat = randomBytes(24).toString("base64url");
      rooms.set(code, { seats: [seat, null], offers: [null, null], sums: [null, null], confirmed: [null, null], got: [false, false], state: "open", at: now(), doneAt: 0 });
      stats.count("trade.opened");
      return send(res, 200, { code, seat });
    }
    const m = /^\/v1\/trades\/([^/]+)(?:\/(join|offer|confirm|got))?$/.exec(url.pathname);
    if (!m || !CODE_RE.test(m[1])) return send(res, 404, { error: "no trade with that code" });
    const room = rooms.get(m[1]);
    const action = m[2];
    if (action === "join" && req.method === "POST") {
      if (tooMany(joins, ipOf(req), LIMITS.joinsPerHour, 3_600_000)) return send(res, 429, { error: "too many tries from here, try later" });
      if (!room || room.state !== "open") return send(res, 404, { error: "no trade with that code" });
      if (room.seats[1]) return send(res, 409, { error: "someone already joined that trade" });
      room.seats[1] = randomBytes(24).toString("base64url");
      room.at = now();
      stats.count("trade.joined");
      return send(res, 200, { seat: room.seats[1] });
    }
    if (!room) return send(res, 404, { error: "that trade is over" });
    const key = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(req.headers.authorization ?? "")?.[1];
    const i = room.seats.findIndex((s) => s && sameKey(s, key));
    if (i < 0) return send(res, 401, { error: "not part of this trade" });
    room.at = now();

    if (!action && req.method === "GET") return send(res, 200, view(room, i));
    if (!action && req.method === "DELETE") {
      // too late to back out once both said yes, the other side may already have theirs
      if (room.state === "done") return send(res, 409, { error: "this trade already happened" });
      rooms.delete(m[1]);
      return send(res, 200, { ok: true });
    }
    if (action === "offer" && req.method === "PUT") {
      if (room.state !== "open") return send(res, 409, { error: "this trade already happened" });
      if (Number(req.headers["content-length"] ?? 0) > LIMITS.offer) return send(res, 413, { error: "too big" }, { connection: "close" });
      const body = await readBody(req, LIMITS.offer);
      if (typeof checkEntry !== "function") return send(res, 503, { error: "trades aren't on here" });
      const got = await checkEntry(body);
      if (got.error) return send(res, 400, { error: got.error });
      room.offers[i] = got.entry;
      room.sums[i] = sumOf(got.entry);
      // anything changing means both have to look again
      room.confirmed = [null, null];
      return send(res, 200, { sum: room.sums[i] });
    }
    if (action === "confirm" && req.method === "POST") {
      if (room.state === "done") return send(res, 200, view(room, i));
      const body = JSON.parse((await readBody(req, 512)).toString("utf8") || "{}");
      if (!room.offers[0] || !room.offers[1]) return send(res, 409, { error: "both sides need to offer a Pokémon first" });
      if (body?.theirs !== room.sums[1 - i]) return send(res, 409, { error: "your friend changed their Pokémon, have another look" });
      room.confirmed[i] = room.sums[1 - i];
      if (room.confirmed[0] === room.sums[1] && room.confirmed[1] === room.sums[0]) {
        room.state = "done";
        room.doneAt = now();
        stats.count("trade.done");
      }
      return send(res, 200, view(room, i));
    }
    if (action === "got" && req.method === "POST") {
      if (room.state !== "done") return send(res, 409, { error: "this trade hasn't happened" });
      room.got[i] = true;
      if (room.got[0] && room.got[1]) rooms.delete(m[1]);
      return send(res, 200, { ok: true });
    }
    return send(res, 405, { error: "nope" });
  }

  const relay = makeRelay({ now, send, readBody, tooMany, ipOf, stats });

  async function handle(req, res) {
    if (req.method === "OPTIONS") {
      return send(res, 204, undefined, {
        "access-control-allow-methods": "GET, PUT, POST, DELETE, OPTIONS",
        "access-control-allow-headers": "authorization, content-type, if-match, if-none-match, x-arca-receipt",
        "access-control-max-age": "86400",
      });
    }
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/v1/ping") return send(res, 200, { app: "eff1gy-arca", v: 5, trades: typeof checkEntry === "function", receipts: true, link: true, samle: true });
    if (tooMany(hits, ipOf(req), LIMITS.perMinute, 60_000)) return send(res, 429, { error: "slow down" });
    if (url.pathname === "/v1/trades" || url.pathname.startsWith("/v1/trades/")) return trades(req, res, url);
    if (url.pathname === "/v1/link" || url.pathname.startsWith("/v1/link/")) return relay.handle(req, res, url);
    if (url.pathname.startsWith("/v1/samle/")) return friends(req, res, url);

    const who = accountOf(req);
    if (!who) return send(res, 401, { error: "no account" });
    const dir = dirOf(who.id);

    if (url.pathname === "/v1/blobs" && req.method === "GET") {
      const meta = await metaOf(who.id);
      return send(res, 200, { blobs: Object.entries(meta?.blobs ?? {}).map(([name, b]) => ({ name, ...b })) });
    }

    if (url.pathname === "/v1/account" && req.method === "DELETE") {
      if (await metaOf(who.id)) stats.count("arca.deleted");
      await locked(who.id, () => rm(dir, { recursive: true, force: true }));
      return send(res, 200, { ok: true });
    }

    const r = /^\/v1\/receipts\/([^/]+)$/.exec(url.pathname);
    if (r && req.method === "GET") {
      if (!RECEIPT.test(r[1])) return send(res, 400, { error: "bad receipt" });
      // behind the same lock as uploads, so an upload that already got here is answered for
      return locked(who.id, async () => {
        const meta = await metaOf(who.id);
        return send(res, 200, { landed: !!meta?.receipts?.some((x) => x.id === r[1]) });
      });
    }

    const m = /^\/v1\/blobs\/([^/]+)$/.exec(url.pathname);
    if (!m || !NAME.test(m[1])) return send(res, 404, { error: "not found" });
    const name = m[1];
    const file = join(dir, `${name}.bin`);

    if (req.method === "GET") {
      const meta = await metaOf(who.id);
      const b = meta?.blobs?.[name];
      if (!b) return send(res, 404, { error: "not found" });
      stats.count("arca.downloads");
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
      const receipt = req.headers["x-arca-receipt"];
      if (receipt !== undefined && !RECEIPT.test(receipt)) return send(res, 400, { error: "bad receipt" });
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
          if (disk.bavail * disk.bsize < freeDisk) return send(res, 507, { error: "the server is full right now" });
          if (tooMany(births, ipOf(req), LIMITS.newPerHour, 3_600_000)) return send(res, 429, { error: "too many new accounts from here, try later" });
        }
        await mkdir(dir, { recursive: true });
        const etag = etagOf(clean);
        await writeAtomic(file, lock(who.token, clean));
        meta.blobs[name] = { etag, size: clean.length, count: checked.count, at: new Date(now()).toISOString() };
        if (receipt) meta.receipts = [...(meta.receipts ?? []).filter((x) => x.id !== receipt), { id: receipt, at: new Date(now()).toISOString() }].slice(-RECEIPTS_KEPT);
        await writeAtomic(join(dir, "meta.json"), JSON.stringify(meta));
        stats.count("arca.uploads");
        if (isNew) stats.count("arca.new");
        return send(res, 200, { etag, count: checked.count });
      });
    }

    return send(res, 405, { error: "nope" });
  }

  const friends = makeFriends({ root, now, locked, tooMany, ipOf, send, readBody, writeAtomic, freeDisk, stats });

  return createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) send(res, e?.status ?? 500, { error: e?.status === 413 ? "too big" : "server error" });
      else res.destroy();
    });
  });
}
