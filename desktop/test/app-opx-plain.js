// A game that knows nothing of OPX, with OPX plugged in: the gamepad must reach
// it as a normal N64 controller. The same start is played twice, once with the
// gamepad's START pressed and once without; the pictures must differ.
//   xvfb-run -a node test/app-opx-plain.js <rom> [out dir] [core] [seconds before START]
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");

const [romArg, outArg = "test-shots", core = "auto", waitArg = "8"] = process.argv.slice(2);
const ROM = path.resolve(romArg), OUT = path.resolve(outArg), APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

async function play(press) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-plain-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: ROM, mode: "offline", opx: "on", core }));
  const app = await electron.launch({ executablePath: process.env.APP_EXE || require(path.join(APP, "node_modules", "electron")),
    args: [...(process.env.APP_EXE ? [] : [APP]), "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow(), logs = [];
  win.on("console", (m) => logs.push(m.text()));
  await win.evaluate(() => {
    window.pad = { index: 0, connected: true, mapping: "standard", id: "PLAIN TEST (STANDARD GAMEPAD Vendor: 1234 Product: 5678)",
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
    navigator.getGamepads = () => [window.pad];
  });
  await win.click("[data-go=offline]");
  await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
  await sleep(+waitArg * 1000);
  for (let i = 0; i < 3 && press; i++) {
    await win.evaluate(() => { window.pad.buttons[9] = { value: 1, pressed: true }; }); await sleep(250);
    await win.evaluate(() => { window.pad.buttons[9] = { value: 0, pressed: false }; }); await sleep(1250);
  }
  if (!press) await sleep(4500);
  const file = path.join(OUT, `plain-${core}-${press ? "start" : "nothing"}.png`);
  await win.screenshot({ path: file });
  await app.close();
  if (!logs.some((t) => /opx: slot 1/.test(t))) throw new Error("OPX was not plugged in");
  console.log(`${press ? "START pressed" : "nothing pressed"}: ${file}; ${logs.find((t) => /emulator: /.test(t)) || "?"}`);
}

(async () => { await play(false); await play(true); })().catch((e) => { console.error(e); process.exit(1); });
