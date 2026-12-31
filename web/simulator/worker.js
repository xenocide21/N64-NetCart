// One console of the simulator: the emulator with a NetCart plugged in, in a
// thread of its own. The same parts as in NetCart Desktop's emu-worker.js, but
// NetCart's radio (its "medium") is the page, which passes packets on.
"use strict";
/* global importScripts, OrionCore, NetCartESP32 */
importScripts("netcart-esp32.js", "core/n64.js");

const VARS = { "mupen64plus-rdp-plugin": "angrylion", "mupen64plus-rsp-plugin": "cxd4", "mupen64plus-alt-map": "True",
  "mupen64plus-astick-deadzone": "0", "mupen64plus-astick-sensitivity": "100", "mupen64plus-pak1": "none" };
const EDGE = 8, WIDTH = 624;               // the picture without the black columns beside it
const post = (m, t) => self.postMessage(m, t || []);

let M = null, esp = null, screen = null, image = null, pad = { mask: 0, ax: 0, ay: 0 }, beacons = [];
let running = false, sound = false, fps = 60, next = 0, frames = 0, busy = 0, since = 0, told = "";
let stoppedAt = 0, stopped = 0;            // the console's clock stands still while the page is hidden
const clock = () => (stoppedAt || performance.now()) - stopped;

const radio = {
  attach() {}, scan: (self) => beacons.filter((b) => b.addr !== self),
  advertise: (addr, record) => post({ type: "beacon", record: record && Uint8Array.from(record) }),
  send: (from, to, bytes) => post({ type: "packet", to, bytes }),
};

self.onmessage = ({ data: m }) => {
  if (m.type === "start") start(m).catch((e) => post({ type: "error", text: String((e && e.message) || e) }));
  else if (m.type === "pad") pad = m;
  else if (m.type === "packet") { if (esp) esp.onDatagram(m.from, m.bytes, clock()); }
  else if (m.type === "beacons") beacons = m.list;
  else if (m.type === "sound") sound = m.on;
  else if (m.type === "pause") {
    if (m.on && !stoppedAt) stoppedAt = performance.now();
    else if (!m.on && stoppedAt) { stopped += performance.now() - stoppedAt; stoppedAt = 0; next = since = performance.now(); frames = busy = 0; }
  } else if (m.type === "quit") { running = false; if (esp) esp.detach(); post({ type: "bye" }); }
};

async function start(m) {
  screen = m.canvas.getContext("2d", { alpha: false });
  const quiet = () => {};
  const core = await OrionCore({ print: quiet, printErr: quiet,
    instantiateWasm(imports, done) { WebAssembly.instantiate(m.wasm, imports).then((i) => done(i, m.wasm)); return {}; } });
  for (const d of ["/system", "/saves", "/rom"]) try { core.FS.mkdir(d); } catch (e) { /* there already */ }
  core._or_init();
  for (const [k, v] of Object.entries(VARS)) core._or_set_var(core.stringToNewUTF8(k), core.stringToNewUTF8(v));
  const rom = new Uint8Array(m.rom), p = core.stringToNewUTF8("/rom/game.z64");
  core.FS.writeFile("/rom/game.z64", rom);
  let ok;
  if (core._or_need_fullpath()) ok = core._or_load(p, 0, 0);
  else { const d = core._malloc(rom.length); core.HEAPU8.set(rom, d); ok = core._or_load(p, d, rom.length); }
  if (!ok) throw new Error("The emulator could not load the ROM.");
  M = core;
  esp = new NetCartESP32({ Module: M, medium: radio, mac: m.mac, name: m.name });
  esp.attach();
  fps = M._or_fps() || 60;
  post({ type: "started", sampleRate: M._or_sample_rate() || 44100 });
  running = true; next = since = performance.now();
  loop();
}

function field() {
  M._or_set_joy(0, pad.mask >>> 0); M._or_set_analog(0, 0, 0, pad.ax | 0); M._or_set_analog(0, 0, 1, pad.ay | 0);
  M._or_run();
  esp.tick(clock());
  const n = M._or_audio_frames();
  if (sound && n > 0) {
    const a = new Int16Array(M.HEAPU8.slice(M._or_audio(), M._or_audio() + n * 4).buffer);
    post({ type: "audio", samples: a }, [a.buffer]);
  }
  M._or_audio_clear();
  const w = M._or_fb_w(), h = M._or_fb_h();
  if (w && h) {
    if (!image || image.width !== w || image.height !== h) { image = new ImageData(w, h); screen.canvas.width = w === 640 ? WIDTH : w; screen.canvas.height = h; }
    const at = M._or_fb(), to = new Uint32Array(image.data.buffer), from = new Uint32Array(M.HEAPU8.buffer, at, w * h);
    for (let i = 0; i < to.length; i++) to[i] = from[i] | 0xff000000;
    screen.putImageData(image, w === 640 ? -EDGE : 0, 0);
  }
  // what the page's players go by, and the names in its list of events
  const net = { state: esp.state, seat: esp.seat, seats: esp.roster.map((r) => (r && r.present ? { name: r.name, ready: r.ready } : null)), rtt: 0, lobbies: esp.lobbies.length };
  const now = JSON.stringify(net);
  if (now !== told) { told = now; post({ type: "net", net }); }
}

const again = new MessageChannel();        // comes back at once; a timer waits 4 ms or more
again.port1.onmessage = () => loop();

function loop() {
  if (!running) return;
  if (stoppedAt) { setTimeout(loop, 50); return; }
  let now = performance.now();
  if (now >= next) {
    const t = now;
    field(); frames++;
    next += 1000 / fps;
    now = performance.now(); busy += now - t;
    if (now - next > 100) next = now;      // too far behind: slower, but nothing is skipped
  }
  if (now - since >= 1000) { post({ type: "speed", speed: frames * 1000 / (now - since) / fps, ms: busy / Math.max(1, frames) }); frames = busy = 0; since = now; }
  const wait = next - now;
  if (wait > 5) setTimeout(loop, wait - 4); else again.port2.postMessage(0);
}
