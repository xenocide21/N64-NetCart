"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const [corePath, romPath, OUT] = process.argv.slice(2); if (OUT) fs.mkdirSync(OUT, { recursive: true });
const BTN = { A: 1, B: 2, Z: 4, START: 8, UP: 16, DOWN: 32, LEFT: 64, RIGHT: 128, L: 1024, R: 2048 };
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
  M._or_init(); M._or_set_var(M.stringToNewUTF8("mupen64plus-pak1"), M.stringToNewUTF8("none")); for (const kv of (process.env.VARS || "").split(",").filter(Boolean)) { const [k, v] = kv.split("="); M._or_set_var(M.stringToNewUTF8(k), M.stringToNewUTF8(v)); }
  if (process.env.SLICE && M._orion_n64_rsp_slice) { const [a, b] = process.env.SLICE.split("/"); M._orion_n64_rsp_slice(+a, +(b || 0)); }
  const p = M.stringToNewUTF8("/rom/game.z64"); const d = M._malloc(rom.length); M.HEAPU8.set(rom, d); M._or_load(p, d, rom.length);
  const crypto = require("crypto");
  let joy = 0, last = "", pics = 0;
  const run = (n) => { for (let i = 0; i < n; i++) { M._or_set_joy(0, joy); M._or_run(); M._or_audio_clear();
    const w = M._or_fb_w(), h = M._or_fb_h(); const hs = crypto.createHash("md5").update(M.HEAPU8.subarray(M._or_fb(), M._or_fb() + w * h * 4)).digest("hex"); if (hs != last) pics++; last = hs; } };
  const press = (b) => { joy = BTN[b]; run(4); joy = 0; run(8); };
  const shot = (tag) => { const w = M._or_fb_w(), h = M._or_fb_h(); png(path.join(OUT, tag + ".png"), w, h, M.HEAPU8.subarray(M._or_fb(), M._or_fb() + w * h * 4)); };
  const time = (tag, n, hold) => { joy = hold ? hold.split("+").reduce((a, b) => a | BTN[b], 0) : 0; pics = 0; const t = Date.now(); run(n); const ms = (Date.now() - t) / n; joy = 0;
    console.log(`${tag.padEnd(14)} ${ms.toFixed(1)} ms a TV frame = ${(1000 / ms).toFixed(0)} fps emulator (60 needed); game drew ${(pics * 60 / n).toFixed(0)} pictures/s`); if (OUT) shot(tag); };
  for (const step of (process.env.SEQ || "").split(",").filter(Boolean)) {
    const [cmd, arg, arg2] = step.split(":");
    if (cmd == "w") run(+arg); else if (cmd == "p") press(arg); else if (cmd == "s") shot(arg); else if (cmd == "t") time(arg, +arg2 || 300, process.env.HOLD_ + "" == "x" ? null : null);
    else if (cmd == "h") time(arg, 300, arg2);
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
