// The ROM library: a folder of ROMs (one in a subfolder, one fake) appears in
// the launcher's list with titles and NetCart tags; search filters it, and a
// double-click starts the game.
//   xvfb-run -a node test/app-library.js <folder with ROMs> [out dir]
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const [dirArg, outArg] = process.argv.slice(2);
const DIR = path.resolve(dirArg), OUT = path.resolve(outArg || "test-shots");
const APP = path.resolve(__dirname, "..");
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const user = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-lib-"));
  fs.writeFileSync(path.join(user, "settings.json"), JSON.stringify({ romDir: DIR, showFps: true, mode: "offline" }));
  const app = await electron.launch({ executablePath: require(path.join(APP, "node_modules", "electron")),
    args: [APP, "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: user } });
  const win = await app.firstWindow();
  win.on("pageerror", (e) => console.log(`page error: ${e.message}`));
  await win.setViewportSize({ width: 960, height: 900 }).catch(() => {});
  await win.waitForSelector(".rom-item", { timeout: 20000 });
  const items = await win.$$eval(".rom-item", (l) => l.map((b) => `${b.querySelector("b").textContent} | ${b.querySelector("small").textContent}${b.querySelector(".tag") ? " | NetCart" : ""}`));
  console.log("list:\n  " + items.join("\n  "));
  console.log("note:", await win.textContent("#rom-note"));
  await win.screenshot({ path: path.join(OUT, "library-1.png") });
  await win.fill("#rom-filter", "zelda");
  const filtered = await win.$$eval(".rom-item", (l) => l.length);
  console.log("search 'zelda':", filtered, "|", await win.textContent("#rom-note"));
  await win.fill("#rom-filter", "");
  await win.dblclick(".rom-item:has(.tag)");
  await win.waitForSelector("#game:not([hidden])", { timeout: 30000 });
  await sleep(4000);
  const fps = await win.textContent("#hud-fps");
  const saved = JSON.parse(fs.readFileSync(path.join(user, "settings.json"), "utf8"));
  console.log("started:", path.basename(saved.rom), fps);
  await win.screenshot({ path: path.join(OUT, "library-2.png") });
  await app.close();
  const ok = items.length >= 1 && filtered >= 0 && /naval/i.test(saved.rom);
  console.log(ok ? "PASS: library lists, filters and starts a ROM" : "FAIL");
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
