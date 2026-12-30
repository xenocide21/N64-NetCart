// Runs a game's first second on the native engine, in a process of its own:
// exit code 0 if that works. A graphics driver the engine does not get along
// with can end the whole process, and this way it is not the app's.
//   ELECTRON_RUN_AS_NODE=1 <the app> try.js <netcart-ares.node> <rom> [picture: 1, 2, 4, 2s or 4s]
"use strict";
const [addon, rom, picture] = process.argv.slice(2);
const began = Date.now(), note = (what) => console.error(`${what} after ${Date.now() - began} ms`);
const M = require("./native.js")(addon);
M.picture = picture || "1";
M.FS.writeFile("/rom/game.z64", require("fs").readFileSync(rom));
if (!M._or_load()) throw new Error("the ROM was refused");
note("started");
for (let f = 0; f < 60; f++) { M._or_run(); M._or_audio_clear(); if (f === 0) note("first field"); }
note("60 fields");
if (!M._or_fb_w()) throw new Error("no picture");
M._or_unload();
process.exit(0);
