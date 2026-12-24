// The native engine loads, takes a ROM, runs it for a few seconds of console
// time and unloads, twice. On a machine without Vulkan it has to say so.
//   node test/native-load.js <netcart-ares.node> <rom>
"use strict";
const fs = require("fs"), path = require("path");
const [addon, rom] = process.argv.slice(2);
for (let round = 1; round <= 2; round++) {
  const M = require("../native/native.js")(path.resolve(addon));
  M.FS.writeFile("/rom/game.z64", fs.readFileSync(rom));
  try { if (!M._or_load()) throw new Error("the ROM was refused"); }
  catch (e) {
    if (!/Vulkan/.test(e.message)) throw e;
    console.log(`round ${round}: ${e.message} (the app falls back to the WebAssembly cores)`);
    continue;
  }
  // a save the app puts in place reaches the console and stays there
  const size = M._or_sram_size(), put = M._or_sram();
  const save = Uint8Array.from({ length: size }, (x, i) => (i * 7 + round) & 255);
  M.HEAPU8.set(save, put);
  M._or_sram();
  const kept = M.HEAPU8.slice(put, put + size);
  if (Buffer.compare(kept, save)) { console.log(`round ${round}: the loaded save was LOST`); process.exitCode = 1; }
  M.HEAPU8.fill(0, put, put + size);
  let sound = 0;
  for (let f = 0; f < 200; f++) { M._or_run(); sound += M._or_audio_frames(); M._or_audio_clear(); }
  const w = M._or_fb_w(), h = M._or_fb_h(), at = M._or_fb();
  const drawn = M.HEAPU8.subarray(at, at + w * h * 4).some((x, i) => i % 4 !== 3 && x > 40);
  console.log(`round ${round}: picture ${w}x${h}, ${drawn ? "drawn" : "BLACK"}, ${sound} sound frames`);
  if (!drawn || !sound) process.exitCode = 1;
  M._or_unload();
}
