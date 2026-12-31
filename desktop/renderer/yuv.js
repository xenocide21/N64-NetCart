// Pictures in the form video encoders take (NV12, levels 16 to 235, BT.709).
// Given RGB, Chromium does this itself, but Windows' encoders then get levels
// from 0 to 255 under a header that says otherwise, and the video is too dark.
"use strict";
/* global module, atob, WebAssembly */
const CODE = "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";                                     // scripts/yuv.c, built by scripts/yuv.js
const STRIP = 16;                                    // rows at a time, so that they stay in the processor's cache
const TWICE = 720;                                   // pictures up to this width are doubled

class Yuv {
  constructor() {
    this.x = new WebAssembly.Instance(new WebAssembly.Module(Uint8Array.from(atob(CODE), (c) => c.charCodeAt(0)))).exports;
  }
  // rgbx: an ArrayBuffer of w * h pixels. What comes back is valid until the next call.
  convert(rgbx, w, h) {
    const x = this.x, k = w <= TWICE ? 2 : 1, rows = k === 2 ? h : h & ~1;
    const width = (w * k) & ~1, height = rows * k, stride = (w * k + 15) & ~15;
    const from = (x.__heap_base.value + 15) & ~15, row = from + ((w * 4 * STRIP + 79) & ~15), y = row + stride * 4 + 64, uv = y + stride * height, end = uv + stride * height / 2;
    const more = end - x.memory.buffer.byteLength;
    if (more > 0) x.memory.grow(Math.ceil(more / 65536));
    const memory = new Uint8Array(x.memory.buffer);
    for (let at = 0; at < rows; at += STRIP) {
      const n = Math.min(STRIP, rows - at);
      memory.set(new Uint8Array(rgbx, at * w * 4, n * w * 4), from);
      if (k === 2) x.twice(from, w, n, stride, y + at * 2 * stride, uv + at * stride, row);
      else x.same(from, w, n, stride, y + at * stride, uv + at / 2 * stride);
    }
    return { data: memory.subarray(y, end), width, height, layout: [{ offset: 0, stride }, { offset: uv - y, stride }] };
  }
}
if (typeof module !== "undefined") module.exports = { Yuv };
