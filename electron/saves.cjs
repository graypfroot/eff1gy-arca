const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const KEEP = 30;
const hashOf = (data) => createHash("sha256").update(data).digest("hex");
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

function keep(dir, prefix, data) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${prefix}${stamp()}-${process.hrtime.bigint()}`), data);
  const old = fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).sort();
  for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true });
}

function writeSafe(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

// remembers what each picked save looked like so arca never writes over progress made somewhere else
function makeSaves(backupDir) {
  const picked = new Map();
  return {
    remember(file, data) {
      picked.set(file, hashOf(data));
    },
    write(file, data) {
      if (!picked.has(file)) throw new Error("Arca can only write saves you opened");
      const now = fs.existsSync(file) ? fs.readFileSync(file) : null;
      if (now && hashOf(now) !== picked.get(file)) {
        throw new Error("This save changed on disk after Arca opened it, probably the game or Eff1gy saved it. Nothing was written. Open it again to pick up the new version.");
      }
      if (now) keep(backupDir, `${path.basename(file)}.`, now);
      const bytes = Buffer.from(data);
      writeSafe(file, bytes);
      picked.set(file, hashOf(bytes));
      return true;
    },
  };
}

module.exports = { makeSaves, keep, writeSafe };
