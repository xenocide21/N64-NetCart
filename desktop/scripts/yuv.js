// Builds scripts/yuv.c into renderer/yuv.js. Needs clang with wasm-ld. The
// result is kept in the repository, so only a change of yuv.c needs this.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const out = path.join(os.tmpdir(), `yuv-${process.pid}.wasm`), js = path.join(__dirname, "../renderer/yuv.js");
execFileSync("clang", ["--target=wasm32", "-O3", "-msimd128", "-nostdlib", "-ffreestanding", "-Wl,--no-entry,--export=__heap_base,--strip-all", "-o", out, path.join(__dirname, "yuv.c")], { stdio: "inherit" });
const code = fs.readFileSync(out).toString("base64"); fs.unlinkSync(out);
const text = fs.readFileSync(js, "utf8");
fs.writeFileSync(js, text.replace(/const CODE = "[^"]*"/, () => `const CODE = "${code}"`));
console.log(`${code.length} characters`);
