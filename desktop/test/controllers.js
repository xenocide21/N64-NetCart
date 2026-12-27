// Recognizing controllers: names from the browser's id, and from Windows'
// device list for the Xbox-style ones.
//   node test/controllers.js
// On Windows it also reads the real device list of the PC.
"use strict";
const assert = require("assert");
const { identify, lookup, xboxPads } = require("../opx/controllers");
const { models } = require("../opx/models.json");
const XINPUT = "Xbox 360 Controller (XInput STANDARD GAMEPAD)";
const M = Object.fromEntries(Object.entries(models).map(([k, m]) => [k, m.number]));

// instance IDs as Windows writes them; the words around them are another language on other PCs
const list = (...ids) => ids.map((id) => `Instanz-ID:                ${id}\r\nGerätebeschreibung:        Gerät\r\nStatus:                    Gestartet\r\n`).join("\r\n");
const OTHERS = ["HID\\VID_046D&PID_C52B&MI_00\\8&1A2B3C&0&0000", "USB\\ROOT_HUB30\\4&2A&0&0", "USB\\VID_8087&PID_0029\\5&1&0&10", "PCI\\VEN_1022&DEV_1639&SUBSYS_1\\4&1"];
const ROCK_CANDY = ["USB\\VID_0E6F&PID_011F\\0000A1B2", "HID\\VID_0E6F&PID_011F&IG_00\\7&11&0&0000"];
const PAD_360 = ["USB\\VID_045E&PID_028E\\1234", "HID\\VID_045E&PID_028E&IG_00\\7&22&0&0000"];
const SERIES = ["USB\\VID_045E&PID_0B12\\3039373130", "HID\\VID_045E&PID_02FF&IG_00\\8&33&0&0000"];
const PDP_ONE = ["USB\\VID_0E6F&PID_02A4\\0000", "HID\\VID_045E&PID_02FF&IG_00\\8&44&0&0000"];
const ONE_S_BT = ["BTHENUM\\DEV_0C35260000\\8&1", "HID\\{00001124-0000-1000-8000-00805F9B34FB}_VID&0002045E_PID&02FD&IG_00\\9&55&0&0000"];
const SERIES_BLE = ["HID\\{00001812-0000-1000-8000-00805F9B34FB}_DEV_VID&02045E_PID&0B13_REV&0509_0C3526&IG_00\\9&66&0&0000"];

(async () => {
  const say = (id) => { const { name, model, family, triggers } = identify(id); return [name, model, family, triggers]; };
  assert.deepStrictEqual(say("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)"), ["PlayStation 4 DualShock 4", M.PS4, 2, true]);
  assert.deepStrictEqual(say("DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)"), ["PlayStation 5 DualSense", M.PS5, 2, true]);
  assert.deepStrictEqual(say("Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)"), ["Switch Pro Controller", M.SWITCH_PRO, 3, false]);
  assert.deepStrictEqual(say("Microsoft X-Box 360 pad (STANDARD GAMEPAD Vendor: 0e6f Product: 011f)"), ["PDP Xbox 360 Rock Candy", M.XBOX_360, 1, true]);
  assert.deepStrictEqual(say("Original Xbox controller (STANDARD GAMEPAD Vendor: 045e Product: 0289)"), ["Xbox controller (original)", M.XBOX, 1, true]);
  assert.deepStrictEqual(say("My Pad (STANDARD GAMEPAD Vendor: 1234 Product: 5678)"), ["My Pad", 0, 0, true]);
  assert.deepStrictEqual(say(XINPUT), ["Xbox controller", 0, 1, true]);

  const panel = {};
  const ask = async (taken, ...ids) => { const d = await lookup(XINPUT, taken, { devices: async () => list(...OTHERS, ...ids), panel: async (p) => panel[p] || "" }); return [d.name, d.model]; };
  assert.deepStrictEqual(await ask([], ...PAD_360), ["Xbox 360 controller", M.XBOX_360]);
  assert.deepStrictEqual(await ask([], ...ROCK_CANDY), ["PDP Xbox 360 Rock Candy", M.XBOX_360]);
  assert.deepStrictEqual(await ask([], ...SERIES), ["Xbox Series X/S controller", M.XBOX_SERIES]);
  assert.deepStrictEqual(await ask([], ...PDP_ONE), ["PDP Xbox One Phantom Black", M.XBOX_ONE]);
  assert.deepStrictEqual(await ask([], ...ONE_S_BT), ["Xbox One S/X controller", M.XBOX_ONE_S]);
  assert.deepStrictEqual(await ask([], ...SERIES_BLE), ["Xbox Series X/S controller", M.XBOX_SERIES]);
  // several at once
  assert.deepStrictEqual(await ask([], ...ROCK_CANDY, ...PAD_360), ["Xbox 360 controller", M.XBOX_360]);
  assert.deepStrictEqual(await ask([], ...ROCK_CANDY, ...SERIES), ["Xbox controller", 0]);
  assert.deepStrictEqual(await ask(["0e6f:011f"], ...ROCK_CANDY, ...SERIES), ["Xbox Series X/S controller", M.XBOX_SERIES]);
  // nothing to go by, or a pad that is in no list
  assert.deepStrictEqual(await ask([]), ["Xbox controller", 0]);
  assert.deepStrictEqual(await ask([], "HID\\VID_045E&PID_02FF&IG_00\\8&1&0&0000", "USB\\VID_9999&PID_0001\\1"), ["Xbox controller", 0]);
  assert.deepStrictEqual(await ask([], "HID\\VID_9999&PID_0002&IG_00\\8&1&0&0000"), ["Xbox 360 controller", M.XBOX_360]);

  // two Rock Candys as a real PC lists them: different numbers, one name in Windows' panel
  const TWO = ["USB\\VID_24C6&PID_FAFE&IG_04\\8&BE268A6&1&04", "HID\\VID_0E6F&PID_011F&IG_00\\A&124B6852&0&0000", "USB\\VID_24C6&PID_FAFE\\06CDD638",
    "USB\\VID_0E6F&PID_011F&IG_00\\9&EF6384C&0&00", "USB\\VID_0E6F&PID_011F\\0DFC1847", "HID\\VID_24C6&PID_FAFE&IG_04\\9&1505203D&0&0000"];
  assert.deepStrictEqual(xboxPads(list(...TWO)).sort(), ["0e6f:011f", "24c6:fafe"]);
  panel["0e6f:011f"] = panel["24c6:fafe"] = "Controller (Rock Candy Gamepad for Xbox 360)";
  assert.deepStrictEqual(await ask([], ...TWO), ["Rock Candy Gamepad", M.XBOX_360]);
  assert.deepStrictEqual(await ask(["0e6f:011f"], ...TWO), ["Rock Candy Gamepad", M.XBOX_360]);
  panel["045e:028e"] = "Controller (XBOX 360 For Windows)"; panel["9999:0002"] = "Controller (Some New Pad)";
  assert.deepStrictEqual(await ask([], ...PAD_360), ["Xbox 360 controller", M.XBOX_360]);
  assert.deepStrictEqual(await ask([], "HID\\VID_9999&PID_0002&IG_00\\8&1&0&0000"), ["Some New Pad", M.XBOX_360]);
  assert.deepStrictEqual(await ask([], ...PAD_360, ...ROCK_CANDY), ["Xbox 360 controller", M.XBOX_360]);

  if (process.platform === "win32") {
    const out = require("child_process").execFileSync("pnputil.exe", ["/enum-devices", "/connected"], { maxBuffer: 16 << 20 }).toString();
    const ids = out.match(/\b[A-Z0-9]+\\[^\s\\]+\\\S+/gi) || [];
    console.log(`Windows lists ${ids.length} devices, Xbox-style gamepads: ${xboxPads(out).join(" ") || "none"}`);
    assert(ids.length > 10, "the device list could not be read");
    for (const id of ids.slice(0, 5)) console.log("  " + id);
  }
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
