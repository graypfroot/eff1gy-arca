import { useCallback, useEffect, useRef, useState } from "react";
import { openSave, PARTY, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { Icon } from "../eff1gy/src/components/Icon";
import { Sprite } from "../eff1gy/src/components/Sprite";
import { formName } from "../eff1gy/src/components/Storage";
import { asEntry, count, deposit, free, move, newBank, PER_BOX, readBank, rebuild, reconcile, rehome, release, settle, unplace, withdraw, writeBank, type Bank, type Entry, type Spot } from "./bank";
import { CloudPanel, SaveYourNumber } from "./CloudPanel";
import { OpenDialog } from "./OpenDialog";
import { BoxPicker, EntryCard, hits, matches } from "./BankTools";
import type { LinkTarget } from "../eff1gy/src/components/ConsoleSaves";
import { cloud, Conflict, keysFor, newNumber, type Keys } from "./cloud";
import { host, type CloudLink, type Flag, type Opened } from "./host";
import logo from "../assets/logo.png";

type Drag = { from: "save"; loc: Loc } | { from: "bank"; at: Spot } | null;

const hashBytes = async (data: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>)), (b) => b.toString(16).padStart(2, "0")).join("");
const hashOf = (text: string) => hashBytes(new TextEncoder().encode(text));

const said = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

function BoxNav({ label, at, total, go, onLabel }: { label: string; at: number; total: number; go: (n: number) => void; onLabel?: () => void }) {
  return (
    <div className="boxnav">
      <button className="btn ghost icon sm" onClick={() => go((at + total - 1) % total)} aria-label="Previous box">‹</button>
      {onLabel ? <button className="boxname btn ghost sm" onClick={onLabel} title="All boxes">{label}</button> : <span className="boxname">{label}</span>}
      <button className="btn ghost icon sm" onClick={() => go((at + 1) % total)} aria-label="Next box">›</button>
    </div>
  );
}

const entryTitle = (e: Entry) => `${e.portable.name}${e.portable.defaultName ? "" : ` "${e.portable.nickname}"`} · Lv. ${e.portable.level} · from ${e.game}`;
const monTitle = (s: SaveFile, m: Mon) => (m.bad ? "Can't be read" : `${s.data.species[m.species]?.n ?? "?"}${m.isNicknamed ? ` "${m.nickname}"` : ""} · Lv. ${m.level}`);

export function App() {
  const [bank, setBankState] = useState<Bank | null>(null);
  // the one live bank, everything that waits on something reads this again afterwards instead of what it started with
  const bankRef = useRef<Bank | null>(null);
  const setBank = useCallback((b: Bank | null) => {
    bankRef.current = b;
    setBankState(b);
  }, []);
  const [save, setSave] = useState<SaveFile | null>(null);
  const [file, setFile] = useState<Opened | null>(null);
  const [saveBox, setSaveBox] = useState(0);
  const [bankBox, setBankBox] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [, setRev] = useState(0);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [showBoxes, setShowBoxes] = useState(false);
  const [picked, setPicked] = useState<Spot | null>(null);
  const [party, setParty] = useState(false);
  const [flags, setFlags] = useState<Map<string, Flag["issues"]>>(new Map());
  const [events, setEvents] = useState<Map<string, string>>(new Map());
  const checked = useRef(new Map<string, string>());
  const [update, setUpdate] = useState<{ version: string; mac?: boolean } | null>(null);
  const [bankRev, setBankRev] = useState(0);
  const [link, setLink] = useState<CloudLink | null>(null);
  const [keys, setKeys] = useState<Keys | null>(null);
  const [cloudNote, setCloudNote] = useState("");
  const [cloudBusy, setCloudBusy] = useState(false);
  const [showCloud, setShowCloud] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [showOpen, setShowOpen] = useState(false);
  const drag = useRef<Drag>(null);
  const backedRev = useRef(0);
  const writing = useRef(Promise.resolve());
  // what moved between the bank and the open save since it was last written, so it can be undone if that save gets dropped
  const session = useRef({ held: new Map<string, Spot>(), placed: new Set<string>() });
  const saving = useRef(false);
  const commit = useRef<{ file?: string; hash: string } | null>(null);

  const say = useCallback((text: string, err = false) => {
    setToast({ text, err });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), err ? 5000 : 2500);
  }, []);

  // the bank file carries the moves still waiting on the open save, so a crash can be sorted out on the next start
  const stamp = (b: Bank) => {
    const { held, placed } = session.current;
    if (!held.size && !placed.size) delete b.pending;
    else b.pending = { held: [...held].map(([id, at]) => ({ id, box: at.box, slot: at.slot })), placed: [...placed], ...(commit.current ?? {}) };
  };

  const keepBank = useCallback((b: Bank) => {
    // a bank that's been swapped out never goes back on disk
    if (b !== bankRef.current) return Promise.resolve(false);
    rehome(b, new Set(session.current.held.keys()));
    stamp(b);
    setRev((r) => r + 1);
    setBankRev((r) => r + 1);
    const done = writing.current.then(async () => {
      if (b !== bankRef.current) throw new Error("the bank was replaced before it could be written");
      if ((await host.saveBank(writeBank(b))) === false) throw new Error("the bank file wasn't written");
    });
    writing.current = done.then(() => undefined, (e) => say(`Arca couldn't save the bank: ${said(e)}`, true));
    return done.then(() => true, () => false);
  }, [say]);

  const busy = useCallback(() => {
    if (saving.current) say("Hang on, the save is still being written", true);
    return saving.current;
  }, [say]);

  useEffect(() => {
    void host.loadBank().then(async (text) => {
      let b: Bank;
      try {
        b = text ? readBank(text) : newBank();
      } catch (e) {
        say(said(e), true);
        b = newBank();
      }
      const p = b.pending;
      const how = p ? reconcile(b, p.hash && p.file ? await host.saveWritten(p.file, p.hash) : null) : "none";
      setBank(b);
      if (how !== "none") void keepBank(b);
      if (how === "undone") say("Arca closed before a save was written, so the Pokémon that were moving went back where they were", true);
      if (how === "unsure") say("Arca couldn't tell if a save finished writing last time, so it kept every Pokémon involved. Some may be in both places.", true);
      if (b.held?.length) say(`${b.held.length} Pokémon are waiting for room in Arca. Free up some spots and they'll come back.`, true);
    });
  }, [say, setBank, keepBank]);

  useEffect(() => host.onUpdate(setUpdate), []);
  useEffect(() => host.setDirty(dirty), [dirty]);

  // legality runs in the background on anything new or changed
  useEffect(() => {
    if (!bank || !host.checks) return;
    const t = setTimeout(async () => {
      const all = [...bank.boxes.flatMap((b) => b.slots), ...(bank.held ?? [])].filter((e): e is Entry => !!e);
      const todo = all.filter((e) => checked.current.get(e.id) !== e.data);
      if (!todo.length) return;
      const res = await host.checkBank(todo.map((e) => ({ id: e.id, ext: e.ext, data: e.data, game: e.game }))).catch(() => [] as Flag[]);
      for (const e of todo) checked.current.set(e.id, e.data);
      setFlags((prev) => {
        const next = new Map(prev);
        for (const r of res) next.set(r.id, r.issues);
        return next;
      });
      setEvents((prev) => {
        const next = new Map(prev);
        for (const r of res) r.event ? next.set(r.id, r.event) : next.delete(r.id);
        return next;
      });
    }, 1200);
    return () => clearTimeout(t);
  }, [bank, bankRev]);

  useEffect(() => {
    void host.getCloud().then(setLink);
  }, []);

  useEffect(() => {
    if (!link) return setKeys(null);
    let live = true;
    void keysFor(link.number).then((k) => live && setKeys(k));
    return () => {
      live = false;
    };
  }, [link?.number]);

  const linkTo = useCallback(async (next: CloudLink | null) => {
    setLink(next);
    await host.setCloud(next);
  }, []);

  const backup = useCallback(async (overwrite?: string | null) => {
    const bank = bankRef.current;
    if (!bank || !link || !keys) return;
    // the cloud only gets what's settled, anything waiting on an unwritten save stays on this pc until that save is written
    const view = JSON.parse(writeBank(bank)) as Bank;
    delete view.pending;
    unplace(view, session.current.placed);
    release(view, session.current.held);
    const text = writeBank(view);
    const data = new TextEncoder().encode(text);
    if (data.length > 15 * 1024 * 1024) return setCloudNote("The bank is too big to back up right now");
    setCloudBusy(true);
    try {
      const etag = await cloud(keys).put("bank", data, overwrite === undefined ? link.etag : overwrite);
      await linkTo({ number: link.number, etag, synced: await hashOf(text) });
      setConflict(null);
      setCloudNote(`Backed up at ${new Date().toLocaleTimeString()}`);
    } catch (e) {
      if (e instanceof Conflict) setConflict(e.etag ?? "");
      setCloudNote(said(e));
    } finally {
      setCloudBusy(false);
    }
  }, [link, keys, linkTo]);

  useEffect(() => {
    if (!link || !keys || conflict !== null || bankRev <= backedRev.current) return;
    const t = setTimeout(() => {
      backedRev.current = bankRev;
      void backup();
    }, 8000);
    return () => clearTimeout(t);
  }, [bankRev, link, keys, conflict, backup]);

  const pending = () => saving.current || session.current.held.size > 0 || session.current.placed.size > 0;

  // expect is the bank this decided to replace, if anything moved since then it stays put.
  // the new one goes on disk before anything can touch it, and the sync marker only moves once it's there
  const takeCloud = useCallback(async (number: string, k: Keys, expect: string) => {
    const moved = "Something moved while the newer bank was downloading, so this one was kept";
    const still = () => !pending() && !!bankRef.current && writeBank(bankRef.current) === expect;
    const got = await cloud(k).get("bank");
    if (!got) return false;
    const next = readBank(new TextDecoder().decode(got.data));
    delete next.pending;
    const text = writeBank(next);
    const synced = await hashOf(text);
    if (!still()) throw new Error(moved);
    const done = writing.current.then(async () => {
      if ((await host.saveBank(text)) === false) throw new Error("the bank file wasn't written");
    });
    writing.current = done.then(() => undefined, () => undefined);
    await done;
    if (!still()) {
      if (bankRef.current) void keepBank(bankRef.current);
      throw new Error(moved);
    }
    setBank(next);
    await linkTo({ number, etag: got.etag, synced });
    setConflict(null);
    setCloudNote(`Got ${count(next)} Pokémon from the cloud`);
    return true;
  }, [linkTo, keepBank, setBank]);

  // another pc may have backed up since, pull it in if this one hasn't changed since the last sync
  const lastCheck = useRef(0);
  const syncCheck = useCallback(async () => {
    if (!bankRef.current || !link || !keys || cloudBusy || conflict !== null || Date.now() - lastCheck.current < 60_000) return;
    lastCheck.current = Date.now();
    const there = (await cloud(keys).list().catch(() => [])).find((b) => b.name === "bank");
    if (!there || there.etag === link.etag) return;
    // never swap the bank out from under a save that still has moves waiting to be written
    if (pending() || !bankRef.current) return;
    const mine = writeBank(bankRef.current);
    if (link.synced && (await hashOf(mine)) === link.synced) {
      try {
        if (await takeCloud(link.number, keys, mine)) say("Picked up the newer bank from your other PC");
        else setCloudNote("The cloud bank wasn't there anymore, so nothing changed");
      } catch (e) {
        setCloudNote(said(e));
      }
    } else setConflict(there.etag);
  }, [link, keys, cloudBusy, conflict, takeCloud, say]);

  const useCloud = useCallback(async () => {
    if (!link || !keys || !bankRef.current) return;
    if (pending()) return say("Save or close the open save first", true);
    const mine = writeBank(bankRef.current);
    setCloudBusy(true);
    try {
      if (!(await takeCloud(link.number, keys, mine))) say("The cloud bank wasn't there anymore, so nothing changed", true);
    } catch (e) {
      say(said(e), true);
    } finally {
      setCloudBusy(false);
    }
  }, [link, keys, takeCloud, say]);

  useEffect(() => {
    void syncCheck();
    const onFocus = () => void syncCheck();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [syncCheck]);

  const pulling = useRef(false);
  const pullInbox = useCallback(async () => {
    if (!bankRef.current || pulling.current) return;
    pulling.current = true;
    try {
      const items = await host.takeInbox();
      const bank = bankRef.current;
      if (!items.length || !bank) return;
      const have = new Set([...bank.boxes.flatMap((b) => b.slots), ...(bank.held ?? [])].map((e) => e?.id));
      const done: string[] = [];
      let got = 0;
      for (const it of items) {
        let e = null;
        try {
          e = asEntry(JSON.parse(it.text));
        } catch {}
        if (e && !have.has(e.id)) {
          const at = free(bank);
          if (!at) break;
          bank.boxes[at.box].slots[at.slot] = e;
          have.add(e.id);
          got++;
        }
        done.push(it.name);
      }
      if (!done.length) return;
      // the inbox only lets go once the bank holding them is safely on disk
      if (!(await keepBank(bank))) return;
      if (got) say(`${got} Pokémon arrived from Eff1gy`);
      await host.inboxDone(done);
    } finally {
      pulling.current = false;
    }
  }, [keepBank, say]);

  useEffect(() => {
    void pullInbox();
    const onFocus = () => void pullInbox();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [pullInbox]);

  const editInEff1gy = useCallback(async () => {
    if (!file?.path || busy()) return;
    if (dirty) return say("Save first, then open it in Eff1gy", true);
    try {
      await host.openInEff1gy(file.path);
      setSave(null);
      setFile(null);
      say("Opened in Eff1gy. Open it here again when you're done there.");
    } catch (e) {
      say(said(e), true);
    }
  }, [file, dirty, say, busy]);

  const join = useCallback(async (number: string) => {
    const bank = bankRef.current;
    if (!bank) return;
    if (pending()) return setCloudNote("Save or close the open save first");
    setCloudBusy(true);
    try {
      const k = await keysFor(number);
      const there = await cloud(k).get("bank");
      if (there) {
        const theirs = count(readBank(new TextDecoder().decode(there.data)));
        if (count(bank) && !window.confirm(`The cloud has ${theirs} Pokémon. Swap the ${count(bank)} on this PC for those? (Arca keeps a backup of this PC's bank either way.)`)) return;
        if (pending() || !bankRef.current) return setCloudNote("Save or close the open save first");
        if (!(await takeCloud(number, k, writeBank(bankRef.current)))) setCloudNote("The cloud bank wasn't there anymore, so nothing changed");
      } else {
        await linkTo({ number, etag: null });
        setBankRev((r) => r + 1);
        setCloudNote("Nothing in the cloud under that number yet, backing this bank up to it");
      }
    } catch (e) {
      setCloudNote(said(e));
    } finally {
      setCloudBusy(false);
    }
  }, [takeCloud, linkTo]);

  // the open save is being dropped without writing, so everything that moved in or out of it goes back
  const rollback = useCallback(() => {
    const { held, placed } = session.current;
    const bank = bankRef.current;
    if (!bank || (!held.size && !placed.size)) return;
    unplace(bank, placed);
    release(bank, held);
    session.current = { held: new Map(), placed: new Set() };
    commit.current = null;
    keepBank(bank);
  }, [keepBank]);

  const openFrom = useCallback(async (get: () => Promise<Opened | null>) => {
    if (busy()) return;
    try {
      const got = await get();
      if (!got) return;
      const s = await openSave(got.data, got.name);
      rollback();
      setSave(s);
      setFile(got);
      setSaveBox(Math.min(s.currentBox, s.boxes.length - 1));
      setDirty(false);
      setShowOpen(false);
    } catch (e) {
      say(said(e), true);
    }
  }, [say, busy, rollback]);

  const open = useCallback(async () => {
    if (busy()) return;
    if (dirty && !window.confirm(`${file?.name} has changes that aren't saved. Open another save anyway?`)) return;
    if (host.desktop) setShowOpen(true);
    else await openFrom(() => host.openSave());
  }, [dirty, file, openFrom, busy]);

  const openLink = useCallback((t: LinkTarget) => openFrom(async () => ({ path: "", name: `${t.game} on your ${t.console}`, data: await host.linkGet(t), link: t })), [openFrom]);

  const write = useCallback(async () => {
    const bank = bankRef.current;
    if (!save || !file || !bank || saving.current) return;
    saving.current = true;
    const held = new Set(session.current.held.keys());
    const placed = new Set(session.current.placed);
    let started = false;
    try {
      // everything this save sent to the bank or took from it has to still be there, or the write would lose it
      const inBank = new Set(bank.boxes.flatMap((b) => b.slots).map((e) => e?.id));
      const waiting = new Set((bank.held ?? []).map((e) => e.id));
      if ([...placed].some((id) => !inBank.has(id) && !waiting.has(id)) || [...held].some((id) => !waiting.has(id))) {
        throw new Error("Something this save moved into or out of Arca isn't in the bank anymore, so nothing was written");
      }
      const bytes = save.export();
      commit.current = held.size || placed.size ? { ...(file.path ? { file: file.path } : {}), hash: await hashBytes(bytes) } : null;
      // the bank has to be safely on disk first, or a pokemon that left the save would only exist in memory
      if (!(await keepBank(bank))) throw new Error("Arca couldn't save its own bank, so the game wasn't saved either. Nothing is lost, try again");
      if (file.link) {
        // someone may have played and saved on the console since, don't wipe that
        const now = await host.linkGet(file.link);
        if (now.length !== file.data.length || now.some((b, i) => b !== file.data[i])) {
          throw new Error("This save changed on the console after Arca opened it. Nothing was written. Open it again to pick up the new version.");
        }
        started = true;
        await host.linkPut(file.link, bytes);
        setFile({ ...file, data: bytes });
      } else {
        started = true;
        await host.writeSave(file, bytes);
      }
      setSave(await openSave(bytes, file.name));
      setDirty(false);
      settle(bank, held);
      for (const id of held) session.current.held.delete(id);
      for (const id of placed) session.current.placed.delete(id);
      commit.current = null;
      if (await keepBank(bank)) say(host.desktop ? `Saved ${file.name}` : `Downloaded ${file.name}`);
      else say(`Saved ${file.name}, but Arca couldn't update its own bank file. It sorts itself out next time Arca starts.`, true);
    } catch (e) {
      // the game file was never touched, so a restart shouldn't wonder whether it was
      if (!started && commit.current) {
        commit.current = null;
        void keepBank(bank);
      }
      say(`Couldn't save: ${said(e)}`, true);
    } finally {
      saving.current = false;
    }
  }, [save, file, keepBank, say]);

  const drop = useCallback((target: { to: "save"; loc: Loc } | { to: "bank"; at: Spot }) => {
    const d = drag.current;
    drag.current = null;
    setOver(null);
    const bank = bankRef.current;
    if (!d || !bank || busy()) return;
    if (d.from === "bank" && target.to === "bank") {
      move(bank, d.at, target.at);
      keepBank(bank);
      return;
    }
    if (!save) return;
    if (d.from === "save" && target.to === "save") {
      save.move(d.loc, target.loc);
      setDirty(true);
      setRev((r) => r + 1);
      return;
    }
    if (d.from === "save" && target.to === "bank") {
      const m = save.get(d.loc);
      if (!m) return;
      if (!save.canClear(d.loc)) return say("Your party needs at least one Pokémon", true);
      if (bank.boxes[target.at.box].slots[target.at.slot]) return say("That spot in Arca is taken", true);
      const got = deposit(bank, save, m, target.at);
      if ("error" in got) return say(got.error, true);
      session.current.placed.add(got.id);
      save.set(d.loc, null);
      setDirty(true);
      keepBank(bank);
      return;
    }
    if (d.from === "bank" && target.to === "save") {
      const e = bank.boxes[d.at.box].slots[d.at.slot];
      if (!e) return;
      if (save.get(target.loc)) return say("Drop it on an empty spot", true);
      const got = rebuild(e, save);
      if (!got.mon) return say(got.reason ?? "That Pokémon can't go into this game", true);
      save.set(target.loc, got.mon);
      // let's go can say no even with an empty looking slot, the boxes and party share one limit
      if (!save.find(got.mon)) return say("This save has no room for another Pokémon", true);
      withdraw(bank, d.at);
      session.current.held.set(e.id, d.at);
      setDirty(true);
      keepBank(bank);
      if (got.dropped.length) say(`Left behind, this game doesn't have them: ${got.dropped.join(", ")}`);
    }
  }, [save, keepBank, say, busy]);

  const allToArca = useCallback(() => {
    const bank = bankRef.current;
    if (!save || !bank || busy()) return;
    const locs = party ? save.party.map((_, i) => ({ box: PARTY, index: i })) : save.boxes[saveBox].slots.map((_, i) => ({ box: saveBox, index: i }));
    let left = 0;
    const can = locs.filter((loc) => {
      const m = save.get(loc);
      if (m && (m.bad || !save.canClear(loc))) left++;
      return m && !m.bad && save.canClear(loc);
    });
    // the party has to keep one
    if (party && can.length && can.length >= save.party.length) {
      can.shift();
      left++;
    }
    const gone: Loc[] = [];
    let full = false;
    for (const loc of can) {
      const at = free(bank, { box: bankBox, slot: 0 }) ?? free(bank);
      if (!at) {
        full = true;
        break;
      }
      const got = deposit(bank, save, save.get(loc)!, at);
      if ("error" in got) {
        left++;
        continue;
      }
      session.current.placed.add(got.id);
      gone.push(loc);
    }
    // gen 1 and 2 boxes close up the gap when one leaves, so clear from the back
    for (const loc of gone.reverse()) save.set(loc, null);
    const moved = gone.length;
    if (!moved) return say(full ? "Arca is full" : left ? "Nothing could move" : "Nothing to move", full || !!left);
    setDirty(true);
    keepBank(bank);
    say(`Moved ${moved} into Arca${left ? `, ${left} stayed` : ""}${full ? ". Arca is full now" : ""}`, full);
  }, [save, party, saveBox, bankBox, keepBank, say, busy]);

  const allToSave = useCallback(() => {
    const bank = bankRef.current;
    if (!save || !bank || busy()) return;
    const box = bank.boxes[bankBox];
    let moved = 0;
    const why = new Set<string>();
    const lost = new Set<string>();
    for (let i = 0; i < box.slots.length; i++) {
      const e = box.slots[i];
      if (!e) continue;
      const room = party ? (save.party.length < 6 ? { box: PARTY, index: save.party.length } : null) : save.boxes[saveBox].slots.findIndex((m) => !m);
      const loc = typeof room === "number" ? (room < 0 ? null : { box: saveBox, index: room }) : room;
      if (!loc) break;
      const got = rebuild(e, save);
      if (!got.mon) {
        why.add(got.reason ?? "Can't go into this game");
        continue;
      }
      save.set(loc, got.mon);
      if (!save.find(got.mon)) {
        why.add("The save is full");
        break;
      }
      withdraw(bank, { box: bankBox, slot: i });
      session.current.held.set(e.id, { box: bankBox, slot: i });
      got.dropped.forEach((d) => lost.add(d));
      moved++;
    }
    if (moved) {
      setDirty(true);
      keepBank(bank);
    }
    const behind = lost.size ? `. Left behind, this game doesn't have them: ${[...lost].join(", ")}` : "";
    say(moved ? `Moved ${moved} into the save${why.size ? `. Some stayed: ${[...why].join(", ")}` : ""}${behind}` : why.size ? [...why].join(", ") : "No room or nothing to move", !moved);
  }, [save, party, saveBox, bankBox, keepBank, say, busy]);

  const slotProps = (key: string, start: Drag, target: Parameters<typeof drop>[0], filled: boolean) => ({
    draggable: filled,
    onDragStart: (ev: React.DragEvent) => {
      drag.current = start;
      ev.dataTransfer.effectAllowed = "move";
      ev.dataTransfer.setData("text/plain", key);
    },
    onDragEnd: () => setOver(null),
    onDragOver: (ev: React.DragEvent) => {
      if (!drag.current) return;
      ev.preventDefault();
      if (over !== key) setOver(key);
    },
    onDrop: (ev: React.DragEvent) => {
      ev.preventDefault();
      drop(target);
    },
  });

  if (!bank) return null;
  const bb = bank.boxes[bankBox];
  const sb = save?.boxes[saveBox];

  return (
    <div className="arca">
      {fresh && (
        <SaveYourNumber
          number={fresh}
          onCancel={() => setFresh(null)}
          onDone={() => {
            const n = fresh;
            setFresh(null);
            void linkTo({ number: n, etag: null }).then(() => setBankRev((r) => r + 1));
            setCloudNote("Turning on, first backup in a few seconds");
          }}
        />
      )}
      {showOpen && (
        <OpenDialog
          onFile={() => void openFrom(() => host.openSave())}
          onLink={(t) => void openLink(t)}
          onEmu={(p) => void openFrom(() => host.readFound(p))}
          onClose={() => setShowOpen(false)}
        />
      )}
      {showCloud && !fresh && (
        <CloudPanel
          number={link?.number ?? null}
          status={cloudNote || (link?.etag ? "Backed up" : "Not backed up yet")}
          busy={cloudBusy}
          onStart={() => setFresh(newNumber())}
          onJoin={(n) => void join(n)}
          onBackup={() => void backup()}
          onLeave={() => {
            if (window.confirm("This only takes the number off this PC. Your cloud backup stays. Make sure you have the number saved, you'll need it to get back in.")) void linkTo(null);
          }}
          onForget={() => {
            if (!keys || !window.confirm("Delete your cloud backup for good? The bank on this PC stays.")) return;
            setCloudBusy(true);
            void cloud(keys).forget().then(() => linkTo(null)).then(() => setCloudNote("Cloud backup deleted")).catch((e) => setCloudNote(said(e))).finally(() => setCloudBusy(false));
          }}
          onClose={() => setShowCloud(false)}
        />
      )}
      {conflict !== null && link && keys && (
        <div className="arca-update warn">
          <span>Your cloud backup changed on another computer.</span>
          <button className="btn sm" disabled={cloudBusy} onClick={() => void useCloud()}>Use the cloud one</button>
          <button className="btn sm ghost" disabled={cloudBusy} onClick={() => void backup(conflict || null)}>Keep this PC's</button>
        </div>
      )}

      <header className="arca-top">
        <img className="arca-logo" src={logo} alt="" />
        <b>Arca</b>
        <span className="count">{count(bank)} Pokémon</span>
        <span className="grow" />
        <button className={"btn cloud-btn" + (link ? (conflict !== null ? " warn" : " on") : "")} onClick={() => setShowCloud(true)}>Cloud</button>
        <button className="btn" onClick={() => void open()}>Open Save…</button>
        <button className="btn primary" disabled={!dirty} onClick={() => void write()}>Save</button>
      </header>

      {update && (
        <div className="arca-update">
          <span>Arca {update.version} is out.</span>
          {update.mac ? (
            <a href="https://github.com/graypfroot/eff1gy-arca/releases/latest" target="_blank" rel="noreferrer">Get it</a>
          ) : (
            <button className="btn sm primary" disabled={dirty} title={dirty ? "Save first" : undefined} onClick={() => void host.installUpdate()}>Restart</button>
          )}
        </div>
      )}

      <main className="arca-main">
        <section className="arca-panel">
          <div className="panel-head">
            <div className="who">
              <b>{file ? file.name : "No save open"}</b>
              {save && <span>{save.game}{dirty ? " · unsaved" : ""}</span>}
            </div>
            {save && sb && (
              <div className="head-tools">
                <button className={"btn sm" + (party ? " on" : "")} onClick={() => setParty((p) => !p)}>Party</button>
                {!party && <BoxNav label={sb.name || `Box ${saveBox + 1}`} at={saveBox} total={save.boxes.length} go={setSaveBox} />}
                <button className="btn sm" onClick={allToArca} title="Move everything shown here into Arca">All to Arca</button>
                {host.checks && file?.path && !file.link && <button className="btn sm ghost" onClick={() => void editInEff1gy()}>Edit in Eff1gy</button>}
              </div>
            )}
          </div>
          {save && sb ? (
            <div className="grid" style={{ "--cols": party ? 3 : sb.slots.length > 20 ? 6 : 4 } as React.CSSProperties}>
              {(party ? Array.from({ length: 6 }, (_, i) => save.party[i] ?? null) : sb.slots).map((m, i) => {
                const loc = party ? { box: PARTY, index: i } : { box: saveBox, index: i };
                const key = party ? `p:${i}` : `s${saveBox}:${i}`;
                return (
                  <button key={i} title={m ? monTitle(save, m) : undefined} className={"slot" + (m ? " filled" : "") + (over === key ? " drop" : "")} {...slotProps(key, { from: "save", loc }, { to: "save", loc }, !!m)}>
                    {m && <Sprite species={m.species} form={formName(save, m)} shiny={!m.bad && save.isShiny(m)} egg={m.isEgg} bad={m.bad} />}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="empty-panel">
              <button className="btn lg" onClick={() => void open()}><Icon name="folder" size={16} /> Open a save</button>
            </div>
          )}
        </section>

        <section className="arca-panel bank">
          <div className="panel-head">
            <div className="who">
              <b>Arca</b>
              <span>{bb.slots.filter(Boolean).length} in this box</span>
            </div>
            <div className="head-tools">
              <BoxNav label={bb.name} at={bankBox} total={bank.boxes.length} go={setBankBox} onLabel={() => setShowBoxes(true)} />
              <button className="btn sm" disabled={!save} onClick={allToSave} title="Move everything in this Arca box into the save">All to the save</button>
            </div>
          </div>
          <div className="bank-search">
            <input className="field" placeholder="Search Arca: name, move, trainer, game, shiny…" value={query} spellCheck={false} onChange={(e) => setQuery(e.target.value)} />
            {query.trim() && (
              <div className="bank-hits">
                {hits(bank, query).length ? hits(bank, query).slice(0, 24).map(([b, n]) => (
                  <button key={b} className={"btn sm" + (b === bankBox ? " on" : "")} onClick={() => setBankBox(b)}>Box {b + 1} · {n}</button>
                )) : <span className="muted">Nothing matches</span>}
              </div>
            )}
          </div>
          <div className="grid" style={{ "--cols": 6 } as React.CSSProperties}>
            {Array.from({ length: PER_BOX }, (_, i) => {
              const e = bb.slots[i];
              const at = { box: bankBox, slot: i };
              const key = `b${bankBox}:${i}`;
              return (
                <button key={i} title={e ? entryTitle(e) : undefined} onClick={() => e && setPicked(at)}
                  className={"slot" + (e ? " filled" : "") + (over === key ? " drop" : "") + (e && query.trim() && !matches(e, query) ? " dim" : "") + (picked?.box === bankBox && picked.slot === i ? " sel" : "")}
                  {...slotProps(key, { from: "bank", at }, { to: "bank", at }, !!e)}>
                  {e && <Sprite species={e.portable.species} form={e.portable.formLabel} shiny={e.portable.shiny} egg={e.egg} />}
                  {e && flags.get(e.id)?.length ? <span className={"flag" + (flags.get(e.id)!.some((x) => x.severe) ? " bad" : "")} /> : null}
                </button>
              );
            })}
          </div>
          {picked && bank.boxes[picked.box]?.slots[picked.slot] && <EntryCard entry={bank.boxes[picked.box].slots[picked.slot]!} issues={flags.get(bank.boxes[picked.box].slots[picked.slot]!.id)} event={events.get(bank.boxes[picked.box].slots[picked.slot]!.id)} onClose={() => setPicked(null)} />}
        </section>
      </main>
      {showBoxes && (
        <BoxPicker
          bank={bank}
          at={bankBox}
          query={query}
          onPick={(b) => {
            setBankBox(b);
            setShowBoxes(false);
          }}
          onClose={() => setShowBoxes(false)}
        />
      )}

      {toast && (
        <div className="toasts">
          <div className={"toast" + (toast.err ? " err" : "")}>
            <Icon name={toast.err ? "alert" : "check"} size={15} />
            <span>{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}
