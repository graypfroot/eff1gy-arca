import type { Loc, SaveFile } from "../eff1gy/src/lib";
import { ARRIVED, deposit, free, move, rebuild, rehome, release, settle, unplace, withdraw, writeBank, type Bank, type Entry, type Spot } from "./bank";

export const hashBytes = async (data: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>)), (b) => b.toString(16).padStart(2, "0")).join("");
export const hashText = (text: string) => hashBytes(new TextEncoder().encode(text));

export interface Store {
  saveBank(text: string): Promise<boolean | void>;
}

// where the open save gets written. check runs before anything is touched and can still call it off
export interface Target {
  file?: string;
  check?(): Promise<void>;
  put(bytes: Uint8Array): Promise<void>;
}

export const MOVED = "Something moved while the newer bank was downloading, so this one was kept";

// everything that moves pokemon between the bank and an open save lives here, away from the screen, so it can be tested hard
export class Keeper {
  bank: Bank;
  // withdrawn into the open save and where they came from, and what that save deposited, until it gets written
  held = new Map<string, Spot>();
  placed = new Set<string>();
  saving = false;
  private swapping = false;
  private commit: { file?: string; hash: string; before?: string; covers: { held: string[]; placed: string[] } } | null = null;
  private before: string | undefined;
  private writing: Promise<void> = Promise.resolve();

  constructor(bank: Bank, private store: Store, private onError: (e: unknown) => void = () => {}) {
    this.bank = bank;
  }

  get pending() {
    return this.saving || this.swapping || this.held.size > 0 || this.placed.size > 0;
  }

  // nothing moves while a save is being written or a bank from the cloud is taking over
  get busy() {
    return this.saving ? "Hang on, the save is still being written" : this.swapping ? "Hang on, the bank from the cloud is coming in" : null;
  }

  // the bank file carries the moves still waiting on the open save, so a crash can be sorted out on the next start
  private stamp(b: Bank) {
    if (!this.held.size && !this.placed.size) delete b.pending;
    else b.pending = { held: [...this.held].map(([id, at]) => ({ id, box: at.box, slot: at.slot })), placed: [...this.placed], ...(this.commit ?? {}) };
  }

  keep(b: Bank = this.bank): Promise<boolean> {
    // a bank that's been swapped out never goes back on disk
    if (b !== this.bank) return Promise.resolve(false);
    rehome(b, new Set(this.held.keys()));
    this.stamp(b);
    const done = this.writing.then(async () => {
      if (b !== this.bank) throw new Error("the bank was replaced before it could be written");
      if ((await this.store.saveBank(writeBank(b))) === false) throw new Error("the bank file wasn't written");
    });
    this.writing = done.then(() => undefined, (e) => this.onError(e));
    return done.then(() => true, () => false);
  }

  idle() {
    return this.writing;
  }

  // a different save is open now, so whatever the last one had waiting goes back first. before is the new file's hash
  opened(before?: string) {
    this.rollback();
    this.before = before;
  }

  // the open save is being dropped without writing, so everything that moved in or out of it goes back
  rollback() {
    if (!this.held.size && !this.placed.size) return;
    unplace(this.bank, this.placed);
    release(this.bank, this.held);
    this.held = new Map();
    this.placed = new Set();
    this.commit = null;
    void this.keep();
  }

  move(from: Spot, to: Spot) {
    if (this.busy) return this.busy;
    move(this.bank, from, to);
    void this.keep();
    return null;
  }

  deposit(save: SaveFile, loc: Loc, at: Spot): string | null {
    if (this.busy) return this.busy;
    const m = save.get(loc);
    if (!m) return "Nothing there";
    if (!save.canClear(loc)) return "Your party needs at least one Pokémon";
    if (this.bank.boxes[at.box]?.slots[at.slot]) return "That spot in Arca is taken";
    const got = deposit(this.bank, save, m, at);
    if ("error" in got) return got.error;
    this.placed.add(got.id);
    save.set(loc, null);
    void this.keep();
    return null;
  }

  withdraw(save: SaveFile, at: Spot, loc: Loc): { error?: string; dropped: string[] } {
    if (this.busy) return { error: this.busy, dropped: [] };
    const e = this.bank.boxes[at.box]?.slots[at.slot];
    if (!e) return { error: "Nothing there", dropped: [] };
    if (save.get(loc)) return { error: "Drop it on an empty spot", dropped: [] };
    const got = rebuild(e, save);
    if (!got.mon) return { error: got.reason ?? "That Pokémon can't go into this game", dropped: [] };
    save.set(loc, got.mon);
    // let's go can say no even with an empty looking slot, the boxes and party share one limit
    if (!save.find(got.mon)) return { error: "This save has no room for another Pokémon", dropped: [] };
    withdraw(this.bank, at);
    this.held.set(e.id, at);
    void this.keep();
    return { dropped: got.dropped };
  }

  allToArca(save: SaveFile, locs: Loc[], from: number, party: boolean) {
    if (this.busy) return { moved: 0, left: 0, full: false };
    let left = 0;
    const can = locs.filter((loc) => {
      const m = save.get(loc);
      if (m && (m.bad || !save.canClear(loc))) left++;
      return !!m && !m.bad && save.canClear(loc);
    });
    // the party has to keep one
    if (party && can.length && can.length >= save.party.length) {
      can.shift();
      left++;
    }
    const gone: Loc[] = [];
    let full = false;
    for (const loc of can) {
      const at = free(this.bank, { box: from, slot: 0 }) ?? free(this.bank);
      if (!at) {
        full = true;
        break;
      }
      const got = deposit(this.bank, save, save.get(loc)!, at);
      if ("error" in got) {
        left++;
        continue;
      }
      this.placed.add(got.id);
      gone.push(loc);
    }
    // gen 1 and 2 boxes close up the gap when one leaves, so clear from the back
    for (const loc of [...gone].reverse()) save.set(loc, null);
    if (gone.length) void this.keep();
    // whatever's still there stayed, whether it couldn't move or there was no room left for it
    return { moved: gone.length, left: locs.filter((l) => save.get(l)).length, full };
  }

  allToSave(save: SaveFile, box: number, room: () => Loc | null) {
    if (this.busy) return { moved: 0, stayed: 0, why: [this.busy], lost: [] };
    const slots = this.bank.boxes[box].slots;
    let moved = 0;
    const why = new Set<string>();
    const lost = new Set<string>();
    for (let i = 0; i < slots.length; i++) {
      const e = slots[i];
      if (!e) continue;
      const loc = room();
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
      withdraw(this.bank, { box, slot: i });
      this.held.set(e.id, { box, slot: i });
      got.dropped.forEach((d) => lost.add(d));
      moved++;
    }
    if (moved) void this.keep();
    return { moved, stayed: slots.filter(Boolean).length, why: [...why], lost: [...lost] };
  }

  // the bank goes on disk first with a note of what's about to be written, then the game, then the bank again.
  // kept is false when that last bank write failed, the note on disk sorts it out on the next start
  async write(save: SaveFile, target: Target): Promise<{ bytes: Uint8Array; kept: boolean }> {
    if (this.busy) throw new Error(this.busy);
    this.saving = true;
    const bank = this.bank;
    const held = new Set(this.held.keys());
    const placed = new Set(this.placed);
    let started = false;
    try {
      // everything this save sent to the bank or took from it has to still be there, or the write would lose it
      const inBank = new Set(bank.boxes.flatMap((b) => b.slots).map((e) => e?.id));
      const waiting = new Set((bank.held ?? []).map((e) => e.id));
      if ([...placed].some((id) => !inBank.has(id) && !waiting.has(id)) || [...held].some((id) => !waiting.has(id))) {
        throw new Error("Something this save moved into or out of Arca isn't in the bank anymore, so nothing was written");
      }
      const bytes = save.export();
      const hash = await hashBytes(bytes);
      this.commit = held.size || placed.size ? { ...(target.file ? { file: target.file } : {}), hash, ...(this.before ? { before: this.before } : {}), covers: { held: [...held], placed: [...placed] } } : null;
      // the bank has to be safely on disk first, or a pokemon that left the save would only exist in memory
      if (!(await this.keep(bank))) throw new Error("Arca couldn't save its own bank, so the game wasn't saved either. Nothing is lost, try again");
      await target.check?.();
      started = true;
      await target.put(bytes);
      this.before = hash;
      settle(bank, held);
      for (const id of held) this.held.delete(id);
      for (const id of placed) this.placed.delete(id);
      this.commit = null;
      return { bytes, kept: await this.keep(bank) };
    } catch (e) {
      // the game file was never touched, so a restart shouldn't wonder whether it was
      if (!started && this.commit) {
        this.commit = null;
        void this.keep(bank);
      }
      throw e;
    } finally {
      this.saving = false;
    }
  }

  // items from eff1gy's inbox. done is what the inbox can let go of, but only once ok says the bank holding them is on disk
  async addInbox(items: { name: string; entry: Entry | null }[]) {
    if (this.busy) return { got: 0, done: [] as string[], full: false, ok: false };
    const bank = this.bank;
    const have = new Set([...bank.boxes.flatMap((b) => b.slots), ...(bank.held ?? [])].map((e) => e?.id));
    for (const id of bank.arrived ?? []) have.add(id);
    const done: string[] = [];
    let got = 0;
    let full = false;
    for (const { name, entry } of items) {
      if (entry && !have.has(entry.id)) {
        const at = free(bank);
        if (!at) {
          full = true;
          break;
        }
        bank.boxes[at.box].slots[at.slot] = entry;
        have.add(entry.id);
        bank.arrived = [...(bank.arrived ?? []), entry.id].slice(-ARRIVED);
        got++;
      }
      done.push(name);
    }
    const ok = done.length ? await this.keep(bank) : true;
    return { got, done, full, ok };
  }

  // a downloaded bank takes over only if nothing moved since expect was taken, and only once it's on disk.
  // nothing can move while it's being written, so disk and memory never end up holding different banks
  async replace(next: Bank, expect: string) {
    if (this.pending || writeBank(this.bank) !== expect) throw new Error(MOVED);
    this.swapping = true;
    try {
      delete next.pending;
      if (this.bank.arrived) next.arrived = [...new Set([...(next.arrived ?? []), ...this.bank.arrived])].slice(-ARRIVED);
      const text = writeBank(next);
      const done = this.writing.then(async () => {
        if ((await this.store.saveBank(text)) === false) throw new Error("the bank file wasn't written");
      });
      this.writing = done.then(() => undefined, () => undefined);
      await done;
      this.bank = next;
    } finally {
      this.swapping = false;
    }
  }

  // what the cloud gets: only what's settled, anything waiting on an unwritten save stays on this pc
  settledView(): Bank {
    const view = JSON.parse(writeBank(this.bank)) as Bank;
    delete view.pending;
    unplace(view, this.placed);
    release(view, this.held);
    return view;
  }
}
