const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const DEV = process.argv.includes("--dev");
const MAX_SAVE = 64 * 1024 * 1024;
const KEEP = 30;
let win = null;
const picked = new Set();

const home = () => app.getPath("userData");
const bankFile = () => path.join(home(), "bank.arca");
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");

function keep(dir, prefix, data) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${prefix}${stamp()}`), data);
  const old = fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).sort();
  for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(dir, f), { force: true });
}

function writeSafe(file, data) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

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
  if (fs.statSync(file).size > MAX_SAVE) throw new Error("File is too large to be a save");
  picked.add(file);
  return { path: file, name: path.basename(file), data: new Uint8Array(fs.readFileSync(file)) };
});

ipcMain.handle("save:write", (_e, file, data) => {
  if (!picked.has(file)) throw new Error("Arca can only write saves you opened");
  if (fs.existsSync(file)) keep(path.join(home(), "save-backups"), `${path.basename(file)}.`, fs.readFileSync(file));
  writeSafe(file, Buffer.from(data));
  return true;
});

ipcMain.handle("app:folder", () => home());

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
  if (value && typeof value.number === "string") writeSafe(cloudFile(), JSON.stringify({ number: value.number, etag: typeof value.etag === "string" ? value.etag : null }));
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
    icon: path.join(__dirname, "..", "assets", "logo.png"),
    backgroundColor: "#16161a",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://github.com/graypfroot/")) void shell.openExternal(url);
    return { action: "deny" };
  });
  if (DEV) win.loadURL("http://localhost:5190");
  else win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
}

app.whenReady().then(() => {
  open();
  setupUpdater();
});
app.on("window-all-closed", () => app.quit());
