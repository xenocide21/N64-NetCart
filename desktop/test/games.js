// Every game that was released with NetCart still plays online: the list in
// tools/games.json, two consoles each, every console in its own process, over
// real UDP through a hub on localhost. It keeps the promise in SPEC.md
// section 5. Run it for both cores after any change to what a game sees of
// NetCart: the bus side, the network model, a core.
//
//   node test/games.js <n64.js or netcart-ares.node> [outdir] [part of a game's name, or a ROM file for the first game]
//
// The game must host, be found, join, start and keep talking. ROMs that are
// not in tools/ are fetched once into test-games/ and checked. On a PC without
// a graphics card, ares needs NETCART_SOFTWARE_VULKAN=1.
//
// To add a game, write down its buttons from power-on for the host and the
// guest: a number waits that many fields (60 a second), a word presses that
// button, #name takes a picture, and @word waits for something to happen
// (see EVENTS below).
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto"), { fork } = require("child_process");
const { NetCartESP32, S } = require("../../emu/netcart-esp32");
const { Hub } = require("../net/hub");
const { UdpMedium } = require("../net/udp-medium");

const TOOLS = path.join(__dirname, "../../tools"), CACHE = path.join(__dirname, "../test-games");
const GAMES = JSON.parse(fs.readFileSync(path.join(TOOLS, "games.json"), "utf8"));
const [core, OUT = "test-shots", only = ""] = process.argv.slice(2);
const FIELD_MS = 1000 / 60;
const PATIENCE = 3600;      // fields until a step counts as stuck
const TALKING = 50;         // packets a console sends in the next 300 fields, at least
const BTN = { A: 1, B: 2, START: 8, UP: 16, DOWN: 32, LEFT: 64, RIGHT: 128 };

function png(file, w, h, rgba) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (1 + w * 4) + 1);
  const chunk = (t, d) => {
    const td = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4);
    l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([l, td, c]);
  };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

async function fetchRom(g) {
  if (!/^https:/.test(g.rom)) return path.join(TOOLS, g.rom);
  const file = path.join(CACHE, g.sha256 + ".z64");
  if (!fs.existsSync(file)) {
    const r = await fetch(g.rom); if (!r.ok) throw new Error(`${g.game}: HTTP ${r.status}`);
    fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  return file;
}

async function runGame(g, rom) {
  console.log(`== ${g.game}`);
  const hub = new Hub({ port: 0, host: "127.0.0.1", log: () => {} }); await hub.start();
  let finished = 0; const both = [];
  const ends = [0, 1].map((seat) => new Promise((done) => {
    const env = { ...process.env, GAME_SEAT: String(seat), GAME_PORT: String(hub.port), GAME_ROM: rom, GAME_STEPS: seat ? g.guest : g.host, GAME_INDEX: String(GAMES.indexOf(g)) };
    const p = both[seat] = fork(__filename, process.argv.slice(2), { env });
    p.on("message", () => { if (++finished === 2) for (const q of both) q.send("end"); });
    p.on("exit", (code) => { if (code) both[1 - seat].kill(); done(code === 0); });      // one lost: no use waiting
  }));
  const ok = (await Promise.all(ends)).every(Boolean);
  if (hub.close) hub.close();
  console.log(`== ${ok ? "OK" : "FAILED"}: ${g.game}`);
  return ok;
}

async function main() {
  if (!core) throw new Error("which core? see the top of this file");
  fs.mkdirSync(OUT, { recursive: true });
  let ok = true;
  if (/\.z64$/.test(only)) ok = await runGame(GAMES[0], path.resolve(only));      // a new build of it
  else for (const g of GAMES.filter((x) => x.game.toLowerCase().includes(only.toLowerCase()))) {
    const rom = await fetchRom(g), sum = crypto.createHash("sha256").update(fs.readFileSync(rom)).digest("hex");
    if (sum !== g.sha256) throw new Error(`${g.game}: this is not the released ROM (${sum})`);
    ok = await runGame(g, rom) && ok;
  }
  process.exit(ok ? 0 : 1);
}

async function boot(romFile) {
  const rom = fs.readFileSync(romFile), file = path.resolve(core);
  if (/\.node$/.test(file)) {
    const M = require("../native/native.js")(file); M.FS.writeFile("/rom/game.z64", rom);
    if (!M._or_load()) throw new Error("the ROM was refused");
    return M;
  }
  const M = await require(file)({ print: () => {}, printErr: () => {} });
  for (const d of ["/system", "/saves", "/rom"]) try { M.FS.mkdir(d); } catch (e) {}
  M.FS.writeFile("/rom/game.z64", rom); M._or_init();
  const name = M.stringToNewUTF8("/rom/game.z64"); let ok;
  if (M._or_need_fullpath()) ok = M._or_load(name, 0, 0);
  else { const d = M._malloc(rom.length); M.HEAPU8.set(rom, d); ok = M._or_load(name, d, rom.length); }
  if (!ok) throw new Error("the ROM was refused");
  return M;
}

async function play(seat) {
  const log = (m) => console.log(`console ${seat + 1}: ${m}`);
  const M = await boot(process.env.GAME_ROM);
  const medium = new UdpMedium({ host: "127.0.0.1", port: +process.env.GAME_PORT }); await medium.open();
  const esp = new NetCartESP32({ Module: M, medium, mac: Uint8Array.from([0x24, 0x6f, 0x28, 1, 2, seat + 1]), log });
  esp.attach();
  let sent = 0; const send = esp.sendData.bind(esp); esp.sendData = (...a) => { sent++; return send(...a); };
  const shot = (tag) => {
    const w = M._or_fb_w(), h = M._or_fb_h(), at = M._or_fb();
    png(path.join(OUT, `game${process.env.GAME_INDEX}-${/\.node$/.test(core) ? "ares" : "mupen"}-${tag}-c${seat + 1}.png`), w, h, M.HEAPU8.slice(at, at + w * h * 4));
  };
  const EVENTS = {
    hosting: () => esp.state === S.HOSTING,
    ready: () => { const r = esp.roster.filter((x) => x && x.present); return r.length === 2 && r.every((x) => x.ready); },
    found: () => esp.lobbies.length > 0 && !esp.cmd,
    joined: () => esp.state === S.LOBBY || esp.state === S.GAME,
    game: () => esp.state === S.GAME,
    talking: (fields) => { if (!fields) sent = 0; return esp.state === S.GAME && fields >= 300 && sent >= TALKING; },
  };

  const steps = process.env.GAME_STEPS.split(" ");
  let wait = 0, held = 0, began = -1, next = performance.now();
  for (let f = 0; steps.length || held; f++) {
    if (held) { if (--held === 0) { M._or_set_joy(0, 0); wait = 6; } }
    else if (wait) wait--;
    else {
      const s = steps[0]; if (began < 0) began = f;
      let done = true;
      if (/^\d+$/.test(s)) wait = +s;
      else if (s[0] === "#") shot(s.slice(1));
      else if (s[0] === "@") {
        done = EVENTS[s.slice(1)](f - began);
        if (done) log(s.slice(1) + (s === "@talking" ? `, ${sent} packets` : ""));
        else if (f - began > PATIENCE) { shot("stuck"); throw new Error(`console ${seat + 1} never got to ${s}`); }
      } else if (BTN[s]) { M._or_set_joy(0, BTN[s]); held = 5; }
      else throw new Error(`what is ${s}?`);
      if (done) { steps.shift(); began = -1; }
    }
    M._or_run(); M._or_audio_clear(); esp.tick(performance.now());
    next = Math.max(next + FIELD_MS, performance.now() - 200);
    await new Promise((r) => setTimeout(r, Math.max(0, next - performance.now())));
  }
  process.send("done");       // stays in the game until the other one is done too
  let last = false; process.on("message", () => { last = true; });
  for (let f = 0; !last && f < PATIENCE; f++) { M._or_run(); M._or_audio_clear(); esp.tick(performance.now()); await new Promise((r) => setTimeout(r, FIELD_MS)); }
  if (M._or_unload) M._or_unload();      // as the app does: ares may still be drawing
  process.exit(0);
}

(process.env.GAME_SEAT ? play(+process.env.GAME_SEAT) : main()).catch((e) => { console.error(e.message || e); process.exit(1); });
