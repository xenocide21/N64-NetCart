// Plays the core's audio from a ring buffer. The core hands over samples in
// bursts (whenever the game's audio DMA finishes), so this keeps a small
// cushion and plays silence when it runs dry.
"use strict";
/* global registerProcessor, AudioWorkletProcessor */

class RingPlayer extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 1 << 15;                         // stereo frames (~0.74 s at 44.1 kHz)
    this.l = new Float32Array(this.size); this.r = new Float32Array(this.size);
    this.read = 0; this.write = 0; this.volume = 1;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.volume !== undefined) this.volume = m.volume;
      if (m.clear) { this.read = this.write = 0; }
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
    const [L, R] = outputs[0];
    for (let i = 0; i < L.length; i++) {
      if (this.read !== this.write) {
        L[i] = this.l[this.read] * this.volume; R[i] = this.r[this.read] * this.volume;
        this.read = (this.read + 1) % this.size;
      } else { L[i] = 0; R[i] = 0; }
    }
    return true;
  }
}
registerProcessor("ring-player", RingPlayer);
