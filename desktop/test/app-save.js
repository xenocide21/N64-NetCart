// Saves survive: a save on disk is still there, byte for byte, after the app
// has loaded the game, run it and had its window closed; twice over.
//   xvfb-run -a node test/app-save.js <rom> <save.srm> [seconds]
// The ROM must not write its save by itself while it stands at the title.
// PICTURE=2, 4, 2s or 4s plays with the HD picture (ares only).
// SPEED=3 plays on the overclocked console (ares only).
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");

const [romArg, saveArg, secArg] = process.argv.slice(2);
const ROM = path.resolve(romArg), SAVE = fs.readFileSync(saveArg), SECONDS = +(secArg || 15);
const APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-save-"));
  const srm = path.join(dir, "saves", path.basename(ROM).replace(/\.[^.]+$/, "") + ".srm");
  fs.mkdirSync(path.dirname(srm));
  fs.writeFileSync(srm, SAVE);
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: ROM, showFps: true, mode: "offline", picture: process.env.PICTURE || "1", speed: process.env.SPEED || "1" }));
  let ok = true;
  for (let round = 1; round <= 2; round++) {
    const app = await electron.launch({
      executablePath: require(path.join(APP, "node_modules", "electron")),
      args: [APP, "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir },
    });
    const win = await app.firstWindow();
    win.on("console", (m) => { if (/emulator:|save|rror/.test(m.text())) console.log("  " + m.text()); });
    await win.click("[data-go=offline]");
    await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
    await sleep(SECONDS * 1000);
    // KEYS="Enter Enter": pressed 2 s apart, to reach the game's own menu, where
    // SHOT=<file> shows whether the game found its save
    for (const k of (process.env.KEYS || "").split(" ").filter(Boolean)) {
      await win.keyboard.down(k); await sleep(150); await win.keyboard.up(k); await sleep(2000);
    }
    if (process.env.SHOT) await win.screenshot({ path: `${process.env.SHOT}-${round}.png` });
    await app.close();                     // the window, not "Quit to menu"
    const same = fs.statSync(srm).size >= SAVE.length && !Buffer.compare(fs.readFileSync(srm).subarray(0, SAVE.length), SAVE);
    console.log(`round ${round}: the save is ${same ? "intact" : "CHANGED"}`);
    ok = ok && same;
  }
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
