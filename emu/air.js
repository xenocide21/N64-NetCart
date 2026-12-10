// An in-process radio for NetCart tests: beacons and UDP datagrams between
// NetCart devices in one room, with per-device delay, jitter and loss.
// Time is the caller's clock (ms); call deliver(now) after advancing it.
"use strict";

class Air {
  constructor({ delay = () => 2, jitter = () => 1, loss = () => 0, rssi = () => -45 } = {}) {
    this.nodes = new Map(); this.beacons = new Map(); this.q = []; this.seq = 0;
    this.delay = delay; this.jitter = jitter; this.loss = loss; this.rssi = rssi;
    this.stats = { sent: 0, lost: 0, bytes: 0 };
  }
  attach(addr, endpoint) { this.nodes.set(addr, endpoint); }
  advertise(addr, record) { if (record) this.beacons.set(addr, Uint8Array.from(record)); else this.beacons.delete(addr); }
  scan(self) {
    const out = [];
    for (const [addr, record] of this.beacons) if (addr !== self) out.push({ addr, record, rssi: this.rssi(self, addr) });
    return out;
  }
  send(from, to, bytes, now) {
    this.stats.sent++; this.stats.bytes += bytes.length;
    if (Math.random() < this.loss(from, to)) { this.stats.lost++; return; }
    const at = now + this.delay(from, to) + Math.random() * this.jitter(from, to);
    this.q.push({ at, seq: this.seq++, from, to, bytes: Uint8Array.from(bytes) });
  }
  deliver(now) {
    if (!this.q.length) return;
    this.q.sort((a, b) => a.at - b.at || a.seq - b.seq);
    while (this.q.length && this.q[0].at <= now) {
      const m = this.q.shift(), n = this.nodes.get(m.to);
      if (n) n.onDatagram(m.from, m.bytes, m.at);
    }
  }
}

module.exports = { Air };
