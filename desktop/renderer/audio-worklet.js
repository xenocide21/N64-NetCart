// Plays the core's audio from a ring buffer. The core hands over samples in
// bursts (whenever the game's audio DMA finishes), so this keeps a cushion.
//
// When the emulator runs below full speed there is less sound than time to
// fill. Playing silence in the gaps crackles, so the player slows down a
// little instead: the pitch drops with the game's speed and nothing is cut.
// At full speed the samples pass through untouched.
"use strict";
/* global registerProcessor, AudioWorkletProcessor */

const TARGET = 0.1;                              // seconds of sound to keep in hand
const SLACK = 0.35;                              // how far from it, as a share, before the speed changes
const SLOWEST = 0.6, FASTEST = 1.04;

class RingPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 1 << 15;                         // stereo frames (~0.74 s at 44.1 kHz)
    this.l = new Float32Array(this.size); this.r = new Float32Array(this.size);
    this.read = 0; this.write = 0; this.volume = 1;   // read may lie between two samples
    this.target = Math.round(sampleRate * TARGET);    // eslint-disable-line no-undef
    this.level = this.target; this.rate = 1; this.filling = true;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.volume !== undefined) this.volume = m.volume;
      if (m.clear) { this.read = this.write = 0; this.filling = true; }
      if (m.samples) this.push(m.samples);
    };
  }
  get fill() { return (this.write - this.read + this.size) % this.size; }
  push(s) {
    const n = s.length >> 1, max = this.size >> 2;     // keep latency below ~0.18 s
    for (let i = 0; i < n; i++) {
      this.l[this.write] = s[i * 2] / 32768; this.r[this.write] = s[i * 2 + 1] / 32768;
      this.write = (this.write + 1) % this.size;
    }
    if (this.fill > max) this.read = (this.write - max + this.size) % this.size;
  }
  process(inputs, outputs) {
    const [L, R] = outputs[0], fill = this.fill;
    if (this.filling && fill >= this.target) { this.filling = false; this.level = fill; this.rate = 1; }
    if (this.filling) { L.fill(0); R.fill(0); return true; }

    // follow the average level, not the bursts, and change speed gently
    this.level += (fill - this.level) * 0.03;
    const off = this.level / this.target - 1;
    const want = off < -SLACK ? 1 + (off + SLACK) * 1.2 : off > SLACK ? 1 + (off - SLACK) * 0.1 : 1;
    this.rate += (Math.min(FASTEST, Math.max(SLOWEST, want)) - this.rate) * 0.05;
    if (want === 1 && Math.abs(this.rate - 1) < 0.0005) { this.rate = 1; this.read = Math.floor(this.read); }

    let left = fill;
    for (let i = 0; i < L.length; i++) {
      if (left < 2) { this.filling = true; L.fill(0, i); R.fill(0, i); break; }   // ran dry after all
      const a = Math.floor(this.read), b = (a + 1) % this.size, t = this.read - a;
      L[i] = (this.l[a] + (this.l[b] - this.l[a]) * t) * this.volume;
      R[i] = (this.r[a] + (this.r[b] - this.r[a]) * t) * this.volume;
      this.read += this.rate; left -= this.rate;
      if (this.read >= this.size) this.read -= this.size;
    }
    return true;
  }
}
registerProcessor("ring-player", RingPlayer);
