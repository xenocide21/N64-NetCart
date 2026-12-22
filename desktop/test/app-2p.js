// End-to-end test of the desktop app: two copies of NetCart Desktop on one
// machine, one hosting and one joining over UDP, driven through the real
// windows with the keyboard, like two players.
//
//   xvfb-run -a node test/app-2p.js <rom> [outdir]
//
// Needs Playwright (only for this test; the app does not use it).
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os");

const [romArg, outArg] = process.argv.slice(2);
const ROM = path.resolve(romArg || path.join(__dirname, "..", "..", "tools", "naval_net.z64"));
const OUT = path.resolve(outArg || "test-shots");
const APP = path.resolve(__dirname, "..");
const PORT = 46464;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openApp(tag, settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `netcart-${tag}-`));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom: ROM, showFps: true, ...settings }));
  const app = await electron.launch({
    executablePath: require(path.join(APP, "node_modules", "electron")),
    args: [APP, "--no-sandbox"], cwd: APP,
    env: { ...process.env, NETCART_USER_DATA: dir },
  });
  const win = await app.firstWindow();
  win.on("console", (m) => { if (/hub:|netcart:|emulator:|error|Error/.test(m.text())) console.log(`[${tag}] ${m.text()}`); });
  win.on("pageerror", (e) => console.log(`[${tag}] page error: ${e.message}`));
  await win.setViewportSize({ width: 960, height: 760 }).catch(() => {});
  return { app, win, tag };
}

// hold a key long enough for the game to see it (it reads input once per frame)
async function press(w, key, n = 1) {
  for (let i = 0; i < n; i++) { await w.win.keyboard.down(key); await sleep(150); await w.win.keyboard.up(key); await sleep(350); }
}
const shot = (w, name) => w.win.screenshot({ path: path.join(OUT, `${name}-${w.tag}.png`) });
const hud = (w) => w.win.textContent("#hud-net");
async function waitHud(w, re, ms = 60000) {
  const t0 = Date.now();
  for (;;) {
    const t = await hud(w);
    if (re.test(t)) return t;
    if (Date.now() - t0 > ms) throw new Error(`${w.tag}: HUD never matched ${re} (last: "${t}")`);
    await sleep(250);
  }
}

(async () => {
  const A = await openApp("host", { name: "ALPHA", port: PORT, mode: "host" });
  const B = await openApp("guest", { name: "BRAVO", joinAddress: `127.0.0.1:${PORT}`, mode: "join" });
  await shot(A, "1-launcher");
  await shot(B, "1-launcher");

  await A.win.click("[data-go=host]");
  await A.win.waitForSelector("#game:not([hidden])", { timeout: 30000 });
  await B.win.click("[data-go=join]");
  await B.win.waitForSelector("#game:not([hidden])", { timeout: 30000 });
  console.log("host HUD:", await waitHud(A, /connected/));
  console.log("guest HUD:", await waitHud(B, /Online/));
  await sleep(4000);                                      // boot to the main menu
  await shot(A, "2-main-menu");

  // host: NETCART > HOST A GAME
  await press(A, "ArrowDown", 2); await press(A, "KeyU"); await sleep(500); await press(A, "KeyU");
  console.log("host HUD:", await waitHud(A, /hosting a lobby/));
  // guest: NETCART > JOIN A GAME > first lobby, then READY
  await press(B, "ArrowDown", 2); await press(B, "KeyU"); await sleep(500);
  await press(B, "ArrowDown"); await press(B, "KeyU");
  await sleep(3000);
  await shot(B, "3-join-list");
  await press(B, "KeyU");
  console.log("guest HUD:", await waitHud(B, /in lobby/));
  await sleep(1000); await press(B, "KeyU");               // READY
  await sleep(2000);
  await shot(A, "4-lobby"); await shot(B, "4-lobby");
  console.log("host HUD:", await hud(A));

  // pause menu opens and closes
  await press(B, "Escape"); await sleep(300); await shot(B, "5-pause"); await press(B, "Escape");

  const fps = await A.win.textContent("#hud-fps");
  console.log("host fps:", fps);
  const ok = /\(2\/4\)/.test(await hud(A)) && /\(2\/4\)/.test(await hud(B));
  console.log(ok ? "PASS: host and guest are in one lobby" : "FAIL: lobby does not show 2 players");
  await A.app.close(); await B.app.close();
  process.exit(ok ? 0 : 1);
})().catch(async (e) => { console.error(e); process.exit(1); });
