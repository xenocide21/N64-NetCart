#!/usr/bin/env node
// A dedicated NetCart hub, without the emulator: run it on a server (or any
// always-on machine) and every player chooses "Join game" with its address.
//
//   node server.js [port]          default port 6464 (UDP)
"use strict";
const { Hub } = require("./net/hub");
const { DEFAULT_PORT } = require("./net/proto");

const port = +(process.argv[2] || process.env.PORT || DEFAULT_PORT);
const stamp = () => new Date().toISOString().replace("T", " ").slice(0, 19);
const hub = new Hub({ port, log: (m) => console.log(`${stamp()}  ${m}`) });
hub.start().then(() => {
  console.log(`${stamp()}  players join with this machine's address and port ${hub.port} (UDP)`);
}).catch((e) => { console.error(`could not open UDP port ${port}: ${e.message}`); process.exit(1); });
process.on("SIGINT", () => { hub.stop(); process.exit(0); });
