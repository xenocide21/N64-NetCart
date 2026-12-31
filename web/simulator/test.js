// The finished folder from build.js in Chromium (Playwright): node web/simulator/test.js <folder> [folder for pictures]
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert"), { chromium } = require("playwright");
const [DIR, OUT = "simulator-shots"] = process.argv.slice(2);
const TYPES = { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html", ".css": "text/css" };
fs.mkdirSync(OUT, { recursive: true });
const server = http.createServer((q, r) => {
  const f = path.join(DIR, path.normalize(q.url.split("?")[0]).replace(/\/$/, "/index.html"));
  if (!fs.existsSync(f)) { r.statusCode = 404; r.end(); return; }
  r.setHeader("Content-Type", TYPES[path.extname(f)] || "application/octet-stream"); fs.createReadStream(f).pipe(r);
}).listen(0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/* eslint-disable no-undef */
(async () => {
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 960, height: 720 } }), errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon/.test(m.location().url)) errors.push(m.text()); });
  const shot = (n) => page.screenshot({ path: path.join(OUT, n + ".png") });
  const states = () => page.evaluate(() => consoles.map((c) => (c.net ? c.net.state : -1)).join());
  const until = async (want, s) => { for (let i = 0; i < s * 5; i++) { if (await states() === want) return; await sleep(200); } throw new Error(`states ${await states()}, not ${want}: ` + await page.innerText("#log")); };
  const speeds = () => page.evaluate(() => consoles.map((c) => `${Math.round((c.speed || 0) * 100)}% ${c.el.dataset.ms} ms`).join(", "));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector("#start:not([disabled])"); await shot("1-start");
  const t = Date.now();
  await page.click("#start"); await page.evaluate(() => setCount(4));
  await until("5,5,5,5", 40); console.log(`four consoles in one game after ${((Date.now() - t) / 1000).toFixed(1)} s`);
  await sleep(4000); await shot("2-game"); console.log("four at once:", await speeds());

  await page.click(".window:nth-child(3) canvas"); await page.keyboard.down("ArrowLeft"); await sleep(600); await page.keyboard.up("ArrowLeft");
  assert.strictEqual(await page.evaluate(() => chosen), 2); assert(await page.evaluate(() => performance.now() - consoles[2].touched < 2000), "keys take over");
  assert.strictEqual(await page.evaluate(() => audio.ac.state), "running");

  await page.click(".window:nth-child(4) .quit"); await until("5,5,5,-1", 5); console.log("one left, the others play on");
  await page.click("[data-n='4']"); await until("5,5,5,5", 30); console.log("it came back through the lobby");
  await page.click(".window:nth-child(1) .quit"); await until("-1,1,4,4", 25); console.log("the host left: player 2 hosts, the others join");
  await until("-1,5,5,5", 15); await shot("3-new-host");
  await page.fill("#loss", "40"); await page.fill("#delay", "150"); await sleep(6000); console.log("bad network:", await states(), await page.innerText("#flow")); await shot("4-bad-network");
  await page.click("[data-n='1']"); await sleep(1500); assert.strictEqual(await page.evaluate(() => running().length), 1);
  for (const [w, h] of [[700, 800], [390, 780]]) {
    await page.setViewportSize({ width: w, height: h }); await sleep(300); await shot("5-" + w);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no sideways scrolling at " + w);
  }
  assert.deepStrictEqual(errors, []); console.log("all good");
  await browser.close(); server.close(); server.closeAllConnections();
})().catch((e) => { console.error(e); process.exit(1); });
