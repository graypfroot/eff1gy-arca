import { useCallback, useEffect, useRef, useState } from "react";
import { openSave, PARTY, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { Icon } from "../eff1gy/src/components/Icon";
import { Sprite } from "../eff1gy/src/components/Sprite";
import { formName } from "../eff1gy/src/components/Storage";
import { asEntry, blank, count, newBank, PER_BOX, readBank, reconcile, syncText, writeBank, type Bank, type Entry, type Spot } from "./bank";
import { hashBytes, hashText, Keeper, type Target } from "./keeper";
import { CloudPanel, SaveYourNumber } from "./CloudPanel";
import { OpenDialog } from "./OpenDialog";
import { BoxPicker, EntryCard, hits, matches } from "./BankTools";
import type { LinkTarget } from "../eff1gy/src/components/ConsoleSaves";
import { cloud, Conflict, keysFor, newNumber, type Keys } from "./cloud";
import { host, type CloudLink, type Flag, type Opened } from "./host";
import logo from "../assets/logo.png";

type Drag = { from: "save"; loc: Loc } | { from: "bank"; at: Spot } | null;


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
  // all the moving of pokemon happens in the keeper, this side only draws it and passes on what it says
  const keeper = useRef<Keeper | null>(null);

  const say = useCallback((text: string, err = false) => {
    setToast({ text, err });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), err ? 5000 : 2500);
  }, []);

  const changed = useCallback(() => {
    setRev((r) => r + 1);
    setBankRev((r) => r + 1);
    setBankState(keeper.current?.bank ?? null);
  }, []);

  const busy = useCallback(() => {
    const k = keeper.current;
    if (k?.busy) say(k.busy, true);
    return !k || !!k.busy;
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
      const how = p ? reconcile(b, p.hash && p.file ? await host.saveHash(p.file) : null) : "none";
      const k = new Keeper(b, host, (e) => say(`Arca couldn't save the bank: ${said(e)}`, true));
      keeper.current = k;
      setBankState(b);
      if (how !== "none") void k.keep();
      if (how === "undone") say("Arca closed before a save was written, so the Pokémon that were moving went back where they were", true);
      if (how === "unsure") say("Arca couldn't tell if a save finished writing last time, so it kept every Pokémon involved. Some may be in both places.", true);
      if (b.held?.length) say(`${b.held.length} Pokémon are waiting for room in Arca. Free up some spots and they'll come back.`, true);
    });
  }, [say]);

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
    const k = keeper.current;
    if (!k || !link || !keys) return;
    const text = syncText(k.settledView());
    const data = new TextEncoder().encode(text);
    if (data.length > 15 * 1024 * 1024) return setCloudNote("The bank is too big to back up right now");
    setCloudBusy(true);
    try {
      const etag = await cloud(keys).put("bank", data, overwrite === undefined ? link.etag : overwrite);
      await linkTo({ number: link.number, etag, synced: await hashText(text) });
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

  // expect is the bank this decided to replace, if anything moved since then it stays put.
  // the new one goes on disk before anything can touch it, and the sync marker only moves once it's there
  const takeCloud = useCallback(async (number: string, k: Keys, expect: string) => {
    const kp = keeper.current;
    if (!kp) return false;
    const got = await cloud(k).get("bank");
    if (!got) return false;
    const next = readBank(new TextDecoder().decode(got.data));
    const synced = await hashText(syncText(next));
    await kp.replace(next, expect);
    changed();
    await linkTo({ number, etag: got.etag, synced });
    setConflict(null);
    setCloudNote(`Got ${count(next)} Pokémon from the cloud`);
    return true;
  }, [linkTo, changed]);

  // another pc may have backed up since, pull it in if this one hasn't changed since the last sync
  const lastCheck = useRef(0);
  const syncCheck = useCallback(async () => {
    const k = keeper.current;
    if (!k || !link || !keys || cloudBusy || conflict !== null || Date.now() - lastCheck.current < 60_000) return;
    lastCheck.current = Date.now();
    const there = (await cloud(keys).list().catch(() => [])).find((b) => b.name === "bank");
    if (!there || there.etag === link.etag) return;
    // never swap the bank out from under a save that still has moves waiting to be written
    if (k.pending) return;
    const mine = writeBank(k.bank);
    // nothing changed here since the last sync (older versions hashed the whole file), or there's nothing here to lose
    const same = !!link.synced && [await hashText(syncText(k.bank)), await hashText(writeBank({ ...k.bank, pending: undefined }))].includes(link.synced);
    if (same || blank(k.bank)) {
      try {
        if (await takeCloud(link.number, keys, mine)) say("Picked up the newer bank from your other PC");
        else setCloudNote("The cloud bank wasn't there anymore, so nothing changed");
      } catch (e) {
        setCloudNote(said(e));
      }
    } else setConflict(there.etag);
  }, [link, keys, cloudBusy, conflict, takeCloud, say]);

  const useCloud = useCallback(async () => {
    const k = keeper.current;
    if (!link || !keys || !k) return;
    if (k.pending) return say("Save or close the open save first", true);
    const mine = writeBank(k.bank);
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
    if (!keeper.current || pulling.current) return;
    pulling.current = true;
    try {
      const items = await host.takeInbox();
      const k = keeper.current;
      if (!items.length || !k) return;
      const parsed = items.map((it) => {
        try {
          return { name: it.name, entry: asEntry(JSON.parse(it.text)) };
        } catch {
          return { name: it.name, entry: null };
        }
      });
      const { got, done, ok } = await k.addInbox(parsed);
      changed();
      // the inbox only lets go once the bank holding them is safely on disk
      if (!ok || !done.length) return;
      if (got) say(`${got} Pokémon arrived from Eff1gy`);
      await host.inboxDone(done);
    } finally {
      pulling.current = false;
    }
  }, [changed, say]);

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
    const k = keeper.current;
    if (!k) return;
    if (k.pending) return setCloudNote("Save or close the open save first");
    setCloudBusy(true);
    try {
      const keysThere = await keysFor(number);
      const there = await cloud(keysThere).get("bank");
      if (there) {
        const theirs = count(readBank(new TextDecoder().decode(there.data)));
        if (count(k.bank) && !window.confirm(`The cloud has ${theirs} Pokémon. Swap the ${count(k.bank)} on this PC for those? (Arca keeps a backup of this PC's bank either way.)`)) return;
        if (k.pending) return setCloudNote("Save or close the open save first");
        if (!(await takeCloud(number, keysThere, writeBank(k.bank)))) setCloudNote("The cloud bank wasn't there anymore, so nothing changed");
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

  const openFrom = useCallback(async (get: () => Promise<Opened | null>) => {
    if (busy()) return;
    try {
      const got = await get();
      if (!got) return;
      const s = await openSave(got.data, got.name);
      const before = await hashBytes(got.data);
      keeper.current!.opened(before);
      changed();
      setSave(s);
      setFile(got);
      setSaveBox(Math.min(s.currentBox, s.boxes.length - 1));
      setDirty(false);
      setShowOpen(false);
    } catch (e) {
      say(said(e), true);
    }
  }, [say, busy, changed]);

  const open = useCallback(async () => {
    if (busy()) return;
    if (dirty && !window.confirm(`${file?.name} has changes that aren't saved. Open another save anyway?`)) return;
    if (host.desktop) setShowOpen(true);
    else await openFrom(() => host.openSave());
  }, [dirty, file, openFrom, busy]);

  const openLink = useCallback((t: LinkTarget) => openFrom(async () => ({ path: "", name: `${t.game} on your ${t.console}`, data: await host.linkGet(t), link: t })), [openFrom]);

  const write = useCallback(async () => {
    const k = keeper.current;
    if (!save || !file || !k || busy()) return;
    const target: Target = file.link
      ? {
          // someone may have played and saved on the console since, don't wipe that
          check: async () => {
            const now = await host.linkGet(file.link!);
            if (now.length !== file.data.length || now.some((b, i) => b !== file.data[i])) {
              throw new Error("This save changed on the console after Arca opened it. Nothing was written. Open it again to pick up the new version.");
            }
          },
          put: (bytes) => host.linkPut(file.link!, bytes).then(() => undefined),
        }
      : { ...(file.path ? { file: file.path } : {}), put: (bytes) => host.writeSave(file, bytes).then(() => undefined) };
    try {
      const { bytes, kept } = await k.write(save, target);
      setFile({ ...file, data: bytes });
      setSave(await openSave(bytes, file.name));
      setDirty(false);
      changed();
      if (kept) say(host.desktop ? `Saved ${file.name}` : `Downloaded ${file.name}`);
      else say(`Saved ${file.name}, but Arca couldn't update its own bank file. It sorts itself out next time Arca starts.`, true);
    } catch (e) {
      changed();
      say(`Couldn't save: ${said(e)}`, true);
    }
  }, [save, file, changed, say, busy]);

  const drop = useCallback((target: { to: "save"; loc: Loc } | { to: "bank"; at: Spot }) => {
    const d = drag.current;
    drag.current = null;
    setOver(null);
    const k = keeper.current;
    if (!d || !k || busy()) return;
    if (d.from === "bank" && target.to === "bank") {
      const error = k.move(d.at, target.at);
      if (error) return say(error, true);
      changed();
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
      const error = k.deposit(save, d.loc, target.at);
      if (error) return say(error, true);
      setDirty(true);
      changed();
      return;
    }
    if (d.from === "bank" && target.to === "save") {
      const { error, dropped } = k.withdraw(save, d.at, target.loc);
      if (error) return say(error, true);
      setDirty(true);
      changed();
      if (dropped.length) say(`Left behind, this game doesn't have them: ${dropped.join(", ")}`);
    }
  }, [save, changed, say, busy]);

  const allToArca = useCallback(() => {
    const k = keeper.current;
    if (!save || !k || busy()) return;
    const locs = party ? save.party.map((_, i) => ({ box: PARTY, index: i })) : save.boxes[saveBox].slots.map((_, i) => ({ box: saveBox, index: i }));
    const { moved, left, full } = k.allToArca(save, locs, bankBox, party);
    if (!moved) return say(full ? "Arca is full" : left ? "Nothing could move" : "Nothing to move", full || !!left);
    setDirty(true);
    changed();
    say(`Moved ${moved} into Arca${left ? `, ${left} stayed` : ""}${full ? ". Arca is full now" : ""}`, full);
  }, [save, party, saveBox, bankBox, changed, say, busy]);

  const allToSave = useCallback(() => {
    const k = keeper.current;
    if (!save || !k || busy()) return;
    const room = (): Loc | null => {
      if (party) return save.party.length < 6 ? { box: PARTY, index: save.party.length } : null;
      const i = save.boxes[saveBox].slots.findIndex((m) => !m);
      return i < 0 ? null : { box: saveBox, index: i };
    };
    const { moved, stayed, why, lost } = k.allToSave(save, bankBox, room);
    if (moved) {
      setDirty(true);
      changed();
    }
    const behind = lost.length ? `. Left behind, this game doesn't have them: ${lost.join(", ")}` : "";
    const reasons = why.length ? ` (${why.join(", ")})` : "";
    say(moved ? `Moved ${moved} into the save${stayed ? `, ${stayed} stayed${reasons}` : ""}${behind}` : why.length ? why.join(", ") : "No room or nothing to move", !moved);
  }, [save, party, saveBox, bankBox, changed, say, busy]);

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
