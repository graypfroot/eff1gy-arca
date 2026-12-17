const { contextBridge, ipcRenderer, webFrame } = require("electron");

// the same names eff1gy's console and emulator pickers already call
contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  read: (file) => ipcRenderer.invoke("file:read", file),
  scanEmulators: (extra) => ipcRenderer.invoke("emu:scan", extra),
  pickFolder: () => ipcRenderer.invoke("emu:folder"),
  linkFind: (hosts) => ipcRenderer.invoke("link:find", hosts),
  setZoom: (zoom) => webFrame.setZoomFactor(zoom),
  linkInstall: (hosts, typed) => ipcRenderer.invoke("link:install", hosts, typed),
  linkStopInstall: () => ipcRenderer.invoke("link:stopInstall"),
  onLinkInstalling: (fn) => {
    const heard = (_e, step) => fn(step);
    ipcRenderer.on("link:installing", heard);
    return () => ipcRenderer.removeListener("link:installing", heard);
  },
  linkList: (host, port, code) => ipcRenderer.invoke("link:list", host, port, code),
  linkGet: (host, port, id, media, code) => ipcRenderer.invoke("link:get", host, port, id, media, code),
  linkPut: (host, port, id, media, data, code) => ipcRenderer.invoke("link:put", host, port, id, media, data, code),
});

contextBridge.exposeInMainWorld("arca", {
  loadBank: () => ipcRenderer.invoke("bank:load"),
  saveBank: (text) => ipcRenderer.invoke("bank:save", text),
  openSave: () => ipcRenderer.invoke("save:open"),
  writeSave: (file, data) => ipcRenderer.invoke("save:write", file, data),
  saveHash: (file) => ipcRenderer.invoke("save:hash", file),
  folder: () => ipcRenderer.invoke("app:folder"),
  setDirty: (on) => ipcRenderer.send("app:dirty", !!on),
  checkBank: (list) => ipcRenderer.invoke("bank:check", list),
  takeInbox: () => ipcRenderer.invoke("inbox:take"),
  inboxDone: (names) => ipcRenderer.invoke("inbox:done", names),
  openInEff1gy: (file) => ipcRenderer.invoke("eff1gy:open", file),
  getCloud: () => ipcRenderer.invoke("cloud:get"),
  setCloud: (value) => ipcRenderer.invoke("cloud:set", value),
  onUpdate: (fn) => ipcRenderer.on("update", (_e, info) => fn(info)),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  checkUpdates: () => ipcRenderer.invoke("update:check"),
  updateState: () => ipcRenderer.invoke("update:state"),
  version: () => ipcRenderer.invoke("app:version"),
});
