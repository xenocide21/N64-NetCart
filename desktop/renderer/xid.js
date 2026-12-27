// Original Xbox controllers, read directly over USB. Their A, B, X, Y, black
// and white buttons send how hard they are pressed, which Windows' own gamepad
// interface has no room for: programs that turn them into Xbox 360 pads lose it.
//
// Windows has no driver for them. They need the generic WinUSB one, which the
// Xb2XInput project's "install drivers.bat" sets up; Xb2XInput itself must not
// be running, because only one program can have the controller. They appear here
// as one more gamepad in the browser's standard layout, with "pressure": the
// buttons whose value is a real pressure.
//
// On a Mac, wired Xbox 360 pads are read here as well: macOS has no driver for
// them, and the browser part reads only Microsoft's own and a few others.
//
// Report layouts: Linux, drivers/input/joystick/xpad.c, xpad_process_packet()
// and xpad360_process_packet().
"use strict";

const XID_CLASS = 0x58, XID_SUBCLASS = 0x42;
const XID_PRESSED = 0x20;            // of 255; a finger resting on the button gives a little
// Microsoft's own, to name the problem when one cannot be opened: [vendor, product]
const XID_KNOWN = [[0x045e, 0x0202], [0x045e, 0x0285], [0x045e, 0x0287], [0x045e, 0x0288], [0x045e, 0x0289]];

const MAC = /^Mac/.test(navigator.platform);
// Xbox 360 pads that Chromium reads on a Mac (device/gamepad/xbox_data_fetcher_mac.cc)
const CHROMIUM_360 = [[0x045e, 0x028e], [0x0502, 0x1304], [0x0502, 0x1305], [0x1949, 0x041a], [0x1038, 0x1430], [0x1038, 0x1431]];
const has = (list, d) => list.some(([v, p]) => d.vendorId === v && d.productId === p);

// 20 bytes -> the browser's standard layout; null if it is something else
function parseXid(d) {
  if (d.byteLength < 20 || d.getUint8(0) !== 0 || d.getUint8(1) !== 20) return null;
  const analog = (o) => { const v = d.getUint8(o); return { value: v / 255, pressed: v >= XID_PRESSED }; };
  const bits = d.getUint8(2), digital = (b) => { const on = !!(bits >> b & 1); return { value: on ? 1 : 0, pressed: on }; };
  const axis = (o) => Math.max(-1, d.getInt16(o, true) / 32767);
  return {
    // A B X Y, white and black as the shoulder buttons, triggers, Back, Start, stick presses, D-pad
    buttons: [analog(4), analog(5), analog(6), analog(7), analog(9), analog(8), analog(10), analog(11),
              digital(5), digital(4), digital(6), digital(7), digital(0), digital(1), digital(2), digital(3)],
    axes: [axis(12), -axis(14), axis(16), -axis(18)],
  };
}

// The same for a wired Xbox 360 pad. Its triggers are analog, its buttons are not.
function parse360(d) {
  if (d.byteLength < 14 || d.getUint8(0) !== 0 || d.getUint8(1) !== 20) return null;
  const bits = d.getUint16(2, true), digital = (b) => { const on = !!(bits >> b & 1); return { value: on ? 1 : 0, pressed: on }; };
  const trigger = (o) => { const v = d.getUint8(o); return { value: v / 255, pressed: v >= 30 }; };
  const axis = (o) => Math.max(-1, d.getInt16(o, true) / 32767);
  return {
    // A B X Y, LB, RB, triggers, Back, Start, stick presses, D-pad, Guide
    buttons: [digital(12), digital(13), digital(14), digital(15), digital(8), digital(9), trigger(4), trigger(5),
              digital(5), digital(4), digital(6), digital(7), digital(0), digital(1), digital(2), digital(3), digital(10)],
    axes: [axis(6), -axis(8), axis(10), -axis(12)],
  };
}

// What tells them apart: the USB interface, the reports in and the rumble out
const ORIGINAL = { is: (a) => a.interfaceClass === XID_CLASS && a.interfaceSubclass === XID_SUBCLASS,
  name: "Original Xbox controller", parse: parseXid, pressure: [0, 1, 2, 3, 4, 5], buttons: 16,
  rumble: (large, small) => [0, 6, 0, large, 0, small] };
const WIRED_360 = { is: (a) => a.interfaceClass === 0xff && a.interfaceSubclass === 0x5d && a.interfaceProtocol === 1,
  name: "Xbox 360 controller", parse: parse360, pressure: null, buttons: 17,
  rumble: (large, small) => [0, 8, 0, large, small, 0, 0, 0], hello: [1, 3, 6] };      // the first light on, no more blinking

class XidPad {
  constructor(device, index, kind = ORIGINAL) {
    this.kind = kind;
    this.device = device; this.index = index; this.connected = false; this.mapping = "standard";
    const hex = (n) => n.toString(16).padStart(4, "0");
    this.id = `${device.productName || kind.name} (STANDARD GAMEPAD Vendor: ${hex(device.vendorId)} Product: ${hex(device.productId)})`;
    this.pressure = kind.pressure;
    this.buttons = Array.from({ length: kind.buttons }, () => ({ value: 0, pressed: false })); this.axes = [0, 0, 0, 0];
    this.timer = 0;
    this.vibrationActuator = { effects: ["dual-rumble"],
      playEffect: async (type, o) => {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.motors(0, 0), o.duration || 0);
        await this.motors(o.strongMagnitude || 0, o.weakMagnitude || 0);
      },
      reset: async () => { clearTimeout(this.timer); await this.motors(0, 0); } };
  }
  async open() {
    const d = this.device;
    await d.open();
    if (!d.configuration) await d.selectConfiguration(1);
    const face = d.configuration.interfaces.find((i) => i.alternates.some(this.kind.is));
    if (!face) throw new Error("no controller interface");
    await d.claimInterface(face.interfaceNumber);
    const ends = face.alternate.endpoints;
    this.in = ends.find((e) => e.direction === "in"); this.out = ends.find((e) => e.direction === "out");
    this.connected = true;
    if (this.kind.hello && this.out) d.transferOut(this.out.endpointNumber, new Uint8Array(this.kind.hello)).catch(() => {});
    this.listen();
  }
  async listen() {
    try {
      while (this.connected) {
        const r = await this.device.transferIn(this.in.endpointNumber, Math.max(32, this.in.packetSize));
        if (r.status === "stall") { await this.device.clearHalt("in", this.in.endpointNumber); continue; }
        const state = r.data && this.kind.parse(r.data);
        if (state) Object.assign(this, state);
      }
    } catch (e) { this.connected = false; }       // unplugged
  }
  async motors(large, small) {
    if (!this.connected || !this.out) return;
    const v = (x) => Math.max(0, Math.min(255, Math.round(x * 255)));
    try { await this.device.transferOut(this.out.endpointNumber, new Uint8Array(this.kind.rumble(v(large), v(small)))); } catch (e) {}
  }
}

class XidPads {
  constructor(usb) {
    this.usb = usb; this.pads = []; this.blocked = null; this.tried = new Set();
    if (!usb) return;
    usb.addEventListener("connect", () => setTimeout(() => this.look(), 300));
    usb.addEventListener("disconnect", ({ device }) => {
      this.tried.delete(device);
      this.pads = this.pads.filter((p) => { if (p.device === device) p.connected = false; return p.device !== device; });
      this.blocked = null; this.look();
    });
    this.look();
  }
  // null: not one of ours
  static kindOf(device) {
    const some = (kind) => device.configurations.some((c) => c.interfaces.some((i) => i.alternates.some(kind.is)));
    if (has(XID_KNOWN, device) || some(ORIGINAL)) return ORIGINAL;
    return MAC && !has(CHROMIUM_360, device) && some(WIRED_360) ? WIRED_360 : null;
  }

  // Opens what is new. With retry, also what could not be opened before.
  async look(retry) {
    if (!this.usb) return;
    if (retry) { this.tried.clear(); this.blocked = null; }
    let devices = [];
    try { devices = await this.usb.getDevices(); } catch (e) { return; }
    for (const device of devices) {
      if (this.tried.has(device) || this.pads.some((p) => p.device === device && p.connected)) continue;
      const kind = XidPads.kindOf(device);
      if (!kind) continue;
      this.tried.add(device);
      let index = 100;                              // out of the browser's own range
      while (this.pads.some((p) => p.index === index)) index++;
      const pad = new XidPad(device, index, kind);
      try { await pad.open(); this.pads = [...this.pads.filter((p) => p.device !== device), pad]; }
      catch (e) { this.blocked = e.message || String(e); console.log(`${kind.name}: ${this.blocked}`); try { await device.close(); } catch (e2) {} }
    }
  }
  list() { return this.pads.filter((p) => p.connected); }
}

window.NetCartXid = { XidPads, parseXid };
