// Which controller is it? Finds a gamepad's model in controllers.json, by its
// USB vendor and product number. The list and what it means come from the
// Orion-Peripheral-Expansion project (controllers/, docs/controllers.md):
// change it there first.
//
// On Windows the browser part calls every Xbox-style gamepad "Xbox 360
// Controller" and gives no numbers. For those this asks Windows which devices
// are connected.
"use strict";
const { execFile } = require("child_process");
const { families, models } = require("./models.json");
const listed = require("./controllers.json");

const hex = (n) => n.toString(16).padStart(4, "0");
const SHARED = "045e:02ff";                  // Windows' own number for any Xbox One or Series pad

// "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)"
function parseId(id) {
  const number = (word) => { const m = new RegExp(`${word}: ([0-9a-f]{4})`, "i").exec(id); return m ? parseInt(m[1], 16) : 0; };
  return { name: id.replace(/\s*\((?:[^()]*(?:STANDARD GAMEPAD|Vendor:)[^()]*)\)\s*$/i, "").replace(/[^\x20-\x7e]/g, "").trim() || "Gamepad",
           vendor: number("Vendor"), product: number("Product"), xinput: /\(XInput /i.test(id) };
}

// -> { name, kind, vendor, product, model, family, triggers }: model and family
// are OPX's numbers, 0 if unknown; kind: the model in words; triggers: false
// when they are only on or off
function describe(vendor, product, name) {
  const [key, own] = listed[`${hex(vendor)}:${hex(product)}`] || [];
  if (!key) return { name, kind: "", vendor, product, model: 0, family: 0, triggers: vendor !== 0x057e };      // Nintendo's are on or off
  const m = models[key];
  return { name: own || m.name, kind: m.name, vendor, product, model: m.number, family: families[m.family], triggers: !!m.triggers };
}
const someXbox = () => ({ name: "Xbox controller", kind: "", vendor: 0, product: 0, model: 0, family: families.XBOX, triggers: true });

// Text of `pnputil /enum-devices /connected` -> the Xbox-style gamepads in it,
// as "vendor:product". Only the instance IDs are read; the rest is in the
// language of the PC. Windows marks these gamepads with IG_ in the ID.
function xboxPads(text) {
  const ids = [...new Set(text.toUpperCase().match(/\b(?:HID|USB|BTHENUM|BTHLEDEVICE)\\[^\s\\]+\\\S+/g) || [])];
  const numbers = (id) => { const m = /VID_([0-9A-F]{4})&PID_([0-9A-F]{4})/.exec(id) || /VID&[0-9A-F]*?([0-9A-F]{4})_PID&([0-9A-F]{4})/.exec(id); return m && `${m[1]}:${m[2]}`.toLowerCase(); };
  const pads = ids.filter((id) => /[&_]IG_[0-9A-F]{2}/.test(id)).map(numbers).filter(Boolean);
  const direct = pads.filter((p) => p !== SHARED), hidden = pads.length - direct.length;
  if (!hidden) return direct;
  // behind the shared number: the USB devices that are Xbox One or later pads
  const behind = ids.filter((id) => id.startsWith("USB\\") && !/&MI_/.test(id)).map(numbers)
    .filter((p) => p && listed[p] && /^XBOX_(ONE|SERIES|ELITE|ADAPTIVE)/.test(listed[p][0]) && !direct.includes(p));
  return [...direct, ...(behind.length ? behind : new Array(hidden).fill(SHARED))];
}

// pads: from xboxPads(); taken: those that belong to gamepads already named
function pickXbox(pads, taken = []) {
  const left = [...pads];
  for (const t of taken) { const i = left.indexOf(t); if (i >= 0) left.splice(i, 1); }
  const kinds = [...new Set(left)];
  if (!kinds.length || kinds.includes(SHARED)) return someXbox();
  const all = kinds.map((k) => describe(parseInt(k.slice(0, 4), 16), parseInt(k.slice(5), 16), "Xbox 360 controller"));
  // not in the list, but Windows' Xbox 360 driver runs it
  for (const d of all) if (!d.model) Object.assign(d, { kind: models.XBOX_360.name, model: models.XBOX_360.number, family: families.XBOX, triggers: true });
  if (all.length === 1) return all[0];
  if (all.every((d) => d.model === all[0].model)) {
    return { ...all[0], name: all[0].kind, vendor: 0, product: 0 };
  }
  return someXbox();
}

const connected = () => new Promise((done) => {
  if (process.platform !== "win32") { done(""); return; }
  execFile("pnputil.exe", ["/enum-devices", "/connected"], { windowsHide: true, timeout: 5000, maxBuffer: 16 << 20 }, (e, out) => done(e ? "" : String(out)));
});

// What can be told from the browser's id alone
function identify(id) {
  const p = parseId(id);
  return p.xinput && !p.vendor ? someXbox() : describe(p.vendor, p.product, p.name);
}
// The same, asking Windows where that is needed. taken: "vendor:product" of the
// Xbox-style gamepads that already have a name
async function lookup(id, taken = [], devices = connected) {
  const p = parseId(id);
  return p.xinput && !p.vendor ? pickXbox(xboxPads(await devices()), taken) : identify(id);
}

module.exports = { identify, lookup, xboxPads, pickXbox };
