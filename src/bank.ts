import type { Mon, SaveFile } from "../eff1gy/src/lib/model";
import { restore, snapshot, type Portable } from "../eff1gy/src/lib/transfer";

export const BOXES = 100;
export const PER_BOX = 30;

export interface Entry {
  id: string;
  ext: string;
  data: string;
  game: string;
  gen: number;
  added: string;
  portable: Portable;
  egg?: boolean;
}

export interface BankBox {
  name: string;
  slots: (Entry | null)[];
}

// moves between the bank and a save that hasn't been written yet. hash is what the game file is about to become and
// before is what it was, both only there once the write is about to start. it stays on this pc, the cloud never stores it
export interface Pending {
  held: { id: string; box: number; slot: number }[];
  placed: string[];
  file?: string;
  hash?: string;
  before?: string;
  // which of the moves that write carried, anything moved after it was never part of it
  covers?: { held: string[]; placed: string[] };
}

export interface Bank {
  app: "eff1gy-arca";
  v: 1;
  boxes: BankBox[];
  held?: Entry[];
  pending?: Pending;
  // ids of everything that ever came in from eff1gy's inbox, so one that went on into a save can't arrive a second time
  arrived?: string[];
}

export const ARRIVED = 2000;

export interface Spot {
  box: number;
  slot: number;
}

const toB64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const fromB64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

export function newBank(): Bank {
  return { app: "eff1gy-arca", v: 1, boxes: Array.from({ length: BOXES }, (_, i) => ({ name: `Box ${i + 1}`, slots: Array(PER_BOX).fill(null) })), held: [] };
}

export function free(bank: Bank, from: Spot = { box: 0, slot: 0 }): Spot | null {
  for (let b = from.box; b < bank.boxes.length; b++) {
    for (let s = b === from.box ? from.slot : 0; s < PER_BOX; s++) if (!bank.boxes[b].slots[s]) return { box: b, slot: s };
  }
  return null;
}

// keeps the exact bytes so it goes back into the same kind of game untouched, and a snapshot for everywhere else
export function deposit(bank: Bank, save: SaveFile, mon: Mon, at: Spot): Entry | { error: string } {
  if (bank.boxes[at.box]?.slots[at.slot] !== null) return { error: "That spot in Arca is taken" };
  const bytes = mon.bad ? null : save.exportMon(mon);
  const portable = snapshot(save, mon);
  if (!bytes || !portable) return { error: "That Pokémon could not be read" };
  const entry: Entry = { id: newId(), ext: save.monExt, data: toB64(bytes), game: save.game, gen: save.gen, added: new Date().toISOString(), portable, ...(mon.isEgg ? { egg: true } : {}) };
  bank.boxes[at.box].slots[at.slot] = entry;
  return entry;
}

export function rebuild(entry: Entry, to: SaveFile): { mon: Mon | null; reason?: string; dropped: string[] } {
  if (entry.ext && entry.ext === to.monExt) {
    const m = to.importMon(fromB64(entry.data));
    if (m) return { mon: m, dropped: [] };
  }
  // an egg only comes back out exactly as it went in
  if (entry.egg) return { mon: null, reason: "Eggs can only go back into the same kind of game they came from", dropped: [] };
  return restore(to, entry.portable);
}

// a withdrawn pokemon stays in the file until the save it went into is written, so closing early never loses one
export function withdraw(bank: Bank, at: Spot): Entry | null {
  const e = bank.boxes[at.box]?.slots[at.slot] ?? null;
  if (!e) return null;
  bank.boxes[at.box].slots[at.slot] = null;
  (bank.held ??= []).push(e);
  return e;
}

// the save they went into got written, so they live there now
export function settle(bank: Bank, ids: Set<string>) {
  bank.held = (bank.held ?? []).filter((e) => !ids.has(e.id));
}

// the save they went into was never written, so they come home, to the same spot if it's still free
export function release(bank: Bank, back: Map<string, Spot>) {
  for (const e of [...(bank.held ?? [])]) {
    const was = back.get(e.id);
    if (!was) continue;
    const at = bank.boxes[was.box]?.slots[was.slot] === null ? was : free(bank);
    if (!at) continue;
    bank.boxes[at.box].slots[at.slot] = e;
    bank.held = bank.held!.filter((x) => x !== e);
  }
}

// deposits from a save that was never written are still in that save, so they leave the bank again
export function unplace(bank: Bank, ids: Set<string>) {
  for (const box of bank.boxes) box.slots = box.slots.map((e) => (e && ids.has(e.id) ? null : e));
  bank.held = (bank.held ?? []).filter((e) => !ids.has(e.id));
}

// held pokemon that don't belong to an open save go back into the boxes as soon as there's room
export function rehome(bank: Bank, keep: Set<string> = new Set()) {
  for (const e of [...(bank.held ?? [])]) {
    if (keep.has(e.id)) continue;
    const at = free(bank);
    if (!at) break;
    bank.boxes[at.box].slots[at.slot] = e;
    bank.held = bank.held!.filter((x) => x !== e);
  }
  return (bank.held ?? []).filter((e) => !keep.has(e.id)).length;
}

export function move(bank: Bank, from: Spot, to: Spot) {
  const a = bank.boxes[from.box].slots[from.slot];
  bank.boxes[from.box].slots[from.slot] = bank.boxes[to.box].slots[to.slot];
  bank.boxes[to.box].slots[to.slot] = a;
}

const isEntry = (e: unknown): e is Entry => {
  const x = e as Entry;
  return !!x && typeof x.id === "string" && typeof x.ext === "string" && typeof x.data === "string" && typeof x.game === "string" && !!x.portable && x.portable.v === 1 && typeof x.portable.species === "number";
};

export const asEntry = (raw: unknown): Entry | null => (isEntry(raw) ? raw : null);

export function readBank(text: string): Bank {
  let raw: Bank;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("This isn't an Arca bank");
  }
  if (raw?.app !== "eff1gy-arca" || raw.v !== 1 || !Array.isArray(raw.boxes)) throw new Error("This isn't an Arca bank");
  const bank = newBank();
  raw.boxes.slice(0, BOXES).forEach((box, b) => {
    if (typeof box?.name === "string") bank.boxes[b].name = box.name.slice(0, 32);
    (box?.slots ?? []).slice(0, PER_BOX).forEach((e, s) => {
      if (isEntry(e)) bank.boxes[b].slots[s] = e;
    });
  });
  bank.held = (Array.isArray(raw.held) ? raw.held : []).filter(isEntry);
  const p = raw.pending;
  const spot = (h: unknown): h is Pending["held"][number] => {
    const x = h as Pending["held"][number];
    return !!x && typeof x.id === "string" && Number.isInteger(x.box) && Number.isInteger(x.slot);
  };
  if (p && Array.isArray(p.held) && Array.isArray(p.placed) && p.held.every(spot) && p.placed.every((x) => typeof x === "string")) {
    bank.pending = {
      held: p.held,
      placed: p.placed,
      ...(typeof p.file === "string" ? { file: p.file } : {}),
      ...(typeof p.hash === "string" ? { hash: p.hash } : {}),
      ...(typeof p.before === "string" ? { before: p.before } : {}),
      ...(p.covers && Array.isArray(p.covers.held) && Array.isArray(p.covers.placed) ? { covers: { held: p.covers.held.filter((x: unknown) => typeof x === "string"), placed: p.covers.placed.filter((x: unknown) => typeof x === "string") } } : {}),
    };
  }
  if (Array.isArray(raw.arrived)) bank.arrived = raw.arrived.filter((x) => typeof x === "string").slice(-ARRIVED);
  // ones a pending save might still have go nowhere until that's sorted out
  rehome(bank, new Set(bank.pending?.held.map((h) => h.id)));
  return bank;
}

export const writeBank = (bank: Bank) => JSON.stringify(bank);

// what two pcs compare to tell if they hold the same bank. pending and arrived only ever mean something on this pc
export function syncText(bank: Bank) {
  const { pending, arrived, ...shared } = bank;
  void pending;
  void arrived;
  return writeBank(shared as Bank);
}

// no pokemon anywhere and nothing waiting, so there's nothing a download could overwrite
export const blank = (bank: Bank) => !bank.boxes.some((b) => b.slots.some(Boolean)) && !bank.held?.length && !bank.pending;

// whether a newer cloud bank can just replace this one: nothing changed here since the last sync, or it never synced and
// has nothing in it. a bank that synced before and is empty now got emptied on this pc, and that needs a person
export const takesCloud = (bank: Bank, everSynced: boolean, unchanged: boolean) => unchanged || (!everSynced && blank(bank));

export const count = (bank: Bank) => bank.boxes.reduce((n, b) => n + b.slots.filter(Boolean).length, 0);

// what to do with moves that were still pending when arca last closed, given what the game file holds now.
// still the old file or never got that far means put everything back, the new file means they live in the game now,
// and anything else (or not being able to look) keeps every copy, a duplicate beats a lost pokemon
export function reconcile(bank: Bank, now: string | null) {
  const p = bank.pending;
  delete bank.pending;
  if (!p) return "none" as const;
  const held = new Map(p.held.map((h) => [h.id, { box: h.box, slot: h.slot }]));
  if (!p.hash || (now !== null && now === p.before && now !== p.hash)) {
    unplace(bank, new Set(p.placed));
    release(bank, held);
    rehome(bank);
    return "undone" as const;
  }
  if (now !== null && now === p.hash) {
    // what that write carried lives in the game now, anything moved after it never got there so it goes back
    const heldIn = new Set(p.covers?.held ?? held.keys());
    const placedIn = new Set(p.covers?.placed ?? p.placed);
    unplace(bank, new Set(p.placed.filter((id) => !placedIn.has(id))));
    release(bank, new Map([...held].filter(([id]) => !heldIn.has(id))));
    settle(bank, heldIn);
    rehome(bank);
    return "done" as const;
  }
  release(bank, held);
  rehome(bank);
  return "unsure" as const;
}
