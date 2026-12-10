// Orion NetCart relay: room logic (server side).
//
// One room per invite code, up to 4 seats. Seat 0 is the console that created
// the invite and is the session host. The relay forwards game packets between
// seats and tells everyone who is in the room. It never looks inside packets.
//
// Wire protocol (see NETCART-RELAY.md):
//   text frames, JSON arrays
//     server -> client  ["hello", code, seat, PROTOCOL]
//                       ["room", peersMask, hostSeat, [addr0..addr3], [rtt0..rtt3]]
//                       ["pong", t]                  reply to a ping
//                       ["error", message]           fatal, the socket closes
//     client -> server  ["ping", t]                  any number, echoed back
//                       ["rtt", ms]                  this seat's measured round trip
//   binary frames
//     client -> server  [dest u8][payload...]        dest 0-3, or 255 = everyone else
//     server -> client  [src u8][payload...]
//
// This file has no I/O of its own: the server (relay-server.js) and the test
// harness give it "connections", objects with send(textOrUint8Array) and close().
"use strict";

const PROTOCOL = "netcart-1";
const MAX_SEATS = 4;
const MTU = 1400;
const BROADCAST = 255;

class Room {
  constructor(code, opts = {}) {
    this.code = code;
    this.seats = new Array(MAX_SEATS).fill(null);   // { cid, conn, addr, rtt }
    this.addrFor = opts.addrFor || ((seat) => `100.64.${(code.charCodeAt(0) * 7) & 255}.${10 + seat}`);
    this.onEmpty = opts.onEmpty || (() => {});
    this.created = Date.now();
  }

  get empty() { return this.seats.every((s) => !s); }

  peersMask() { let m = 0; this.seats.forEach((s, i) => { if (s) m |= 1 << i; }); return m; }

  // A page joins (or rejoins after a dropped socket: same cid, same seat).
  // creator: this connection made the invite, so it takes seat 0.
  join(cid, conn, creator) {
    let seat = this.seats.findIndex((s) => s && s.cid === cid);
    if (seat < 0) {
      if (creator) seat = this.seats[0] ? -1 : 0;
      // joiners take seats 1-3: seat 0 stays the host's, even while it reconnects
      else for (let i = 1; i < MAX_SEATS && seat < 0; i++) if (!this.seats[i]) seat = i;
      if (seat < 0) { conn.send(JSON.stringify(["error", "This game is full (4 players)."])); conn.close(); return -1; }
    } else if (this.seats[seat].conn && this.seats[seat].conn !== conn) {
      try { this.seats[seat].conn.close(); } catch (e) {}
    }
    const old = this.seats[seat];
    this.seats[seat] = { cid, conn, addr: old ? old.addr : this.addrFor(seat), rtt: old ? old.rtt : 0 };
    conn.send(JSON.stringify(["hello", this.code, seat, PROTOCOL]));
    this.broadcastRoom();
    return seat;
  }

  leave(seat, conn) {
    const s = this.seats[seat];
    if (!s || s.conn !== conn) return;          // already replaced by a reconnect
    this.seats[seat] = null;
    this.broadcastRoom();
    if (this.empty) this.onEmpty(this);
  }

  // Text frame from a seat.
  control(seat, msg) {
    if (!Array.isArray(msg)) return;
    const s = this.seats[seat];
    if (!s) return;
    switch (msg[0]) {
      case "ping": s.conn.send(JSON.stringify(["pong", msg[1]])); break;
      case "rtt": {
        const v = Math.max(0, Math.min(5000, Math.round(+msg[1] || 0)));
        const changed = Math.abs(v - s.rtt) > 10;
        s.rtt = v;
        if (changed) this.broadcastRoom();
        break;
      }
    }
  }

  // Binary frame from a seat: [dest][payload].
  packet(seat, data) {
    if (!this.seats[seat] || data.length < 2 || data.length > MTU + 1) return;
    const dest = data[0];
    const out = new Uint8Array(data.length);
    out.set(data);
    out[0] = seat;                               // the receiver sees who sent it
    if (dest === BROADCAST) {
      this.seats.forEach((s, i) => { if (s && i !== seat) s.conn.send(out); });
    } else if (dest < MAX_SEATS && dest !== seat && this.seats[dest]) {
      this.seats[dest].conn.send(out);
    }
  }

  broadcastRoom() {
    const msg = JSON.stringify(["room", this.peersMask(), 0,
      this.seats.map((s) => (s ? s.addr : null)), this.seats.map((s) => (s ? s.rtt : 0))]);
    for (const s of this.seats) if (s) s.conn.send(msg);
  }
}

// All rooms of one server.
class Rooms {
  constructor(opts = {}) { this.rooms = new Map(); this.opts = opts; }

  newCode() {
    const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    for (;;) {
      let c = "";
      for (let i = 0; i < 6; i++) c += A[Math.floor(Math.random() * A.length)];
      if (!this.rooms.has(c)) return c;
    }
  }

  // code "new" makes a room; anything else joins one. Returns { room, seat } or null.
  connect(romId, code, cid, conn) {
    const creator = code === "new";
    if (creator) code = this.newCode();
    const key = romId + "/" + code;
    let room = this.rooms.get(key);
    if (!room) {
      if (!creator) { conn.send(JSON.stringify(["error", "That invite has expired."])); conn.close(); return null; }
      room = new Room(code, { ...this.opts, onEmpty: () => setTimeoutSafe(() => { if (room.empty) this.rooms.delete(key); }, 60000) });
      this.rooms.set(key, room);
    }
    const seat = room.join(cid, conn, creator);
    return seat < 0 ? null : { room, seat };
  }
}

function setTimeoutSafe(fn, ms) { const t = setTimeout(fn, ms); if (t && t.unref) t.unref(); return t; }

module.exports = { Room, Rooms, PROTOCOL, MAX_SEATS, MTU, BROADCAST };
