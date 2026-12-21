// The hub: a small UDP relay that the hosting player runs (or a dedicated
// server, see server.js). It never looks inside NetCart datagrams; it only
// knows which player is at which IP:port, what lobby beacon each one shows,
// and forwards datagrams from one player to another.
"use strict";
const dgram = require("dgram");
const { P, HDR, ADDR, RECORD, DEFAULT_PORT, addrStr, packet, check } = require("./proto");

const BEACON_MS = 250, SILENT_MS = 5000, MAX_NODES = 16;

class Hub {
  constructor({ port = DEFAULT_PORT, host = "0.0.0.0", log = () => {} } = {}) {
    this.port = port; this.host = host; this.log = log;
    this.nodes = new Map();            // addr -> { ip, port, record, seen, time }
    this.stats = { in: 0, out: 0, forwarded: 0, dropped: 0 };
  }

  start() {
    return new Promise((resolve, reject) => {
      this.sock = dgram.createSocket({ type: "udp4", reuseAddr: false });
      this.sock.once("error", reject);
      this.sock.on("message", (b, from) => this.onPacket(b, from));
      this.sock.bind(this.port, this.host, () => {
        this.sock.removeListener("error", reject);
        this.sock.on("error", (e) => this.log(`hub socket error: ${e.message}`));
        this.port = this.sock.address().port;
        this.timer = setInterval(() => this.beat(), BEACON_MS);
        this.log(`hub listening on UDP port ${this.port}`);
        resolve(this.port);
      });
    });
  }

  stop() {
    clearInterval(this.timer);
    if (this.sock) { try { this.sock.close(); } catch (e) {} this.sock = null; }
    this.nodes.clear();
  }

  sendTo(node, b) { if (this.sock) { this.stats.out++; this.sock.send(b, node.port, node.ip); } }

  onPacket(b, from) {
    this.stats.in++;
    const type = check(b);
    if (type < 0) { this.stats.dropped++; return; }
    const now = Date.now();
    if (type === P.STATE && b.length >= HDR + ADDR + 4) {
      const addr = addrStr(b, HDR);
      let n = this.nodes.get(addr);
      if (!n) {
        if (this.nodes.size >= MAX_NODES) { this.sendTo({ ip: from.address, port: from.port }, packet(P.FULL, 0)); return; }
        n = { addr }; this.nodes.set(addr, n);
        this.log(`player ${addr} connected from ${from.address}:${from.port} (${this.nodes.size} connected)`);
      }
      n.ip = from.address; n.port = from.port; n.seen = now;
      n.time = b.readUInt32BE(HDR + ADDR);
      n.record = b.length >= HDR + ADDR + 4 + RECORD ? Buffer.from(b.subarray(HDR + ADDR + 4, HDR + ADDR + 4 + RECORD)) : null;
      this.sendBeacons(n);
    } else if (type === P.DATA && b.length >= HDR + 2 * ADDR) {
      const src = this.nodes.get(addrStr(b, HDR));
      const dst = this.nodes.get(addrStr(b, HDR + ADDR));
      // only forward from the address the sender registered from (no spoofing)
      if (!src || src.ip !== from.address || src.port !== from.port || !dst) { this.stats.dropped++; return; }
      src.seen = now;
      this.stats.forwarded++;
      this.sendTo(dst, b);
    } else if (type === P.BYE && b.length >= HDR + ADDR) {
      const addr = addrStr(b, HDR), n = this.nodes.get(addr);
      if (n && n.ip === from.address && n.port === from.port) { this.nodes.delete(addr); this.log(`player ${addr} left (${this.nodes.size} connected)`); }
    }
  }

  sendBeacons(to) {
    const list = [...this.nodes.values()].filter((n) => n.record);
    const b = packet(P.BEACONS, 5 + list.length * (ADDR + RECORD));
    b.writeUInt32BE(to.time >>> 0, HDR); b[HDR + 4] = list.length;
    list.forEach((n, i) => {
      const o = HDR + 5 + i * (ADDR + RECORD);
      n.addr.split(":").forEach((x, j) => { b[o + j] = parseInt(x, 16); });
      n.record.copy(b, o + ADDR);
    });
    this.sendTo(to, b);
  }

  beat() {
    const now = Date.now();
    for (const [addr, n] of this.nodes) {
      if (now - n.seen > SILENT_MS) { this.nodes.delete(addr); this.log(`player ${addr} timed out (${this.nodes.size} connected)`); }
    }
  }
}

module.exports = { Hub };
