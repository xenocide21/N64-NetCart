// Stands in for native/native.js in test/app-record.js: a white flash and a
// beep once a second, at the same moment, on a slowly changing picture with a
// gray top. As with
// ares, a field brings slightly more sound than 1/60 s: 737 frames.
"use strict";
const W = 640, H = 240, PER_FIELD = 737, RATE = 44100;
module.exports = () => {
  const M = require("../fake-core/native.js")();
  let made = 0, sound = 0, next = 0;
  const FB = 1 << 20, AUDIO = 14 << 20;
  return Object.assign(M, {
    _or_fb_w: () => W, _or_fb_h: () => H, _or_audio_frames: () => sound, _or_audio_clear: () => { sound = 0; },
    _or_run() {
      const flash = made >= next && made < next + RATE / 10;             // a tenth of a second long
      if (made >= next + RATE / 10) next += RATE;
      new Uint32Array(M.HEAPU8.buffer, FB, W * H).fill(flash ? 0xffffffff : 0xff000000 | (made >> 12 & 63) << 8);
      new Uint32Array(M.HEAPU8.buffer, FB, W * H / 4).fill(0xff404040);          // a dark gray, to check the levels
      const out = new Int16Array(M.HEAPU8.buffer, AUDIO + sound * 4, PER_FIELD * 2);
      for (let i = 0; i < PER_FIELD; i++) out[i * 2] = out[i * 2 + 1] = flash ? Math.round(12000 * Math.sin((made + i) * 0.14)) : 0;
      sound += PER_FIELD; made += PER_FIELD;
    },
  });
};
