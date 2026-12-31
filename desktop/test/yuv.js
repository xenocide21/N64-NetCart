// Checks renderer/yuv.js against the formula, and says how long an HD picture takes.
"use strict";
const { Yuv } = require("../renderer/yuv.js");
const yuv = new Yuv();
let worst = 0;
for (const [w, h] of [[1280, 960], [320, 240], [640, 240], [642, 475], [1282, 949], [2560, 1920], [1, 1]]) {
  const p = new Uint8Array(w * h * 4);
  for (let i = 0; i < p.length; i++) p[i] = i % 4 === 3 ? i : Math.random() * 256;
  const o = yuv.convert(p.buffer, w, h), k = w <= 720 ? 2 : 1, [Y, UV] = o.layout;
  const px = (x, y, c) => p[(Math.floor(y / k) * w + Math.floor(x / k)) * 4 + c];
  for (let n = 0; n < 20000; n++) {
    const x = Math.floor(Math.random() * o.width), y = Math.floor(Math.random() * o.height), cx = x & ~1, cy = y & ~1;
    const [r, g, b] = [0, 1, 2].map((c) => px(x, y, c)), [R, G, B] = [0, 1, 2].map((c) => (px(cx, cy, c) + px(cx + 1, cy, c) + px(cx, cy + 1, c) + px(cx + 1, cy + 1, c)) / 4);
    const want = [16 + (0.2126 * r + 0.7152 * g + 0.0722 * b) * 219 / 255, 128 + (-0.2126 * R - 0.7152 * G + 0.9278 * B) / 1.8556 * 224 / 255, 128 + (0.7874 * R - 0.7152 * G - 0.0722 * B) / 1.5748 * 224 / 255];
    const got = [o.data[y * Y.stride + x], o.data[UV.offset + cy / 2 * UV.stride + cx], o.data[UV.offset + cy / 2 * UV.stride + cx + 1]];
    got.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - want[i])); });
  }
}
for (const [v, y] of [[0, 16], [255, 235]]) {
  const o = yuv.convert(new Uint8Array(1280 * 960 * 4).fill(v).buffer, 1280, 960);
  if (o.data[0] !== y || o.data[o.layout[1].offset] !== 128) throw new Error(`${v} became ${o.data[0]} ${o.data[o.layout[1].offset]}`);
}
const big = new ArrayBuffer(1280 * 960 * 4), t = performance.now();
for (let i = 0; i < 200; i++) yuv.convert(big, 1280, 960);
console.log(`at most ${worst.toFixed(1)} from the formula, ${((performance.now() - t) / 200).toFixed(2)} ms for 1280 x 960`);
if (worst > 2) process.exit(1);
console.log("OK");
