// Memory stays flat while the app plays HD pictures for a long time: in sight,
// minimized, and after its window has been stuck for a while. It uses a stand-in
// for the ares core (fake-core/), so it needs no graphics card.
//   xvfb-run -a node test/app-memory.js <any rom> [seconds for each part]
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");
const [romArg, secArg] = process.argv.slice(2);
const SECONDS = +(secArg || 15), LIMIT = 700;      // MB for the window's process
const APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-memory-"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: path.resolve(romArg), mode: "offline", core: "ares", picture: "4" }));
  const app = await electron.launch({ executablePath: require(path.join(APP, "node_modules", "electron")),
    args: [APP, "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow();
  win.on("console", (m) => { if (/emulator:|rror/.test(m.text())) console.log("  " + m.text()); });
  const fake = path.join(__dirname, "fake-core", "native.js");
  await app.evaluate(({ ipcMain }, native) => {
    const real = ipcMain._invokeHandlers.get("app:paths");
    ipcMain.removeHandler("app:paths");
    ipcMain.handle("app:paths", async (e) => ({ ...await real(e), native }));
  }, fake);
  await win.reload();
  await win.click("[data-go=offline]");
  await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
  let worst = 0, ok = true;
  const memory = async () => (await app.evaluate(({ app }) => app.getAppMetrics().filter((p) => p.type === "Tab").reduce((a, p) => a + p.memory.workingSetSize, 0))) / 1024;
  const watch = async (what) => {
    const seen = [];
    for (let t = 0; t < SECONDS; t++) { await sleep(1000); seen.push(Math.round(await memory())); }
    const playing = await win.evaluate(() => !document.querySelector("#game").hidden), fps = await win.textContent("#hud-fps");
    worst = Math.max(worst, ...seen); ok = ok && playing;
    console.log(`${what}: ${seen.join(" ")} MB, ${playing ? fps : "STOPPED: " + await win.textContent("#launch-error")}`);
  };
  const pixel = () => win.evaluate(() => document.querySelector("#screen").getContext("2d").getImageData(5, 5, 1, 1).data.join());
  await watch("in sight");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].minimize());
  await watch("minimized");
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; w.restore(); w.show(); });
  const stuck = win.evaluate((ms) => { const end = Date.now() + ms; while (Date.now() < end); }, SECONDS * 1000);
  const during = []; for (let t = 0; t < SECONDS; t++) { await sleep(1000); during.push(Math.round(await memory())); }
  await stuck; worst = Math.max(worst, ...during);
  console.log(`window stuck: ${during.join(" ")} MB`);
  await watch("after that");
  const a = await pixel(); await sleep(300); const moves = a !== await pixel();
  ok = ok && moves && worst < LIMIT;
  console.log(`${ok ? "OK" : "FAILED"}: at most ${worst} MB (limit ${LIMIT}), the picture ${moves ? "moves" : "STANDS STILL"}`);
  await app.close();
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
