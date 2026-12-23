// NetCart core benchmark: node run-all.js <nco.z64> <dam.z64> [zelda.z64 or ""] [rounds]
"use strict";
const { spawnSync } = require("child_process"), path = require("path"), fs = require("fs"), os = require("os");
const D = __dirname, [nco, dam, zelda] = process.argv.slice(2), rounds = +(process.argv[5] || 3);
const cores = ["st-old", "st-new", "mt-old", "mt-new"];
const scenes = [
  { rom: nco, seq: "w:240,p:DOWN,p:A,p:A,p:A,p:A,p:START,p:A,t:nco-shipsel:400,p:A,p:START,w:300,t:nco-battle:600" },
  { rom: dam, seq: "w:300,p:START,w:120,p:A,w:120,h:dam-drive:RIGHT" },
];
if (zelda) { if (!fs.existsSync(zelda)) { console.error("Zelda ROM not found: " + zelda); process.exit(1); }
  scenes.push({ rom: path.resolve(zelda), seq: "w:600,t:zelda-title:400", vars: "mupen64plus-rdp-plugin=angrylion,mupen64plus-rsp-plugin=cxd4" }); }
console.log(`Node ${process.version}, ${os.cpus()[0].model.trim()}, ${os.cpus().length} threads; ${rounds} rounds\n`);
const best = {}, log = [];
for (let r = 1; r <= rounds; r++) for (const c of cores) for (const s of scenes) {
  process.stdout.write(`round ${r}/${rounds}  ${c.padEnd(7)} ${path.basename(s.rom)} ...`);
  const p = spawnSync(process.execPath, [path.join(D, "run-scene.js"), path.join(D, "cores", c, "n64.js"), path.resolve(D, s.rom)],
    { env: { ...process.env, SEQ: s.seq, VARS: s.vars || "" }, encoding: "utf8", timeout: 900000 });
  const out = (p.stdout || "") + (p.stderr || ""); log.push(`== ${c} ${s.rom}\n${out}`);
  let n = 0; for (const m of out.matchAll(/^(\S+)\s+([\d.]+) ms/gm)) { const k = m[1] + "|" + c; best[k] = Math.min(best[k] || 1e9, +m[2]); n++; }
  console.log(n ? " ok" : " FAILED (see log.txt)");
}
fs.writeFileSync(path.join(D, "log.txt"), log.join("\n"));
const tags = [...new Set(Object.keys(best).map(k => k.split("|")[0]))];
let t = "\nBest of " + rounds + " (fps the emulator could run; 60 = full speed)\n" + "scene".padEnd(14) + cores.map(c => c.padStart(9)).join("") + "\n";
for (const g of tags) t += g.padEnd(14) + cores.map(c => (best[g + "|" + c] ? (1000 / best[g + "|" + c]).toFixed(0) : "-").padStart(9)).join("") + "\n";
console.log(t); fs.writeFileSync(path.join(D, "results.txt"), t);
