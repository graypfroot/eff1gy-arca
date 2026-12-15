const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const fs = require("node:fs");
const { makeSaves, keep, writeSafe } = require("./saves.cjs");
const path = require("node:path");

const DEV = process.argv.includes("--dev");
const MAX_SAVE = 64 * 1024 * 1024;
let win = null;
let dirty = false;
let saves = null;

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
  if (fs.statSync(file).size > MAX_SAVE) throw new Error("File is too large to be a save");
  const data = fs.readFileSync(file);
  (saves ??= makeSaves(path.join(home(), "save-backups"))).remember(file, data);
  return { path: file, name: path.basename(file), data: new Uint8Array(data) };
});

ipcMain.handle("save:write", (_e, file, data) => (saves ??= makeSaves(path.join(home(), "save-backups"))).write(file, data));

ipcMain.handle("app:folder", () => home());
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
if (!app.requestSingleInstanceLock()) {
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
