// The finished folder from build.js in a real browser (Chromium, with Playwright):
//   node web/test.js <folder> [folder for pictures]
// Plays it as itch.io would show it with its SharedArrayBuffer setting on, with
// it off (in the page and in a tab of its own), and checks the save, the keys,
// a pretend gamepad, the sound and the menus.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const [DIR, OUT = "web-shots"] = process.argv.slice(2);
const TYPES = { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html", ".css": "text/css", ".jpg": "image/jpeg" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

// the game's files on one origin, the page around them on another
const serve = (port, isolated, handler) => http.createServer((q, r) => {
  if (isolated) { r.setHeader("Cross-Origin-Opener-Policy", "same-origin"); r.setHeader("Cross-Origin-Embedder-Policy", "require-corp"); r.setHeader("Cross-Origin-Resource-Policy", "cross-origin"); }
  if (handler) { r.setHeader("Content-Type", "text/html"); r.end(handler); return; }
  const f = path.join(DIR, path.normalize(decodeURIComponent(q.url.split("?")[0])).replace(/\/$/, "/index.html"));
  if (!fs.existsSync(f)) { r.statusCode = 404; r.end(); return; }
  r.setHeader("Content-Type", TYPES[path.extname(f)] || "application/octet-stream"); fs.createReadStream(f).pipe(r);
}).listen(port);
const around = (port) => `<!DOCTYPE html><body style="margin:0;background:#333"><iframe src="http://127.0.0.1:${port}/" width="960" height="720" style="border:0" allow="autoplay; fullscreen *; gamepad; cross-origin-isolated"></iframe>`;

function pretend() {                       // a gamepad, plugged in when the test says so
  window.pads = [];
  navigator.getGamepads = () => window.pads;
  window.addPad = () => window.pads.push({ index: 0, id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)", mapping: "standard", connected: true,
    axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })), vibrationActuator: { effects: ["dual-rumble"], playEffect: async () => {}, reset: async () => {} } });
  window.hold = (b, v) => { window.pads[0].buttons[b] = { value: v, pressed: v > 0.1 }; };
}

(async () => {
  const servers = [serve(8201, true), serve(8202, false), serve(8203, true, around(8201)), serve(8204, false, around(8202))];
  const browser = await chromium.launch();
  const errors = [];
  const visit = async (url, context) => {
    const c = context || await browser.newContext({ viewport: { width: 960, height: 720 } });
    await c.addInitScript(pretend);
    const page = await c.newPage(); page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => { if (m.type() === "warning" || m.type() === "error") console.log("  browser:", m.text()); });
    await page.goto(url);
    return page;
  };
  const inside = (page) => page.frames().find((f) => /:820[12]\//.test(f.url()));
  const core = (f) => f.textContent("#pause-core");
  const begin = async (f) => { await f.click("#play"); await f.waitForSelector("#game:not([hidden])", { timeout: 60000 }); await f.waitForFunction(() => drawn, null, { timeout: 30000 }); };      // eslint-disable-line no-undef
  const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + ".png") });
  // how many different brightnesses the picture has: a black one has a single one
  const shades = (f) => f.evaluate(() => { const d = ctx2d.getImageData(0, 0, canvas.width, canvas.height).data, s = new Set(); for (let i = 0; i < d.length; i += 64) s.add(d[i] + d[i + 1] + d[i + 2]); return s.size; });      // eslint-disable-line no-undef

  console.log("in itch's page, SharedArrayBuffer setting on");
  let page = await visit("http://localhost:8203/"), f = inside(page);
  await sleep(500);
  assert(await f.isHidden("#new-tab")); await shot(page, "start");
  await begin(f);
  assert.match(await core(f), /threaded$/); assert.doesNotMatch(await core(f), /single/);
  await sleep(6000); await shot(page, "game");
  assert(await shades(f) > 20, "a picture");
  assert.strictEqual(await f.evaluate(() => audio.ac.state), "running");      // eslint-disable-line no-undef
  assert(await f.evaluate(async () => {                                        // sound comes out, not just silence
    const an = audio.ac.createAnalyser(); audio.node.connect(an);              // eslint-disable-line no-undef
    for (let i = 0; i < 100; i++) { const a = new Float32Array(an.fftSize); an.getFloatTimeDomainData(a); if (a.some((x) => Math.abs(x) > 0.01)) return true; await new Promise((r) => setTimeout(r, 100)); }
    return false;
  }), "sound");

  console.log("keys and gamepad");
  const reads = () => f.evaluate(() => input.read());                          // eslint-disable-line no-undef
  await page.keyboard.down("KeyU"); await page.keyboard.down("KeyA");
  let r = await reads(); assert.strictEqual(r.mask, 1); assert(r.ax < -30000);
  await page.keyboard.up("KeyU"); await page.keyboard.up("KeyA");
  await f.evaluate(() => { window.addPad(); window.hold(0, 1); });
  r = await reads(); assert.strictEqual(r.mask, 1);
  await f.evaluate(() => window.hold(0, 0));
  await page.keyboard.press("Escape"); assert(await f.isVisible("#pause")); await shot(page, "menu");
  await f.click("#pause [data-act=controls]"); assert(await f.isVisible("#controls")); await shot(page, "controls");
  await page.keyboard.press("Escape"); assert(await f.isHidden("#controls")); assert(await f.isVisible("#pause"));

  console.log("the save: load a file, find it in the running game and after a new visit");
  const file = path.join(OUT, "test.srm"), bytes = Buffer.alloc(0x48800); bytes.write("hello", 0x20800 + 0x7000); fs.writeFileSync(file, bytes);
  await f.click("#pause [data-act=saves]"); await f.waitForFunction(() => document.querySelector("#saves-state").textContent);
  await f.setInputFiles("#save-file", { name: "bad.srm", mimeType: "", buffer: Buffer.from("no") }); await sleep(300);
  assert.match(await f.textContent("#saves-message"), /not a save/);
  await f.setInputFiles("#save-file", file); await sleep(500);
  if (await f.isVisible("#saves")) { await f.setInputFiles("#save-file", file); }
  await f.waitForSelector("#game:not([hidden])", { timeout: 60000 }); await f.waitForFunction(() => drawn);      // eslint-disable-line no-undef
  const has = (b) => Buffer.from(b).includes("hello");
  assert(has(await f.evaluate(async () => [...await currentSave()])), "in the game");      // eslint-disable-line no-undef
  await page.goto("http://localhost:8203/"); f = inside(page); await f.waitForSelector("#play");
  assert(has(await f.evaluate(async () => [...await currentSave()])), "after a new visit");      // eslint-disable-line no-undef
  assert(await f.isHidden("#save-warning"));
  await page.context().close();

  console.log("in itch's page, setting off");
  page = await visit("http://localhost:8204/"); f = inside(page); await sleep(500);
  assert(await f.isVisible("#new-tab")); await shot(page, "start-setting-off");
  const [tab] = await Promise.all([page.waitForEvent("popup"), f.click("#new-tab")]);
  await begin(f); assert.match(await core(f), /single/);
  await sleep(1000); await page.close();

  console.log("its own tab, setting off");
  await tab.waitForFunction(() => self.crossOriginIsolated && !document.querySelector("#play").disabled, null, { timeout: 20000 });
  await begin(tab); assert.match(await core(tab), /threaded$/);
  await sleep(3000); assert(await shades(tab) > 20);
  assert.deepStrictEqual(errors, []);
  await browser.close(); servers.forEach((s) => { s.close(); s.closeAllConnections(); });
  console.log("all good");
})().catch((e) => { console.error(e); process.exit(1); });
