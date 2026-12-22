import { createHash, timingSafeEqual } from "node:crypto";

// remote eff1gy link. a console running link opens a room and keeps asking for work, a phone with eff1gy in the browser
// drops requests in and picks up the answers. everything in between is sealed with a key only those two have (it comes
// from the code the console shows), so this only ever passes along bytes it can't read or change. nothing but daily totals is
// kept on disk and a room is gone a few minutes after the console stops asking

const MB = 1024 * 1024;
export const LINK = {
  message: 4 * MB,
  queue: 4,
  rooms: 2000,
  opensPerHour: 30,
  wait: 20_000,
  idle: 5 * 60_000,
  life: 12 * 3_600_000,
  bytesPerHour: 300 * MB,
  memory: 256 * MB,
  online: 45_000,
  answerKept: 2 * 60_000,
  missesPerHour: 20,
};
const ROOM = /^[0-9a-f]{32}$/;
const HASH = /^[0-9a-f]{64}$/;
const KINDS = new Set(["3DS", "Switch"]);

const sha = (s) => createHash("sha256").update(s).digest("hex");
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function makeRelay({ now, send, readBody, tooMany, ipOf, stats }) {
  const rooms = new Map();
  const opens = new Map();
  // codes are short enough to type, so wrong ones are counted. a handful an hour is plenty for typos
  const misses = new Map();
  const overMisses = (req) => (misses.get(ipOf(req)) ?? []).filter((t) => now() - t < 3_600_000).length >= LINK.missesPerHour;
  const missed = (req, status, error) => {
    tooMany(misses, ipOf(req), Infinity, 3_600_000);
    return [status, { error }];
  };
  let held = 0;
  let ids = 0;

  const octets = (res, status, body, id) => send(res, status, body, { "content-type": "application/octet-stream", ...(id ? { "x-link-id": id } : {}) });

  const drop = (code) => {
    const r = rooms.get(code);
    if (!r) return;
    rooms.delete(code);
    if (r.consoleWait) {
      clearTimeout(r.consoleWait.timer);
      send(r.consoleWait.res, 410, { error: "this link session is over" });
    }
    for (const w of r.answerWaits.values()) {
      clearTimeout(w.timer);
      send(w.res, 410, { error: "this link session is over" });
    }
    for (const a of r.asks) held -= a.body.length;
    for (const a of r.answers.values()) held -= a.body.length;
  };

  const sweep = () => {
    const t = now();
    for (const [code, r] of rooms) {
      if (t - r.lastConsole > LINK.idle || t - r.born > LINK.life) drop(code);
      else
        for (const [id, a] of r.answers)
          if (t - a.at > LINK.answerKept) {
            held -= a.body.length;
            r.answers.delete(id);
          }
    }
  };

  // the hourly allowance per room and the overall memory cap, so it stays a way to move saves and nothing bigger
  const charge = (r, n) => {
    const t = now();
    if (t - r.hourStart > 3_600_000) {
      r.hourStart = t;
      r.bytes = 0;
    }
    if (r.bytes + n > LINK.bytesPerHour || held + n > LINK.memory) return false;
    r.bytes += n;
    held += n;
    return true;
  };

  const whoIs = (req, r) => {
    const m = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization ?? "");
    if (!m) return null;
    const h = sha(m[1]);
    if (same(h, r.console)) return "console";
    if (same(h, r.phone)) return "phone";
    return null;
  };

  const deliverAsk = (r) => {
    if (!r.consoleWait || !r.asks.length) return;
    const a = r.asks.shift();
    held -= a.body.length;
    r.inflight.add(a.id);
    clearTimeout(r.consoleWait.timer);
    const { res } = r.consoleWait;
    r.consoleWait = null;
    octets(res, 200, a.body, a.id);
  };

  const deliverAnswer = (r, id) => {
    const w = r.answerWaits.get(id);
    const a = r.answers.get(id);
    if (!w || !a) return;
    clearTimeout(w.timer);
    r.answerWaits.delete(id);
    r.answers.delete(id);
    held -= a.body.length;
    octets(w.res, 200, a.body, id);
  };

  async function handle(req, res, url) {
    sweep();
    if (url.pathname === "/v1/link" && req.method === "POST") {
      if (tooMany(opens, ipOf(req), LINK.opensPerHour, 3_600_000)) return send(res, 429, { error: "too many link sessions from here, try later" });
      let body;
      try {
        body = JSON.parse((await readBody(req, 1024)).toString("utf8"));
      } catch {
        return send(res, 400, { error: "bad request" });
      }
      if (!ROOM.test(body?.room) || !HASH.test(body?.console) || !HASH.test(body?.phone) || body.console === body.phone || !KINDS.has(body?.kind)) return send(res, 400, { error: "bad request" });
      const old = rooms.get(body.room);
      if (old) {
        if (!same(old.console, body.console)) return send(res, 409, { error: "that room is taken" });
        old.lastConsole = now();
        return send(res, 200, { ok: true });
      }
      if (rooms.size >= LINK.rooms) return send(res, 503, { error: "the link relay is busy, try again in a bit" });
      const t = now();
      rooms.set(body.room, {
        console: body.console,
        phone: body.phone,
        kind: body.kind,
        born: t,
        lastConsole: t,
        hourStart: t,
        bytes: 0,
        asks: [],
        inflight: new Set(),
        answers: new Map(),
        answerWaits: new Map(),
        consoleWait: null,
      });
      stats.count(body.kind === "3DS" ? "link.3ds" : "link.switch");
      return send(res, 200, { ok: true });
    }

    if (overMisses(req)) return send(res, 429, { error: "too many wrong codes from here, try again in an hour" });
    const m = /^\/v1\/link\/([^/]+)(?:\/(next|ask|answer)(?:\/([0-9]+))?)?$/.exec(url.pathname);
    if (!m || !ROOM.test(m[1])) return send(res, ...missed(req, 404, "no link session there"));
    const r = rooms.get(m[1]);
    if (!r) return send(res, ...missed(req, 404, "no link session there, open Eff1gy Link again"));
    const who = whoIs(req, r);
    if (!who) return send(res, ...missed(req, 401, "not part of this link session"));
    if (who === "phone" && !r.phoneSeen) {
      r.phoneSeen = true;
      stats.count("link.phone");
    }
    const [, code, action, id] = m;

    if (!action && req.method === "GET") return send(res, 200, { online: now() - r.lastConsole < LINK.online, kind: r.kind });
    if (!action && req.method === "DELETE") {
      if (who !== "console") return send(res, 403, { error: "only the console can end the session" });
      drop(code);
      return send(res, 200, { ok: true });
    }

    if (who === "console" && action === "next" && req.method === "GET") {
      r.lastConsole = now();
      if (r.consoleWait) {
        clearTimeout(r.consoleWait.timer);
        send(r.consoleWait.res, 204, undefined);
      }
      const timer = setTimeout(() => {
        if (r.consoleWait?.res !== res) return;
        r.consoleWait = null;
        send(res, 204, undefined);
      }, LINK.wait);
      r.consoleWait = { res, timer };
      res.on("close", () => {
        if (r.consoleWait?.res === res) {
          clearTimeout(timer);
          r.consoleWait = null;
        }
      });
      return deliverAsk(r);
    }

    if (who === "console" && action === "answer" && id && req.method === "POST") {
      r.lastConsole = now();
      if (!r.inflight.has(id)) return send(res, 404, { error: "nobody asked that" });
      if (Number(req.headers["content-length"] ?? 0) > LINK.message) return send(res, 413, { error: "too big" }, { connection: "close" });
      const body = await readBody(req, LINK.message);
      if (!rooms.has(code)) return send(res, 410, { error: "this link session is over" });
      if (!charge(r, body.length)) return send(res, 429, { error: "that's more than the link relay passes along in an hour" });
      r.inflight.delete(id);
      r.answers.set(id, { body, at: now() });
      stats.count("link.kbToPhone", body.length / 1024);
      deliverAnswer(r, id);
      return send(res, 200, { ok: true });
    }

    if (who === "phone" && action === "ask" && !id && req.method === "POST") {
      if (r.asks.length + r.inflight.size >= LINK.queue) return send(res, 429, { error: "the console is still busy with the last few requests" });
      if (Number(req.headers["content-length"] ?? 0) > LINK.message) return send(res, 413, { error: "too big" }, { connection: "close" });
      const body = await readBody(req, LINK.message);
      if (!rooms.has(code)) return send(res, 410, { error: "this link session is over" });
      if (!body.length) return send(res, 400, { error: "empty request" });
      if (!charge(r, body.length)) return send(res, 429, { error: "that's more than the link relay passes along in an hour" });
      const ask = { id: String(++ids), body };
      r.asks.push(ask);
      stats.count("link.asks");
      stats.count("link.kbToConsole", body.length / 1024);
      deliverAsk(r);
      return send(res, 200, { id: ask.id });
    }

    if (who === "phone" && action === "answer" && id && req.method === "GET") {
      if (r.answers.has(id)) {
        r.answerWaits.set(id, { res, timer: null });
        return deliverAnswer(r, id);
      }
      if (!r.inflight.has(id) && !r.asks.some((a) => a.id === id)) return send(res, 404, { error: "the console never answered that" });
      const old = r.answerWaits.get(id);
      if (old) {
        clearTimeout(old.timer);
        send(old.res, 204, undefined);
      }
      const timer = setTimeout(() => {
        if (r.answerWaits.get(id)?.res !== res) return;
        r.answerWaits.delete(id);
        send(res, 204, undefined);
      }, LINK.wait);
      r.answerWaits.set(id, { res, timer });
      res.on("close", () => {
        if (r.answerWaits.get(id)?.res === res) {
          clearTimeout(timer);
          r.answerWaits.delete(id);
        }
      });
      return;
    }

    return send(res, 405, { error: "nope" });
  }

  return { handle, sweep, rooms: () => rooms.size, held: () => held };
}
