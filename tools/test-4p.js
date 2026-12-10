// Four N64 consoles on a simulated internet, in one process.
//
//   node test-4p.js <core.js> <rom> [frames] [outdir]
//
// Each console is its own copy of the wasm core with its own NetCart page
// module (orion-netcart.js), exactly as four browsers would run it. They talk
// only through WebSocket-like sockets to the real relay room logic
// (relay-room.js). Every socket goes through a simulated internet path with
// its own one-way latency, jitter and packet-loss retransmits, measured on a
// virtual clock tied to emulated time (60 frames = 1 second), so the game
// sees real-world delays even though the test runs slower than real time.
//
// Console 1 makes the invite; consoles 2-4 "click" the invite link one after
// another. The AUTOTEST ROM's host starts the battle once all 4 are in.
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const { Rooms } = require("../server/relay-room");
const OrionNetCart = require("../web/orion-netcart");

const [corePath, romPath, framesArg, outArg] = process.argv.slice(2);
const FRAMES = +(framesArg || 1800);
const OUT = outArg || "shots-4p";
fs.mkdirSync(OUT, { recursive: true });

// ---- virtual clock + event queue --------------------------------------
let clock = 0;                       // ms of emulated time
const events = [];                   // { at, seq, fn }
let seq = 0;
function at(t, fn) { events.push({ at: t, seq: seq++, fn }); }
function runDue() {
  events.sort((a, b) => a.at - b.at || a.seq - b.seq);
  while (events.length && events[0].at <= clock) events.shift().fn();
}

// ---- the internet ---------------------------------------------------
// One-way delay from each console to the relay (ms), its jitter, and the
// chance that a TCP segment is lost and has to be resent (adds a retransmit
// timeout; WebSocket never drops or reorders, it only stalls).
const PATHS = [
  { where: "Seattle (host)", ms: 14, jitter: 6, loss: 0.005 },
  { where: "Dallas",         ms: 32, jitter: 10, loss: 0.01 },
  { where: "New York",       ms: 41, jitter: 12, loss: 0.01 },
  { where: "London",         ms: 72, jitter: 18, loss: 0.02 },
];
function linkDelay(p) {
  let d = p.ms + Math.random() * p.jitter;
  if (Math.random() < p.loss) d += Math.max(200, p.ms * 4);   // RTO stall
  return d;
}
// An ordered one-way pipe: each message arrives no earlier than the previous one.
function pipe(p) {
  let last = 0;
  return (fn) => { const t = Math.max(clock + linkDelay(p), last); last = t; at(t, fn); };
}

// Server side: the real relay rooms; the "public addresses" are from the
// documentation ranges, one per ISP, as the relay hands them out.
const ADDRS = ["203.0.113.24", "198.51.100.71", "192.0.2.140", "203.0.113.203"];
const rooms = new Rooms({ addrFor: (seat) => ADDRS[seat] });
const relayStats = { packets: 0, bytes: 0 };

// Client side: a WebSocket stand-in that reaches the relay over the console's path.
function makeWebSocketFor(ci) {
  const p = PATHS[ci];
  return class FakeWS {
    constructor(url) {
      this.readyState = 0; this.binaryType = "arraybuffer";
      const u = new URL(url);
      const m = u.pathname.match(/^\/net\/([^/]+)\/([^/]+)$/);
      const up = pipe(p), down = pipe(p);
      this._up = up;
      const self = this;
      const conn = {
        send(data) { down(() => { if (self.readyState === 1 && self.onmessage) self.onmessage({ data: typeof data === "string" ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) }); }); },
        close() { down(() => { if (self.readyState !== 3) { self.readyState = 3; self.onclose && self.onclose(); } }); },
      };
      // TCP + TLS + WebSocket handshake: about two round trips.
      up(() => down(() => up(() => {
        this.readyState = 1;
        const j = rooms.connect(m[1], m[2], u.searchParams.get("cid"), conn);
        if (j) { this._room = j.room; this._seat = j.seat; this._conn = conn; }
      })));
    }
    send(data) {
      if (this.readyState !== 1) return;
      const copy = typeof data === "string" ? data : new Uint8Array(data);
      if (typeof data !== "string") { relayStats.packets++; relayStats.bytes += copy.length; }
      this._up(() => {
        if (!this._room) return;
        if (typeof copy === "string") { let msg; try { msg = JSON.parse(copy); } catch (e) { return; } this._room.control(this._seat, msg); }
        else this._room.packet(this._seat, copy);
      });
    }
    close() { this.readyState = 3; this._up(() => this._room && this._room.leave(this._seat, this._conn)); }
  };
}

// ---- PNG ----------------------------------------------------------
function png(file, w, h, rgba) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) raw[y * (1 + w * 3) + 1 + x * 3 + c] = rgba[(y * w + x) * 4 + c];
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

// ---- consoles ---------------------------------------------------------
const lastStatus = [];
async function bootConsole(ci) {
  delete require.cache[require.resolve(path.resolve(corePath))];
  const M = await require(path.resolve(corePath))({ print: () => {}, printErr: () => {} });
  for (const d of ["/system", "/saves", "/rom"]) try { M.FS.mkdir(d); } catch (e) {}
  const rom = fs.readFileSync(romPath);
  M.FS.writeFile("/rom/game.z64", rom);
  M._or_init();
  const p = M.stringToNewUTF8("/rom/game.z64");
  let ok;
  if (M._or_need_fullpath()) ok = M._or_load(p, 0, 0);
  else { const d = M._malloc(rom.length); M.HEAPU8.set(rom, d); ok = M._or_load(p, d, rom.length); }
  if (!ok) throw new Error("core refused the ROM");
  const net = new OrionNetCart({
    romId: "naval-combat-operations",
    WebSocket: makeWebSocketFor(ci),
    location: { protocol: "https:", host: "orion.example", origin: "https://orion.example", pathname: "/play/n64/naval" },
    onStatus: (s) => { const k = s.state + s.peers + s.seat; if (k === lastStatus[ci]) return; lastStatus[ci] = k; log(ci, `status ${s.state}${s.detail ? " (" + s.detail + ")" : ""} seat ${s.seat} peers ${s.peers.toString(2).padStart(4, "0")}${s.invite ? " invite " + s.invite : ""}`); },
  });
  net.attach(M);
  return { ci, M, net, lastLog: "" };
}

function log(ci, msg) { console.log(`[${(clock / 1000).toFixed(2).padStart(6)}s] console ${ci + 1}: ${msg}`); }

function shot(c, tag) {
  const M = c.M, w = M._or_fb_w(), h = M._or_fb_h();
  if (!w || !h) return null;
  const f = path.join(OUT, `c${c.ci + 1}-${tag}.png`);
  png(f, w, h, M.HEAPU8.subarray(M._or_fb(), M._or_fb() + w * h * 4));
  return f;
}

(async () => {
  console.log(`simulated internet paths: ${PATHS.map((p, i) => `${i + 1}=${p.where} ${p.ms}ms`).join(", ")}`);
  const consoles = [];
  for (let i = 0; i < 4; i++) consoles.push(await bootConsole(i));

  consoles[0].net.connect("new");           // console 1 creates the invite
  const joinAt = [null, 60, 90, 120];       // frames: the others follow the link
  const FRAME_MS = 1000 / 60;
  const t0 = Date.now();
  for (let f = 0; f < FRAMES; f++) {
    for (const c of consoles) {
      if (joinAt[c.ci] === f) {
        const invite = consoles[0].net.inviteUrl();
        if (!invite) { joinAt[c.ci]++; continue; }
        const code = new URL(invite).searchParams.get("net");
        log(c.ci, `opens invite ${invite}`);
        c.net.connect(code);
      }
      c.M._or_run(); c.M._or_audio_clear();
      c.net.tick(clock);                    // after the frame: service the game's mailbox
    }
    clock += FRAME_MS;
    runDue();
    if (f === 300 && !consoles.every((c) => c.net.present())) throw new Error("no NetCart mailbox in the game's RAM after 5s (not a spec 3 game?)");
    if ((f + 1) % 150 === 0) {
      const tag = String(f + 1).padStart(4, "0");
      for (const c of consoles) shot(c, tag);
      const s = consoles.map((c) => `${c.ci + 1}:tx${c.net.stats.sent}/rx${c.net.stats.received} rtt${Math.round(c.net.rtt)}`).join("  ");
      console.log(`frame ${f + 1} (${((Date.now() - t0) / 1000).toFixed(0)}s wall)  ${s}`);
    }
  }
  console.log(`relay carried ${relayStats.packets} game packets, ${(relayStats.bytes / 1024).toFixed(0)} KB, over ${(clock / 1000).toFixed(1)}s of play`);
})().catch((e) => { console.error(e); process.exit(1); });
