// Emulator speed in the real app: one window, offline, the frame rate the HUD
// shows, sampled for a while after the game has started.
//
//   xvfb-run -a node test/app-speed.js <rom> [seconds]
//   NETCART_CORE=compat ... (the single-threaded core)
//   CORE=mupen or ares ... (the launcher's choice)
//   PICTURE=2, 4, 2s or 4s ... (the HD picture, ares only)
// SPEED=3 plays on the overclocked console (ares only).
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const [romArg, secArg] = process.argv.slice(2);
const ROM = path.resolve(romArg), APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-speed-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: ROM, showFps: true, core: process.env.CORE || "auto", picture: process.env.PICTURE || "1", speed: process.env.SPEED || "1" }));
  const app = await electron.launch({ executablePath: require(path.join(APP, "node_modules", "electron")),
    args: [APP, "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow();
  win.on("console", (m) => { if (/emulator:|^speed:|rror/.test(m.text())) console.log(m.text()); });
  await win.click('button.mode[data-mode="offline"]');
  await win.click('button.go[data-go="offline"]');
  await sleep(+(process.env.WAIT || 15000));
  const out = [];
  for (let i = 0; i < (+secArg || 20); i++) { await sleep(1000); out.push((await win.textContent("#hud-fps")).replace(" fps, speed ", "/").replace(" fps", "")); }
  const mean = (k) => (out.reduce((a, b) => a + (parseFloat(b.split("/")[k]) || 0), 0) / out.length).toFixed(1);
  console.log("fps (ares: pictures/speed) each second:", out.join(" "), " mean", mean(0), out[0].includes("/") ? mean(1) + "%" : "");
  if (process.env.SHOT) await win.screenshot({ path: process.env.SHOT });
  await app.close();
})().catch((e) => { console.error(e); process.exit(1); });
