// Hub protocol: how NetCart Desktop instances reach each other over UDP.
//
// The NetCart model (emu/netcart-esp32.js) talks to a "medium" that carries
// lobby beacons and datagrams, like the Wi-Fi radio on the real cart. Over the
// internet that medium is a hub: one UDP socket, run by whoever hosts, that
// every player sends to. The hub keeps each player's address and beacon,
// sends everyone the list of beacons, and forwards datagrams between players.
//
// Every hub packet starts with MAGIC ("NCH" + version), then a type byte.
//   STATE    client -> hub   addr(6) time(4) [record(32)]      hello/keepalive, carries the beacon
//   BEACONS  hub -> client   time(4) count(1) {addr(6) record(32)}*count
//   DATA     both ways       from(6) to(6) payload            a NetCart datagram
//   BYE      client -> hub   addr(6)                            leaving
//   FULL     hub -> client   (nothing)                          hub has no room
"use strict";

const MAGIC = [0x4e, 0x43, 0x48, 0x01];
const P = { STATE: 1, BEACONS: 2, DATA: 3, BYE: 4, FULL: 5 };
const HDR = 5, ADDR = 6, RECORD = 32, MAX_PACKET = 1500;
const DEFAULT_PORT = 6464;

function addrBytes(s) { return Uint8Array.from(s.split(":").map((x) => parseInt(x, 16))); }
function addrStr(b, o = 0) {
  let s = "";
  for (let i = 0; i < ADDR; i++) s += (i ? ":" : "") + b[o + i].toString(16).padStart(2, "0");
  return s;
}
function packet(type, size) {
  const b = Buffer.alloc(HDR + size);
  b.set(MAGIC, 0); b[4] = type;
  return b;
}
function check(b) {
  if (b.length < HDR || b.length > MAX_PACKET) return -1;
  for (let i = 0; i < 4; i++) if (b[i] !== MAGIC[i]) return -1;
  return b[4];
}

module.exports = { MAGIC, P, HDR, ADDR, RECORD, MAX_PACKET, DEFAULT_PORT, addrBytes, addrStr, packet, check };
