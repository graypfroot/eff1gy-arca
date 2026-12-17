const { app, BrowserWindow, dialog, ipcMain, net, shell } = require("electron");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { makeSaves, keep, writeSafe } = require("./saves.cjs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const link = require("../eff1gy/electron/link.cjs");
const { answerInstalls } = require("../eff1gy/electron/install.cjs");
const { findSaves } = require("../eff1gy/electron/emulators.cjs");

const DEV = process.argv.includes("--dev");
const MAX_SAVE = 64 * 1024 * 1024;
let win = null;
let dirty = false;
let saves = null;
const readable = new Set();
const folders = new Set();
const savesOf = () => (saves ??= makeSaves(path.join(home(), "save-backups")));

function readPicked(file) {
  if (fs.statSync(file).size > MAX_SAVE) throw new Error("File is too large to be a save");
  const data = fs.readFileSync(file);
  savesOf().remember(file, data);
  return { path: file, name: path.basename(file), data: new Uint8Array(data) };
}

const home = () => app.getPath("userData");
const bankFile = () => path.join(home(), "bank.arca");

ipcMain.handle("bank:load", () => (fs.existsSync(bankFile()) ? fs.readFileSync(bankFile(), "utf8") : null));

ipcMain.handle("bank:save", (_e, text) => {
  if (typeof text !== "string") throw new Error("bad bank");
  fs.mkdirSync(home(), { recursive: true });
  if (fs.existsSync(bankFile())) keep(path.join(home(), "backups"), "bank-", fs.readFileSync(bankFile()));
  writeSafe(bankFile(), text);
  return true;
});

ipcMain.handle("save:open", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: [{ name: "Save files", extensions: ["sav", "dat", "bin", "main", "dsv", "srm", "*"] }] });
  const file = r.canceled ? null : r.filePaths[0];
  if (!file) return null;
  readable.add(file);
  return readPicked(file);
});

ipcMain.handle("save:write", (_e, file, data) => savesOf().write(file, data));

// emulator saves and console saves come through the same code eff1gy uses
ipcMain.handle("emu:scan", async (_e, extra) => {
  const dirs = Array.isArray(extra) ? extra.map(String).filter((d) => folders.has(d)) : [];
  const found = await findSaves({ home: app.getPath("home"), appData: app.getPath("appData"), extra: dirs });
  for (const f of found) readable.add(f.path);
  return found;
});
ipcMain.handle("emu:folder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
  const dir = r.canceled ? null : r.filePaths[0];
  if (dir) folders.add(dir);
  return dir ?? null;
});
// just a fingerprint of a save file, so a restart can tell whether arca's last write to it happened. nothing else leaves here
ipcMain.handle("save:hash", (_e, file) => {
  if (typeof file !== "string") return null;
  try {
    if (fs.statSync(file).size > MAX_SAVE) return null;
    return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  } catch {
    return null;
  }
});
ipcMain.handle("file:read", (_e, file) => {
  if (typeof file !== "string" || !readable.has(file)) throw new Error("Arca can only open saves you picked");
  return readPicked(file);
});
ipcMain.handle("link:find", (_e, hosts) => link.find({ hosts: Array.isArray(hosts) ? hosts.map(String) : [] }));
answerInstalls(ipcMain, net);
ipcMain.handle("link:list", (_e, host, port, code) => link.list(String(host), Number(port), String(code ?? "")));
ipcMain.handle("link:get", async (_e, host, port, id, media, code) => new Uint8Array(await link.get(String(host), Number(port), String(id), Number(media), String(code ?? ""))));
ipcMain.handle("link:put", (_e, host, port, id, media, data, code) => link.put(String(host), Number(port), String(id), Number(media), Buffer.from(data), String(code ?? "")));

ipcMain.handle("app:folder", () => home());

// eff1gy drops pokemon into this folder with send to arca
const inbox = () => path.join(home(), "inbox");
const inboxName = (n) => typeof n === "string" && /^[\w.-]{1,80}\.json$/.test(n) && path.basename(n) === n;
ipcMain.handle("inbox:take", () => {
  if (!fs.existsSync(inbox())) return [];
  return fs.readdirSync(inbox()).filter(inboxName).sort().slice(0, 500).flatMap((name) => {
    const file = path.join(inbox(), name);
    return fs.statSync(file).size <= 64 * 1024 ? [{ name, text: fs.readFileSync(file, "utf8") }] : [];
  });
});
ipcMain.handle("inbox:done", (_e, names) => {
  for (const n of Array.isArray(names) ? names : []) if (inboxName(n)) fs.rmSync(path.join(inbox(), n), { force: true });
  return true;
});
ipcMain.handle("eff1gy:open", async (_e, file) => {
  if (typeof file !== "string" || !readable.has(file)) throw new Error("Arca can only hand over saves you opened");
  if (!app.getApplicationNameForProtocol("eff1gy://")) throw new Error("Eff1gy isn't installed on this PC, or hasn't been opened yet");
  await shell.openExternal(`eff1gy://open?file=${encodeURIComponent(file)}`);
  return true;
});

let checker = null;
// the checker ships unpacked next to app.asar
const loadChecker = () => (checker ??= import(pathToFileURL(path.join(__dirname.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`).replace(/app\.asar$/, "app.asar.unpacked"), "checker", "checker.mjs")).href));
ipcMain.handle("bank:check", async (_e, list) => {
  if (!Array.isArray(list)) return [];
  loadChecker();
  return (await checker).checkEntries(list.slice(0, 4000).map((e) => ({ id: String(e.id), ext: String(e.ext), data: String(e.data), game: String(e.game) })));
});
ipcMain.on("app:dirty", (_e, on) => {
  dirty = !!on;
});

const cloudFile = () => path.join(home(), "cloud.json");
ipcMain.handle("cloud:get", () => {
  try {
    return JSON.parse(fs.readFileSync(cloudFile(), "utf8"));
  } catch {
    return null;
  }
});
ipcMain.handle("cloud:set", (_e, value) => {
  fs.mkdirSync(home(), { recursive: true });
  if (value && typeof value.number === "string") writeSafe(cloudFile(), JSON.stringify({ number: value.number, etag: typeof value.etag === "string" ? value.etag : null, synced: typeof value.synced === "string" ? value.synced : null }));
  else fs.rmSync(cloudFile(), { force: true });
  return true;
});

let updater = null;
let ready = null;
// windows and linux update in the background and swap in when you hit restart, mac just gets told
function setupUpdater() {
  if (!app.isPackaged) return;
  try {
    updater = require("electron-updater").autoUpdater;
  } catch {
    return;
  }
  updater.autoDownload = process.platform !== "darwin";
  updater.autoInstallOnAppQuit = true;
  updater.on("update-available", (i) => process.platform === "darwin" && win?.webContents.send("update", { version: i.version, mac: true }));
  updater.on("update-downloaded", (i) => {
    ready = i.version;
    win?.webContents.send("update", { version: i.version });
  });
  updater.on("error", () => {});
  const check = () => updater.checkForUpdates().catch(() => {});
  check();
  setInterval(check, 4 * 60 * 60 * 1000);
}

ipcMain.handle("update:install", () => {
  if (ready && updater) updater.quitAndInstall(true, true);
});

function open() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 900,
    minHeight: 600,
    title: "Eff1gy Arca",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    backgroundColor: "#16161a",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.on("close", (e) => {
    if (!dirty) return;
    const pick = dialog.showMessageBoxSync(win, {
      type: "warning",
      buttons: ["Go back", "Close anyway"],
      defaultId: 0,
      cancelId: 0,
      message: "The save you have open has changes you haven't saved.",
      detail: "Pokémon you put into Arca will also still be in the save file, and ones you took out go back into Arca. Save first so nothing ends up in two places.",
    });
    if (pick === 0) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://github.com/graypfroot/")) void shell.openExternal(url);
    return { action: "deny" };
  });
  if (DEV) win.loadURL("http://localhost:5190");
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
}

// two copies writing the same bank file would lose pokemon, so the second one just brings the first forward
if (process.argv.includes("--self-check")) {
  loadChecker()
    .then((c) => c.checkEntries([{ id: "x", ext: "pk8", data: "bm9wZQ==", game: "Sword" }]))
    .then((r) => "ok " + JSON.stringify(r))
    .catch((e) => "failed " + e?.message)
    .then((line) => fs.writeFileSync(path.join(app.getPath("temp"), "arca-self-check.txt"), line))
    .finally(() => app.exit(0));
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    open();
    setupUpdater();
  });
}
app.on("window-all-closed", () => app.quit());
