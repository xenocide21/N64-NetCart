// A finished build starts, plays a ROM on the wanted core and quits.
//   APP_EXE=<packaged program> node test/app-starts.js <rom> [out dir] [core]
// Without APP_EXE it tests the source. A PC that cannot run ares plays on
// Mupen64Plus; which core played is printed.
// PICTURE=2, 4, 2s or 4s asks for the HD picture (ares only).
// SPEED=3 plays on the overclocked console (ares only).
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const [romArg, outArg = "test-shots", core = "auto"] = process.argv.slice(2);
const OUT = path.resolve(outArg), APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-starts-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: path.resolve(romArg), mode: "offline", showFps: true, core, picture: process.env.PICTURE || "1", speed: process.env.SPEED || "1" }));
  const app = await electron.launch({ executablePath: process.env.APP_EXE || require(path.join(APP, "node_modules", "electron")),
    args: [...(process.env.APP_EXE ? [] : [APP]), "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow(), errors = [];
  win.on("console", (m) => { if (/emulator:|core|rror/.test(m.text())) console.log("  " + m.text()); });
  win.on("pageerror", (e) => errors.push(e.message));
  await win.waitForFunction(() => document.querySelector("#version").textContent);
  console.log(`version ${await win.textContent("#version")}, Electron ${await app.evaluate(() => process.versions.electron)}`);
  await win.screenshot({ path: path.join(OUT, `starts-${core}-launcher.png`) });
  await win.click("[data-go=offline]");
  await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
  await sleep(15000);
  const fps = await win.textContent("#hud-fps");
  await win.screenshot({ path: path.join(OUT, `starts-${core}.png`) });
  console.log(`asked for ${core}: ${await win.textContent("#pause-core")}, ${fps}`);
  await app.close();
  const ok = parseFloat(fps) > 0 && !errors.length;
  console.log(ok ? "OK" : `FAILED ${errors.join("; ")}`);
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
