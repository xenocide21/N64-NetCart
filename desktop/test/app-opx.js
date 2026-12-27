// The virtual OPX in the real app: a pretend gamepad in the window, OPX's test
// ROM in the console. The gamepad must reach the game, and the game's rumble
// must reach the gamepad and stop when the game is paused.
//   xvfb-run -a node test/app-opx.js <opx-test.z64> [out dir] [on|simulate] [core]
// APP_EXE=<packaged program> tests a finished build instead of the source.
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");

const [romArg, outArg = "test-shots", opx = "on", core = "auto"] = process.argv.slice(2);
const ROM = path.resolve(romArg), OUT = path.resolve(outArg), APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-opx-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: ROM, mode: "offline", opx, core }));
  const app = await electron.launch({ executablePath: process.env.APP_EXE || require(path.join(APP, "node_modules", "electron")),
    args: [...(process.env.APP_EXE ? [] : [APP]), "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow();
  win.on("console", (m) => { if (/emulator:|opx:|rror/.test(m.text())) console.log("  " + m.text()); });
  win.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await win.evaluate(() => {
    const button = (v) => ({ value: v, pressed: v > 0 });
    window.played = [];
    window.pad = { index: 0, connected: true, mapping: "standard", id: "OPX SELFTEST (STANDARD GAMEPAD Vendor: 1234 Product: 5678)",
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => button(0)),
      vibrationActuator: { effects: ["dual-rumble", "trigger-rumble"],
        playEffect: async (type, o) => { window.played.push({ type, ...o }); }, reset: async () => { window.played.push("stop"); } } };
    window.press = (i, v) => { window.pad.buttons[i] = button(v); };
    navigator.getGamepads = () => [window.pad];
  });
  await win.screenshot({ path: path.join(OUT, `opx-launcher.png`), fullPage: true });
  await win.click("[data-go=offline]");
  await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });

  const last = () => win.evaluate(() => window.played.at(-1));
  let got = null;
  for (let t = 0; t < 40 && !(got && got.leftTrigger); t++) { await sleep(500); got = await last(); }
  const passed = got ? Math.round(got.leftTrigger * 65.535) : 0, failed = got ? Math.round(got.rightTrigger * 65.535) : -1;
  console.log(`test ROM: ${passed} checks passed, ${failed} failed`);
  await win.evaluate(() => { window.press(0, 1); window.press(7, 0.5); });
  await sleep(1500);
  const strong = (await last()).strongMagnitude;
  console.log(`right trigger at 0.5 comes back as motor ${strong}`);
  await win.screenshot({ path: path.join(OUT, `opx-${opx}.png`) });
  await win.keyboard.press("Escape"); await sleep(500);
  const paused = await last();
  console.log(`paused: ${JSON.stringify(paused)}`);
  await win.keyboard.press("Escape"); await sleep(1000);
  const resumed = (await last()).strongMagnitude;
  console.log(`resumed: motor ${resumed}`);
  await app.close();
  const ok = passed === 26 && failed === 0 && Math.abs(strong - 0.5) < 0.01 && paused === "stop" && Math.abs(resumed - 0.5) < 0.01;
  console.log(ok ? "OK" : "FAILED");
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
