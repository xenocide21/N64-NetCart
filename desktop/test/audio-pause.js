// The sound player when the sound stops: the pause menu, and an emulator that
// hangs. It must fall silent, not repeat the last few milliseconds, and come
// back without a click.
//
//   node test/audio-pause.js [worklet file]
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const file = process.argv[2] || path.join(__dirname, "../renderer/audio-worklet.js"), SR = 44100;
const FIELD = 737, HZ = 300, STOP = 2, GO = 5, END = 7;          // seconds
const CASES = {
  "pause menu": { tell: true, silentAfter: 0.02 },
  "pause menu, sound still on its way": { tell: true, late: 3, silentAfter: 0.02 },
  "emulator hangs": { tell: false, silentAfter: 0.5 },
};
let bad = 0;
for (const [name, c] of Object.entries(CASES)) {
  let Player;
  vm.runInNewContext(fs.readFileSync(file, "utf8"), { sampleRate: SR, Math, Float32Array,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage() {} }; } }, registerProcessor: (n, k) => { Player = k; } });
  const p = new Player(), L = new Float32Array(128), R = new Float32Array(128), played = [];
  const say = (data) => p.port.onmessage({ data });
  let made = 0, due = 0, stopped = false, late = 0;
  const field = () => {
    const s = new Int16Array(FIELD * 2);
    for (let i = 0; i < FIELD; i++) s[i * 2] = s[i * 2 + 1] = 12000 * Math.sin((made + i) * 2 * Math.PI * HZ / SR);
    made += FIELD; say({ samples: s });
  };
  for (let block = 0; block * 128 < SR * END; block++) {
    const now = block * 128 / SR, stop = now >= STOP && now < GO;
    if (stop !== stopped) {
      stopped = stop; if (c.tell) say({ paused: stop });
      if (stop) late = c.late || 0; else due = now;
    }
    if (!stop) while (due <= now) { field(); due += 1 / 60; }
    else if (late) { late--; field(); }
    p.process([], [[L, R]]);
    played.push(...L);
  }
  const loudest = (from, to) => { let m = 0; for (let i = Math.round(from * SR); i < to * SR; i++) m = Math.max(m, Math.abs(played[i])); return m; };
  let clicks = 0;
  for (let i = 1; i < played.length; i++) if (Math.abs(played[i] - played[i - 1]) > 0.05) clicks++;
  const during = loudest(STOP + c.silentAfter, GO), before = loudest(1, STOP), after = loudest(GO + 0.3, END - 0.1);
  const ok = during === 0 && before > 0.3 && after > 0.3 && !clicks; if (!ok) bad++;
  console.log(`${name.padEnd(36)} stopped ${during.toFixed(3)}  before ${before.toFixed(2)}  after ${after.toFixed(2)}  clicks ${clicks}  ${ok ? "ok" : "BROKEN"}`);
}
process.exit(bad ? 1 : 0);
