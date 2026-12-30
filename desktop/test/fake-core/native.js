// Stands in for native/native.js in test/app-memory.js: a core that costs
// nothing and draws a new picture of the HD (4x) size every field.
"use strict";
const W = 1280, H = 960;
module.exports = () => {
  const HEAPU8 = new Uint8Array(16 << 20);
  let top = 16, fields = 0, sound = 0;
  const M = { HEAPU8, native: true, FS: { mkdir() {}, writeFile() {} } };
  M._malloc = (n) => { const p = top; top += (n + 15) & ~15; return p; };
  M.stringToNewUTF8 = () => M._malloc(64);
  for (const f of ["_or_init", "_or_set_var", "_or_unload", "_or_reset", "_or_set_joy", "_or_set_analog"]) M[f] = () => 0;
  return Object.assign(M, {
    _or_need_fullpath: () => 1, _or_load: () => 1, _or_fps: () => 60, _or_aspect: () => 4 / 3, _or_sample_rate: () => 44100, _or_hw: () => 0,
    _or_sram: () => 15 << 20, _or_sram_size: () => 1024,
    _or_fb: () => 1 << 20, _or_fb_w: () => W, _or_fb_h: () => H,
    _or_audio: () => 14 << 20, _or_audio_frames: () => sound, _or_audio_clear: () => { sound = 0; },
    // the whole picture in one color, a new one every field
    _or_run() { sound += 735; new Uint32Array(HEAPU8.buffer, 1 << 20, W * H).fill(0xff000000 | (fields++ * 0x10305 & 0xffffff)); },
  });
};
