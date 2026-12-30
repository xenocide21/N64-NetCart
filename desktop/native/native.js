// ares' N64 core (addon.cpp) dressed as the WebAssembly core's Module object.
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
module.exports = (file) => {
  const { heap, call } = require(file || path.join(__dirname, "netcart-ares.node"));
  const HEAPU8 = new Uint8Array(heap);
  let top = 16;
  // picture: 1, 2 or 4 times the console's resolution, with "s" for
  // supersampling ("4s": drawn at 8, averaged to 4); speed: how many times
  // faster than the console's its processors run. Set both before _or_load
  const M = { HEAPU8, native: true, picture: process.env.NETCART_PICTURE || "1",
    speed: +process.env.NETCART_SPEED || 1 };
  M._malloc = (n) => { const p = top; top += (n + 15) & ~15; if (top > 16 << 20) throw new Error("out of heap"); return p; };
  M.stringToNewUTF8 = (s) => { const b = Buffer.from(s + "\0"), p = M._malloc(b.length); HEAPU8.set(b, p); return p; };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-ares-"));
  M.FS = { mkdir() {}, writeFile(name, data) { fs.writeFileSync(path.join(dir, "game.z64"), data); } };
  const ops = { _or_run: 1, _or_fb: 2, _or_fb_w: 3, _or_fb_h: 4, _or_audio: 5, _or_audio_frames: 6, _or_audio_clear: 7,
    _or_sram: 8, _or_sram_size: 9, _or_set_joy: 10, _or_set_analog: 11, _or_unload: 12, _or_reset: 13, _or_waited: 14, _or_pictures: 15,
    _nc_enable: 20, _nc_events: 21, _nc_get: 22, _nc_set: 23, _nc_tx_take: 24, _nc_rx_put: 25, _nc_rx_clear: 26, _nc_info_write: 27, _nc_param_read: 28,
    _opx_plug: 40, _opx_connect: 41, _opx_disconnect: 42, _opx_report: 43, _opx_publish: 44, _opx_feedback: 45 };
  for (const [k, op] of Object.entries(ops)) M[k] = (a = 0, b = 0, c = 0, d = 0) => call(op, a, b, c, d);
  M._or_load = () => {                       // the engine reads the ROM from a file
    const ok = call(0, M.stringToNewUTF8(path.join(dir, "game.z64")), parseInt(M.picture, 10), +/s$/.test(M.picture), M.speed);
    fs.rmSync(dir, { recursive: true, force: true });
    if (ok < 0) throw new Error("no usable Vulkan driver");
    return ok;
  };
  Object.assign(M, { _or_init() {}, _or_set_var() {}, _or_need_fullpath: () => 1, _or_fps: () => 60, _or_aspect: () => 4 / 3,
    _or_sample_rate: () => 44100, _or_hw: () => 0 });
  return M;
};
