// The menu is silent: records what the sound player puts out in the real app,
// while a game plays, in the menu, and after going on.
//   xvfb-run -a node test/app-pause.js <rom>
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const APP = path.resolve(__dirname, ".."), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-pause-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: path.resolve(process.argv[2]), mode: "offline", core: process.env.CORE || "auto" }));
  const app = await electron.launch({ executablePath: require(path.join(APP, "node_modules", "electron")),
    args: [APP, "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow();
  await win.evaluate(() => {                     // listen in on whatever is connected to the speakers
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to instanceof AudioDestinationNode) { window.ear = this.context.createAnalyser(); window.ear.fftSize = 32768; connect.call(this, window.ear); }
      return connect.call(this, to, ...rest);
    };
  });
  const loud = () => win.evaluate(() => { const a = new Float32Array(32768); window.ear.getFloatTimeDomainData(a); return Math.max(...a.map(Math.abs)); });
  await win.click("[data-go=offline]");
  await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
  let before = 0;
  for (let i = 0; i < 60 && before < 0.01; i++) {
    if (i % 4 === 3) { await win.keyboard.down("Enter"); await sleep(150); await win.keyboard.up("Enter"); }   // some games are silent until Start
    await sleep(1000); before = await loud();
  }
  await win.keyboard.press("Escape"); await sleep(1500);      // the window it listens to is 0.74 s long
  const open = await win.evaluate(() => !document.querySelector("#pause").hidden), menu = await loud();
  await win.keyboard.press("Escape"); 
  let after = 0;
  for (let i = 0; i < 20 && after < 0.01; i++) { await sleep(1000); after = await loud(); }
  await app.close();
  const ok = before > 0.01 && open && menu === 0 && after > 0.01;
  console.log(`playing ${before.toFixed(3)}, menu ${open ? "open" : "NOT OPEN"} ${menu.toFixed(3)}, going on ${after.toFixed(3)}: ${ok ? "OK" : "FAILED"}`);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
