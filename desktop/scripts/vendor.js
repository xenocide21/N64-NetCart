// Copies the reference core and the NetCart network model from the rest of
// the repository into desktop/vendor/, so the app (and its installer) carry
// their own copies. Runs before `npm start` and before packaging.
"use strict";
const fs = require("fs"), path = require("path");

const root = path.resolve(__dirname, "..", "..");
const out = path.resolve(__dirname, "..", "vendor");
const files = [
  ["reference-emulator/dist/n64.js", "core/n64.js"],
  ["reference-emulator/dist/n64.wasm", "core/n64.wasm"],
  // the threaded build (faster; needs SharedArrayBuffer and worker threads)
  ["reference-emulator/dist-mt/n64.js", "core-mt/n64.js"],
  ["reference-emulator/dist-mt/n64.wasm", "core-mt/n64.wasm"],
  ["reference-emulator/dist-mt/n64.worker.js", "core-mt/n64.worker.js"],
  ["emu/netcart-esp32.js", "emu/netcart-esp32.js"],
];
// the native engine, when native/build.sh has built it
if (fs.existsSync(path.join(root, "desktop/native/dist/netcart-ares.node")))
  files.push(["desktop/native/dist/netcart-ares.node", "native/netcart-ares.node"], ["desktop/native/dist/LICENSE", "native/LICENSE-ares.txt"],
             ["desktop/native/native.js", "native/native.js"], ["desktop/native/try.js", "native/try.js"]);
// on a Mac, the library it draws with
if (fs.existsSync(path.join(root, "desktop/native/dist/libMoltenVK.dylib")))
  files.push(["desktop/native/dist/libMoltenVK.dylib", "native/libMoltenVK.dylib"], ["desktop/native/dist/LICENSE-MoltenVK", "native/LICENSE-MoltenVK.txt"]);
for (const [from, to] of files) {
  const src = path.join(root, from), dst = path.join(out, to);
  if (!fs.existsSync(src)) { console.error(`missing ${from}`); process.exit(1); }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}
console.log(`vendored ${files.length} files into ${path.relative(process.cwd(), out) || "."}`);
