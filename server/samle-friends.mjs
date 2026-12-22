import { createHash, randomInt } from "node:crypto";
import { mkdir, readFile, rm, statfs, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { badName } from "./samle-words.mjs";

export const FRIENDS = {
  dexBytes: 257 + 129,
  pics: 200,
  statuses: 16,
  games: 8,
  friends: 300,
  waiting: 100,
  asking: 50,
  asksPerDay: 40,
  newPerHour: 10,
};
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;
const GAME = /^(\d{1,2}|red|blue|yellow|gold|silver|c2)$/;

const json = (buf) => {
  try {
    const v = JSON.parse(buf.toString("utf8") || "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    throw Object.assign(new Error("bad json"), { status: 400 });
  }
};

const idOf = (req) => {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "");
  return m ? createHash("sha256").update(Buffer.from(m[1], "base64url")).update("samle").digest("hex") : null;
};

export function cleanName(raw) {
  if (typeof raw !== "string") return null;
  const name = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  if ([...name].length < 2 || [...name].length > 16) return null;
  if (!/^[\p{L}\p{N} ._'-]+$/u.test(name)) return null;
  if (/\d{5}|https?|www|\.(com|net|org|gg|io|tv|xyz)\b/i.test(name) || badName(name)) return null;
  return name;
}

// everything someone else gets to see, checked down to the last byte
export function cleanProfile(body) {
  const p = body && typeof body === "object" ? body : {};
  const name = cleanName(p.name);
  if (!name) return { error: "name" };
  if (!Number.isInteger(p.pic) || p.pic < 0 || p.pic >= FRIENDS.pics) return { error: "picture" };
  const status = Array.isArray(p.status) ? [...new Set(p.status)] : [];
  if (status.length > 3 || !status.every((s) => Number.isInteger(s) && s >= 0 && s < FRIENDS.statuses)) return { error: "status" };
  const games = Array.isArray(p.games) ? [...new Set(p.games)] : [];
  if (games.length > FRIENDS.games || !games.every((g) => typeof g === "string" && GAME.test(g))) return { error: "games" };
  let dex = null;
  if (p.dex !== undefined) {
    if (typeof p.dex !== "string" || !/^[A-Za-z0-9_-]+$/.test(p.dex)) return { error: "dex" };
    const bytes = Buffer.from(p.dex, "base64url");
    if (bytes.length !== FRIENDS.dexBytes) return { error: "dex" };
    dex = bytes.toString("base64url");
  }
  return { name, pic: p.pic, status, games, ...(dex ? { dex } : {}) };
}

export function makeFriends({ root, now, locked, tooMany, ipOf, send, readBody, writeAtomic, freeDisk, stats }) {
  const home = join(root, "samle");
  const births = new Map(), asks = new Map();
  const fileOf = (id) => join(home, "p", id.slice(0, 2), `${id}.json`);
  const codeFile = (code) => join(home, "c", `${code}.txt`);
  const load = async (id) => {
    try {
      return JSON.parse(await readFile(fileOf(id), "utf8"));
    } catch {
      return null;
    }
  };
  const save = async (id, p) => {
    await mkdir(join(home, "p", id.slice(0, 2)), { recursive: true });
    await writeAtomic(fileOf(id), JSON.stringify(p));
  };
  const whoHas = async (code) => {
    if (!CODE_RE.test(code)) return null;
    try {
      const id = (await readFile(codeFile(code), "utf8")).trim();
      return /^[0-9a-f]{64}$/.test(id) ? id : null;
    } catch {
      return null;
    }
  };
  // two profiles change together, so both get locked, always in the same order or they'd wait on each other forever
  const both = (a, b, fn) => {
    const [x, y] = [a, b].sort();
    return locked(x, () => locked(y, fn));
  };
  const card = (p) => ({ code: p.code, name: p.name, pic: p.pic });
  const full = (p) => ({ ...card(p), status: p.status, games: p.games, dex: p.dex ?? null, at: p.at });
  const without = (list, code) => (list ?? []).filter((c) => c !== code);

  async function view(id) {
    const me = await load(id);
    if (!me) return null;
    const look = async (codes) => (await Promise.all((codes ?? []).map(async (c) => {
      const other = await whoHas(c);
      return other ? load(other) : null;
    }))).filter(Boolean);
    return {
      me: full(me),
      friends: (await look(me.friends)).filter((p) => p.friends?.includes(me.code)).map(full),
      waiting: (await look(me.waiting)).map(card),
      asking: me.asking ?? [],
      blocked: me.blocked ?? [],
    };
  }

  async function make(id, req, clean) {
    const disk = await statfs(root);
    if (disk.bavail * disk.bsize < freeDisk) return { status: 507, error: "the server is full right now" };
    if (tooMany(births, ipOf(req), FRIENDS.newPerHour, 3_600_000)) return { status: 429, error: "too many new profiles from here, try later" };
    await mkdir(join(home, "c"), { recursive: true });
    for (let i = 0; i < 20; i++) {
      const code = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
      try {
        await writeFile(codeFile(code), id, { flag: "wx" });
      } catch {
        continue;
      }
      const p = { code, ...clean, friends: [], waiting: [], asking: [], blocked: [], at: new Date(now()).toISOString() };
      await save(id, p);
      stats.count("samle.new");
      return { profile: p };
    }
    return { status: 503, error: "try again" };
  }

  return async function handle(req, res, url) {
    const id = idOf(req);
    if (!id) return send(res, 401, { error: "no profile key" });
    const path = url.pathname.slice("/v1/samle".length);

    if (path === "/me" && req.method === "GET") {
      const v = await view(id);
      return v ? send(res, 200, v) : send(res, 404, { error: "no profile yet" });
    }

    if (path === "/me" && req.method === "PUT") {
      const clean = cleanProfile(json(await readBody(req, 4096)));
      if (clean.error) return send(res, 400, { error: clean.error === "name" ? "Pick another name" : `bad ${clean.error}` });
      return locked(id, async () => {
        const p = await load(id);
        if (!p) {
          const made = await make(id, req, clean);
          if (made.error) return send(res, made.status, { error: made.error });
        } else await save(id, { ...p, ...clean, at: new Date(now()).toISOString() });
        return send(res, 200, await view(id));
      });
    }

    if (path === "/me" && req.method === "DELETE") {
      const me = await load(id);
      if (!me) return send(res, 200, { ok: true });
      // nobody keeps a trace of them, their code is never handed out again
      for (const code of new Set([...(me.friends ?? []), ...(me.waiting ?? []), ...(me.asking ?? [])])) {
        const other = await whoHas(code);
        if (other && other !== id) await both(id, other, async () => {
          const o = await load(other);
          if (o) await save(other, { ...o, friends: without(o.friends, me.code), waiting: without(o.waiting, me.code), asking: without(o.asking, me.code) });
        });
      }
      await locked(id, async () => {
        await rm(fileOf(id), { force: true });
        await writeAtomic(codeFile(me.code), "gone");
      });
      stats.count("samle.deleted");
      return send(res, 200, { ok: true });
    }

    const act = /^\/(ask|answer|drop|block)$/.exec(path);
    if (!act || req.method !== "POST") return send(res, 404, { error: "not found" });
    const body = json(await readBody(req, 512));
    const code = typeof body.code === "string" ? body.code.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1") : "";
    if (!CODE_RE.test(code)) return send(res, 400, { error: "That code doesn't look right" });
    if (act[1] === "ask" && tooMany(asks, id, FRIENDS.asksPerDay, 86_400_000)) return send(res, 429, { error: "That's a lot of requests for one day, try tomorrow" });
    const mine = await load(id);
    if (!mine) return send(res, 404, { error: "no profile yet" });
    if (code === mine.code) return send(res, 400, { error: "That's your own code" });
    const other = await whoHas(code);
    if (!other) return send(res, act[1] === "ask" ? 404 : 200, act[1] === "ask" ? { error: "Nobody has that code" } : await view(id));

    await both(id, other, async () => {
      const me = await load(id), them = await load(other);
      if (!me || !them) return;
      const put = (p, k, list) => (p[k] = list);
      if (act[1] === "ask") {
        // someone who blocked you never finds out you asked, and you never find out you're blocked
        if (me.friends?.includes(them.code)) return;
        if (them.blocked?.includes(me.code)) {
          put(me, "asking", [...without(me.asking, them.code), them.code].slice(-FRIENDS.asking));
          return save(id, me);
        }
        if (me.waiting?.includes(them.code)) {
          put(me, "friends", [...without(me.friends, them.code), them.code].slice(-FRIENDS.friends));
          put(them, "friends", [...without(them.friends, me.code), me.code].slice(-FRIENDS.friends));
          put(me, "waiting", without(me.waiting, them.code));
          put(them, "asking", without(them.asking, me.code));
          stats.count("samle.friends");
        } else {
          if ((me.asking ?? []).length >= FRIENDS.asking || (them.waiting ?? []).length >= FRIENDS.waiting || (me.friends ?? []).length >= FRIENDS.friends) return;
          put(me, "asking", [...without(me.asking, them.code), them.code]);
          put(them, "waiting", [...without(them.waiting, me.code), me.code]);
          put(me, "blocked", without(me.blocked, them.code));
          stats.count("samle.asks");
        }
      } else if (act[1] === "answer") {
        if (!me.waiting?.includes(them.code)) return;
        put(me, "waiting", without(me.waiting, them.code));
        put(them, "asking", without(them.asking, me.code));
        if (body.yes === true && (me.friends ?? []).length < FRIENDS.friends) {
          put(me, "friends", [...without(me.friends, them.code), them.code]);
          put(them, "friends", [...without(them.friends, me.code), me.code]);
          stats.count("samle.friends");
        }
      } else {
        for (const [p, q] of [[me, them], [them, me]]) for (const k of ["friends", "waiting", "asking"]) put(p, k, without(p[k], q.code));
        if (act[1] === "block") put(me, "blocked", [...without(me.blocked, them.code), them.code].slice(-500));
      }
      await save(id, me);
      await save(other, them);
    });
    return send(res, 200, await view(id));
  };
}
