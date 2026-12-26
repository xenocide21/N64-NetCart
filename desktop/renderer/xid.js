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
// Report layout: Linux, drivers/input/joystick/xpad.c, xpad_process_packet().
"use strict";

const XID_CLASS = 0x58, XID_SUBCLASS = 0x42;
const XID_PRESSED = 0x20;            // of 255; a finger resting on the button gives a little
// Microsoft's own, to name the problem when one cannot be opened: [vendor, product]
const XID_KNOWN = [[0x045e, 0x0202], [0x045e, 0x0285], [0x045e, 0x0287], [0x045e, 0x0288], [0x045e, 0x0289]];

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

class XidPad {
  constructor(device, index) {
    this.device = device; this.index = index; this.connected = false; this.mapping = "standard";
    const hex = (n) => n.toString(16).padStart(4, "0");
    this.id = `${device.productName || "Original Xbox controller"} (STANDARD GAMEPAD Vendor: ${hex(device.vendorId)} Product: ${hex(device.productId)})`;
    this.pressure = [0, 1, 2, 3, 4, 5];
    this.buttons = Array.from({ length: 16 }, () => ({ value: 0, pressed: false })); this.axes = [0, 0, 0, 0];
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
    const face = d.configuration.interfaces.find((i) => XidPads.isXid(i));
    if (!face) throw new Error("no controller interface");
    await d.claimInterface(face.interfaceNumber);
    const ends = face.alternate.endpoints;
    this.in = ends.find((e) => e.direction === "in"); this.out = ends.find((e) => e.direction === "out");
    this.connected = true;
    this.listen();
  }
  async listen() {
    try {
      while (this.connected) {
        const r = await this.device.transferIn(this.in.endpointNumber, Math.max(32, this.in.packetSize));
        if (r.status === "stall") { await this.device.clearHalt("in", this.in.endpointNumber); continue; }
        const state = r.data && parseXid(r.data);
        if (state) Object.assign(this, state);
      }
    } catch (e) { this.connected = false; }       // unplugged
  }
  async motors(large, small) {
    if (!this.connected || !this.out) return;
    const v = (x) => Math.max(0, Math.min(255, Math.round(x * 255)));
    try { await this.device.transferOut(this.out.endpointNumber, new Uint8Array([0, 6, 0, v(large), 0, v(small)])); } catch (e) {}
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
  static isXid(i) { return i.alternates.some((a) => a.interfaceClass === XID_CLASS && a.interfaceSubclass === XID_SUBCLASS); }

  // Opens what is new. With retry, also what could not be opened before.
  async look(retry) {
    if (!this.usb) return;
    if (retry) { this.tried.clear(); this.blocked = null; }
    let devices = [];
    try { devices = await this.usb.getDevices(); } catch (e) { return; }
    for (const device of devices) {
      if (this.tried.has(device) || this.pads.some((p) => p.device === device && p.connected)) continue;
      const known = XID_KNOWN.some(([v, p]) => device.vendorId === v && device.productId === p);
      if (!known && !device.configurations.some((c) => c.interfaces.some((i) => XidPads.isXid(i)))) continue;
      this.tried.add(device);
      let index = 100;                              // out of the browser's own range
      while (this.pads.some((p) => p.index === index)) index++;
      const pad = new XidPad(device, index);
      try { await pad.open(); this.pads = [...this.pads.filter((p) => p.device !== device), pad]; }
      catch (e) { this.blocked = e.message || String(e); console.log(`original Xbox controller: ${this.blocked}`); try { await device.close(); } catch (e2) {} }
    }
  }
  list() { return this.pads.filter((p) => p.connected); }
}

window.NetCartXid = { XidPads, parseXid };
