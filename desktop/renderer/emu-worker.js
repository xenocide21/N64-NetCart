// The emulator thread. One worker per play session: it loads the reference
// core, plugs in a NetCart (with the network model from emu/netcart-esp32.js),
// opens the UDP link (and, when hosting, the hub), and runs the game at the
// console's frame rate. Video frames and audio go to the window; controller
// state comes back from it.
"use strict";
/* global self, require, performance */
const fs = require("fs"), path = require("path");

let M = null, esp = null, medium = null, hub = null;
let running = false, paused = false, stopping = false;
let pad = { mask: 0, ax: 0, ay: 0 };
let savePath = null, sramSaved = null, lastSramCheck = 0;
let fps = 60, next = 0, frames = 0, fpsT0 = 0, fpsShown = 0;
let netState = null;

const post = (m, t) => self.postMessage(m, t || []);
const log = (text) => post({ type: "log", text });

// RetroPad bits the core reads with "independent C buttons" on (alt-map)
const CORE_VARS = {
  "mupen64plus-alt-map": "True",
  "mupen64plus-astick-deadzone": "0",       // the window applies its own deadzone
  "mupen64plus-astick-sensitivity": "100",  // full stick range (+-80)
  "mupen64plus-pak1": "none",
  // Draw every game in software (Angrylion RDP, CXD4 RSP). The core's
  // hardware renderer, GLideN64, needs a WebGL context on a page canvas, and
  // this worker has none, so commercial games failed to load ("libretro
  // frontend doesn't have OpenGL support"). libdragon homebrew already runs
  // on these two, so it is unchanged.
  "mupen64plus-rdp-plugin": "angrylion",
  "mupen64plus-rsp-plugin": "cxd4",
};

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === "start") start(m).catch(fail);
    else if (m.type === "input") pad = m;
    else if (m.type === "pause") { paused = !!m.on; next = performance.now(); }
    else if (m.type === "reset") { if (M) M._or_reset(); }
    else if (m.type === "stop") stop();
  } catch (err) { fail(err); }
};

function fail(err) {
  post({ type: "error", text: err && err.message ? err.message : String(err) });
  stop();
}

async function start(m) {
  const { paths } = m;
  M = await loadCore(paths, m.compat);
  for (const d of ["/system", "/saves", "/rom"]) try { M.FS.mkdir(d); } catch (e) {}
  M._or_init();
  for (const [k, v] of Object.entries(CORE_VARS)) M._or_set_var(M.stringToNewUTF8(k), M.stringToNewUTF8(v));

  const rom = new Uint8Array(m.rom);
  M.FS.writeFile("/rom/game.z64", rom);
  const p = M.stringToNewUTF8("/rom/game.z64");
  let ok;
  if (M._or_need_fullpath()) ok = M._or_load(p, 0, 0);
  else { const d = M._malloc(rom.length); M.HEAPU8.set(rom, d); ok = M._or_load(p, d, rom.length); }
  if (!ok) throw new Error("The emulator could not load this ROM.");
  fps = M._or_fps() || 60;

  // battery saves (SRAM / EEPROM / flash, whatever the core exposes)
  fs.mkdirSync(paths.saves, { recursive: true });
  savePath = path.join(paths.saves, path.basename(m.romName).replace(/\.[^.]+$/, "") + ".srm");
  loadSram();

  if (m.mode !== "offline") await startNet(m, paths);

  post({ type: "started", fps, aspect: M._or_aspect() || 4 / 3, sampleRate: M._or_sample_rate() || 44100,
         port: hub ? hub.port : null });
  running = true; next = fpsT0 = performance.now();
  loop();
}

// The threaded core (vendor/core-mt) is about 40% faster: the RDP draws on
// several threads. It needs SharedArrayBuffer and worker threads; if it
// cannot start, the single-threaded core runs instead. NETCART_CORE=compat
// forces the single-threaded one.
async function loadCore(paths, compat) {
  const open = async (file) => {
    const dir = path.dirname(file);
    const mod = await require(file)({ print: () => {}, printErr: () => {}, locateFile: (f) => path.join(dir, f) });
    return mod;
  };
  if (paths.coreFast && !compat && process.env.NETCART_CORE !== "compat" && fs.existsSync(paths.coreFast)
      && typeof SharedArrayBuffer === "function") {
    try {
      // a browser-only build: its threads are Web Workers (Electron has no
      // Node worker threads in a renderer), so it gets its files as URLs
      // and the wasm bytes directly (fetch cannot read file:// URLs)
      const dir = path.dirname(paths.coreFast);
      const url = (f) => require("url").pathToFileURL(path.join(dir, f)).href;
      const mod = await require(paths.coreFast)({
        print: () => {}, printErr: (t) => log("core: " + t),
        locateFile: (f) => url(f), mainScriptUrlOrBlob: url("n64.js"),
        wasmBinary: fs.readFileSync(path.join(dir, "n64.wasm")),
      });
      log("emulator: threaded core");
      post({ type: "core", name: "threaded" });
      return mod;
    } catch (e) { log(`emulator: threaded core failed (${e && e.message}), using the single-threaded core`); }
  }
  const mod = await open(paths.core);
  log("emulator: single-threaded core");
  post({ type: "core", name: "single-threaded" });
  return mod;
}

async function startNet(m, paths) {
  const { NetCartESP32 } = require(paths.netcart);
  const { UdpMedium } = require(path.join(paths.net, "udp-medium.js"));
  let host = m.host, port = m.port;
  if (m.mode === "host") {
    const { Hub } = require(path.join(paths.net, "hub.js"));
    hub = new Hub({ port: m.port, log: (t) => log("hub: " + t) });
    try { await hub.start(); }
    catch (e) { throw new Error(`Could not open UDP port ${m.port} for hosting (${e.code || e.message}). Is another copy already hosting on it?`); }
    host = "127.0.0.1"; port = hub.port;
  }
  medium = new UdpMedium({ host, port, log: (t) => log(t) });
  await medium.open();
  // a fresh, locally administered MAC each session, so two copies on one PC never clash
  const mac = new Uint8Array(6); crypto.getRandomValues(mac); mac[0] = (mac[0] & 0xfc) | 0x02;
  const name = (m.name || "").toUpperCase().replace(/[^\x20-\x7e]/g, "").slice(0, 16) || undefined;
  esp = new NetCartESP32({ Module: M, medium, mac, name, log: (t) => log("netcart: " + t) });
  esp.attach();
}

function loadSram() {
  const size = M._or_sram_size();
  if (!size || !fs.existsSync(savePath)) return;
  const b = fs.readFileSync(savePath);
  M.HEAPU8.set(b.subarray(0, size), M._or_sram());
  sramSaved = Uint8Array.from(M.HEAPU8.subarray(M._or_sram(), M._or_sram() + size));
}

function saveSram(force) {
  if (!M || !savePath) return;
  const size = M._or_sram_size();
  if (!size) return;
  const cur = M.HEAPU8.subarray(M._or_sram(), M._or_sram() + size);
  if (!force && sramSaved && cur.every((x, i) => x === sramSaved[i])) return;
  if (!sramSaved && cur.every((x) => x === 0)) return;   // nothing written yet
  sramSaved = Uint8Array.from(cur);
  try { fs.writeFileSync(savePath, sramSaved); } catch (e) { log(`could not write save: ${e.message}`); }
}

function runFrame(now) {
  M._or_set_joy(0, pad.mask >>> 0);
  M._or_set_analog(0, 0, 0, pad.ax | 0);
  M._or_set_analog(0, 0, 1, pad.ay | 0);
  M._or_run();
  const n = M._or_audio_frames();
  if (n > 0) {
    const a = new Int16Array(n * 2);
    a.set(new Int16Array(M.HEAPU8.buffer, M._or_audio(), n * 2));
    post({ type: "audio", samples: a }, [a.buffer]);
  }
  M._or_audio_clear();
  if (esp) esp.tick(now);
  frames++;
}

function sendFrame() {
  const w = M._or_fb_w(), h = M._or_fb_h();
  if (!w || !h) return;
  const px = new Uint8ClampedArray(w * h * 4);
  px.set(M.HEAPU8.subarray(M._or_fb(), M._or_fb() + w * h * 4));
  const u = new Uint32Array(px.buffer);
  for (let i = 0; i < u.length; i++) u[i] |= 0xff000000;     // opaque
  post({ type: "frame", w, h, data: px }, [px.buffer]);
}

function status(now) {
  if (now - fpsT0 < 1000) return;
  fpsShown = frames * 1000 / (now - fpsT0); frames = 0; fpsT0 = now;
  let net = null;
  if (esp) {
    const r = esp.roster.filter((x) => x && x.present).length;
    net = { connected: medium.connected, full: medium.full, rtt: medium.rtt, state: esp.state, players: r,
            hubPlayers: hub ? hub.nodes.size : null, port: hub ? hub.port : null };
  }
  post({ type: "status", fps: fpsShown, target: fps, net });
}

function loop() {
  if (!running) return;
  const now = performance.now(), period = 1000 / fps;
  if (paused) { status(now); setTimeout(loop, 50); return; }
  let ran = 0;
  while (now >= next && ran < 4) { runFrame(now); next += period; ran++; }
  if (now - next > 250) next = now;          // too far behind: drop time, don't spiral
  if (ran) sendFrame();
  if (now - lastSramCheck > 5000) { lastSramCheck = now; saveSram(false); }
  status(now);
  setTimeout(loop, Math.max(0, next - performance.now()));
}

function stop() {
  if (stopping) return;
  stopping = true; running = false;
  try { if (esp) esp.detach(); } catch (e) {}
  try { saveSram(false); } catch (e) {}
  try { if (medium) medium.close(); } catch (e) {}
  try { if (hub) hub.stop(); } catch (e) {}
  setTimeout(() => { post({ type: "stopped" }); self.close(); }, 100);
}
