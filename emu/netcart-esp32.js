// NetCart reference model: the network side (the ESP32-S3 in the real device).
//
// NetCart hardware specification rev 0: section D (firmware) and section E
// (multiplayer protocol). The bus side (the FPGA) is modelled in the
// emulator core (netcart_dev.c); this file talks to it only through the
// core's nc_* exports, the way the real ESP32 talks to the FPGA over SPI.
//
// The radio is abstracted as a "medium" with three calls:
//   medium.attach(addr, endpoint)             endpoint.onDatagram(from, bytes, now)
//   medium.send(from, to, bytes, now)         UDP datagram on the lobby network
//   medium.advertise(addr, record | null)     beacon vendor element (32 bytes)
//   medium.scan(addr) -> [{ addr, record, rssi }]
// air.js provides an in-process medium for tests; a UDP medium can carry the
// same bytes between real machines.
"use strict";

// session states, commands, errors (spec section C)
const S = { IDLE: 0, HOSTING: 1, SCANNING: 2, JOINING: 3, LOBBY: 4, GAME: 5, ERROR: 6 };
const C = { HOST: 1, SCAN: 2, JOIN: 3, READY: 4, START: 5, KICK: 6, LEAVE: 7, SET_NAME: 8, END_GAME: 9 };
const E = { OK: 0x100, BUSY: 1, BAD_CMD: 2, BAD_STATE: 3, NOT_HOST: 4, LOBBY_FULL: 5, VERSION_MISMATCH: 6,
            NOT_FOUND: 7, TIMEOUT: 8, LINK_LOST: 9, BAD_LEN: 10, TX_FULL: 11, RADIO_FAULT: 12 };
// core fields (netcart_dev.c)
const F = { LOCKED: 0, CMD: 1, ARG0: 2, ARG1: 3, GAME_ID: 4, GAME_VER: 5,
            ESP_STATUS: 10, SESSION: 11, RTT: 12, RESULT: 13, ERROR: 14, LOBBY_COUNT: 15, STATS: 16, INFO_CHANGED: 17, RX_BACKLOG: 18 };
const EV = { TX: 1, CMD: 2, RXPOP: 4, LOCK: 8, RESET: 16, CTRL: 32 };
// protocol message types (spec section E)
const T = { JOIN_REQ: 1, JOIN_ACK: 2, JOIN_NAK: 3, ROSTER: 4, READY: 5, START: 6, END_GAME: 7, LEAVE: 8, KICK: 9,
            PING: 0x10, PONG: 0x11, ACK: 0x12, DATA: 0x20 };
const CONTROL = new Set([T.JOIN_ACK, T.JOIN_NAK, T.ROSTER, T.READY, T.START, T.END_GAME, T.LEAVE, T.KICK]);
const MAGIC = 0x4e43, PROTO = 1, HDR = 12, MTU = 1400, SEATS = 4;
const RESEND_MS = 50, RESEND_TRIES = 20, PING_MS = 250, DEAD_MS = 3000;
const SEND_Q = 16, RECV_Q = 32;

function header(type, src, dst, seq, ack, payload) {
  const b = new Uint8Array(HDR + payload.length), v = new DataView(b.buffer);
  v.setUint16(0, MAGIC); b[2] = PROTO; b[3] = type; b[4] = src; b[5] = dst;
  v.setUint16(6, seq); v.setUint16(8, ack); v.setUint16(10, payload.length);
  b.set(payload, HDR);
  return b;
}
function parse(b) {
  if (b.length < HDR) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (v.getUint16(0) !== MAGIC || b[2] !== PROTO) return null;
  const len = v.getUint16(10);
  if (HDR + len > b.length) return null;
  return { type: b[3], src: b[4], dst: b[5], seq: v.getUint16(6), ack: v.getUint16(8), payload: b.subarray(HDR, HDR + len) };
}
function nameBytes(s) { const b = new Uint8Array(16); for (let i = 0; i < 16 && i < s.length; i++) b[i] = s.charCodeAt(i) & 0x7f; return b; }
function nameStr(b) { let s = ""; for (let i = 0; i < 16 && b[i]; i++) s += String.fromCharCode(b[i]); return s; }
const u32 = (n) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255];

// One reliable control channel to one other device (section E, Rules).
class Link {
  constructor(addr) { this.addr = addr; this.sendSeq = 1; this.unacked = []; this.recvNext = 1; this.lastHeard = 0; this.lastPing = 0; this.rtt = 0; }
  get ack() { return (this.recvNext - 1) & 0xffff; }
}

class NetCartESP32 {
  constructor({ Module, medium, mac, name, log }) {
    this.M = Module; this.medium = medium;
    this.mac = mac;                                    // 6 bytes
    this.addr = Array.from(mac, (x) => x.toString(16).padStart(2, "0")).join(":");
    this.name = name || "NETCART-" + this.addr.slice(-5).replace(":", "").toUpperCase();
    this.log = log || (() => {});
    this.buf = Module._malloc(2048);
    this.reset();
    medium.attach(this.addr, this);
  }

  attach() { this.M._nc_enable(1); }                  // the cart is plugged in
  detach() { this.leave(); this.M._nc_enable(0); }

  reset() {
    this.state = S.IDLE; this.seat = -1; this.hostSeat = -1;
    this.seats = [];                                   // host: per seat { addr, name, ready, link, device }
    this.roster = [];                                  // everyone: per seat { present, ready, name }
    this.link = null;                                  // guest: link to the host
    this.lobbies = []; this.lobbyId = 0; this.sessionId = 0;
    this.cmd = null;                                   // command in progress { code, t, ... }
    this.rxq = [];
    this.err = 0;
  }

  // ---- the SPI side ------------------------------------------------------
  set(f, v) { this.M._nc_set(f, v >>> 0); }
  get(f) { return this.M._nc_get(f) >>> 0; }
  writeInfo(off, bytes) { this.M.HEAPU8.set(bytes, this.buf); this.M._nc_info_write(off, this.buf, bytes.length); }

  publish() {
    let peers = 0, ready = 0;
    this.roster.forEach((r, i) => { if (r && r.present) { peers |= 1 << i; if (r.ready) ready |= 1 << i; } });
    const linked = this.state === S.HOSTING || this.state === S.LOBBY || this.state === S.GAME;
    const st = 1 | (linked ? 2 : 0) | (linked && this.seat === 0 ? 4 : 0);
    this.set(F.ESP_STATUS, st);
    const seat = linked ? this.seat : 0xf, host = linked ? 0 : 0xf;
    this.set(F.SESSION, this.state | seat << 4 | host << 8 | (linked ? peers : 0) << 12 | (linked ? ready : 0) << 16);
    let rtt = 0;
    if (this.seat === 0) for (const s of this.seats) { if (s && s.link) rtt = Math.max(rtt, s.link.rtt); }
    else if (this.link) rtt = this.link.rtt;
    this.set(F.RTT, Math.round(rtt * 1000));
    this.set(F.RX_BACKLOG, this.rxq.length);
  }

  writeRoster() {
    const b = new Uint8Array(SEATS * 32);
    for (let i = 0; i < SEATS; i++) {
      const r = this.roster[i];
      if (!r || !r.present) continue;
      b[i * 32] = 1; b[i * 32 + 1] = r.ready ? 1 : 0; b[i * 32 + 2] = i;
      b.set(nameBytes(r.name), i * 32 + 4);
    }
    this.writeInfo(0x400, b);
    this.set(F.INFO_CHANGED, 1);
  }

  finish(code) { if (this.cmd) { this.publish(); this.set(F.RESULT, code); this.cmd = null; } }
  fail(code) { this.err = code; this.set(F.ERROR, code); }

  // ---- once per emulated frame ----------------------------------------
  tick(now) {
    this.now = now;
    const ev = this.M._nc_events();
    if (ev & (EV.RESET | EV.LOCK)) {
      if (this.get(F.LOCKED) || (ev & EV.RESET)) { if (this.state !== S.IDLE) this.leave(); this.M._nc_rx_clear(); this.rxq = []; }
    }
    if ((ev & EV.CTRL) && this.state === S.ERROR) { this.state = S.IDLE; this.roster = []; }
    if (ev & EV.CMD) this.command(this.get(F.CMD), this.get(F.ARG0), this.get(F.ARG1));
    this.drainTx();
    this.timers(now);
    this.refillRx();
    this.publish();
  }

  drainTx() {
    for (;;) {
      const r = this.M._nc_tx_take(this.buf) >>> 0;
      if (!r) break;
      const dest = r >>> 16, len = r & 0xffff;
      const data = this.M.HEAPU8.slice(this.buf, this.buf + len);
      if (this.state === S.GAME) this.sendData(this.seat, dest, data);
    }
  }

  refillRx() {
    while (this.rxq.length) {
      const [src, data] = this.rxq[0];
      this.M.HEAPU8.set(data, this.buf);
      if (!this.M._nc_rx_put(src, this.buf, data.length)) break;
      this.rxq.shift();
    }
  }

  deliver(src, data) {
    if (this.rxq.length >= RECV_Q) this.rxq.shift();     // full: oldest dropped
    this.rxq.push([src, data]);
  }

  // ---- commands (section C) --------------------------------------------
  command(code, a0) {
    const S_ = this.state;
    if (process.env.NC_DEBUG) this.log(`command ${code} arg ${a0} in state ${S_}`);
    switch (code) {
    case C.HOST:
      if (S_ !== S.IDLE) return this.set(F.RESULT, E.BAD_STATE);
      this.state = S.HOSTING; this.seat = 0; this.hostSeat = 0;
      this.maxPlayers = Math.max(2, Math.min(SEATS, a0 || SEATS));
      this.lobbyId = (Math.random() * 0xffffffff) >>> 0; this.sessionId = this.lobbyId;
      this.seats = [{ addr: this.addr, name: this.name, ready: true, link: null }];
      this.syncRoster();
      this.log(`hosting lobby NC64-${this.lobbyId.toString(16).padStart(8, "0").toUpperCase()}`);
      return this.set(F.RESULT, E.OK);
    case C.SCAN:
      if (S_ !== S.IDLE) return this.set(F.RESULT, E.BAD_STATE);
      this.state = S.SCANNING;
      this.cmd = { code, until: this.now + Math.max(200, Math.min(10000, a0 || 1500)) };
      return;
    case C.JOIN: {
      if (S_ !== S.IDLE) return this.set(F.RESULT, E.BAD_STATE);
      const lb = this.lobbies[a0];
      if (!lb) return this.set(F.RESULT, E.NOT_FOUND);
      this.state = S.JOINING;
      this.link = new Link(lb.addr); this.link.lastHeard = this.now;
      this.cmd = { code, until: this.now + 1000 };
      const p = new Uint8Array(6 + 4 + 2 + 16);
      p.set(this.mac, 0); p.set(u32(this.get(F.GAME_ID)), 6);
      p[10] = this.get(F.GAME_VER) >> 8 & 255; p[11] = this.get(F.GAME_VER) & 255;
      p.set(nameBytes(this.name), 12);
      this.sendRaw(lb.addr, header(T.JOIN_REQ, 0xf, 0, 0, 0, p));     // repeated until answered
      this.cmd.joinPacket = { addr: lb.addr, p, next: this.now + RESEND_MS };
      return;
    }
    case C.READY:
      if (S_ !== S.LOBBY) return this.set(F.RESULT, E.BAD_STATE);
      this.roster[this.seat].ready = !!a0;
      this.control(this.link, T.READY, 0, [a0 ? 1 : 0]);
      return this.set(F.RESULT, E.OK);
    case C.START: {
      if (this.seat !== 0) return this.set(F.RESULT, E.NOT_HOST);
      if (S_ !== S.HOSTING) return this.set(F.RESULT, E.BAD_STATE);
      const guests = this.seats.filter((s, i) => s && i > 0);
      if (!guests.length || guests.some((s) => !s.ready)) return this.set(F.RESULT, E.BAD_STATE);
      this.state = S.GAME;
      for (const g of guests) this.control(g.link, T.START, 0, u32(this.sessionId));
      this.advertise();
      this.log("lobby started");
      return this.set(F.RESULT, E.OK);
    }
    case C.END_GAME:
      if (this.seat !== 0) return this.set(F.RESULT, E.NOT_HOST);
      if (S_ !== S.GAME) return this.set(F.RESULT, E.BAD_STATE);
      this.state = S.HOSTING;
      this.seats.forEach((s, i) => { if (s && i > 0) { s.ready = false; this.control(s.link, T.END_GAME, i, []); } });
      this.syncRoster(); this.advertise();
      return this.set(F.RESULT, E.OK);
    case C.KICK: {
      if (this.seat !== 0) return this.set(F.RESULT, E.NOT_HOST);
      const s = this.seats[a0];
      if (!s || a0 === 0) return this.set(F.RESULT, E.NOT_FOUND);
      this.control(s.link, T.KICK, a0, []);
      this.dropSeat(a0);
      return this.set(F.RESULT, E.OK);
    }
    case C.LEAVE:
      if (S_ === S.IDLE) return this.set(F.RESULT, E.OK);
      this.leave();
      return this.set(F.RESULT, E.OK);
    case C.SET_NAME: {
      this.M._nc_param_read(this.buf);
      const n = nameStr(this.M.HEAPU8.subarray(this.buf, this.buf + 16));
      if (n) this.name = n;
      return this.set(F.RESULT, E.OK);
    }
    default:
      return this.set(F.RESULT, E.BAD_CMD);
    }
  }

  leave() {
    if (this.seat === 0) {
      for (const s of this.seats) if (s && s.link) this.sendRaw(s.addr, header(T.LEAVE, 0, 0xff, 0, s.link.ack, new Uint8Array(0)));
      this.medium.advertise(this.addr, null);
    } else if (this.link) {
      this.sendRaw(this.link.addr, header(T.LEAVE, this.seat & 0xff, 0, 0, this.link.ack, new Uint8Array(0)));
    }
    const keepName = this.name;
    this.reset();
    this.name = keepName;
  }

  lose(why) {
    this.log(`link lost (${why})`);
    const name = this.name;
    this.reset(); this.name = name;
    this.state = S.ERROR;
    this.fail(E.LINK_LOST);
  }

  // ---- host side ---------------------------------------------------------
  syncRoster() {
    this.roster = [];
    for (let i = 0; i < SEATS; i++) {
      const s = this.seats[i];
      this.roster[i] = s ? { present: true, ready: i === 0 ? true : !!s.ready, name: s.name } : { present: false };
    }
    this.writeRoster();
    if (this.seat === 0) {
      const p = this.rosterBytes();
      this.seats.forEach((s, i) => { if (s && i > 0) this.control(s.link, T.ROSTER, i, p); });
      this.advertise();
    }
  }

  rosterBytes() {
    const b = new Uint8Array(4 + SEATS * 20);
    b.set(u32(this.sessionId), 0);
    for (let i = 0; i < SEATS; i++) {
      const r = this.roster[i];
      if (!r || !r.present) continue;
      b[4 + i * 20] = 1; b[5 + i * 20] = r.ready ? 1 : 0;
      b.set(nameBytes(r.name), 8 + i * 20);
    }
    return b;
  }

  readRoster(p) {
    this.roster = [];
    for (let i = 0; i < SEATS; i++) {
      const o = 4 + i * 20;
      this.roster[i] = p[o] ? { present: true, ready: !!p[o + 1], name: nameStr(p.subarray(o + 4, o + 20)) } : { present: false };
    }
    this.writeRoster();
  }

  advertise() {
    if (this.seat !== 0) return;
    const r = new Uint8Array(32);
    r.set(u32(this.lobbyId), 0); r.set(u32(this.get(F.GAME_ID)), 4);
    const ver = this.get(F.GAME_VER); r[8] = ver >> 8 & 255; r[9] = ver & 255;
    r[10] = this.seats.filter(Boolean).length; r[11] = this.maxPlayers; r[13] = this.state === S.GAME ? 1 : 0;
    r.set(nameBytes(this.name), 16);
    this.medium.advertise(this.addr, r);
  }

  dropSeat(i) {
    if (!this.seats[i]) return;
    this.log(`seat ${i + 1} (${this.seats[i].name}) left`);
    this.seats[i] = undefined;
    while (this.seats.length && !this.seats[this.seats.length - 1]) this.seats.pop();
    this.syncRoster();
  }

  seatOf(addr) { return this.seats.findIndex((s) => s && s.addr === addr); }

  hostJoin(from, p) {
    const device = Array.from(p.subarray(0, 6)).join(":");
    const gameId = (p[6] << 24 | p[7] << 16 | p[8] << 8 | p[9]) >>> 0, ver = p[10] << 8 | p[11];
    const name = nameStr(p.subarray(12, 28));
    let seat = this.seatOf(from);
    const nak = (code) => this.sendRaw(from, header(T.JOIN_NAK, 0, 0xf, 0, 0, new Uint8Array([code])));
    if (seat < 0) {
      if (gameId !== this.get(F.GAME_ID) || ver !== this.get(F.GAME_VER)) return nak(E.VERSION_MISMATCH);
      if (this.state !== S.HOSTING) return nak(E.BAD_STATE);
      seat = -1;
      for (let i = 1; i < this.maxPlayers; i++) if (!this.seats[i]) { seat = i; break; }
      if (seat < 0) return nak(E.LOBBY_FULL);
      const link = new Link(from); link.lastHeard = this.now;
      this.seats[seat] = { addr: from, name, ready: false, link, device };
      this.log(`seat ${seat + 1} joined: ${name}`);
    }
    // JOIN_ACK is not on the control channel: the guest repeats JOIN_REQ until it arrives.
    this.syncRoster();
    const rb = this.rosterBytes();
    const out = new Uint8Array(1 + rb.length); out[0] = seat; out.set(rb, 1);
    this.sendRaw(from, header(T.JOIN_ACK, 0, seat, 0, 0, out));
  }

  // ---- traffic -----------------------------------------------------------
  sendRaw(to, bytes) { this.medium.send(this.addr, to, bytes, this.now); }

  control(link, type, dst, payload) {
    if (!link) return;
    const seq = link.sendSeq++ & 0xffff;
    const msg = { seq, type, dst, payload: Uint8Array.from(payload), next: this.now + RESEND_MS, tries: 1 };
    link.unacked.push(msg);
    this.sendRaw(link.addr, header(type, this.seat & 0xff, dst, seq, link.ack, msg.payload));
  }

  sendData(src, dest, data) {
    if (this.seat === 0) {                       // host: to one guest, or to every guest
      const to = dest === 0xff ? this.seats.map((s, i) => i).filter((i) => i > 0 && this.seats[i]) : [dest];
      for (const i of to) { const s = this.seats[i]; if (s && i !== 0) this.sendRaw(s.addr, header(T.DATA, src, dest, 0, s.link.ack, data)); }
    } else if (this.link) {
      this.sendRaw(this.link.addr, header(T.DATA, src, dest, 0, this.link.ack, data));
    }
  }

  onDatagram(from, bytes, now) {
    this.receive(from, bytes, now);
    this.publish();                     // registers always match the state the game can see
  }

  receive(from, bytes, now) {
    this.now = now;
    const m = parse(bytes);
    if (!m) return;
    // ---- before a seat exists
    if (m.type === T.JOIN_REQ) { if (this.seat === 0) this.hostJoin(from, m.payload); return; }
    if (m.type === T.JOIN_ACK || m.type === T.JOIN_NAK) {
      if (this.state !== S.JOINING || !this.link || from !== this.link.addr) return;
      if (m.type === T.JOIN_NAK) { this.state = S.IDLE; this.link = null; return this.finish(m.payload[0] || E.NOT_FOUND); }
      this.seat = m.payload[0]; this.hostSeat = 0; this.state = S.LOBBY;
      this.sessionId = (m.payload[1] << 24 | m.payload[2] << 16 | m.payload[3] << 8 | m.payload[4]) >>> 0;
      this.readRoster(m.payload.subarray(1));
      this.link.lastHeard = now;
      this.log(`joined as seat ${this.seat + 1}`);
      return this.finish(E.OK);
    }
    // ---- from a known device
    let link, fromSeat;
    if (this.seat === 0) { fromSeat = this.seatOf(from); if (fromSeat <= 0) return; link = this.seats[fromSeat].link; }
    else { if (!this.link || from !== this.link.addr || this.state === S.JOINING) return; link = this.link; fromSeat = 0; }
    link.lastHeard = now;
    link.unacked = link.unacked.filter((u) => ((m.ack - u.seq) & 0xffff) >= 0x8000);   // drop acknowledged
    if (CONTROL.has(m.type) || m.type === T.LEAVE) {
      if (m.type !== T.LEAVE) {
        if (m.seq !== link.recvNext) { this.sendRaw(from, header(T.ACK, this.seat & 0xff, fromSeat, 0, link.ack, new Uint8Array(0))); return; }
        link.recvNext = (link.recvNext + 1) & 0xffff;
        this.sendRaw(from, header(T.ACK, this.seat & 0xff, fromSeat, 0, link.ack, new Uint8Array(0)));
      }
      return this.onControl(m, fromSeat);
    }
    switch (m.type) {
    case T.PING: this.sendRaw(from, header(T.PONG, this.seat & 0xff, fromSeat, 0, link.ack, m.payload)); break;
    case T.PONG: {
      const t = (m.payload[0] << 24 | m.payload[1] << 16 | m.payload[2] << 8 | m.payload[3]) >>> 0;
      const rtt = ((Math.round(now) >>> 0) - t) >>> 0;
      if (rtt < 60000) link.rtt = link.rtt ? link.rtt * 0.8 + rtt * 0.2 : rtt;
      break;
    }
    case T.ACK: break;
    case T.DATA:
      if (this.state !== S.GAME) break;
      if (this.seat === 0) {
        const src = fromSeat;                     // the host knows who sent it
        if (m.dst === 0 || m.dst === 0xff) this.deliver(src, m.payload.slice());
        if (m.dst === 0xff) this.seats.forEach((s, i) => { if (s && i > 0 && i !== src) this.sendRaw(s.addr, header(T.DATA, src, 0xff, 0, s.link.ack, m.payload)); });
        else if (m.dst > 0 && m.dst < SEATS && this.seats[m.dst]) this.sendRaw(this.seats[m.dst].addr, header(T.DATA, src, m.dst, 0, this.seats[m.dst].link.ack, m.payload));
      } else {
        this.deliver(m.src, m.payload.slice());
      }
      break;
    }
  }

  onControl(m, fromSeat) {
    if (this.seat === 0) {                        // host hears from a guest
      const s = this.seats[fromSeat];
      if (!s) return;
      if (m.type === T.READY) { s.ready = !!m.payload[0]; this.syncRoster(); }
      else if (m.type === T.LEAVE) this.dropSeat(fromSeat);
      return;
    }
    switch (m.type) {                             // guest hears from the host
    case T.ROSTER: this.readRoster(m.payload); break;
    case T.START: if (this.state === S.LOBBY) { this.state = S.GAME; this.log("lobby started"); } break;
    case T.END_GAME: if (this.state === S.GAME) { this.state = S.LOBBY; this.roster[this.seat].ready = false; } break;
    case T.KICK: this.lose("kicked"); break;
    case T.LEAVE: this.lose("host closed the lobby"); break;
    }
  }

  timers(now) {
    const c = this.cmd;
    if (c && c.code === C.SCAN && now >= c.until) {
      const found = this.medium.scan(this.addr).filter((x) => {
        const id = (x.record[4] << 24 | x.record[5] << 16 | x.record[6] << 8 | x.record[7]) >>> 0;
        return id === this.get(F.GAME_ID);
      }).slice(0, 16);
      this.lobbies = found;
      const info = new Uint8Array(16 * 32);
      found.forEach((x, i) => { info.set(x.record, i * 32); info[i * 32 + 12] = x.rssi & 255; });
      this.writeInfo(0, info);
      this.set(F.LOBBY_COUNT, found.length);
      this.set(F.INFO_CHANGED, 1);
      this.state = S.IDLE;
      this.finish(E.OK);
    }
    if (c && c.code === C.JOIN) {
      if (now >= c.until) { this.state = S.IDLE; this.link = null; this.finish(E.TIMEOUT); }
      else if (c.joinPacket && now >= c.joinPacket.next) {
        c.joinPacket.next = now + RESEND_MS;
        this.sendRaw(c.joinPacket.addr, header(T.JOIN_REQ, 0xf, 0, 0, 0, c.joinPacket.p));
      }
    }
    const links = this.seat === 0 ? this.seats.map((s, i) => i > 0 && s ? [i, s.link] : null).filter(Boolean)
                                  : (this.link && this.state !== S.JOINING ? [[0, this.link]] : []);
    for (const [i, link] of links) {
      if (now - link.lastHeard > DEAD_MS) {
        if (this.seat === 0) { this.dropSeat(i); continue; }
        return this.lose("host silent for 3 s");
      }
      for (const u of link.unacked) {
        if (now < u.next) continue;
        if (u.tries >= RESEND_TRIES) { if (this.seat === 0) { this.dropSeat(i); break; } return this.lose("no acknowledgement"); }
        u.tries++; u.next = now + RESEND_MS;
        this.sendRaw(link.addr, header(u.type, this.seat & 0xff, u.dst, u.seq, link.ack, u.payload));
      }
      if (now - link.lastPing >= PING_MS) {
        link.lastPing = now;
        this.sendRaw(link.addr, header(T.PING, this.seat & 0xff, i, 0, link.ack, Uint8Array.from(u32(Math.round(now) >>> 0))));
      }
    }
  }
}

module.exports = { NetCartESP32, S, C, E, T };
