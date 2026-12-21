// A NetCart "medium" (see emu/netcart-esp32.js) that reaches other players
// through a hub over UDP. The NetCart model calls attach/send/advertise/scan
// exactly as it does with the in-process test medium (emu/air.js).
"use strict";
const dgram = require("dgram");
const { P, HDR, ADDR, RECORD, addrBytes, addrStr, packet, check } = require("./proto");

const STATE_MS = 1000, LOST_MS = 4000;

class UdpMedium {
  // clock: the same clock the NetCart model's tick() uses (ms)
  constructor({ host, port, clock = () => performance.now(), log = () => {} }) {
    this.host = host; this.port = port; this.clock = clock; this.log = log;
    this.endpoint = null; this.addr = null; this.record = null;
    this.beacons = []; this.lastHeard = 0; this.rtt = 0; this.full = false;
    this.stats = { sent: 0, received: 0 };
  }

  open() {
    return new Promise((resolve, reject) => {
      this.sock = dgram.createSocket("udp4");
      this.sock.once("error", reject);
      this.sock.on("message", (b) => this.onPacket(b));
      this.sock.bind(0, () => {
        this.sock.removeListener("error", reject);
        this.sock.on("error", (e) => this.log(`network error: ${e.message}`));
        this.timer = setInterval(() => this.sendState(), STATE_MS);
        this.sendState();
        resolve();
      });
    });
  }

  close() {
    clearInterval(this.timer);
    if (!this.sock) return;
    if (this.addr) { const b = packet(P.BYE, ADDR); b.set(addrBytes(this.addr), HDR); this.raw(b); }
    const s = this.sock; this.sock = null;
    setTimeout(() => { try { s.close(); } catch (e) {} }, 50);
  }

  get connected() { return this.lastHeard > 0 && this.clock() - this.lastHeard < LOST_MS; }

  raw(b) { if (this.sock) { this.stats.sent++; this.sock.send(b, this.port, this.host); } }

  sendState() {
    if (!this.addr) return;
    const b = packet(P.STATE, ADDR + 4 + (this.record ? RECORD : 0));
    b.set(addrBytes(this.addr), HDR);
    b.writeUInt32BE(Math.round(this.clock()) >>> 0, HDR + ADDR);
    if (this.record) b.set(this.record, HDR + ADDR + 4);
    this.raw(b);
  }

  onPacket(b) {
    const type = check(b);
    if (type < 0) return;
    this.stats.received++;
    const now = this.clock();
    if (type === P.BEACONS && b.length >= HDR + 5) {
      this.lastHeard = now; this.full = false;
      this.rtt = (Math.round(now) - b.readUInt32BE(HDR)) >>> 0;
      const n = b[HDR + 4], list = [];
      for (let i = 0; i < n; i++) {
        const o = HDR + 5 + i * (ADDR + RECORD);
        if (o + ADDR + RECORD > b.length) break;
        list.push({ addr: addrStr(b, o), record: Uint8Array.from(b.subarray(o + ADDR, o + ADDR + RECORD)), rssi: -50 });
      }
      this.beacons = list;
    } else if (type === P.DATA && b.length >= HDR + 2 * ADDR) {
      this.lastHeard = now;
      if (this.endpoint && addrStr(b, HDR + ADDR) === this.addr) {
        this.endpoint.onDatagram(addrStr(b, HDR), Uint8Array.from(b.subarray(HDR + 2 * ADDR)), now);
      }
    } else if (type === P.FULL) {
      this.full = true;
    }
  }

  // ---- the medium interface ---------------------------------------------
  attach(addr, endpoint) { this.addr = addr; this.endpoint = endpoint; this.sendState(); }
  advertise(addr, record) {
    const r = record ? Uint8Array.from(record) : null;
    const same = (r && this.record && r.every((x, i) => x === this.record[i])) || (!r && !this.record);
    this.record = r;
    if (!same) this.sendState();       // tell the hub at once; the keepalive repeats it
  }
  scan(self) { return this.beacons.filter((x) => x.addr !== self); }
  send(from, to, bytes) {
    const b = packet(P.DATA, 2 * ADDR + bytes.length);
    b.set(addrBytes(from), HDR); b.set(addrBytes(to), HDR + ADDR); b.set(bytes, HDR + 2 * ADDR);
    this.raw(b);
  }
}

module.exports = { UdpMedium };
