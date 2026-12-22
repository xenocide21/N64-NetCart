// NetCart Desktop: the Electron main process. It owns the window, the
// settings file and file dialogs. The emulator, the NetCart model and the
// network all run in a worker inside the window (renderer/emu-worker.js).
"use strict";
const { app, BrowserWindow, ipcMain, dialog, Menu, shell } = require("electron");
const fs = require("fs"), path = require("path"), os = require("os");

// The threaded emulator core shares its memory between threads, which needs
// SharedArrayBuffer; pages from file:// are not cross-origin isolated, so
// switch it on for the app.
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");

// a separate settings/saves folder, e.g. to run two copies on one PC for testing
if (process.env.NETCART_USER_DATA) app.setPath("userData", path.resolve(process.env.NETCART_USER_DATA));

const SETTINGS = () => path.join(app.getPath("userData"), "settings.json");
const DEFAULTS = {
  rom: "", name: "", port: 6464, joinAddress: "", recentServers: [],
  scale: "fit", smoothing: true, volume: 0.8, showFps: true,
};

function loadSettings() {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS(), "utf8")) }; }
  catch (e) { return { ...DEFAULTS }; }
}
function saveSettings(s) {
  const clean = { ...DEFAULTS, ...s };
  fs.mkdirSync(path.dirname(SETTINGS()), { recursive: true });
  fs.writeFileSync(SETTINGS(), JSON.stringify(clean, null, 2));
  return clean;
}

function localAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === "IPv4" && !a.internal) out.push({ name, address: a.address });
  }
  return out;
}

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1024, height: 800, minWidth: 640, minHeight: 520,
    backgroundColor: "#0b1220", title: "NetCart Desktop",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,                  // needed for Node in the worker
      nodeIntegrationInWorker: true,   // the emulator worker needs UDP sockets
      backgroundThrottling: false,     // keep the game (and the netplay link) running when unfocused
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  if (process.env.NETCART_DEVTOOLS) win.webContents.openDevTools({ mode: "detach" });
}

ipcMain.handle("settings:get", () => loadSettings());
ipcMain.handle("settings:set", (e, s) => saveSettings(s));
ipcMain.handle("net:addresses", () => localAddresses());
ipcMain.handle("app:paths", () => {
  // the core is unpacked from the app archive so it can be loaded from disk
  const base = __dirname.replace(/app\.asar$/, "app.asar.unpacked");
  return { core: path.join(base, "vendor", "core", "n64.js"),
           coreFast: path.join(base, "vendor", "core-mt", "n64.js"),
           netcart: path.join(__dirname, "vendor", "emu", "netcart-esp32.js"),
           net: path.join(__dirname, "net"),
           saves: path.join(app.getPath("userData"), "saves"),
           version: app.getVersion() };
});
ipcMain.handle("rom:choose", async () => {
  const r = await dialog.showOpenDialog(win, {
    title: "Choose an N64 ROM", properties: ["openFile"],
    filters: [{ name: "N64 ROMs", extensions: ["z64", "n64", "v64"] }, { name: "All files", extensions: ["*"] }],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("rom:read", (e, file) => {
  const b = fs.readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
});
ipcMain.handle("window:fullscreen", (e, on) => {
  win.setFullScreen(on === undefined ? !win.isFullScreen() : !!on);
  return win.isFullScreen();
});
ipcMain.handle("window:title", (e, t) => win.setTitle(t ? `${t} - NetCart Desktop` : "NetCart Desktop"));

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());
