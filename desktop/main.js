// NetCart Desktop: the Electron main process. It owns the window, the
// settings file and file dialogs. The emulator, the NetCart model and the
// network all run in a worker inside the window (renderer/emu-worker.js).
"use strict";
const recordings = require("./recordings");
const { lookup } = require("./opx/controllers");
const { app, BrowserWindow, ipcMain, dialog, Menu, powerMonitor, shell } = require("electron");
const fs = require("fs"), path = require("path"), os = require("os"), { execFile } = require("child_process");

// The threaded emulator core shares its memory between threads, which needs
// SharedArrayBuffer; pages from file:// are not cross-origin isolated, so
// switch it on for the app.
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");

// a separate settings/saves folder, e.g. to run two copies on one PC for testing
if (process.env.NETCART_USER_DATA) app.setPath("userData", path.resolve(process.env.NETCART_USER_DATA));

// A test version (0.3.0-test.1) keeps settings and saves of its own: a copy of
// the normal ones, made the first time it starts. The normal ones stay as they are.
if (/-test/.test(app.getVersion()) && !process.env.NETCART_USER_DATA) {
  const normal = app.getPath("userData"), own = normal + " (test)";
  if (!fs.existsSync(own)) {
    fs.mkdirSync(own, { recursive: true });
    for (const f of ["settings.json", "saves"]) {
      try { fs.cpSync(path.join(normal, f), path.join(own, f), { recursive: true }); } catch (e) {}
    }
  }
  app.setPath("userData", own);
}

const SETTINGS = () => path.join(app.getPath("userData"), "settings.json");
const DEFAULTS = {
  rom: "", romDir: "", name: "", port: 6464, joinAddress: "", recentServers: [],
  core: "auto", picture: "1", scale: "fit", smoothing: true, volume: 0.8, showFps: true,
  quickCapture: 0, recordDir: "",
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

// ---- ROM library: every playable N64 ROM in a folder (and its subfolders)
const ROM_EXT = /\.(z64|n64|v64)$/i;
const MAX_DEPTH = 4, MAX_ROMS = 5000;

// A ROM's first word tells its byte order: big-endian .z64, half-word
// swapped .v64, or word swapped .n64. Anything else is not an N64 ROM.
const ORDER = { 0x80371240: "z64", 0x37804012: "v64", 0x40123780: "n64" };
function toNative(buf, order) {
  const b = Buffer.from(buf);
  if (order === "v64") b.swap16();
  else if (order === "n64") b.swap32();
  return b;
}

// Title from the header (0x20, 20 bytes), and whether the ROM carries the
// "ORION-NETCART:<spec>:<title>" tag NetCart games append at their end.
async function romInfo(file) {
  const fh = await fs.promises.open(file, "r");
  try {
    const { size } = await fh.stat();
    if (size < 0x1000) return null;
    const head = Buffer.alloc(0x40);
    await fh.read(head, 0, 0x40, 0);
    const order = ORDER[head.readUInt32BE(0)];
    if (!order) return null;
    const title = toNative(head, order).subarray(0x20, 0x34).toString("latin1").replace(/[^\x20-\x7e]/g, "").trim();
    const tail = Buffer.alloc(Math.min(512, size));
    await fh.read(tail, 0, tail.length, size - tail.length);
    const m = /ORION-NETCART:\d+:([\x20-\x7e]*)/.exec(toNative(tail, order).toString("latin1"));
    return { path: file, file: path.basename(file), title: (m && m[1].trim()) || title, size, netcart: !!m };
  } finally { await fh.close(); }
}

async function listRoms(dir) {
  const roms = [];
  if (!dir) return { roms, error: null };
  try { await fs.promises.access(dir); } catch (e) { return { roms, error: `The folder ${dir} is not there any more.` }; }
  const walk = async (d, depth) => {
    let entries = [];
    try { entries = await fs.promises.readdir(d, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of entries) {
      if (roms.length >= MAX_ROMS || ent.name.startsWith(".")) continue;
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) { if (depth < MAX_DEPTH) await walk(p, depth + 1); }
      else if (ent.isFile() && ROM_EXT.test(ent.name)) {
        try { const info = await romInfo(p); if (info) roms.push(info); } catch (e) {}
      }
    }
  };
  await walk(dir, 0);
  roms.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }) || a.file.localeCompare(b.file));
  return { roms, error: null };
}

// What happened since the app started, for reports: log.txt next to settings.json
const logLine = (text) => { try { fs.appendFileSync(path.join(app.getPath("userData"), "log.txt"), `${new Date().toLocaleTimeString("en-GB")} ${text}\n`); } catch (e) {} };
function startLog() {
  try { fs.mkdirSync(app.getPath("userData"), { recursive: true }); fs.rmSync(path.join(app.getPath("userData"), "log.txt"), { force: true }); } catch (e) {}
  logLine(`NetCart Desktop ${app.getVersion()}, Electron ${process.versions.electron}, ${process.platform} ${process.getSystemVersion()} ${process.arch}`);
  logLine(`${(os.cpus()[0] || {}).model}, ${os.cpus().length} threads, ${Math.round(os.totalmem() / 2 ** 30)} GB memory`);
  app.getGPUInfo("complete").then((g) => logLine(`graphics: ${JSON.stringify(g.gpuDevice)} ${(g.auxAttributes || {}).glRenderer || ""}`)).catch(() => {});
}

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1024, height: 800, minWidth: 800, minHeight: 600,
    backgroundColor: "#0b1220", title: "NetCart Desktop",
    icon: path.join(__dirname, "renderer", process.platform === "win32" ? "icon.ico" : "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,                  // needed for Node in the worker
      nodeIntegrationInWorker: true,   // the emulator worker needs UDP sockets
      backgroundThrottling: false,     // keep the game (and the netplay link) running when unfocused
    },
  });
  // a Mac app without a menu has no Cmd+Q, and no copy and paste in text boxes
  Menu.setApplicationMenu(process.platform !== "darwin" ? null : Menu.buildFromTemplate([
    { role: "appMenu" }, { role: "editMenu" },
    { label: "Window", submenu: [{ role: "minimize" }, { role: "togglefullscreen" }, { role: "close" }] },
  ]));
  // The window reads original Xbox controllers over USB (renderer/xid.js). It
  // only ever loads the app's own pages.
  win.webContents.session.setDevicePermissionHandler((d) => d.deviceType === "usb" && d.origin.startsWith("file:"));
  let lines = 0;
  win.webContents.on("console-message", (e) => { if (lines++ < 2000) logLine(e.message); });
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
           native: path.join(base, "vendor", "native", "netcart-ares.node"),
           opx: path.join(__dirname, "opx", "host.js"),
           netcart: path.join(__dirname, "vendor", "emu", "netcart-esp32.js"),
           net: path.join(__dirname, "net"),
           saves: path.join(app.getPath("userData"), "saves"),
           version: app.getVersion() };
});
// Macs: does the native engine get along with this one's graphics? A trial in
// another process (native/try.js) says. Answers true or false, or what a yes
// holds for (the window keeps that: known), so it is asked once per version and
// picture setting.
const aresTrials = {};
ipcMain.handle("engine:works", (e, native, rom, known, picture) => {
  if (process.platform !== "darwin" || !fs.existsSync(native)) return true;
  const key = `${app.getVersion()} ${os.release()}${picture === "1" ? "" : ` ${picture}`}`;
  if (known === key) return true;
  aresTrials[key] = aresTrials[key] || new Promise((done) => {
    execFile(process.execPath, [path.join(path.dirname(native), "try.js"), native, rom, picture], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NETCART_VULKAN_LOG: "1", MVK_CONFIG_LOG_LEVEL: "3" }, timeout: 180000, maxBuffer: 16 << 20 }, (err, out, text) => {
      // translating its drawing programs for an old graphics chip can take minutes the first time
      logLine(`ares trial, picture ${picture}: ${!err ? "works" : err.killed ? "stopped, it took too long" : `failed, ${err.signal || err.code}`}\n${out}${text}`);
      done(err ? false : key);
    });
  });
  return aresTrials[key];
});
ipcMain.handle("rom:choose", async () => {
  const r = await dialog.showOpenDialog(win, {
    title: "Choose an N64 ROM", properties: ["openFile"],
    filters: [{ name: "N64 ROMs", extensions: ["z64", "n64", "v64"] }, { name: "All files", extensions: ["*"] }],
  });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("rom:chooseDir", async () => {
  const r = await dialog.showOpenDialog(win, { title: "Choose your ROM folder", properties: ["openDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("rom:list", (e, dir) => listRoms(dir));
ipcMain.handle("rom:read", (e, file) => {
  const b = fs.readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
});
// where recordings go: "NetCart Desktop" in the user's Videos folder, or their choice
const recordDir = (dir) => dir || path.join(app.getPath("videos"), "NetCart Desktop");
ipcMain.handle("record:dir", (e, dir) => recordDir(dir));
ipcMain.handle("record:choose", async (e, dir) => {
  const r = await dialog.showOpenDialog(win, { title: "Choose a folder for recordings", defaultPath: recordDir(dir), properties: ["openDirectory", "createDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle("record:open", (e, dir) => { const d = recordDir(dir); fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });
ipcMain.handle("rom:title", async (e, file) => { try { return ((await romInfo(file)) || {}).title || null; } catch (err) { return null; } });
ipcMain.handle("recordings:list", (e, dir) => recordings.list(recordDir(dir)));
ipcMain.handle("recordings:rename", (e, dir, file, name) => recordings.rename(recordDir(dir), file, String(name)));
ipcMain.handle("recordings:trash", (e, dir, file) => recordings.trash(recordDir(dir), file, (f) => shell.trashItem(f)));
ipcMain.handle("recordings:show", (e, dir, file) => shell.showItemInFolder(recordings.own(recordDir(dir), file)));
ipcMain.handle("pad:identify", (e, id, taken) => lookup(id, taken));
ipcMain.handle("window:fullscreen", (e, on) => {
  win.setFullScreen(on === undefined ? !win.isFullScreen() : !!on);
  return win.isFullScreen();
});
ipcMain.handle("window:title", (e, t) => win.setTitle(t ? `${t} - NetCart Desktop` : "NetCart Desktop"));

// A ROM named on the command line ("NetCart Desktop" game.z64) becomes the
// chosen game, and its folder the ROM folder if none is set: a game can ship
// with the app and a one-click launcher.
function romFromArgs() {
  const args = process.argv.slice(app.isPackaged ? 1 : 2);
  for (const a of args) {
    if (a.startsWith("-") || !/\.(z64|n64|v64)$/i.test(a)) continue;
    const p = path.resolve(a);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

app.whenReady().then(() => {
  const rom = romFromArgs();
  if (rom) {
    const s = loadSettings();
    saveSettings({ ...s, rom, romDir: s.romDir || path.dirname(rom) });
  }
  startLog();
  for (const what of ["suspend", "resume", "lock-screen", "unlock-screen"]) powerMonitor.on(what, () => logLine(`the PC: ${what}`));
  createWindow();
});
app.on("window-all-closed", () => app.quit());
