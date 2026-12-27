// The virtual OPX in a real core with OPX's test ROM: the ROM checks the
// protocol from the N64's side, this script plays the controllers and checks
// what comes back.
//   node test/opx.js <netcart-ares.node or n64.js> <opx-test.z64> [picture.png]
// The ROM comes from the Orion-Peripheral-Expansion project (tests/rom). On a
// PC without a graphics card, ares needs NETCART_SOFTWARE_VULKAN=1.
// WITH_NETCART=1 plugs in a NetCart as well.
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib"), assert = require("assert");
const { OpxHost } = require("../opx/host");
const [core, romFile, picture] = process.argv.slice(2);

function png(file, w, h, rgba) {
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, rgba.byteOffset + y * w * 4, w * 4).copy(raw, y * (1 + w * 4) + 1);
  const chunk = (t, d) => { const td = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), c = Buffer.alloc(4);
    l.writeUInt32BE(d.length); c.writeUInt32BE(zlib.crc32(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

async function boot() {
  let M;
  if (core.endsWith(".node")) M = require("../native/native.js")(path.resolve(core));
  else {
    const dir = path.dirname(path.resolve(core));
    M = await require(path.resolve(core))({ print: () => {}, printErr: () => {}, locateFile: (f) => path.join(dir, f) });
    for (const d of ["/system", "/saves", "/rom"]) try { M.FS.mkdir(d); } catch (e) {}
  }
  assert(OpxHost.available(M), "this core has no virtual OPX");
  M._or_init();
  for (const [k, v] of [["mupen64plus-rdp-plugin", "angrylion"], ["mupen64plus-rsp-plugin", "cxd4"]]) M._or_set_var(M.stringToNewUTF8(k), M.stringToNewUTF8(v));
  const rom = fs.readFileSync(romFile);
  M.FS.writeFile("/rom/game.z64", rom);
  const p = M.stringToNewUTF8("/rom/game.z64");
  let ok;
  if (M._or_need_fullpath()) ok = M._or_load(p, 0, 0);
  else { const d = M._malloc(rom.length); M.HEAPU8.set(rom, d); ok = M._or_load(p, d, rom.length); }
  assert(ok, "the ROM was refused");
  return M;
}

const pad = (id, more = {}) => ({ index: 0, id, standard: true, axes: [0, 0, 0, 0], motors: true,
  buttons: Array.from({ length: 17 }, () => ({ v: 0, p: false })), ...more });

(async () => {
  const M = await boot();
  const opx = new OpxHost({ Module: M });
  let now = 0, last = null;
  const run = (fields, pads) => {
    for (let i = 0; i < fields; i++) {
      now += 1000 / 60;
      opx.setPads(pads, now); opx.publish();
      M._or_run(); M._or_audio_clear();
      for (const f of opx.feedback()) if (f.index === 0) last = f;
    }
  };
  if (process.env.WITH_NETCART) M._nc_enable(1);

  // the ROM's own checks; their result comes back as trigger motors
  const test = pad("OPX SELFTEST (STANDARD GAMEPAD Vendor: 1234 Product: 5678)");
  for (let i = 0; i < 900 && !(last && last.left); i++) run(1, [test]);
  const passed = last ? Math.round(last.left * 65.535) : 0, failed = last ? Math.round(last.right * 65.535) : -1;
  console.log(`test ROM: ${passed} checks passed, ${failed} failed`);

  // a trigger travels to the game and comes back as rumble
  test.buttons[7] = { v: 0.5, p: true }; test.buttons[0].p = true; test.axes = [0.25, -1, 0, 0];
  run(20, [test]);
  const rumble = last && last.large;
  console.log(`right trigger at 0.5 comes back as motor ${rumble}`);
  const shot = () => { const w = M._or_fb_w(), h = M._or_fb_h(), at = M._or_fb(); if (picture && w) png(picture, w, h, Uint8Array.from(M.HEAPU8.subarray(at, at + w * h * 4), (x, i) => i % 4 === 3 ? 255 : x)); };
  shot();

  // pressure: only where it is real, and exactly what came in
  const seen = {}, report = M._opx_report, connect = M._opx_connect;
  M._opx_report = (i, at) => { seen.pressure = [...M.HEAPU8.subarray(at + 32, at + 44)]; return report(i, at); };
  M._opx_connect = (i, at) => { seen.mask = M.HEAPU8[at + 14] | M.HEAPU8[at + 15] << 8; return connect(i, at); };
  const none = pad("Pad"); none.buttons[0] = { v: 0.4, p: true }; run(2, [none]);
  assert.deepStrictEqual([seen.mask, Math.max(...seen.pressure)], [0, 0]);
  const real = pad("Original Xbox controller", { pressure: [0, 1, 2, 3, 4, 5] });
  real.buttons[0] = { v: 90 / 255, p: true }; real.buttons[5] = { v: 200 / 255, p: true }; run(2, [real]);
  assert.deepStrictEqual([seen.mask, seen.pressure], [0x3f, [90, 0, 0, 0, 0, 200, 0, 0, 0, 0, 0, 0]]);

  // the model and button labels; Nintendo's triggers are not analog
  M._opx_connect = (i, at) => { const b = M.HEAPU8.slice(at, at + 128); seen.info = [b[25], b[26] | b[27] << 8, b[12] | b[13] << 8]; return connect(i, at); };
  run(2, [pad("Pad (STANDARD GAMEPAD Vendor: 057e Product: 2009)")]); assert.deepStrictEqual(seen.info, [3, 0x302, 0xf]);
  run(2, [pad("Pad (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)")]); assert.deepStrictEqual(seen.info, [2, 0x205, 0x3f]);

  // pulling the cable stops the motor
  run(1, []); const slotsLeft = opx.slots.filter(Boolean).length;
  const ok = passed === (process.env.WITH_NETCART ? 29 : 26) && failed === 0 && Math.abs(rumble - 0.5) < 0.001 && slotsLeft === 0;
  console.log(ok ? "OK" : "FAILED");
  if (M._or_unload) M._or_unload();                 // ares can crash when the program ends with a game still loaded
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
