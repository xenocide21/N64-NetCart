// One window, offline: plays a ROM for a while and reports which renderer drew
// it, the fps and a screenshot. Used to check commercial games on GLideN64.
//   xvfb-run -a node test/app-1p.js <rom> [out dir] [seconds] [START presses]
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");

const [romArg, outArg, secArg, startsArg] = process.argv.slice(2);
const ROM = path.resolve(romArg), OUT = path.resolve(outArg || "test-shots");
const SECONDS = +(secArg || 30), STARTS = +(startsArg || 0);
const APP = path.resolve(__dirname, "..");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tag = path.basename(ROM).replace(/\W+/g, "_").slice(0, 24);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-1p-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: ROM, showFps: true, mode: "offline" }));
  const app = await electron.launch({
    executablePath: require(path.join(APP, "node_modules", "electron")),
    // TEST_SWIFTSHADER=1: software WebGL, for machines with no GPU (slow)
    args: [APP, "--no-sandbox", ...(process.env.TEST_SWIFTSHADER ? ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : [])],
    cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir },
  });
  const win = await app.firstWindow();
  const logs = [];
  win.on("console", (m) => { logs.push(m.text()); if (/emulator:|renderer|error|Error/.test(m.text())) console.log(m.text()); });
  win.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await win.setViewportSize({ width: 960, height: 760 }).catch(() => {});
  await win.click("[data-go=offline]");
  await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
  let fpsSeen = [];
  for (let t = 0; t < SECONDS; t++) {
    await sleep(1000);
    if (t >= 5 && STARTS && t % 4 === 0 && t / 4 <= STARTS) { await win.keyboard.down("Enter"); await sleep(120); await win.keyboard.up("Enter"); }
    const f = parseFloat(await win.textContent("#hud-fps")); if (f) fpsSeen.push(f);
  }
  const glShown = await win.evaluate(() => !document.querySelector("#gl-screen").hidden);
  await win.screenshot({ path: path.join(OUT, `1p-${tag}.png`) });
  const last = fpsSeen.slice(-10);
  console.log(`renderer: ${glShown ? "hardware (GLideN64)" : "software"}; fps over the last 10 s: ${last.join(" ")}`);
  await app.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
