// The launcher and the menus with nothing but a (pretend) gamepad, in the real app.
//   xvfb-run -a node test/app-pad-nav.js <rom> [out dir]
// APP_EXE=<packaged program> tests a finished build instead of the source.
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const ROM = path.resolve(process.argv[2]), OUT = path.resolve(process.argv[3] || "test-shots"), APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

// runs in the window, before the app's own code
function pretend() {
  window.pads = [];
  window.addPad = (id, mapping, axes) => { window.pads.push({ index: window.pads.length, id, mapping, connected: true, axes, buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) }); };
  window.press = (b, on, p = 0) => { window.pads[p].buttons[b] = { value: +on, pressed: on }; };
  navigator.getGamepads = () => window.pads;
}
const B = { A: 0, B: 1, X: 2, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-nav-")), roms = path.join(dir, "roms"), file = path.join(dir, "settings.json");
  fs.mkdirSync(roms);
  fs.copyFileSync(ROM, path.join(roms, "real.z64"));
  for (let i = 10; i < 50; i++) {                       // only a header: enough for the list
    const b = Buffer.alloc(0x1000); b.writeUInt32BE(0x80371240, 0); b.write(`AAA GAME ${i}`.padEnd(20), 0x20, "latin1");
    fs.writeFileSync(path.join(roms, `game${i}.z64`), b);
  }
  fs.writeFileSync(file, JSON.stringify({ romDir: roms, core: "mupen", name: "ASH" }));
  const app = await electron.launch({ executablePath: process.env.APP_EXE || require(path.join(APP, "node_modules", "electron")),
    args: [...(process.env.APP_EXE ? [] : [APP]), "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow(), errors = [];
  win.on("pageerror", (e) => errors.push(e.message));
  await app.context().addInitScript(pretend);
  await win.reload(); await win.waitForSelector(".rom-item");
  const frames = () => win.evaluate(() => new Promise((ok) => { let n = 3; const f = () => (n-- ? requestAnimationFrame(f) : ok()); f(); }));
  const down = async (b, p = 0) => { await win.evaluate(([b, p]) => window.press(b, true, p), [b, p]); await frames(); };
  const up = async (b, p = 0) => { await win.evaluate(([b, p]) => window.press(b, false, p), [b, p]); await frames(); };
  const tap = async (b, times = 1) => { for (let i = 0; i < times; i++) { await down(b); await up(b); } };
  const at = () => win.evaluate(() => { const e = document.activeElement; return e.id || e.dataset.act || e.dataset.mode || (e.dataset.path || "").split(/[\\/]/).pop() || (e.dataset.do && `${e.dataset.do} ${e.dataset.action || ""}`) || e.textContent; });
  const settings = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const shot = (name) => win.screenshot({ path: path.join(OUT, `nav-${name}.png`) });
  const read = () => win.evaluate(() => { const r = input.read(); return [r.mask, r.ax, r.ay]; });
  const visible = (s) => win.isVisible(s);
  // walk until the highlight is on this
  const go = async (to, ...way) => { for (const [b, n] of way) for (let i = 0; i < n && await at() !== to; i++) await tap(b); assert.strictEqual(await at(), to); };

  // ---- the launcher: the first button only shows where the highlight is
  assert(!await visible("#pad-hint"));
  await win.evaluate(() => window.addPad("Xbox 360 Controller (XInput STANDARD GAMEPAD)", "standard", [0, 0, 0, 0])); await frames();
  assert.strictEqual(await at(), "game10.z64"); assert(await visible("#pad-hint"));
  await tap(B.DOWN, 2); assert.strictEqual(await at(), "game12.z64");
  await tap(B.A); await frames(); assert.strictEqual(settings().rom, path.join(roms, "game12.z64"));
  await shot("launcher");
  // the stick, held: it goes on by itself; and a page at a time
  await win.evaluate(() => { window.pads[0].axes[1] = 1; }); await sleep(900); await win.evaluate(() => { window.pads[0].axes[1] = 0; }); await frames();
  const n = +(await at()).slice(4, 6); assert(n >= 15 && n <= 20, `held stick went to ${n}`);
  await tap(B.RT); assert.strictEqual(await at(), `game${n + 8}.z64`);
  await tap(B.LT); assert.strictEqual(await at(), `game${n}.z64`);
  assert(await win.evaluate(() => { const r = document.activeElement.getBoundingClientRect(), l = document.querySelector("#rom-list").getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; }));
  // the mouse takes over, and the gamepad again
  await win.mouse.move(300, 300); await win.mouse.move(310, 310); await frames(); assert(!await visible("#pad-hint"));
  await tap(B.A); assert.strictEqual(settings().rom, path.join(roms, "game12.z64")); assert(await visible("#pad-hint"));

  // every box and button on the launcher can be reached
  const ids = () => win.evaluate(() => { const all = padNav.all().filter((e) => !e.dataset.path); return all.map((e) => e.id || e.dataset.mode || e.dataset.go); });
  const want = await ids();
  const walk = await win.evaluate(() => {
    const queue = [document.querySelector(".rom-item"), [...document.querySelectorAll(".rom-item")].pop()], seen = new Set(queue);
    while (queue.length) { const from = queue.shift(); for (const d of ["up", "down", "left", "right"]) { padNav.set(from); if (from.type === "range") continue; padNav.move(d); if (!seen.has(padNav.at)) { seen.add(padNav.at); queue.push(padNav.at); } } }
    return [...seen].map((e) => e.id || e.dataset.mode || e.dataset.go);
  });
  assert.deepStrictEqual(want.filter((x) => !walk.includes(x)), []);

  // ---- a list, a text box, the modes
  await win.evaluate(() => padNav.set(document.querySelector("#picture")));
  await tap(B.A); assert.strictEqual(await at(), "Original"); await shot("list");
  await tap(B.DOWN, 2); await tap(B.A); assert.strictEqual(settings().picture, "4"); assert.strictEqual(await at(), "picture");
  await tap(B.A); await tap(B.UP); await tap(B.B); assert.strictEqual(settings().picture, "4"); assert.strictEqual(await at(), "picture");
  await win.evaluate(() => padNav.set(document.querySelector("#name")));
  await tap(B.A); assert.strictEqual(await at(), "q");
  await tap(B.X); await tap(B.A); await tap(B.DOWN); await tap(B.A); await shot("typing");    // AS + q + a
  await tap(B.START); assert.strictEqual(settings().name, "ASqa"); assert.strictEqual(await at(), "name"); assert(!await visible("#game"));
  await tap(B.A); await tap(B.A); await tap(B.B); assert.strictEqual(await win.inputValue("#name"), "ASqa"); assert.strictEqual(await at(), "name");
  await tap(B.RB); assert(await visible("#port")); await tap(B.RB); assert(await visible("#join-address")); await tap(B.RB); assert(!await visible("#port"));
  await tap(B.RB);
  await win.evaluate(() => padNav.set(document.querySelector("#port"))); await tap(B.A); await shot("numbers"); await tap(B.B); await tap(B.LB);

  // ---- Controls: change a button, leave
  await win.evaluate(() => padNav.set(document.querySelector("#show-controls"))); await tap(B.A);
  assert.strictEqual(await at(), "set A"); await shot("controls");
  await tap(B.A); assert.match(await win.textContent("[data-row=A]"), /Press a button/);
  await tap(B.B); assert.deepStrictEqual(await win.$$eval("[data-row=A] .chip[data-device=pad] .set", (a) => a.map((x) => x.textContent)), ["B"]);
  assert(await visible("#controls")); assert.strictEqual(await at(), "set A");
  await win.evaluate(() => padNav.set(document.querySelector("#default-pad"))); await tap(B.A);
  await win.evaluate(() => padNav.set(document.querySelector("[data-row=B] .chip[data-device=key] .set"))); await tap(B.A);
  assert.match(await win.textContent("[data-row=B]"), /Press a key/); await tap(B.B);
  assert(!/Press a key/.test(await win.textContent("[data-row=B]"))); assert(await visible("#controls"));
  await tap(B.B); assert(!await visible("#controls")); assert.strictEqual(await at(), "show-controls");
  // the test page needs all buttons: only holding B leaves it
  await tap(B.RIGHT); assert.strictEqual(await at(), "show-pad-test"); await tap(B.A); await tap(B.B); await tap(B.A); assert(await visible("#pad-test")); await shot("pad-test");
  await down(B.B); await sleep(1200); await up(B.B); assert(!await visible("#pad-test")); assert.strictEqual(await at(), "show-pad-test");

  // ---- Start plays the ROM the highlight is on
  await win.evaluate(() => padNav.set([...document.querySelectorAll(".rom-item")].find((e) => e.dataset.path.endsWith("real.z64")))); await frames();
  await down(B.START); await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
  assert.strictEqual(settings().rom, path.join(roms, "real.z64"));
  assert.deepStrictEqual(await read(), [0, 0, 0]);                 // the game does not see that Start
  await up(B.START); await down(B.START); assert.strictEqual((await read())[0], 1 << 3); await up(B.START);
  await win.waitForFunction(() => session.gotFrame, null, { timeout: 60000 });
  assert.strictEqual(await win.evaluate(() => (audio ? audio.ac.state : "none")), "running");      // without a click

  // ---- the menu
  await tap(B.BACK); assert(await visible("#pause")); assert.strictEqual(await at(), "resume"); await shot("menu");
  await tap(B.DOWN); assert.strictEqual(await at(), "fullscreen");
  await win.evaluate(() => { window.pads[0].axes[1] = -1; }); await frames(); await win.evaluate(() => { window.pads[0].axes[1] = 0; }); await frames(); assert.strictEqual(await at(), "resume");
  assert.deepStrictEqual(await read(), [0, 0, 0]);
  await go("volume", [B.DOWN, 12]); const vol = settings().volume; await tap(B.LEFT, 2); assert(Math.abs(settings().volume - (vol - 0.1)) < 1e-6);
  await tap(B.DOWN); const fps = settings().showFps; await tap(B.A); assert.strictEqual(settings().showFps, !fps);
  await go("controls", [B.UP, 12]); await tap(B.A); assert(await visible("#controls")); await tap(B.B); assert(await visible("#pause")); assert.strictEqual(await at(), "controls");
  // B goes back to the game, which does not see it (B is C down there) until it is pressed again
  await down(B.B); assert(!await visible("#pause")); assert.deepStrictEqual(await read(), [0, 0, 0]);
  await up(B.B); await down(B.B); assert.strictEqual((await read())[0], 1 << 8); await up(B.B); assert(!await visible("#pause"));
  // A on Resume, and Back again, do the same
  await tap(B.BACK); await down(B.A); assert(!await visible("#pause")); assert.deepStrictEqual(await read(), [0, 0, 0]); await up(B.A);
  await tap(B.BACK); assert(await visible("#pause")); await down(B.BACK); await frames(); assert(!await visible("#pause")); await up(B.BACK); assert(!await visible("#pause"));
  await tap(B.BACK); await go("quit", [B.DOWN, 12]); await tap(B.A); assert(await visible("#launcher")); assert.strictEqual(await at(), "real.z64");

  // ---- a gamepad without a standard layout: what is A and B for the N64 is A and B here
  await win.evaluate(() => window.addPad("Old Pad (Vendor: 1111 Product: 2222)", "", [0, 0, 0, -1, 0, 0, 0, 0, 0, 3.29])); await frames();
  const before = await at();
  await win.evaluate(() => { window.pads[1].axes[9] = -1; }); await frames(); await win.evaluate(() => { window.pads[1].axes[9] = 3.29; }); await frames();
  assert.notStrictEqual(await at(), before);
  await down(9, 1); await win.waitForSelector("#game:not([hidden])", { timeout: 60000 }); await up(9, 1);
  assert.deepStrictEqual(errors, []);
  await win.evaluate(() => endSession()); await sleep(1700);
  await app.close();
  console.log("OK: launcher, lists, typing, controls, menu and game with a gamepad only");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
