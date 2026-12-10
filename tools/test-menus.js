// One console through the menus, driven by its controllers.
//   node test-menus.js <core.js> <rom> <outdir> [netcart]
// With "netcart" the reference core's NetCart is plugged in (no network);
// without it, NetCart is absent. Screenshots of each screen go to outdir.
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const [corePath, romPath, OUT, withNc] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const BTN = { A: 1, B: 2, START: 8, UP: 16, DOWN: 32, LEFT: 64, RIGHT: 128 };
function png(file, w, h, rgba) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) raw[y * (1 + w * 3) + 1 + x * 3 + c] = rgba[(y * w + x) * 4 + c];
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}
(async () => {
  const M = await require(path.resolve(corePath))({ print: () => {}, printErr: () => {} });
  for (const d of ["/system", "/saves", "/rom"]) try { M.FS.mkdir(d); } catch (e) {}
  const rom = fs.readFileSync(romPath);
  M.FS.writeFile("/rom/game.z64", rom);
  M._or_init();
  const p = M.stringToNewUTF8("/rom/game.z64");
  if (M._or_need_fullpath()) M._or_load(p, 0, 0); else { const d = M._malloc(rom.length); M.HEAPU8.set(rom, d); M._or_load(p, d, rom.length); }
  if (M._nc_enable) M._nc_enable(withNc === "netcart" ? 1 : 0);
  const run = (n) => { for (let i = 0; i < n; i++) { M._or_run(); M._or_audio_clear(); } };
  const press = (port, b) => { M._or_set_joy(port, b); run(4); M._or_set_joy(port, 0); run(6); };
  const shot = (tag) => { const w = M._or_fb_w(), h = M._or_fb_h(); png(path.join(OUT, tag + ".png"), w, h, M.HEAPU8.subarray(M._or_fb(), M._or_fb() + w * h * 4)); console.log("shot", tag); };
  run(120); shot("1-main");
  press(0, BTN.DOWN); press(0, BTN.DOWN); run(5); shot("2-main-netcart");
  press(0, BTN.A); run(5); shot("3-netcart"); press(0, BTN.B);
  press(0, BTN.UP); press(0, BTN.UP); press(0, BTN.A); press(0, BTN.DOWN); press(0, BTN.RIGHT); run(5); shot("4-single");
  press(0, BTN.B); press(0, BTN.DOWN); press(0, BTN.A);
  press(1, BTN.START); press(2, BTN.START); press(3, BTN.START); press(2, BTN.DOWN); press(1, BTN.UP); run(5); shot("5-split");
  press(0, BTN.START); run(300); shot("6-split-battle");
})().catch((e) => { console.error(e); process.exit(1); });
