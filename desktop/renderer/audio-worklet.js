// Plays the core's audio from a ring buffer. The core hands over samples in
// bursts, so this keeps a cushion.
//
// When the emulator runs below full speed there is less sound than time to
// fill. Silence in the gaps crackles, and playing slower bends the pitch, which
// is easy to hear in music. So a few milliseconds are played twice instead,
// joined where the sound repeats itself best. When there is too much (after
// the emulator has caught up) a few are left out in the same way. Everything
// else passes through untouched.
//
// Sound is only played twice for so long. When the emulator hands over nothing at
// all, going on would repeat the same few milliseconds as a buzz, so it falls silent.
"use strict";
/* global registerProcessor, AudioWorkletProcessor, sampleRate */

const ms = (n) => Math.round(sampleRate * n / 1000);
const TARGET = ms(100);                          // sound to keep in hand
const LOW = ms(65), HIGH = ms(160);              // below: play some twice; above: leave some out
const FADE = ms(8);                              // each join
const SHORTEST = ms(4), LONGEST = ms(25);        // how much is repeated or left out at a time
const ENOUGH = ms(250);                          // played twice since the last new sound: it has stopped, not slowed
const SIZE = 1 << 16, MASK = SIZE - 1;           // stereo frames, about 1.5 s; what was played stays for a while
const MOST = SIZE >> 1;                          // more than this is dropped

class RingPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.l = new Float32Array(SIZE); this.r = new Float32Array(SIZE);
    this.here = new Float32Array(FADE); this.there = new Float32Array(LONGEST + FADE);
    this.volume = 1; this.paused = false;
    this.joins = this.dry = this.time = 0;       // for log.txt, every 20 seconds
    this.clear();
    for (let i = 0; i < 20; i++) this.match(-1, LONGEST);   // so that it is compiled before it is needed
    this.port.onmessage = (e) => this.take(e.data);
  }
  clear() {
    this.read = this.write = 0;                  // these only grow; & MASK gives the place
    this.filling = true; this.gain = 0;          // gain: silence and sound meet softly
    this.fade = 0; this.other = 0;               // a join: frames left of it, and where the old sound goes on
    this.rest = 0;                               // frames until the next join may come
    this.twice = 0;                              // frames played twice since the last new sound
  }
  take(m) {
    if (m.port) m.port.onmessage = (e) => this.take(e.data);     // straight from the emulator's thread
    if (m.volume !== undefined) this.volume = m.volume;
    if (m.paused !== undefined) this.paused = m.paused;          // what is in hand stays for later
    if (m.clear) this.clear();
    if (m.samples) this.push(m.samples);
  }
  push(s) {
    const n = s.length >> 1;
    this.twice = 0;
    for (let i = 0; i < n; i++, this.write++) {
      this.l[this.write & MASK] = s[i * 2] / 32768; this.r[this.write & MASK] = s[i * 2 + 1] / 32768;
    }
    if (this.write - this.read > MOST) { this.read = this.write - TARGET; this.fade = 0; this.gain = 0; }
  }

  // How far from here (sign: -1 back, 1 ahead) the sound is most like it is here.
  // longest: the most that may be left out or repeated
  // (it has to be quick: a block of sound is due every 3 ms)
  match(sign, longest) {
    const { here, there } = this, from = sign < 0 ? this.read - longest : this.read, { l, r, read } = this;
    for (let i = 0; i < FADE; i++) here[i] = l[(read + i) & MASK] + r[(read + i) & MASK];
    for (let i = 0; i < longest + FADE; i++) there[i] = l[(from + i) & MASK] + r[(from + i) & MASK];
    let best = longest, most = -Infinity;
    const look = (first, last, by, step) => {
      for (let d = first; d <= last; d += by) {
        const at = sign < 0 ? longest - d : d;
        let ab = 0, bb = 1e-9;
        for (let i = 0; i < FADE; i += step) { const b = there[at + i]; ab += here[i] * b; bb += b * b; }
        const like = ab / Math.sqrt(bb);
        if (like > most) { most = like; best = d; }
      }
    };
    look(SHORTEST, longest, 5, 6);
    const near = best; most = -Infinity;
    look(Math.max(SHORTEST, near - 4), Math.min(longest, near + 4), 1, 2);
    return best;
  }
  join(distance) { this.joins++; this.other = this.read; this.read += distance; this.fade = FADE; }

  process(inputs, outputs) {
    const [L, R] = outputs[0], { l, r } = this;
    let fill = this.write - this.read;
    if ((this.time += L.length) >= ms(20000)) {
      if (this.joins || this.dry) this.port.postMessage({ seconds: 20, joins: this.joins, dry: this.dry });
      this.joins = this.dry = this.time = 0;
    }
    if (this.filling && fill >= TARGET) this.filling = false;
    if (this.filling || (this.paused && this.gain <= 0)) { L.fill(0); R.fill(0); return true; }

    if (!this.fade && this.rest <= 0 && !this.paused) {
      if (fill < LOW && this.twice < ENOUGH && fill > FADE + L.length && this.read > LONGEST) {
        const back = this.match(-1, LONGEST);
        this.join(-back); this.twice += back;
        this.rest = Math.max(0, fill - ms(30));                  // the less there is, the sooner the next
      } else if (fill > HIGH) {
        this.join(this.match(1, LONGEST));
        this.rest = ms(40);
      }
      fill = this.write - this.read;
    }
    if (!this.fade) this.rest -= L.length;

    for (let i = 0; i < L.length; i++) {
      const left = this.write - this.read;
      if (left <= 0) { this.dry++; this.filling = true; this.gain = 0; this.fade = 0; L.fill(0, i); R.fill(0, i); break; }   // ran dry after all
      const a = this.read++ & MASK;
      let x = l[a], y = r[a];
      if (this.fade) {
        const t = this.fade-- / (FADE + 1), b = this.other++ & MASK;
        x += (l[b] - x) * t; y += (r[b] - y) * t;
      }
      // in softly after silence, and out softly before it
      this.gain = this.paused ? Math.max(0, this.gain - 1 / FADE) : Math.min(1, this.gain + 1 / FADE);
      const g = Math.min(this.gain, left / FADE) * this.volume;
      L[i] = x * g; R[i] = y * g;
    }
    return true;
  }
}
registerProcessor("ring-player", RingPlayer);
