import { describe, expect, it } from "vitest";
import { openSave, type SaveFile } from "../eff1gy/src/lib";
import { BUILDERS } from "../eff1gy/tests/all-fixtures";
import { checkEntries } from "../checker/checker";
import { deposit, newBank, type Entry } from "../src/bank";

const open = (kind: string) => openSave(BUILDERS[kind](), `${kind}.sav`);
const entryOf = (s: SaveFile, make: (m: ReturnType<SaveFile["blank"]>) => void) => {
  const bank = newBank();
  const m = s.blank();
  s.setSpecies(m, 25);
  s.setLevel(m, 30);
  make(m);
  m.dirty = true;
  s.fixup(m);
  return deposit(bank, s, m, { box: 0, slot: 0 }) as Entry;
};

describe("legality in the bank", () => {
  it("flags a move the pokemon can't have", async () => {
    const s = await open("sv");
    const e = entryOf(s, (m) => {
      s.setMove(m, 0, 85);
      s.setMove(m, 1, 620);
    });
    const [r] = await checkEntries([e]);
    expect(r.issues.some((x) => x.severe && /move|Dragon Ascent/i.test(x.text))).toBe(true);
  }, 60000);

  it("says when something can't be read at all", async () => {
    const [r] = await checkEntries([{ id: "x", ext: "pk8", data: btoa("nope"), game: "Sword" }]);
    expect(r.issues[0].text).toBe("Can't be read");
  }, 60000);
});
