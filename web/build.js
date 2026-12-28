// Puts a game and the emulator into one folder that plays in a browser, and
// zips it for itch.io:
//   node web/build.js <game: a file in web/games, without .json> <ROM> <version> <emulator-source.tar.gz from source.sh> <new folder>
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib"), { execFileSync } = require("child_process");

const [name, rom, version, source, out] = process.argv.slice(2);
if (!out) { console.error("node web/build.js <game> <ROM> <version> <emulator-source.tar.gz> <new folder>"); process.exit(1); }
const root = path.join(__dirname, ".."), at = (...p) => path.join(root, ...p), read = (...p) => fs.readFileSync(at(...p), "utf8");
const game = JSON.parse(read("web/games", name + ".json"));
const html = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

fs.mkdirSync(out);                         // fails if it is there: never mixes two versions
const put = (file, data) => { fs.mkdirSync(path.dirname(path.join(out, file)), { recursive: true }); fs.writeFileSync(path.join(out, file), data); };
const copy = (from, to = path.basename(from)) => put(to, fs.readFileSync(at(from)));

const data = fs.readFileSync(rom);
if (data.readUInt32BE(0) !== 0x80371240) throw new Error("this is not a .z64 ROM");
const packed = zlib.gzipSync(data, { level: 9 });
put("game.bin", packed);

for (const f of ["app.js", "worker.js", "store.js", "coi-sw.js", "web.css"]) copy("web/" + f);
for (const f of ["style.css", "input.js", "controls.js", "audio-worklet.js"]) copy("desktop/renderer/" + f);
for (const f of ["n64.js", "n64.wasm"]) { copy("reference-emulator/dist/" + f, "core/" + f); copy("reference-emulator/dist-mt/" + f, "core-mt/" + f); }
copy("reference-emulator/dist-mt/n64.worker.js", "core-mt/n64.worker.js");
copy("web/games/" + game.cover, "cover.jpg");
put("source/emulator-source.tar.gz", fs.readFileSync(source));

// NetCart Desktop's OPX host is made of Node modules; here they share one script
const modules = { "./models.json": `module.exports = ${read("desktop/opx/models.json")}`, "./controllers.json": `module.exports = ${read("desktop/opx/controllers.json")}`,
  child_process: "", "./controllers": read("desktop/opx/controllers.js"), "./host": read("desktop/opx/host.js") };
put("opx.js", `/* desktop/opx from N64-NetCart. The list of controllers:\n${read("desktop/opx/NOTICE")}*/\n"use strict";\nconst { OpxHost } = (() => {\nconst made = {}, process = { platform: "" };\nconst require = (n) => made[n];\n`
  + Object.entries(modules).map(([n, code]) => `made[${JSON.stringify(n)}] = ((module) => {\n${code}\nreturn module.exports;\n})({ exports: {} });\n`).join("") + `return made["./host"];\n})();\n`);

const keys = `<div class="keys"><i></i><i>Keyboard</i><i>Gamepad</i>${game.keys.map(([what, key, pad]) => `<span>${html(what)}</span><b>${html(key)}</b><b>${html(pad)}</b>`).join("")}</div>`;
const fill = { TITLE: html(game.title), SAVE: html(game.save), SIZE: packed.length, VERSION: html(version), KEYS: keys };
put("index.html", read("web/index.html").replace(/@([A-Z]+)@/g, (all, k) => { if (!(k in fill)) throw new Error("unknown " + all); return fill[k]; }));
put("LICENSES.txt", read("web/LICENSES.txt") + "\n" + "=".repeat(72) + "\nNetCart\n\n" + read("LICENSE") + "\n" + "=".repeat(72) + "\nThe list of controllers\n\n" + read("desktop/opx/NOTICE"));

const zip = path.resolve(out) + ".zip";
fs.rmSync(zip, { force: true });
execFileSync("zip", ["-qr9", zip, "."], { cwd: out });
const files = execFileSync("find", [out, "-type", "f"]).toString().trim().split("\n");
console.log(`${files.length} files, ${(files.reduce((n, f) => n + fs.statSync(f).size, 0) / 1e6).toFixed(1)} MB; zip ${(fs.statSync(zip).size / 1e6).toFixed(1)} MB`);
