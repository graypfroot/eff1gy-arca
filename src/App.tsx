import { useCallback, useEffect, useRef, useState } from "react";
import { openSave, type Loc, type Mon, type SaveFile } from "../eff1gy/src/lib";
import { Icon } from "../eff1gy/src/components/Icon";
import { Sprite } from "../eff1gy/src/components/Sprite";
import { formName } from "../eff1gy/src/components/Storage";
import { count, deposit, move, newBank, PER_BOX, readBank, rebuild, settle, withdraw, writeBank, type Bank, type Entry, type Spot } from "./bank";
import { host, type Opened } from "./host";
import logo from "../assets/logo.png";

type Drag = { from: "save"; loc: Loc } | { from: "bank"; at: Spot } | null;

const said = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");

function BoxNav({ label, at, total, go }: { label: string; at: number; total: number; go: (n: number) => void }) {
  return (
    <div className="boxnav">
      <button className="btn ghost icon sm" onClick={() => go((at + total - 1) % total)} aria-label="Previous box">‹</button>
      <span className="boxname">{label}</span>
      <button className="btn ghost icon sm" onClick={() => go((at + 1) % total)} aria-label="Next box">›</button>
    </div>
  );
}

const entryTitle = (e: Entry) => `${e.portable.name}${e.portable.defaultName ? "" : ` "${e.portable.nickname}"`} · Lv. ${e.portable.level} · from ${e.game}`;
const monTitle = (s: SaveFile, m: Mon) => (m.bad ? "Can't be read" : `${s.data.species[m.species]?.n ?? "?"}${m.isNicknamed ? ` "${m.nickname}"` : ""} · Lv. ${m.level}`);

export function App() {
  const [bank, setBank] = useState<Bank | null>(null);
  const [save, setSave] = useState<SaveFile | null>(null);
  const [file, setFile] = useState<Opened | null>(null);
  const [saveBox, setSaveBox] = useState(0);
  const [bankBox, setBankBox] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [, setRev] = useState(0);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [update, setUpdate] = useState<{ version: string; mac?: boolean } | null>(null);
  const drag = useRef<Drag>(null);
  const writing = useRef(Promise.resolve());

  const say = useCallback((text: string, err = false) => {
    setToast({ text, err });
    setTimeout(() => setToast((t) => (t?.text === text ? null : t)), err ? 5000 : 2500);
  }, []);

  const keepBank = useCallback((b: Bank) => {
    setRev((r) => r + 1);
    writing.current = writing.current.then(() => host.saveBank(writeBank(b)).then(() => undefined)).catch((e) => say(`Arca couldn't save the bank: ${said(e)}`, true));
  }, [say]);

  useEffect(() => {
    void host.loadBank().then((text) => {
      try {
        setBank(text ? readBank(text) : newBank());
      } catch (e) {
        say(said(e), true);
        setBank(newBank());
      }
    });
  }, [say]);

  useEffect(() => host.onUpdate(setUpdate), []);

  const open = useCallback(async () => {
    if (dirty && !window.confirm(`${file?.name} has changes that aren't saved. Open another save anyway?`)) return;
    try {
      const got = await host.openSave();
      if (!got) return;
      const s = await openSave(got.data, got.name);
      setSave(s);
      setFile(got);
      setSaveBox(Math.min(s.currentBox, s.boxes.length - 1));
      setDirty(false);
    } catch (e) {
      say(said(e), true);
    }
  }, [dirty, file, say]);

  const write = useCallback(async () => {
    if (!save || !file || !bank) return;
    try {
      const bytes = save.export();
      await host.writeSave(file, bytes);
      setSave(await openSave(bytes, file.name));
      setDirty(false);
      settle(bank);
      keepBank(bank);
      say(host.desktop ? `Saved ${file.name}` : `Downloaded ${file.name}`);
    } catch (e) {
      say(`Couldn't save: ${said(e)}`, true);
    }
  }, [save, file, bank, keepBank, say]);

  const drop = useCallback((target: { to: "save"; loc: Loc } | { to: "bank"; at: Spot }) => {
    const d = drag.current;
    drag.current = null;
    setOver(null);
    if (!d || !bank) return;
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
      if (bank.boxes[target.at.box].slots[target.at.slot]) return say("That spot in Arca is taken", true);
      const got = deposit(bank, save, m, target.at);
      if ("error" in got) return say(got.error, true);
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
      withdraw(bank, d.at);
      setDirty(true);
      keepBank(bank);
      if (got.dropped.length) say(`Left behind, this game doesn't have them: ${got.dropped.join(", ")}`);
    }
  }, [bank, save, keepBank, say]);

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
      <header className="arca-top">
        <img className="arca-logo" src={logo} alt="" />
        <b>Arca</b>
        <span className="count">{count(bank)} Pokémon</span>
        <span className="grow" />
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
        <section className="panel">
          <div className="panel-head">
            <div className="who">
              <b>{file ? file.name : "No save open"}</b>
              {save && <span>{save.game}{dirty ? " · unsaved" : ""}</span>}
            </div>
            {save && sb && <BoxNav label={sb.name || `Box ${saveBox + 1}`} at={saveBox} total={save.boxes.length} go={setSaveBox} />}
          </div>
          {save && sb ? (
            <div className="grid" style={{ "--cols": sb.slots.length > 20 ? 6 : 4 } as React.CSSProperties}>
              {sb.slots.map((m, i) => {
                const loc = { box: saveBox, index: i };
                const key = `s${saveBox}:${i}`;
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

        <section className="panel bank">
          <div className="panel-head">
            <div className="who">
              <b>Arca</b>
              <span>{bb.slots.filter(Boolean).length} in this box</span>
            </div>
            <BoxNav label={bb.name} at={bankBox} total={bank.boxes.length} go={setBankBox} />
          </div>
          <div className="grid" style={{ "--cols": 6 } as React.CSSProperties}>
            {Array.from({ length: PER_BOX }, (_, i) => {
              const e = bb.slots[i];
              const at = { box: bankBox, slot: i };
              const key = `b${bankBox}:${i}`;
              return (
                <button key={i} title={e ? entryTitle(e) : undefined} className={"slot" + (e ? " filled" : "") + (over === key ? " drop" : "")} {...slotProps(key, { from: "bank", at }, { to: "bank", at }, !!e)}>
                  {e && <Sprite species={e.portable.species} form={e.portable.formLabel} shiny={e.portable.shiny} />}
                </button>
              );
            })}
          </div>
        </section>
      </main>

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
