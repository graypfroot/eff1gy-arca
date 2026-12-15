import { describe, expect, it } from "vitest";
import { openSave, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { count, deposit, free, move, newBank, readBank, rebuild, reconcile, rehome, release, settle, syncText, takesCloud, unplace, withdraw, writeBank, type Bank, type Entry } from "../src/bank";

const open = (kind: string) => openSave(BUILDERS[kind](), `${kind}.sav`);

function mon(s: SaveFile, species: number, level = 40) {
  const m = s.blank();
  s.setSpecies(m, species);
  s.setLevel(m, level);
  s.setMove(m, 0, 33);
  m.nickname = s.cleanText("Pal", s.nickLen);
  m.isNicknamed = true;
  if (s.gen >= 2) s.setShiny(m, true);
  m.dirty = true;
  s.fixup(m);
  return m;
}

describe("arca bank", () => {
  it("starts with 100 empty boxes", () => {
    const bank = newBank();
    expect(bank.boxes.length).toBe(100);
    expect(count(bank)).toBe(0);
    expect(free(bank)).toEqual({ box: 0, slot: 0 });
  });

  it("takes a pokemon out of one game and puts it into others", async () => {
    const e = await open("e");
    const bank = newBank();
    const got = deposit(bank, e, mon(e, 25), { box: 0, slot: 0 }) as Entry;
    expect(got.ext).toBe("pk3");
    expect(count(bank)).toBe(1);
    for (const kind of ["frlg", "c", "hgss", "usum", "swsh", "sv", "r"]) {
      const to = await open(kind);
      const back = rebuild(got, to);
      expect(back.mon?.species, kind).toBe(25);
      expect(back.mon?.level, kind).toBe(40);
      if (to.gen >= 2) expect(to.isShiny(back.mon!), kind).toBe(true);
    }
  });

  it("puts a pokemon back into the same kind of game byte for byte", async () => {
    const sv = await open("sv");
    const m = mon(sv, 1000, 70);
    const bank = newBank();
    const got = deposit(bank, sv, m, { box: 3, slot: 7 }) as Entry;
    const other = await open("sv");
    const back = rebuild(got, other).mon!;
    expect(other.exportMon(back)).toEqual(sv.exportMon(m));
  });

  it("survives being written to disk and read back", async () => {
    const usum = await open("usum");
    const bank = newBank();
    deposit(bank, usum, mon(usum, 6), { box: 0, slot: 0 });
    deposit(bank, usum, mon(usum, 150), { box: 99, slot: 29 });
    bank.boxes[1].name = "Legends";
    move(bank, { box: 0, slot: 0 }, { box: 1, slot: 4 });
    const again = readBank(writeBank(bank));
    expect(again.boxes[1].name).toBe("Legends");
    expect(again.boxes[1].slots[4]?.portable.species).toBe(6);
    expect(again.boxes[99].slots[29]?.portable.species).toBe(150);
    expect(count(again)).toBe(2);
    expect(rebuild(again.boxes[1].slots[4]!, await open("swsh")).mon?.species).toBe(6);
  });

  it("refuses taken spots, unreadable pokemon and junk files", async () => {
    const e = await open("e");
    const bank = newBank();
    deposit(bank, e, mon(e, 25), { box: 0, slot: 0 });
    expect(deposit(bank, e, mon(e, 26), { box: 0, slot: 0 })).toHaveProperty("error");
    const bad = e.blank();
    bad.bad = true;
    expect(deposit(bank, e, bad, { box: 0, slot: 1 })).toHaveProperty("error");
    expect(() => readBank("nope")).toThrow();
    expect(() => readBank(JSON.stringify({ app: "something else" }))).toThrow();
    const sneaky = JSON.parse(writeBank(bank));
    sneaky.boxes[0].slots[1] = { id: 1 };
    expect(count(readBank(JSON.stringify(sneaky)))).toBe(1);
  });

  it("says why when a game can't hold it", async () => {
    const sv = await open("sv");
    const bank = newBank();
    const got = deposit(bank, sv, mon(sv, 1000), { box: 0, slot: 0 }) as Entry;
    const back = rebuild(got, await open("e"));
    expect(back.mon).toBeNull();
    expect(back.reason).toMatch(/not in/);
  });
});

describe("withdrawing", () => {
  it("keeps a withdrawn pokemon in the file until the save is written", async () => {
    const e = await open("e");
    const bank = newBank();
    deposit(bank, e, mon(e, 25), { box: 0, slot: 5 });
    const out = withdraw(bank, { box: 0, slot: 5 });
    expect(out?.portable.species).toBe(25);
    expect(count(bank)).toBe(0);
    const crashed = readBank(writeBank(bank));
    expect(count(crashed)).toBe(1);
    expect(crashed.boxes[0].slots[0]?.portable.species).toBe(25);
    settle(bank, new Set([out!.id]));
    expect(count(readBank(writeBank(bank)))).toBe(0);
    expect(withdraw(bank, { box: 0, slot: 5 })).toBeNull();
  });

  it("only lets go of the ones that went into the save that got written", async () => {
    const e = await open("e");
    const bank = newBank();
    deposit(bank, e, mon(e, 25), { box: 0, slot: 0 });
    deposit(bank, e, mon(e, 133), { box: 0, slot: 1 });
    const first = withdraw(bank, { box: 0, slot: 0 })!;
    const later = withdraw(bank, { box: 0, slot: 1 })!;
    settle(bank, new Set([first.id]));
    expect(bank.held?.map((x) => x.id)).toEqual([later.id]);
  });

  it("puts everything back when the save they went into is dropped", async () => {
    const e = await open("e");
    const bank = newBank();
    deposit(bank, e, mon(e, 25), { box: 0, slot: 3 });
    const out = withdraw(bank, { box: 0, slot: 3 })!;
    const came = deposit(bank, e, mon(e, 133), { box: 0, slot: 4 }) as Entry;
    release(bank, new Map([[out.id, { box: 0, slot: 3 }]]));
    unplace(bank, new Set([came.id]));
    expect(bank.boxes[0].slots[3]?.id).toBe(out.id);
    expect(bank.boxes[0].slots[4]).toBeNull();
    expect(bank.held).toEqual([]);
  });

  it("doesn't duplicate a deposit that went back into the save before it was dropped, even when full", async () => {
    const e = await open("e");
    const bank = newBank();
    const came = deposit(bank, e, mon(e, 25), { box: 0, slot: 0 }) as Entry;
    withdraw(bank, { box: 0, slot: 0 });
    const filler = { ...came };
    for (const box of bank.boxes) box.slots = box.slots.map(() => ({ ...filler, id: Math.random().toString(36) }));
    const before = count(bank);
    unplace(bank, new Set([came.id]));
    release(bank, new Map([[came.id, { box: 0, slot: 0 }]]));
    expect(rehome(bank)).toBe(0);
    expect(count(bank)).toBe(before);
    expect(bank.held).toEqual([]);
    expect(bank.boxes.flatMap((b) => b.slots).some((x) => x?.id === came.id)).toBe(false);
  });

  it("never drops a held pokemon when the bank is full, it waits for room", async () => {
    const e = await open("e");
    const bank = newBank();
    deposit(bank, e, mon(e, 25), { box: 0, slot: 0 });
    const out = withdraw(bank, { box: 0, slot: 0 })!;
    const filler = bank.held![0];
    for (const box of bank.boxes) box.slots = box.slots.map(() => ({ ...filler, id: Math.random().toString(36) }));
    const full = readBank(writeBank(bank));
    expect(full.held?.map((x) => x.id)).toEqual([out.id]);
    full.boxes[7].slots[2] = null;
    expect(rehome(full)).toBe(0);
    expect((full.boxes[7].slots[2] as Entry | null)?.id).toBe(out.id);
  });
});

describe("eggs", () => {
  it("go in, come back out into the same kind of game and nowhere else", async () => {
    const e = await open("e");
    const bank = newBank();
    const egg = mon(e, 172);
    egg.isEgg = true;
    egg.dirty = true;
    const got = deposit(bank, e, egg, { box: 0, slot: 0 }) as Entry;
    expect(got.egg).toBe(true);
    const back = rebuild(got, await open("frlg"));
    expect(back.mon?.isEgg).toBe(true);
    expect(rebuild(got, await open("hgss")).reason).toMatch(/same kind of game/);
  });
});

describe("picking up after a crash", () => {
  // one deposited from the save and one withdrawn into it, then arca stopped before the bank caught up
  const midway = async (hash?: string) => {
    const e = await open("e");
    const bank = newBank();
    const out = deposit(bank, e, mon(e, 25), { box: 0, slot: 0 }) as Entry;
    withdraw(bank, { box: 0, slot: 0 });
    const came = deposit(bank, e, mon(e, 133), { box: 0, slot: 1 }) as Entry;
    bank.pending = { held: [{ id: out.id, box: 0, slot: 0 }], placed: [came.id], file: "C:/saves/e.sav", ...(hash ? { hash, before: "old" } : {}) };
    const back = readBank(writeBank(bank));
    return { back, out, came };
  };
  const ids = (b: Bank) => b.boxes.flatMap((x) => x.slots).filter(Boolean).map((x) => x!.id);

  it("keeps pending moves in the file and leaves their pokemon alone until it knows", async () => {
    const { back, out } = await midway("abc");
    expect(back.pending?.hash).toBe("abc");
    expect(back.held?.map((x) => x.id)).toEqual([out.id]);
  });

  it("puts everything back when the game was never written", async () => {
    const { back, out, came } = await midway();
    expect(reconcile(back, null)).toBe("undone");
    expect(ids(back)).toEqual([out.id]);
    expect(ids(back)).not.toContain(came.id);
    expect(back.pending).toBeUndefined();
  });

  it("puts everything back when the game file is still what it was before the write", async () => {
    const { back, out, came } = await midway("abc");
    expect(reconcile(back, "old")).toBe("undone");
    expect(ids(back)).toEqual([out.id]);
    expect(ids(back)).not.toContain(came.id);
  });

  it("lets go of withdrawals once the game file holds what arca wrote", async () => {
    const { back, came } = await midway("abc");
    expect(reconcile(back, "abc")).toBe("done");
    expect(ids(back)).toEqual([came.id]);
    expect(back.held).toEqual([]);
  });

  it("puts back anything moved after a write, even when that write landed", async () => {
    const e = await open("e");
    const bank = newBank();
    const early = deposit(bank, e, mon(e, 25), { box: 0, slot: 0 }) as Entry;
    const late = deposit(bank, e, mon(e, 133), { box: 0, slot: 1 }) as Entry;
    withdraw(bank, { box: 0, slot: 0 });
    withdraw(bank, { box: 0, slot: 1 });
    bank.pending = {
      held: [{ id: early.id, box: 0, slot: 0 }, { id: late.id, box: 0, slot: 1 }],
      placed: [],
      file: "C:/saves/e.sav",
      hash: "new",
      before: "old",
      covers: { held: [early.id], placed: [] },
    };
    const back = readBank(writeBank(bank));
    expect(reconcile(back, "new")).toBe("done");
    expect(ids(back)).toEqual([late.id]);
    expect(back.held).toEqual([]);
  });

  it("keeps every copy when it can't tell", async () => {
    const { back, out, came } = await midway("abc");
    expect(reconcile(back, "something else")).toBe("unsure");
    const other = (await midway("abc")).back;
    expect(reconcile(other, null)).toBe("unsure");
    expect(ids(back).sort()).toEqual([out.id, came.id].sort());
  });
});

describe("taking a newer bank from the cloud", () => {
  it("only takes it over a bank that's unchanged, or one that never synced and has nothing in it", async () => {
    const s = await openSave(BUILDERS.e(), "e.sav");
    const m = s.blank();
    s.setSpecies(m, 25);
    s.setLevel(m, 10);
    m.dirty = true;
    s.fixup(m);
    const bank = newBank();
    expect(takesCloud(bank, false, false)).toBe(true);
    deposit(bank, s, m, { box: 0, slot: 0 });
    expect(takesCloud(bank, false, false)).toBe(false);
    expect(takesCloud(bank, true, true)).toBe(true);
    // the last pokemon got taken out here and that isn't backed up yet, so a remote change is a real conflict
    bank.boxes[0].slots[0] = null;
    expect(takesCloud(bank, true, false)).toBe(false);
    expect(takesCloud(bank, true, true)).toBe(true);
  });

  it("a new bank and the same bank read back from disk look the same to sync", () => {
    expect(syncText(readBank(writeBank(newBank())))).toBe(syncText(newBank()));
  });
});
