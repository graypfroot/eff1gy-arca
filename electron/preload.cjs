const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("arca", {
  loadBank: () => ipcRenderer.invoke("bank:load"),
  saveBank: (text) => ipcRenderer.invoke("bank:save", text),
  openSave: () => ipcRenderer.invoke("save:open"),
  writeSave: (file, data) => ipcRenderer.invoke("save:write", file, data),
  folder: () => ipcRenderer.invoke("app:folder"),
});
