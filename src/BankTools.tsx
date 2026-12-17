import { NATURES } from "../eff1gy/src/lib/data";
import { Modal } from "../eff1gy/src/components/Dialog";
import { Sprite } from "../eff1gy/src/components/Sprite";
import { PER_BOX, type Bank, type Entry } from "./bank";

const folded = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function matches(e: Entry, query: string) {
  const q = folded(query.trim());
  if (!q) return true;
  const p = e.portable;
  const words = [p.name, p.defaultName ? "" : p.nickname, p.otName, e.game, p.itemLabel ?? "", p.ballLabel ?? "", p.abilityLabel ?? "", p.formLabel ?? "", p.shiny ? "shiny" : "", ...p.moves.map((m) => m.name ?? "")];
  return q.split(/\s+/).every((part) => words.some((w) => folded(w).includes(part)));
}

export function hits(bank: Bank, query: string) {
  if (!query.trim()) return [];
  return bank.boxes.map((b, i) => [i, b.slots.filter((e) => e && matches(e, query)).length] as const).filter(([, n]) => n);
}

export function BoxPicker({ bank, at, query, onPick, onClose }: { bank: Bank; at: number; query: string; onPick: (box: number) => void; onClose: () => void }) {
  const found = new Map(hits(bank, query));
  return (
    <Modal label="Boxes" onClose={onClose} className="dialog box-picker">
      <h2>Boxes</h2>
      <div className="box-grid">
        {bank.boxes.map((b, i) => {
          const n = b.slots.filter(Boolean).length;
          return (
            <button key={i} className={"box-cell" + (i === at ? " on" : "") + (found.has(i) ? " hit" : "") + (n === PER_BOX ? " full" : "")} title={b.name} aria-label={`${b.name}, ${n} Pokémon${found.has(i) ? `, ${found.get(i)} found` : ""}`} aria-current={i === at || undefined} onClick={() => onPick(i)}>
              <span>{i + 1}</span>
              <small>{found.get(i) ?? n}</small>
            </button>
          );
        })}
      </div>
      <button className="btn ghost sm" onClick={onClose}>Close</button>
    </Modal>
  );
}

const date = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString();
};

export function EntryCard({ entry, issues, event, onClose }: { entry: Entry; issues?: { text: string; severe: boolean }[]; event?: string; onClose: () => void }) {
  const p = entry.portable;
  const rows: [string, string][] = [
    ["Level", String(p.level)],
    ["Nature", NATURES[p.nature] ?? "?"],
    ["Ability", p.abilityLabel ?? "None"],
    ["Item", p.item ? p.itemLabel ?? `#${p.item}` : "None"],
    ["Ball", p.ballLabel ?? "?"],
    ["Trainer", `${p.otName} (${String(p.tid).padStart(5, "0")})`],
    ...(event ? [["Event", event] as [string, string]] : []),
    ["From", `${entry.game}, gen ${entry.gen}`],
    ["In Arca since", date(entry.added)],
  ];
  return (
    <section className="entry-card" aria-label={p.name} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="entry-top">
        <div className="entry-sprite"><Sprite species={p.species} form={p.formLabel} shiny={p.shiny} egg={entry.egg} /></div>
        <div className="entry-name">
          <b>{entry.egg ? `Egg (${p.name})` : p.defaultName ? p.name : p.nickname}</b>
          <span>{p.defaultName ? "" : `${p.name} · `}{p.gender === "-" ? "" : <><span role="img" aria-label={p.gender === "M" ? "Male" : "Female"}>{p.gender === "M" ? "♂" : "♀"}</span> · </>}{p.shiny ? "Shiny" : "Not shiny"}</span>
        </div>
        <button className="btn ghost icon sm" onClick={onClose} aria-label="Close">×</button>
      </div>
      <dl>
        {rows.map(([k, v]) => (
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
        ))}
      </dl>
      {issues?.length ? (
        <ul className="entry-issues">
          {issues.map((x, i) => <li key={i} className={x.severe ? "bad" : ""}>{x.text}</li>)}
        </ul>
      ) : issues ? <p className="entry-ok">Looks legal in the game it came from</p> : null}
      <div className="entry-moves" role="group" aria-label="Moves">
        {p.moves.filter((m) => m.id).map((m, i) => <span key={i}>{m.name ?? `#${m.id}`}</span>)}
      </div>
    </section>
  );
}
