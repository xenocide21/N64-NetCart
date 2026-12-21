// Four N64 consoles with NetCarts in one process, talking over real UDP
// sockets through a NetCart Desktop hub on localhost (instead of the
// simulated room in emu/air.js). Same script as tools/test-netcart.js.
//
//   node test/net-4p.js <reference core n64.js> <rom> [outdir]
//
// Original description:
//
// Each console is its own copy of the reference core, with the NetCart bus
// model inside the core (netcart_dev.c) and its own network-side model
// (emu/netcart-esp32.js). The four NetCarts talk only over a simulated
// Wi-Fi room (emu/air.js) with a few ms of delay, jitter and 1% loss.
//
// The consoles are driven through their controllers, like four players:
// console 1 hosts from the menus, consoles 2-4 search, join and press READY,
// everyone picks a ship and confirms, and the host starts the battle.
// Time is emulated time: 60 frames = 1 second.
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const { NetCartESP32, S } = require("../../emu/netcart-esp32");
const { Hub } = require("../net/hub");
const { UdpMedium } = require("../net/udp-medium");

const [corePath, romPath, outArg] = process.argv.slice(2);
const OUT = outArg || "shots-netcart";
fs.mkdirSync(OUT, { recursive: true });
const FRAME_MS = 1000 / 60;
let clock = 0;

let hub;

// controller bits (RetroPad -> N64): A = B bit, B = Y bit
const BTN = { A: 1 << 0, B: 1 << 1, START: 1 << 3, UP: 1 << 4, DOWN: 1 << 5, LEFT: 1 << 6, RIGHT: 1 << 7 };

function png(file, w, h, rgba) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) raw[y * (1 + w * 3) + 1 + x * 3 + c] = rgba[(y * w + x) * 4 + c];
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

function log(ci, msg) { console.log(`[${(clock / 1000).toFixed(2).padStart(6)}s] console ${ci + 1}: ${msg}`); }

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
  const mac = Uint8Array.from([0x24, 0x6f, 0x28, 0x10 + ci, 0xa0 + ci * 7, 0x3c + ci * 13]);
  const medium = new UdpMedium({ host: "127.0.0.1", port: hub.port, clock: () => clock });
  await medium.open();
  const esp = new NetCartESP32({ Module: M, medium, mac, log: (m) => log(ci, "netcart: " + m) });
  esp.attach();
  return { ci, M, esp, medium, script: [], hold: 0, mask: 0 };
}

function shot(c, tag) {
  const M = c.M, w = M._or_fb_w(), h = M._or_fb_h();
  if (!w || !h) return;
  png(path.join(OUT, `${tag}-c${c.ci + 1}.png`), w, h, M.HEAPU8.subarray(M._or_fb(), M._or_fb() + w * h * 4));
}

// Script steps: ["wait", frames] | ["press", BTN] | ["until", fn, label] | ["shot", tag] | ["say", text]
function step(c, frame) {
  if (c.hold > 0) { if (--c.hold === 0) { c.M._or_set_joy(0, 0); c.wait = 4; } return; }
  if (c.wait > 0) { c.wait--; return; }
  const s = c.script[0];
  if (!s) return;
  switch (s[0]) {
  case "wait": c.wait = s[1]; c.script.shift(); break;
  case "press": c.M._or_set_joy(0, s[1]); c.hold = 4; c.script.shift(); break;
  case "until":
    if (s[1](c)) { c.script.shift(); if (s[2]) log(c.ci, s[2]); }
    else if (frame - (s.since ??= frame) > 1800) throw new Error(`console ${c.ci + 1} stuck waiting: ${s[2]}`);
    break;
  case "shot": c.shots.push(s[1]); c.script.shift(); break;
  case "say": log(c.ci, s[1]); c.script.shift(); break;
  }
}

(async () => {
  hub = new Hub({ port: 0, host: "127.0.0.1", log: (m) => console.log("hub: " + m) });
  await hub.start();
  const consoles = [];
  for (let i = 0; i < 4; i++) consoles.push(await bootConsole(i));
  for (const c of consoles) c.shots = [];
  const everyone = () => consoles.every((c) => c.esp.state === S.GAME);
  const all4Ready = () => { const r = consoles[0].esp.roster; return r.filter((x) => x && x.present).length === 4 && r.every((x) => x && x.ready); };

  // console 1: NETCART > HOST A GAME, wait for 3 ready players, START, pick, confirm, START
  consoles[0].script = [
    ["wait", 120], ["shot", "1-main-menu"], ["press", BTN.DOWN], ["press", BTN.DOWN], ["press", BTN.A],
    ["wait", 10], ["shot", "2-netcart-menu"], ["press", BTN.A],
    ["until", (c) => c.esp.state === S.HOSTING, "is hosting"],
    ["until", all4Ready, "sees 4 players, all ready"], ["wait", 20], ["shot", "4-lobby-ready"],
    ["press", BTN.START],
    ["until", everyone, "lobby started: battle setup"], ["wait", 30], ["shot", "5-setup"],
    ["press", BTN.DOWN], ["press", BTN.A],
    ["wait", 150], ["shot", "6-setup-confirmed"], ["press", BTN.START], ["say", "starts the battle"],
    ["wait", 600], ["shot", "7-battle"], ["wait", 600], ["shot", "8-battle"],
  ];
  // consoles 2-4: NETCART > JOIN A GAME, join the first lobby, READY, pick, confirm
  for (const c of consoles.slice(1)) {
    c.script = [
      ["wait", 200 + c.ci * 30], ["press", BTN.DOWN], ["press", BTN.DOWN], ["press", BTN.A],
      ["press", BTN.DOWN], ["press", BTN.A],
      ["until", (c) => c.esp.lobbies.length > 0 && !c.esp.cmd, "found a game"], ["wait", 10],
      ...(c.ci === 1 ? [["shot", "3-join-list"]] : []),
      ["press", BTN.A],
      ["until", (c) => c.esp.state === S.LOBBY, "joined"], ["wait", 30], ["shot", "x-lobby-guest"], ["press", BTN.A],
      ["until", everyone, "lobby started: battle setup"], ["wait", 40 + c.ci * 10],
      ...(c.ci === 3 ? [["press", BTN.DOWN], ["press", BTN.DOWN]] : [["press", BTN.UP]]),
      ["press", BTN.A],
    ];
  }

  const t0 = Date.now();
  let f = 0;
  while (consoles.some((c) => c.script.length)) {
    for (const c of consoles) {
      step(c, f);
      c.M._or_run(); c.M._or_audio_clear();
      c.esp.tick(clock);
      for (const tag of c.shots.splice(0)) {
        if (/^[123x]-/.test(tag)) shot(c, tag);
        else for (const d of consoles) shot(d, tag);
      }
    }
    clock += FRAME_MS;
    await new Promise((r) => setImmediate(r));   // let UDP packets arrive
    f++;
    if (f % 300 === 0) console.log(`frame ${f} (${((Date.now() - t0) / 1000).toFixed(0)}s wall)  states ${consoles.map((c) => c.esp.state).join(",")}  hub ${hub.stats.forwarded} forwarded`);
  }
  const peers = consoles.map((c) => c.M._nc_get(11) >>> 12 & 15);
  console.log(`done at frame ${f}: session peers ${peers.map((p) => p.toString(2).padStart(4, "0")).join(" ")}; hub forwarded ${hub.stats.forwarded} datagrams`);
  const ok = peers.every((p) => p === 15);
  console.log(ok ? "PASS: all 4 consoles in one session" : "FAIL: consoles not all in the session");
  for (const c of consoles) c.medium.close();
  hub.stop();
  setTimeout(() => process.exit(ok ? 0 : 1), 100);
})().catch((e) => { console.error(e); process.exit(1); });
