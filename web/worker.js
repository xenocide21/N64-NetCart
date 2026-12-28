// The emulator thread of the browser version: what desktop/renderer/emu-worker.js
// is for NetCart Desktop, without files, ares and online play. It loads one of
// the two Mupen64Plus cores, runs the game at the console's speed, and sends
// pictures and sound to the page.
"use strict";
/* global importScripts, OrionCore, Store, OpxHost */
importScripts("store.js", "opx.js");

const VARS = {
  "mupen64plus-rdp-plugin": "angrylion", "mupen64plus-rsp-plugin": "cxd4",      // libdragon games draw in software
  "mupen64plus-alt-map": "True",             // each C button has a bit of its own
  "mupen64plus-astick-deadzone": "0", "mupen64plus-astick-sensitivity": "100", "mupen64plus-pak1": "none",
};

let M = null, opx = null, pad = { mask: 0, ax: 0, ay: 0, pads: null }, padsNew = false;
let running = false, paused = false, fps = 60, next = 0;
let saveName = "", saved = null, saveChecked = 0, saving = false, saveFailed = false;
let frames = 0, busy = 0, since = 0;
let said = "";

const post = (m, t) => self.postMessage(m, t || []);
const listen = (t) => { said = String(t).trim() || said; };

self.onmessage = ({ data: m }) => {
  if (m.type === "start") start(m).catch((e) => post({ type: "error", text: String((e && e.message) || e) }));
  else if (m.type === "input") { pad = m; padsNew = true; }
  else if (m.type === "pause") { paused = m.on; if (!paused) { next = performance.now(); } else if (M) keepSave(true); }
  else if (m.type === "reset" && M) M._or_reset();
  // the page wants the save as it is now, to download it or before it stops this worker
  else if (m.type === "save-now") keepSave(true).then(() => post({ type: "save", bytes: M ? readSram() : null }));
};

// The threaded core draws on threads of its own and is about a third faster.
// It needs SharedArrayBuffer; without it the other one runs.
async function loadCore(threaded) {
  const dir = new URL(threaded ? "core-mt/" : "core/", location.href).href;
  importScripts(dir + "n64.js");
  const helpers = Math.max(0, Math.min(4, (navigator.hardwareConcurrency || 2) - 3));
  const core = await OrionCore({ print: listen, printErr: listen, locateFile: (f) => dir + f, mainScriptUrlOrBlob: dir + "n64.js", orionPool: 2 + helpers });
  if (threaded) core._orion_n64_rdp_helpers(helpers);
  return core;
}

async function start(m) {
  const rom = new Uint8Array(m.rom);
  saveName = m.saveName;
  const core = await loadCore(m.threaded);
  for (const d of ["/system", "/saves", "/rom"]) try { core.FS.mkdir(d); } catch (e) { /* there already */ }
  core._or_init();
  for (const [k, v] of Object.entries(VARS)) core._or_set_var(core.stringToNewUTF8(k), core.stringToNewUTF8(v));
  core.FS.writeFile("/rom/game.z64", rom);
  const p = core.stringToNewUTF8("/rom/game.z64");
  let ok;
  if (core._or_need_fullpath()) ok = core._or_load(p, 0, 0);
  else { const d = core._malloc(rom.length); core.HEAPU8.set(rom, d); ok = core._or_load(p, d, rom.length); }
  if (!ok) throw new Error(`The emulator could not load the game. ${said}`);
  M = core;
  await loadSave();
  if (m.opx && OpxHost.available(M)) opx = new OpxHost({ Module: M });
  fps = M._or_fps() || 60;
  post({ type: "started", aspect: M._or_aspect() || 4 / 3, sampleRate: M._or_sample_rate() || 44100, threaded: m.threaded });
  running = true; next = since = performance.now();
  loop();
}

// ---------------------------------------------------------------- the save
// When a thread of the core makes its memory grow, the views here still cover
// the old size. A call that reads memory through the core's JavaScript renews them.
function freshHeap() { if (M.wasmMemory && M.HEAPU8.buffer !== M.wasmMemory.buffer) M.UTF8ToString(8, 1); }

function readSram() {
  freshHeap();
  const at = M._or_sram();
  return M.HEAPU8.slice(at, at + M._or_sram_size());
}

async function loadSave() {
  try {
    const b = await Store.readSave(saveName);
    if (b) { freshHeap(); M.HEAPU8.set(b.subarray(0, M._or_sram_size()), M._or_sram()); }
  } catch (e) { noSaving(); }
  saved = readSram();
}

const noSaving = () => { if (!saveFailed) { saveFailed = true; post({ type: "no-saving" }); } };

// The save goes to the browser within a second of the game writing it, so
// closing the tab at any time loses nothing.
async function keepSave(force) {
  const now = performance.now();
  if (saving || (!force && now - saveChecked < 1000)) return;
  saveChecked = now;
  const cur = readSram();
  if (cur.every((x, i) => x === saved[i])) return;
  saving = true;
  try { await Store.writeSave(saveName, cur); saved = cur; saveFailed = false; post({ type: "saved" }); }
  catch (e) { noSaving(); }
  saving = false;
}

// ---------------------------------------------------------------- the game
function runField(now) {
  M._or_set_joy(0, pad.mask >>> 0);
  M._or_set_analog(0, 0, 0, pad.ax | 0);
  M._or_set_analog(0, 0, 1, pad.ay | 0);
  if (opx) {
    if (padsNew && pad.pads) { opx.setPads(pad.pads, now); padsNew = false; }
    opx.publish();
  }
  M._or_run();
  freshHeap();
  if (opx) for (const f of opx.feedback()) post({ type: "rumble", ...f });
  const n = M._or_audio_frames();
  if (n > 0) {
    const a = new Int16Array(M.HEAPU8.slice(M._or_audio(), M._or_audio() + n * 4).buffer);
    post({ type: "audio", samples: a }, [a.buffer]);
  }
  M._or_audio_clear();
  frames++;
}

function sendPicture() {
  const w = M._or_fb_w(), h = M._or_fb_h();
  if (!w || !h) return;
  const px = new Uint8ClampedArray(w * h * 4), at = M._or_fb();
  px.set(M.HEAPU8.subarray(at, at + px.length));
  const u = new Uint32Array(px.buffer);
  for (let i = 0; i < u.length; i++) u[i] |= 0xff000000;
  post({ type: "picture", w, h, data: px }, [px.buffer]);
}

// A timer in a browser waits 4 ms at least, which a PC that only just keeps up
// does not have. A message to oneself comes back at once.
const again = new MessageChannel();
again.port1.onmessage = () => loop();

function loop() {
  if (!running) return;
  let now = performance.now();
  if (paused) { since = now; frames = 0; busy = 0; setTimeout(loop, 50); return; }
  if (now >= next) {
    const t = now;
    runField(now); sendPicture();
    next += 1000 / fps;
    now = performance.now(); busy += now - t;
    if (now - next > 250) next = now;        // too far behind: the game runs slower, it does not skip
    keepSave(false);
  }
  if (now - since >= 1000) {
    post({ type: "status", speed: frames * 1000 / (now - since) / fps, ms: busy / Math.max(1, frames) });
    frames = 0; busy = 0; since = now;
  }
  const wait = next - now;
  if (wait > 5) setTimeout(loop, wait - 4); else again.port2.postMessage(0);
}
