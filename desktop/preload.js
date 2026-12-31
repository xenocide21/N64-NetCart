// The small API the window may use (contextIsolation keeps Node out of the page).
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("host", {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  setSettings: (s) => ipcRenderer.invoke("settings:set", s),
  addresses: () => ipcRenderer.invoke("net:addresses"),
  paths: () => ipcRenderer.invoke("app:paths"),
  aresWorks: (native, rom, known, picture) => ipcRenderer.invoke("engine:works", native, rom, known, picture),
  chooseRom: () => ipcRenderer.invoke("rom:choose"),
  chooseRomDir: () => ipcRenderer.invoke("rom:chooseDir"),
  listRoms: (dir) => ipcRenderer.invoke("rom:list", dir),
  readRom: (file) => ipcRenderer.invoke("rom:read", file),
  recordDir: (dir) => ipcRenderer.invoke("record:dir", dir),
  chooseRecordDir: (dir) => ipcRenderer.invoke("record:choose", dir),
  openRecordDir: (dir) => ipcRenderer.invoke("record:open", dir),
  identifyPad: (id, taken) => ipcRenderer.invoke("pad:identify", id, taken),
  fullscreen: (on) => ipcRenderer.invoke("window:fullscreen", on),
  setTitle: (t) => ipcRenderer.invoke("window:title", t),
});
