// The audio player against an emulator that slows down: plays a tone through
// renderer/audio-worklet.js at several speeds and counts the breaks.
//
//   node test/audio-slow.js [worklet file]
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const file = process.argv[2] || path.join(__dirname, "../renderer/audio-worklet.js"), SR = 44100;
const SPEEDS = [1, 0.97, 0.92, 0.87, 0.8, "dips"];
let bad = 0;
for (const speed of SPEEDS) {
  let Player;
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { sampleRate: SR, Math, Float32Array,
    AudioWorkletProcessor: class { constructor() { this.port = {}; } }, registerProcessor: (n, c) => { Player = c; } });
  const p = new Player(), L = new Float32Array(128), R = new Float32Array(128);
  let made = 0, owed = 0, zeros = 0, breaks = 0, quiet = false, prev = 0, jumps = 0, exact = 0, rates = [1, 1];
  for (let block = 0; block * 128 < SR * 20; block++) {
    const t = block * 128 / SR, v = speed === "dips" ? (Math.floor(t / 2) % 2 ? 0.82 : 1) : speed;
    owed += 128 * v;
    while (owed >= 1100) {                       // a burst: one audio DMA, about 25 ms
      const s = new Int16Array(2200);
      for (let i = 0; i < 1100; i++) s[i * 2] = s[i * 2 + 1] = 12000 * Math.sin((made + i) * 2 * Math.PI * 300 / SR) + 13000;
      made += 1100; owed -= 1100; p.port.onmessage({ data: { samples: s } });
    }
    p.process([], [[L, R]]);
    if (t < 1) { prev = L[127]; continue; }      // start-up
    if (p.rate) rates = [Math.min(rates[0], p.rate), Math.max(rates[1], p.rate)];
    for (const x of L) {
      if (x === 0) { zeros++; if (!quiet) breaks++; quiet = true; } else quiet = false;
      if (Math.abs(x - prev) > 0.05) jumps++;    // the tone itself never moves this far in one sample
      prev = x;
    }
  }
  const ok = !breaks && !jumps; if (!ok) bad++;
  console.log(`speed ${String(speed).padEnd(5)} breaks ${breaks}  clicks ${jumps}  silent ${(zeros / SR * 1000).toFixed(0)} ms  playback speed ${rates.map((r) => r.toFixed(3)).join("-")}  ${ok ? "ok" : "BROKEN"}`);
}
process.exit(bad ? 1 : 0);
