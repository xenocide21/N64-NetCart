// The Controls menu and the controller test page in the real app, with pretend
// gamepads and a pretend original Xbox controller on USB.
//   xvfb-run -a node test/app-controls.js [out dir]
// APP_EXE=<packaged program> tests a finished build instead of the source.
// SLOW=<ms> makes each picture take that long, as on a busy machine.
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert");
const OUT = path.resolve(process.argv[2] || "test-shots"), APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

// runs in the window, before the app's own code
function pretend(slow) {
  if (slow) { const next = window.requestAnimationFrame; window.requestAnimationFrame = (f) => next.call(window, () => setTimeout(f, slow)); }
  const button = () => ({ value: 0, pressed: false });
  window.pads = [];
  window.addPad = (id, mapping, axes, buttons = 17) => {
    const gp = { index: window.pads.length, id, mapping, connected: true, axes, buttons: Array.from({ length: buttons }, button),
      vibrationActuator: { effects: ["dual-rumble"], playEffect: async () => {}, reset: async () => {} } };
    window.pads.push(gp); return gp.index;
  };
  window.press = (p, b, v) => { window.pads[p].buttons[b] = { value: v, pressed: v >= 0.12 }; };
  navigator.getGamepads = () => window.pads;
  // the controller answers a transfer whenever sendXid is called
  let answer = null, plugged = false;
  const listeners = {};
  window.sentXid = [];
  const mac360 = !!sessionStorage.mac360;       // a Mac with a Rock Candy 360 pad on USB
  Object.defineProperty(navigator, "platform", { value: mac360 ? "MacIntel" : "Win32" });
  const face = { interfaceNumber: 0, alternates: [mac360 ? { interfaceClass: 0xff, interfaceSubclass: 0x5d, interfaceProtocol: 1 } : { interfaceClass: 0x58, interfaceSubclass: 0x42 }], alternate: { endpoints: [
    { direction: "in", endpointNumber: 2, packetSize: 32 }, { direction: "out", endpointNumber: 2, packetSize: 32 }] } };
  const config = { interfaces: [face] };
  const device = { ...(mac360 ? { vendorId: 0x24c6, productId: 0xfafe, productName: "Rock Candy Gamepad for Xbox 360" } : { vendorId: 0x045e, productId: 0x0289, productName: "" }), configurations: [config], configuration: config,
    open: async () => { if (window.usbBusy) throw new Error("Access denied."); }, close: async () => {}, claimInterface: async () => {},
    transferIn: () => new Promise((ok) => { answer = ok; }), transferOut: async (n, d) => { window.sentXid.push([...d]); } };
  Object.defineProperty(navigator, "usb", { value: { getDevices: async () => (plugged ? [device] : []), addEventListener: (t, f) => { listeners[t] = f; } } });
  window.plugXid = (on) => { plugged = on; listeners[on ? "connect" : "disconnect"]({ device }); };
  window.sendXid = (bytes) => { const f = answer; answer = null; f({ status: "ok", data: new DataView(new Uint8Array(bytes).buffer) }); };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-controls-")), file = path.join(dir, "settings.json");
  fs.writeFileSync(file, JSON.stringify({ keys: { KeyZ: "A" } }));       // a mapping from an older version
  const app = await electron.launch({ executablePath: process.env.APP_EXE || require(path.join(APP, "node_modules", "electron")),
    args: [...(process.env.APP_EXE ? [] : [APP]), "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow();
  const errors = [];
  win.on("pageerror", (e) => errors.push(e.message));
  await app.context().addInitScript(pretend, +process.env.SLOW || 0);
  await win.reload(); await win.waitForFunction(() => document.querySelector("#version").textContent);
  // The app looks at the gamepads once a picture, and a busy machine takes long over one:
  // wait for the time and for three pictures.
  const settle = async (ms) => { await sleep(ms); await win.evaluate(() => new Promise((ok) => { let n = 3; const f = () => (n-- ? requestAnimationFrame(f) : ok()); f(); })); };
  const settings = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const chips = (row, device) => win.$$eval(`[data-row=${row}] .chip[data-device=${device}] .set`, (a) => a.map((x) => x.textContent));
  const message = () => win.textContent("#controls-message");
  const tap = async (p, b) => { await win.evaluate(([p, b]) => window.press(p, b, 1), [p, b]); await settle(80); await win.evaluate(([p, b]) => window.press(p, b, 0), [p, b]); await settle(80); };
  const push = async (p, a, v, rest = 0) => { await win.evaluate(([p, a, v]) => { window.pads[p].axes[a] = v; }, [p, a, v]); await settle(80); await win.evaluate(([p, a, v]) => { window.pads[p].axes[a] = v; }, [p, a, rest]); await settle(80); };
  const read = () => win.evaluate(() => { const r = input.read(); return [r.mask, r.ax, r.ay]; });

  // ---- keyboard
  await win.click("#show-controls");
  assert.deepStrictEqual(await chips("A", "key"), ["U", "Z"]);
  assert(await win.isDisabled("#set-pad"));
  await win.click("[data-row=A] .chip[data-source=KeyU] .set"); await win.keyboard.press("KeyW");
  assert.deepStrictEqual(await chips("A", "key"), ["W"]); assert.deepStrictEqual(await chips("STICK_UP", "key"), []);
  assert.match(await message(), /A is now W\. It was Stick up before/);
  await win.click("[data-row=A] [data-do=add][data-device=key]"); await win.keyboard.press("Space");
  assert.deepStrictEqual((await chips("A", "key")).sort(), ["Space", "W"]);
  await win.click("[data-row=B] [data-device=key].chip .set"); await win.keyboard.press("F11");
  assert.match(await message(), /cannot be used/);
  await win.keyboard.press("Escape"); assert(await win.isVisible("#controls")); assert.deepStrictEqual(await chips("B", "key"), ["O"]);
  await win.click("[data-row=B] [data-device=key].chip .remove"); assert.deepStrictEqual(await chips("B", "key"), []);
  const stored = settings().keys;
  assert.deepStrictEqual([stored.KeyW, stored.Space, stored.KeyO, stored.KeyU], ["A", "A", "", ""]);
  await win.keyboard.down("KeyW"); await settle(60);
  assert.strictEqual(await win.$$eval(".chip.on", (a) => a.length), 1); assert.deepStrictEqual(await read(), [1, 0, 0]);
  await win.keyboard.up("KeyW");
  await win.click("#default-keys"); assert.deepStrictEqual(await chips("A", "key"), ["U"]); assert.deepStrictEqual(settings().keys, {});

  // ---- a standard gamepad: defaults as before, one button, then all in turn
  await win.evaluate(() => window.addPad("Xbox 360 Controller (XInput STANDARD GAMEPAD)", "standard", [0, 0, 0, 0]));
  await tap(0, 0);
  assert.strictEqual(await win.textContent("#pad-name"), "Xbox controller"); assert.deepStrictEqual(await chips("R", "pad"), ["RB", "RT"]);
  await win.evaluate(() => { window.press(0, 0, 1); window.press(0, 7, 1); window.pads[0].axes = [1, 0, 0, -1]; });
  assert.deepStrictEqual(await read(), [1 | 1 << 13 | 1 << 9, 32767, 0]);
  await win.evaluate(() => { window.press(0, 0, 0); window.press(0, 7, 0); window.pads[0].axes = [0, 0, 0, 0]; });
  await win.click("[data-row=B] [data-device=pad].chip .set"); await tap(0, 1);
  assert.deepStrictEqual(await chips("B", "pad"), ["B"]); assert.deepStrictEqual(await chips("C_DOWN", "pad"), ["Right stick down"]);
  await win.screenshot({ path: path.join(OUT, "controls.png") });
  await win.click("#set-pad"); await settle(50);
  await win.screenshot({ path: path.join(OUT, "controls-asking.png") });
  for (const b of [2, 3, 4, 5, 6, 8]) await tap(0, b);                             // A B Z R L Start
  for (const [a, v] of [[1, -1], [1, 1], [0, -1], [0, 1]]) await push(0, a, v);    // stick
  for (const [a, v] of [[3, -1], [3, 1], [2, -1], [2, 1]]) await push(0, a, v);    // C buttons
  for (const b of [12, 13, 14, 15]) await tap(0, b);
  await win.click("#skip");                                                        // no button for the menu
  assert.match(await message(), /All set/);
  assert.deepStrictEqual([await chips("A", "pad"), await chips("START", "pad"), await chips("STICK_UP", "pad"), await chips("C_LEFT", "pad")],
    [["X"], ["Back"], ["Left stick up"], ["Right stick left"]]);
  assert.deepStrictEqual(await chips("MENU", "pad"), []);

  // ---- a gamepad without a standard layout: a trigger that rests at one end, a D-pad on an axis
  await win.evaluate(() => window.addPad("Old Pad (Vendor: 1111 Product: 2222)", "", [0, 0, 0, -1, 0, 0, 0, 0, 0, 3.29], 12));
  await tap(1, 0); assert.strictEqual(await win.textContent("#pad-name"), "Old Pad");
  await win.click("[data-row=Z] [data-device=pad].chip .set"); await settle(100); await push(1, 3, 1, -1);
  assert.deepStrictEqual(await chips("Z", "pad"), ["Axis 4 +"]);
  await win.click("[data-row=D_LEFT] [data-device=pad] .set, [data-row=D_LEFT] td:nth-child(3) button"); await push(1, 9, 0.714, 3.29);  // again, by pressing
  assert.deepStrictEqual(await chips("D_LEFT", "pad"), ["D-pad left"]);
  await win.evaluate(() => { window.pads[1].axes[9] = 1; });                       // up and left
  assert.strictEqual((await read())[0], 1 << 6 | 1 << 4);
  await win.evaluate(() => { window.pads[1].axes[9] = 3.29; });
  assert.strictEqual(Object.keys(settings().pads).length, 2);
  await win.click("[data-act=close-controls]");

  // ---- all of it is still there after a restart of the window
  await win.reload(); await win.waitForFunction(() => document.querySelector("#version").textContent);
  await win.evaluate(() => { window.addPad("Xbox 360 Controller (XInput STANDARD GAMEPAD)", "standard", [0, 0, 0, 0]); window.press(0, 2, 1); });
  assert.deepStrictEqual(await read(), [1, 0, 0]);
  await win.evaluate(() => window.press(0, 2, 0));

  // ---- test page: a pad without pressure
  const verdict = () => win.textContent("#pad-test-verdict");
  await win.click("#show-pad-test"); await settle(100);
  assert.match(await verdict(), /Press A, B, X, Y slowly/);
  for (let n = 0; n < 3; n++) for (const b of [0, 1, 2, 3]) await tap(0, b);
  assert.match(await verdict(), /^No: A, B, X, Y only say on or off\.$/);
  for (const v of [0.3, 0.7, 1, 0]) { await win.evaluate((v) => window.press(0, 7, v), v); await settle(50); }
  assert.match(await verdict(), /triggers do have pressure/);
  await win.screenshot({ path: path.join(OUT, "pad-test-no.png") });

  // ---- an original Xbox controller: in use by another program, then free
  await win.evaluate(() => { window.usbBusy = true; window.plugXid(true); }); await settle(500);
  assert(await win.isVisible("#pad-test-blocked"));
  await win.evaluate(() => { window.usbBusy = false; }); await win.click("#pad-test-again"); await settle(200);
  assert(!await win.isVisible("#pad-test-blocked"));
  //           size  bits  A   B  X  Y  Blk Wht LT  RT  LX       LY         RX    RY
  await win.evaluate(() => window.sendXid([0, 20, 0x11, 0, 90, 0, 0, 0, 200, 0, 0, 40, 0xff, 0x7f, 0, 0x80, 0, 0, 0, 0])); await settle(100);
  assert.match(await verdict(), /^Yes/);
  assert.match(await win.textContent("#pad-test-name"), /Xbox controller .original./);
  assert.match(await win.textContent("#pad-test-kind"), /045e:0289/);
  await win.screenshot({ path: path.join(OUT, "pad-test-yes.png") });
  const rows = await win.$$eval(".test-row", (a) => a.map((r) => [r.children[0].textContent, r.children[2].textContent]));
  const value = Object.fromEntries(rows);
  assert.deepStrictEqual([value.A, value.Black, value.White, value.RT, value.Start, value["D-pad up"]], ["90", "200", "0", "40", "255", "255"]);
  assert.deepStrictEqual(await read(), [1 | 1 << 13 | 1 << 3 | 1 << 4, 23170, 23170]);     // it plays, too: A, R, Start, D-pad up, stick right and down
  await win.click("#pad-test-rumble"); await settle(100);
  assert.deepStrictEqual(await win.evaluate(() => window.sentXid[0]), [0, 6, 0, 204, 0, 128]); await settle(700);
  assert.deepStrictEqual(await win.evaluate(() => window.sentXid.at(-1)), [0, 6, 0, 0, 0, 0]);
  await win.evaluate(() => window.plugXid(false)); await settle(100);
  assert.strictEqual(await win.evaluate(() => NetCartInput.Input.gamepads().length), 1);

  // ---- a wired Xbox 360 pad on a Mac, which has no driver for it
  await win.evaluate(() => { sessionStorage.mac360 = 1; }); await win.reload(); await win.waitForFunction(() => document.querySelector("#version").textContent);
  await win.evaluate(() => window.plugXid(true)); await settle(500);
  await win.click("#show-pad-test"); await settle(100);
  assert.deepStrictEqual(await win.evaluate(() => window.sentXid[0]), [1, 3, 6]);
  assert.strictEqual(await win.textContent("#pad-test-name"), "Rock Candy Gamepad");
  //                                              size  Up+Start  RB+A  LT  RT  LX right   LY up       RX    RY
  await win.evaluate(() => window.sendXid([0, 20, 0x11, 0x12, 0, 128, 0xff, 0x7f, 0xff, 0x7f, 0, 0, 0, 0x80, 0, 0, 0, 0, 0, 0])); await settle(100);
  const pad = await win.evaluate(() => { const g = NetCartInput.Input.gamepads()[0]; return { on: g.buttons.flatMap((b, i) => (b.pressed ? [i] : [])), rt: Math.round(g.buttons[7].value * 255), axes: g.axes.map((a) => Math.round(a * 100)), pressure: g.pressure }; });
  assert.deepStrictEqual(pad, { on: [0, 5, 7, 9, 12], rt: 128, axes: [100, -100, 0, 100], pressure: null });
  await win.screenshot({ path: path.join(OUT, "pad-test-mac360.png") });
  await win.evaluate(() => { window.sentXid.length = 0; }); await win.click("#pad-test-rumble"); await settle(100);
  assert.deepStrictEqual(await win.evaluate(() => window.sentXid[0]), [0, 8, 0, 204, 128, 0, 0, 0]);

  assert.deepStrictEqual(errors, []);
  await app.close();
  console.log("OK: controls menu, test page, original Xbox controller, wired 360 pad on a Mac");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
