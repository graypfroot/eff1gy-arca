import { describe, expect, it } from "vitest";
import { openSave, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { blank, deposit, newBank, readBank, syncText, writeBank, type Entry } from "../src/bank";
import { Keeper } from "../src/keeper";

const open = (kind: string) => openSave(BUILDERS[kind](), `${kind}.sav`);
const store = () => ({ saveBank: async () => true });

function mon(s: SaveFile, species: number) {
  const m = s.blank();
  s.setSpecies(m, species);
  s.setLevel(m, 20);
  m.dirty = true;
  s.fixup(m);
  return m;
}

describe("bulk moves that stop partway", () => {
  it("count everything left in the save when arca fills up", async () => {
    const s = await open("e");
    for (let i = 0; i < 10; i++) s.set({ box: 1, index: i }, mon(s, 25));
    const bank = newBank();
    const filler = deposit(newBank(), s, mon(s, 4), { box: 0, slot: 0 }) as Entry;
    for (const box of bank.boxes) box.slots = box.slots.map(() => ({ ...filler, id: Math.random().toString(36) }));
    for (const slot of [3, 9, 20]) bank.boxes[5].slots[slot] = null;
    const k = new Keeper(bank, store());
    const locs = s.boxes[1].slots.map((_, index) => ({ box: 1, index }));
    expect(k.allToArca(s, locs, 0, false)).toEqual({ moved: 3, left: 7, full: true });
  });

  it("count everything left in the arca box when the save fills up", async () => {
    const s = await open("e");
    for (let i = 0; i < 26; i++) s.set({ box: 1, index: i }, mon(s, 4));
    const bank = newBank();
    for (let i = 0; i < 10; i++) deposit(bank, s, mon(s, 25), { box: 0, slot: i });
    const k = new Keeper(bank, store());
    const room = () => {
      const i = s.boxes[1].slots.findIndex((m) => !m);
      return i < 0 ? null : { box: 1, index: i };
    };
    const res = k.allToSave(s, 0, room);
    expect([res.moved, res.stayed]).toEqual([4, 6]);
  });
});

describe("cloud sync", () => {
  it("compares only what both pcs share, so local notes never look like a change", async () => {
    const s = await open("e");
    const bank = newBank();
    deposit(bank, s, mon(s, 25), { box: 0, slot: 0 });
    const plain = syncText(bank);
    bank.arrived = ["abc"];
    bank.pending = { held: [], placed: ["x"] };
    expect(syncText(bank)).toBe(plain);
  });

  it("stays in sync after a cloud swap even with inbox history on this pc", async () => {
    const s = await open("e");
    const local = newBank();
    local.arrived = ["from-eff1gy"];
    const k = new Keeper(local, store());
    const remote = newBank();
    deposit(remote, s, mon(s, 133), { box: 0, slot: 0 });
    const downloaded = readBank(writeBank(remote));
    const synced = syncText(downloaded);
    await k.replace(downloaded, writeBank(k.bank));
    expect(k.bank.arrived).toEqual(["from-eff1gy"]);
    expect(syncText(k.bank)).toBe(synced);
  });

  it("treats a bank with nothing in it as having nothing to lose", async () => {
    const s = await open("e");
    expect(blank(newBank())).toBe(true);
    const bank = newBank();
    deposit(bank, s, mon(s, 25), { box: 0, slot: 0 });
    expect(blank(bank)).toBe(false);
    const waiting = newBank();
    waiting.held = [bank.boxes[0].slots[0]!];
    expect(blank(waiting)).toBe(false);
  });
});
