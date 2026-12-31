// The sound player against an emulator that slows down or stops for a moment:
// plays a tone through renderer/audio-worklet.js and counts gaps and clicks, and
// how far the tone's pitch moves. Music makes a wavering pitch easy to hear.
//
//   node test/audio-slow.js [worklet file]
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const file = process.argv[2] || path.join(__dirname, "../renderer/audio-worklet.js"), SR = 44100;
const FIELD = 737;                               // samples in a 60th of a second, as ares hands them over
// how long each field takes to arrive after the one before, in ms; the emulator catches up when it can
const every = (seconds, ms) => { let next = seconds; return (t) => (t >= next ? (next += seconds, ms) : 8); };
const CASES = {
  "full speed": () => 8,
  "97%": () => 17.2, "92%": () => 18.1, "80%": () => 20.8, "65%": () => 25.6,
  "dips to 82%": (t) => (Math.floor(t / 2) % 2 ? 20.3 : 8),
  "a 50 ms hitch each second": every(1, 50),
  "a 100 ms hitch each second": every(1, 100),
  "uneven, 5 to 30 ms": (t, n) => [5, 30, 9, 24, 6, 14][n % 6],
};
let bad = 0;
for (const [name, cost] of Object.entries(CASES)) {
  let Player;
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { sampleRate: SR, Math, Float32Array,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {} }; } }, registerProcessor: (n, c) => { Player = c; } });
  const p = new Player(), L = new Float32Array(128), R = new Float32Array(128);
  const HZ = 300, played = [];
  let made = 0, n = 0, due = 0, ready = 0;
  for (let block = 0; block * 128 < SR * 20; block++) {
    const now = block * 128 / SR;
    for (;;) {                                   // the app's loop: a field a 60th of a second, later if one took long
      const start = Math.max(due, ready), done = start + cost(start, n) / 1000;
      if (p.waiting === undefined) p.waiting = done;
      if (now < p.waiting) break;
      const s = new Int16Array(FIELD * 2);
      for (let i = 0; i < FIELD; i++) s[i * 2] = s[i * 2 + 1] = 12000 * Math.sin((made + i) * 2 * Math.PI * HZ / SR);
      made += FIELD; n++; p.port.onmessage({ data: { samples: s } });
      ready = p.waiting; due += 1 / 60; if (ready - due > 0.25) due = ready;
      p.waiting = undefined;
    }
    p.process([], [[L, R]]);
    if (now >= 1) played.push(...L);
  }
  let silent = 0, breaks = 0, clicks = 0, run = 0;
  for (let i = 1; i < played.length; i++) {
    if (played[i] === 0) { if (++run === 20) breaks++; if (run >= 20) silent++; } else run = 0;
    if (Math.abs(played[i] - played[i - 1]) > 0.05) clicks++;     // the tone itself moves 0.016 at most
  }
  // the pitch over every tenth of a second, from the times the tone passes zero
  const zero = [];
  for (let i = 1; i < played.length; i++) if (played[i - 1] < 0 && played[i] >= 0) zero.push(i - played[i] / (played[i] - played[i - 1]));
  let low = 9, high = 0;
  for (let i = 30; i < zero.length; i++) { const f = 30 * SR / (zero[i] - zero[i - 30]) / HZ; low = Math.min(low, f); high = Math.max(high, f); }
  const ok = !breaks && !clicks && low > 0.97 && high < 1.03; if (!ok) bad++;
  console.log(`${name.padEnd(27)} gaps ${breaks} (${(silent / SR * 1000).toFixed(0)} ms)  clicks ${clicks}  pitch ${(low * 100).toFixed(1)}% to ${(high * 100).toFixed(1)}%  ${ok ? "ok" : "BROKEN"}`);
}
// The sound has to end when no more comes: paused (the app's menu), or the
// emulator stands still. Then it goes on without a click.
for (const how of ["paused", "standing still"]) {
  let Player;
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { sampleRate: SR, Math, Float32Array,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {} }; } }, registerProcessor: (n, c) => { Player = c; } });
  const p = new Player(), L = new Float32Array(128), R = new Float32Array(128), played = [];
  let made = 0, owed = 0;
  for (let block = 0; block * 128 < SR * 6; block++) {
    const now = block * 128 / SR, off = now >= 2 && now < 4;
    if (how === "paused" && block === Math.ceil(2 * SR / 128)) p.port.onmessage({ data: { paused: true } });
    if (how === "paused" && block === Math.ceil(4 * SR / 128)) p.port.onmessage({ data: { paused: false } });
    if (!off) owed += 128;
    while (owed >= FIELD) {
      const s = new Int16Array(FIELD * 2);
      for (let i = 0; i < FIELD; i++) s[i * 2] = s[i * 2 + 1] = 12000 * Math.sin((made + i) * 2 * Math.PI * 300 / SR);
      made += FIELD; owed -= FIELD; p.port.onmessage({ data: { samples: s } });
    }
    p.process([], [[L, R]]);
    played.push(...L);
  }
  let last = 0, clicks = 0;
  for (let i = 2 * SR; i < 4 * SR; i++) if (played[i] !== 0) last = i;
  for (let i = SR; i < played.length; i++) if (Math.abs(played[i] - played[i - 1]) > 0.05) clicks++;
  const after = last ? Math.round((last / SR - 2) * 1000) : 0, back = played.slice(5 * SR).some((x) => Math.abs(x) > 0.2);
  const ok = after <= (how === "paused" ? 20 : 300) && !clicks && back; if (!ok) bad++;
  console.log(`${how.padEnd(27)} silent after ${after} ms  clicks ${clicks}  ${back ? "goes on afterwards" : "stays SILENT"}  ${ok ? "ok" : "BROKEN"}`);
}
process.exit(bad ? 1 : 0);
