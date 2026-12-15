import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const { makeSaves } = createRequire(import.meta.url)("../electron/saves.cjs") as {
  makeSaves(dir: string): { remember(file: string, data: Uint8Array): void; write(file: string, data: Uint8Array): boolean };
};

describe("writing saves", () => {
  const dir = mkdtempSync(join(tmpdir(), "arca-saves-"));
  const file = join(dir, "emerald.sav");
  const backups = join(dir, "backups");

  it("writes a save it opened and keeps the old one", () => {
    writeFileSync(file, "old");
    const s = makeSaves(backups);
    s.remember(file, readFileSync(file));
    s.write(file, new TextEncoder().encode("new"));
    expect(readFileSync(file, "utf8")).toBe("new");
    expect(readdirSync(backups).map((f) => readFileSync(join(backups, f), "utf8"))).toEqual(["old"]);
    s.write(file, new TextEncoder().encode("newer"));
    expect(readFileSync(file, "utf8")).toBe("newer");
  });

  it("won't write over progress the game saved in the meantime", () => {
    writeFileSync(file, "start");
    const s = makeSaves(backups);
    s.remember(file, readFileSync(file));
    writeFileSync(file, "the game saved here");
    expect(() => s.write(file, new TextEncoder().encode("arca"))).toThrow(/changed on disk/);
    expect(readFileSync(file, "utf8")).toBe("the game saved here");
  });

  it("only writes saves that were picked", () => {
    expect(() => makeSaves(backups).write(join(dir, "other.sav"), new Uint8Array([1]))).toThrow(/only write saves you opened/);
    rmSync(dir, { recursive: true, force: true });
  });
});
