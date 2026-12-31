// Puts the simulator into one folder that runs on a web page, and zips it for itch.io:
//   make -C web/simulator/rom                      (libdragon, branch preview)
//   sh web/source.sh /tmp/emulator-source.tar.gz   (the GPL asks for the emulator's source to come along)
//   node web/simulator/build.js <new folder> [emulator-source.tar.gz]
"use strict";
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const [out, source] = process.argv.slice(2);
if (!out) { console.error("node web/simulator/build.js <new folder> [emulator-source.tar.gz]"); process.exit(1); }
const root = path.join(__dirname, "../.."), read = (f) => fs.readFileSync(path.join(root, f));
fs.mkdirSync(out);                         // fails if it is there: never mixes two versions
const put = (file, data) => { fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true }); fs.writeFileSync(path.join(out, file), data); };
// a Node module as a plain script: its exports become globals
const script = (file, names) => `const { ${names} } = ((module, process) => {\n${read(file)}\nreturn module.exports;\n})({ exports: {} }, { env: {} });\n`;

for (const f of ["index.html", "simulator.css", "simulator.js", "worker.js"]) put(f, read("web/simulator/" + f));
put("netcart-esp32.js", script("emu/netcart-esp32.js", "NetCartESP32"));
put("air.js", script("emu/air.js", "Air"));
put("audio-worklet.js", read("desktop/renderer/audio-worklet.js"));
for (const f of ["n64.js", "n64.wasm"]) put("core/" + f, read("reference-emulator/dist/" + f));
put("netcart_demo.bin", read("web/simulator/rom/netcart_demo.z64"));
const line = "\n" + "=".repeat(72) + "\n";
put("LICENSES.txt", read("web/LICENSES.txt") + line + "NetCart, this page and the test ROM\n\n" + read("LICENSE") + line + "Fira Mono, the font in the test ROM\n\n" + read("web/simulator/rom/FiraMonoBold-LICENSE.txt"));
if (source) {
  put("source/emulator-source.tar.gz", fs.readFileSync(source));
  const zip = path.resolve(out) + ".zip";
  fs.rmSync(zip, { force: true }); execFileSync("zip", ["-qr9", zip, "."], { cwd: out });
  console.log(`${zip}: ${(fs.statSync(zip).size / 1e6).toFixed(1)} MB`);
} else console.log("no emulator source: fine for a try, but not for publishing");
