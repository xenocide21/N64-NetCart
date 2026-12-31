// The emulator thread. One worker per play session: it loads the reference
// core, plugs in a NetCart (with the network model from emu/netcart-esp32.js),
// opens the UDP link (and, when hosting, the hub), and runs the game at the
// console's frame rate. Video frames and audio go to the window; controller
// state comes back from it.
"use strict";
/* global self, require, performance, VideoFrame */
const fs = require("fs"), path = require("path");

let M = null, opx = null, padsNew = false, esp = null, medium = null, hub = null;
let running = false, paused = false, stopping = false;
let pad = { mask: 0, ax: 0, ay: 0 };
let savePath = null, sramSaved = null, lastSramCheck = 0;
let fps = 60, next = 0, frames = 0, fpsT0 = 0, fpsShown = 0;
let pictures = 0, picturesSeen = 0;    // new ones handed to the window; the engine's own count
let soundPort = null;      // to the sound player, once it is there
let netState = null, pictureAt = 0;
let glCanvas = null;       // the window's #gl-screen
let hw = false;            // drawing with WebGL (GLideN64) on the window's #gl-screen

// Pictures go to the window in at most three buffers, which it sends back once
// it is done with them. When the window is held up, the game goes on without
// new pictures; before, they piled up, at 4x about 300 MB every second.
const PICTURES = 3, RECORDED = 6;         // some more while the recorder has them after the window
let away = 0, spare = [], heldUp = 0;      // heldUp: since when all were away, or 0

// The recorder (recorder-worker.js), once the window has made one, and whether
// it wants pictures and sound now.
let recorder = null, recording = false;
function recorderSays(m) {
  if (m.back) takeBack(m.back);
  else { recording = m.on; if (m.on) { clock.start(); lookedAt = ""; } }
}
function takeBack(buffer) { away = Math.max(0, away - 1); spare.push(buffer); }

// The time in a recording, in microseconds: the console's, not the PC's. It
// counts fields, and follows the sound, since a field is not exactly as long
// as fps says: picture and sound stay together however long it takes.
const clock = {
  at: 0, sound: 0,
  start() { this.sound = this.at; },
  field(samples, rate) {
    const each = 1e6 / fps;
    this.sound += samples / rate * 1e6;
    const off = this.sound - this.at;
    if (Math.abs(off) > 100000) this.sound = this.at + each;      // no sound for a while
    this.at += each * (1 + Math.max(-0.03, Math.min(0.03, off / 2e6)));
  },
};

const post = (m, t) => self.postMessage(m, t || []);
const log = (text) => post({ type: "log", text });
const spent = { run: 0, copy: 0, fields: 0, since: 0 };        // milliseconds, for log.txt
let coreSaid = "";         // its last words, to say why a ROM was refused
const said = (t) => { coreSaid = String(t).replace(/^\[core\] /, "").trim(); log("core: " + t); };

// RetroPad bits the core reads with "independent C buttons" on (alt-map)
const CORE_VARS = {
  "mupen64plus-alt-map": "True",
  "mupen64plus-astick-deadzone": "0",       // the window applies its own deadzone
  "mupen64plus-astick-sensitivity": "100",  // full stick range (+-80)
  "mupen64plus-pak1": "none",
};
// Commercial games draw with GLideN64 (WebGL) and the HLE RSP, as on Orion's
// web player: the window hands this worker a canvas (OffscreenCanvas) that
// the core knows as "#screen". GL works only on the thread that made the
// context, and the threaded core runs the N64 on threads of its own, so these
// games use the single-threaded core. libdragon homebrew (NCO, DamN64) always
// draws in software (Angrylion RDP, CXD4 RSP); the core picks that itself.
// When WebGL is missing, or NETCART_RENDERER=software, every game draws in
// software, on the threaded core where it can.
const SOFTWARE_VARS = {
  "mupen64plus-rdp-plugin": "angrylion",
  "mupen64plus-rsp-plugin": "cxd4",
};
const HARDWARE_VARS = {
  "mupen64plus-rdp-plugin": "gliden64",
  "mupen64plus-rsp-plugin": "hle",
};

// why this cannot be a ROM, or null: every one begins with one of these four bytes in some order
function notRom(rom) {
  const magic = (rom[0] << 24 | rom[1] << 16 | rom[2] << 8 | rom[3]) >>> 0;
  if ([0x80371240, 0x37804012, 0x40123780].includes(magic)) return null;
  const text = Buffer.from(rom.subarray(0, 512)).toString("latin1"), zip = magic === 0x504b0304 || /^(7z|Rar!)/.test(text);
  return `This file is not an N64 ROM (${rom.length} bytes). ` + (zip ? "It is an archive: unpack it first." : /^\s*<(!doctype|html)/i.test(text) ? "It is a web page: download the ROM itself." : "Try downloading it again.");
}

// The core's own test (orion_is_libdragon): "libdragon" in the first 4 MB,
// in native byte order (.v64 is half-word swapped, .n64 word swapped).
function isLibdragon(rom) {
  const n = Math.min(rom.length, 0x400000), magic = (rom[0] << 24 | rom[1] << 16 | rom[2] << 8 | rom[3]) >>> 0;
  const swap = magic === 0x37804012 ? 1 : magic === 0x40123780 ? 3 : 0;
  const pat = [...Buffer.from("libdragon")];
  for (let i = 0; i + pat.length <= n; i++) {
    let k = 0;
    while (k < pat.length && rom[(i + k) ^ swap] === pat[k]) k++;
    if (k === pat.length) return true;
  }
  return false;
}

function webgl2() {
  try { return typeof OffscreenCanvas === "function" && !!new OffscreenCanvas(1, 1).getContext("webgl2"); }
  catch (e) { return false; }
}

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === "start") start(m).catch(fail);
    else if (m.type === "input") { pad = m; padsNew = true; }
    else if (m.type === "picture-back") takeBack(m.buffer);
    else if (m.type === "recorder-port") { recorder = m.port; lookedAt = ""; recorder.onmessage = (ev) => recorderSays(ev.data); }
    else if (m.type === "recorder-lost") { recorder = null; recording = false; away = 0; }
    else if (m.type === "sound-port") soundPort = m.port;
    else if (m.type === "pause") { paused = !!m.on; next = performance.now(); if (soundPort) soundPort.postMessage({ paused }); if (paused && opx) post({ type: "rumble-stop" }); }
    else if (m.type === "reset") { if (M) M._or_reset(); }
    else if (m.type === "stop") stop();
  } catch (err) { fail(err); }
};

function fail(err) {
  post({ type: "error", text: err && err.message ? err.message : String(err) });
  stop();
}

// ares, the native engine, where there is one (it needs Vulkan). Null: play on
// the WebAssembly cores (Mupen64Plus). NETCART_CORE=threaded or compat skips it.
async function bootAres(paths, rom, picture) {
  if (!paths.native || process.env.NETCART_CORE || !fs.existsSync(paths.native)) return null;
  try {
    const core = await boot(paths, false, rom, {}, null, true, picture);
    if (core) { log(`emulator: native engine, picture ${picture}`); post({ type: "core", name: "native", picture }); }
    return core;
  } catch (e) { log(`emulator: native engine did not start (${e && e.message})`); return null; }
}

const simpler = (picture) => (/s$/.test(picture) ? picture.slice(0, -1) : picture === "1" ? null : "1");

// m.core, the player's choice: "ares", "mupen", or "auto" (ares for homebrew,
// Mupen64Plus for commercial games).
async function start(m) {
  const { paths } = m;
  glCanvas = m.glCanvas;
  let note = null;
  const rom = new Uint8Array(m.rom), wrong = notRom(rom);
  log(`game: ${m.romName}, ${rom.length} bytes, begins ${Buffer.from(rom.subarray(0, 4)).toString("hex")}`);
  if (wrong) throw new Error(wrong);
  log(`renderer: canvas ${!!m.glCanvas}, libdragon ROM ${isLibdragon(rom)}, WebGL 2 ${webgl2()}`);
  const ares = m.core === "ares" || (m.core !== "mupen" && isLibdragon(rom));
  if (ares && !m.aresWorks) log("emulator: native engine does not work here");
  if (ares && !m.compat && m.aresWorks) {
    // what this graphics card cannot do is left out: supersampling first, then HD
    for (let p = m.picture; !M && p; p = simpler(p)) M = await bootAres(paths, rom, p);
    if (M && M.picture !== m.wantedPicture) note = M.picture === "1" ? "The HD picture did not start with this graphics card. Playing with the original one."
      : "Supersampling did not start with this graphics card. Playing in HD without it.";
  }
  if (!M && m.core === "ares" && !m.compat) {
    note = paths.native && fs.existsSync(paths.native) ? (process.platform === "darwin" ? "ares could not start on this Mac (it needs graphics with Metal)." : "ares could not start on this PC (it needs Vulkan).") : "This version comes without ares.";
    note += " Playing on Mupen64Plus.";
  }
  if (!M && m.glCanvas && !isLibdragon(rom) && process.env.NETCART_RENDERER !== "software" && webgl2()) {
    try {
      M = await boot(paths, true, rom, HARDWARE_VARS, m.glCanvas);
      hw = !!M && !!M._or_hw();
      if (M && !hw) M = null;
    } catch (e) { M = null; log(`hardware renderer failed: ${e && e.message}`); }
    if (hw) log("renderer: GLideN64 (WebGL)");
    else log("renderer: hardware renderer did not start, drawing in software");
  }
  if (!M) M = await boot(paths, m.compat, rom, SOFTWARE_VARS, null);
  if (!M && !m.compat) {
    log("emulator: the ROM was refused, trying the single-threaded core");
    M = await boot(paths, true, rom, SOFTWARE_VARS, null);
  }
  if (!M) throw new Error(`The emulator could not load this ROM (${rom.length} bytes). ${coreSaid ? `The core said: ${coreSaid}. ` : ""}Details are in log.txt, next to the saves folder.`);
  fps = M._or_fps() || 60;

  // battery saves (SRAM / EEPROM / flash, whatever the core exposes)
  fs.mkdirSync(paths.saves, { recursive: true });
  savePath = path.join(paths.saves, path.basename(m.romName).replace(/\.[^.]+$/, "") + ".srm");
  loadSram();

  if (m.mode !== "offline") await startNet(m, paths);
  if (m.opx === "on" || m.opx === "simulate") {
    const { OpxHost } = require(paths.opx);
    if (OpxHost.available(M)) opx = new OpxHost({ Module: M, simulate: m.opx === "simulate", log: (t) => log("opx: " + t) });
    else note = `${note ? note + " " : ""}This core has no OPX yet. Choose ares to try it.`;
  }

  post({ type: "started", fps, aspect: M._or_aspect() || 4 / 3, sampleRate: M._or_sample_rate() || 44100,
         port: hub ? hub.port : null });
  post({ type: "renderer", hw });
  if (note) post({ type: "note", text: note });
  running = true; next = fpsT0 = performance.now();
  loop();
}

// Loads a core and the ROM on it; null when the core refuses the ROM.
async function boot(paths, compat, rom, vars, glCanvas, native, picture) {
  const core = native ? require(path.join(path.dirname(paths.native), "native.js"))(paths.native) : await loadCore(paths, compat);
  if (native) core.picture = picture;
  if (glCanvas) core.specialHTMLTargets["#screen"] = glCanvas;   // the canvas Orion's frontend draws on
  for (const d of ["/system", "/saves", "/rom"]) try { core.FS.mkdir(d); } catch (e) {}
  core._or_init();
  for (const [k, v] of Object.entries({ ...CORE_VARS, ...vars })) core._or_set_var(core.stringToNewUTF8(k), core.stringToNewUTF8(v));
  core.FS.writeFile("/rom/game.z64", rom);
  const p = core.stringToNewUTF8("/rom/game.z64");
  let ok;
  if (core._or_need_fullpath()) ok = core._or_load(p, 0, 0);
  else { const d = core._malloc(rom.length); core.HEAPU8.set(rom, d); ok = core._or_load(p, d, rom.length); }
  return ok ? core : null;
}

// The threaded core (vendor/core-mt) draws on a thread of its own while the
// game goes on, and helper threads (and this one, when it has to wait) take
// some of the lines: one per processor thread past three, up to four, as on
// Orion. NETCART_HELPERS=n sets it. It needs SharedArrayBuffer; if it
// cannot start, the single-threaded core runs instead. NETCART_CORE=compat
// forces the single-threaded one.
const drawingHelpers = () => {
  const asked = parseInt(process.env.NETCART_HELPERS, 10);
  return Math.max(0, Math.min(4, Number.isFinite(asked) ? asked : (navigator.hardwareConcurrency || 2) - 3));
};
async function loadCore(paths, compat) {
  const open = async (file) => {
    const dir = path.dirname(file);
    const mod = await require(file)({ print: said, printErr: said, locateFile: (f) => path.join(dir, f) });
    return mod;
  };
  if (paths.coreFast && !compat && process.env.NETCART_CORE !== "compat" && fs.existsSync(paths.coreFast)
      && typeof SharedArrayBuffer === "function") {
    try {
      // a browser-only build: its threads are Web Workers (Electron has no
      // Node worker threads in a renderer), so it gets its files as URLs
      // and the wasm bytes directly (fetch cannot read file:// URLs)
      const dir = path.dirname(paths.coreFast);
      const helpers = drawingHelpers();
      const url = (f) => require("url").pathToFileURL(path.join(dir, f)).href;
      const mod = await require(paths.coreFast)({
        print: said, printErr: said,
        locateFile: (f) => url(f), mainScriptUrlOrBlob: url("n64.js"),
        wasmBinary: fs.readFileSync(path.join(dir, "n64.wasm")),
        orionPool: 2 + helpers,           // Web Workers made at the start: the drawing threads, and one spare
      });
      mod._orion_n64_rdp_helpers(helpers);
      log(`emulator: threaded core, ${helpers} drawing helpers`);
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

// When one of the threaded core's own threads makes its memory grow, HEAPU8 on
// this thread still covers only the old size, and anything the core has put
// beyond it (the sound, a picture) cannot be read. Any call into the core's
// JavaScript that reads memory brings the views up to date.
function freshHeap() {
  if (M.wasmMemory && M.HEAPU8.buffer !== M.wasmMemory.buffer) M.UTF8ToString(8, 1);
}

function loadSram() {
  freshHeap();
  const size = M._or_sram_size();
  if (!size || !fs.existsSync(savePath)) return;
  const b = fs.readFileSync(savePath);
  const at = M._or_sram();                // asked for once: the native engine refreshes the memory there on every call
  M.HEAPU8.set(b.subarray(0, size), at);
  sramSaved = Uint8Array.from(M.HEAPU8.subarray(at, at + size));
}

function saveSram(force) {
  if (!M || !savePath) return;
  const size = M._or_sram_size();
  if (!size) return;
  const at = M._or_sram(), cur = M.HEAPU8.subarray(at, at + size);
  if (!force && sramSaved && !Buffer.compare(cur, sramSaved)) return;
  if (!sramSaved && cur.every((x) => x === 0)) return;   // nothing written yet
  sramSaved = Uint8Array.from(cur);
  try { fs.writeFileSync(savePath + ".tmp", sramSaved); fs.renameSync(savePath + ".tmp", savePath); } catch (e) { log(`could not write save: ${e.message}`); }
}

// The save goes to disk within a second of the game writing it, so closing the
// window at any time loses nothing.
function keepSave(now) {
  if (now - lastSramCheck > 1000) { lastSramCheck = now; saveSram(false); }
}

function runFrame(now) {
  M._or_set_joy(0, pad.mask >>> 0);
  M._or_set_analog(0, 0, 0, pad.ax | 0);
  M._or_set_analog(0, 0, 1, pad.ay | 0);
  if (opx) {
    if (padsNew && pad.pads) { opx.setPads(pad.pads, now); padsNew = false; }
    opx.publish();
  }
  const began = performance.now();
  M._or_run();
  spent.done = performance.now(); spent.run += spent.done - began; spent.fields++;
  freshHeap();
  if (opx) for (const f of opx.feedback()) post({ type: "rumble", ...f });
  const n = M._or_audio_frames();
  if (recording) {
    const rate = M._or_sample_rate() || 44100, samples = new Int16Array(n * 2), at = Math.round(clock.at);
    if (n > 0) samples.set(new Int16Array(M.HEAPU8.buffer, M._or_audio(), n * 2));
    recorder.postMessage({ samples, at }, [samples.buffer]);
    pictureAt = at;
    clock.field(n, rate);
  }
  if (n > 0 && !(heldUp && now - heldUp > 1000)) {   // nor does sound pile up
    const a = new Int16Array(n * 2);
    a.set(new Int16Array(M.HEAPU8.buffer, M._or_audio(), n * 2));
    if (soundPort) soundPort.postMessage({ samples: a }, [a.buffer]);
    else post({ type: "audio", samples: a }, [a.buffer]);
  }
  M._or_audio_clear();
  if (esp) esp.tick(now);
  frames++;
}

// Most games draw 20 or 30 pictures a second and show each for two or three
// fields. In HD a picture is 5 MB, so one that the window has already is not
// sent again. This looks at every 61st pixel, and at the engine's own count.
const STEP = 61;
let looked = new Uint32Array(0), lookedAt = "", counted = 0;
function same(at, w, h) {
  const now = new Uint32Array(M.HEAPU8.buffer, at, w * h), n = Math.floor(now.length / STEP), size = `${w} ${h}`, count = M._or_pictures ? M._or_pictures() : 0;
  let like = size === lookedAt && count === counted;
  if (looked.length !== n) looked = new Uint32Array(n);
  for (let i = 0, k = 0; i < n; i++, k += STEP) if (looked[i] !== now[k]) { looked[i] = now[k]; like = false; }
  lookedAt = size; counted = count;
  return like;
}

function sendFrame() {
  if (hw) {                               // GLideN64 has drawn on #gl-screen already
    if (recording) { const f = new VideoFrame(glCanvas, { timestamp: pictureAt }); recorder.postMessage({ frame: f }, [f]); }
    return;
  }
  const w = M._or_fb_w(), h = M._or_fb_h();
  if (!w || !h) return;
  if (away >= (recording ? RECORDED : PICTURES)) { heldUp = heldUp || performance.now(); return; }
  heldUp = 0;
  if (M._or_pictures) { const n = M._or_pictures(); if (n !== picturesSeen) { picturesSeen = n; pictures++; } }
  const at = M._or_fb();                  // asked for once: the native engine copies the picture there on every call
  if (same(at, w, h)) { if (recording) post({ type: "again", at: pictureAt }); return; }
  spare = spare.filter((b) => b.byteLength === w * h * 4);   // the picture's size may have changed
  const px = new Uint8ClampedArray(spare.pop() || w * h * 4);
  px.set(M.HEAPU8.subarray(at, at + w * h * 4));
  if (!M.native) {                        // the native engine's is opaque already
    const u = new Uint32Array(px.buffer);
    for (let i = 0; i < u.length; i++) u[i] |= 0xff000000;
  }
  away++;
  post({ type: "frame", w, h, data: px, at: recording ? pictureAt : null }, [px.buffer]);
}

function status(now) {
  if (now - fpsT0 < 1000) return;
  const shown = M._or_pictures ? pictures * 1000 / (now - fpsT0) : null;
  fpsShown = frames * 1000 / (now - fpsT0); frames = pictures = 0; fpsT0 = now;
  let net = null;
  if (esp) {
    const r = esp.roster.filter((x) => x && x.present).length;
    net = { connected: medium.connected, full: medium.full, rtt: medium.rtt, state: esp.state, players: r,
            hubPlayers: hub ? hub.nodes.size : null, port: hub ? hub.port : null };
  }
  post({ type: "status", fps: fpsShown, target: fps, pictures: shown, net });
}

// where the time goes, every 20 seconds
function report(now) {
  if (spent.since && now - spent.since < 20000) return;
  if (spent.since && spent.fields) {
    const each = (ms) => (ms / spent.fields).toFixed(1);
    log(`speed: ${(spent.fields * 1000 / (now - spent.since)).toFixed(1)} fps, a field takes ${each(spent.run)} ms to emulate${M._or_waited ? ` (${each(M._or_waited() / 1000)} of them waiting for the graphics card)` : ""} and ${each(spent.copy)} ms to hand over`);
  } else if (M._or_waited) M._or_waited();
  spent.run = spent.copy = spent.fields = 0; spent.since = now;
}

// A timer never waits for less than 4 ms here. What is shorter goes by way of a
// message, which also lets the others in between.
const soon = new MessageChannel();
soon.port1.onmessage = () => { if (performance.now() >= next || !running || paused) loop(); else soon.port2.postMessage(0); };
function again() {
  const wait = next - performance.now();
  if (wait < 4.5) soon.port2.postMessage(0); else setTimeout(loop, wait);
}

function loop() {
  if (!running) return;
  const now = performance.now(), period = 1000 / fps;
  if (paused) { keepSave(now); status(now); spent.since = 0; setTimeout(loop, 50); return; }
  // Behind time, the native engine still hands over every picture: they cost it next to
  // nothing, and one in four would look like 15 a second at a speed of 95%.
  const most = M.native ? 1 : 4;
  let ran = 0;
  while (now >= next && ran < most) { runFrame(now); next += period; ran++; }
  if (now - next > 250) next = now;          // too far behind: drop time, don't spiral
  if (ran) { sendFrame(); spent.copy += performance.now() - spent.done; }
  keepSave(now);
  status(now); report(now);
  again();
}

function stop() {
  if (stopping) return;
  stopping = true; running = false;
  try { if (esp) esp.detach(); } catch (e) {}
  try { saveSram(false); } catch (e) {}
  try { if (M && M._or_unload) M._or_unload(); } catch (e) {}
  try { if (medium) medium.close(); } catch (e) {}
  try { if (hub) hub.stop(); } catch (e) {}
  setTimeout(() => { post({ type: "stopped" }); self.close(); }, 100);
}
