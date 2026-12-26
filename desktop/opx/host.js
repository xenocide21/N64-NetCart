// The PC's side of the virtual OPX: takes the gamepads the window sees, puts
// them into OPX's slots in the core and hands the game's rumble back. What the
// N64 sees of it is in native/opx_dev.c; the protocol is in the
// Orion-Peripheral-Expansion project (docs/protocol/opx-protocol.md).
//
// Only what the window really knows goes in. The Gamepad API gives no pressure
// for face buttons, so its pads get no pressure mask. Original Xbox controllers,
// which renderer/xid.js reads by itself, do. In the simulation every pad has
// one, and the device's name says so.
"use strict";

const SLOTS = 8;
const TYPE = { GAMEPAD: 1, OTHER: 6 }, LINK_USB = 0, LINK_VIRTUAL = 3;
const AXES = { STICKS: 0xf, TRIGGERS: 0x30 }, FB = { MOTORS: 3, TRIGGERS: 4 };
const PRESSURE_ALL = 0x3ff;
const PRESS_MS = 500;                  // simulation: from touched to fully pressed

// Gamepad API "standard" button -> bit in OPX's record
const STANDARD = [0, 1, 2, 3, 4, 5, 6, 7, 12, 13, 14, 15, 8, 9, 10, 11, 16, 17];
// bit in OPX's record -> pressure index
const PRESSURE = { 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 8: 6, 9: 7, 10: 8, 11: 9 };
// D-pad up, down, left, right -> direction, clockwise from up; 8 is none
const HAT = { 1: 0, 9: 1, 8: 2, 10: 3, 2: 4, 6: 5, 4: 6, 5: 7 };

const s16 = (v) => Math.max(-32767, Math.min(32767, Math.round((v || 0) * 32767)));
const u16 = (v) => Math.max(0, Math.min(65535, Math.round((v || 0) * 65535)));

// "Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)"
function identify(id) {
  const hex = (word) => { const m = new RegExp(`${word}: ([0-9a-f]{4})`, "i").exec(id); return m ? parseInt(m[1], 16) : 0; };
  return { name: id.replace(/\s*\((?:[^()]*(?:STANDARD GAMEPAD|Vendor:)[^()]*)\)\s*$/i, "").replace(/[^\x20-\x7e]/g, "").trim() || "Gamepad",
           vendor: hex("Vendor"), product: hex("Product") };
}

class OpxHost {
  // Module: a core that has the _opx_* calls. simulate: give standard pads
  // pressure that grows while a button is held.
  constructor({ Module, simulate = false, log = () => {} }) {
    this.M = Module; this.simulate = simulate; this.log = log;
    this.at = Module._malloc(128);
    this.slots = new Array(SLOTS).fill(null);   // { key, pad, held, sent }
    Module._opx_plug(1);
  }

  static available(Module) { return !!(Module && Module._opx_plug); }

  view(n) {                                      // the heap can move when a core's memory grows
    const v = new DataView(this.M.HEAPU8.buffer, this.at, n);
    for (let i = 0; i < n; i++) v.setUint8(i, 0);
    return v;
  }

  // pads: [{ index, id, standard, buttons: [{ v, p }], axes: [], motors, triggerMotors,
  //          pressure: the standard buttons whose v is a real pressure, or null }]
  setPads(pads, now) {
    const keys = pads.map((p) => `${p.index} ${p.id}`);
    this.slots.forEach((s, i) => {
      if (s && !keys.includes(s.key)) { this.M._opx_disconnect(i); this.slots[i] = null; this.log(`slot ${i + 1}: empty`); }
    });
    pads.forEach((p, n) => {
      let i = this.slots.findIndex((s) => s && s.key === keys[n]);
      if (i < 0) {
        i = this.slots.indexOf(null);
        if (i < 0) return;
        this.slots[i] = { key: keys[n], index: p.index, held: {}, sent: null };
        this.connect(i, p);
      }
      this.report(i, p, now);
    });
  }

  analogTriggers(p) { return identify(p.id).vendor !== 0x057e; }        // Nintendo's are on or off

  connect(i, p) {
    const v = this.view(128), { name, vendor, product } = identify(p.id);
    const sim = this.simulate && p.standard && !p.pressure;
    const mask = sim ? PRESSURE_ALL : (p.pressure || []).reduce((m, b) => m | 1 << PRESSURE[STANDARD[b]], 0);
    v.setUint8(0, p.standard ? TYPE.GAMEPAD : TYPE.OTHER);
    v.setUint8(1, p.pressure ? LINK_USB : LINK_VIRTUAL);
    v.setUint16(4, vendor, true); v.setUint16(6, product, true);
    let has = 0;
    p.buttons.forEach((b, k) => { const bit = p.standard ? STANDARD[k] : k; if (bit !== undefined && bit < 32) has |= 1 << bit; });
    v.setUint32(8, has >>> 0, true);
    v.setUint16(12, p.standard ? AXES.STICKS | (this.analogTriggers(p) ? AXES.TRIGGERS : 0) : (1 << Math.min(12, p.axes.length)) - 1, true);
    v.setUint16(14, mask, true);
    v.setUint8(16, mask ? 8 : 0);
    v.setUint16(18, (p.motors ? FB.MOTORS : 0) | (p.triggerMotors ? FB.TRIGGERS : 0), true);
    v.setUint8(24, 1);                          // every gamepad is also the N64 controller in port 1
    const text = (sim ? "SIMULATED " : "") + name;
    for (let k = 0; k < Math.min(31, text.length); k++) v.setUint8(64 + k, text.charCodeAt(k));
    this.M._opx_connect(i, this.at);
    this.log(`slot ${i + 1}: ${text}`);
  }

  report(i, p, now) {
    const s = this.slots[i], v = this.view(64);
    let bits = 0;
    p.buttons.forEach((b, k) => { const bit = p.standard ? STANDARD[k] : k; if (b.p && bit !== undefined && bit < 32) bits |= 1 << bit; });
    v.setUint32(4, bits >>> 0, true);
    if (!p.standard) p.axes.slice(0, 12).forEach((a, k) => v.setInt16(8 + 2 * k, s16(a), true));
    else {
      [p.axes[0], -p.axes[1], p.axes[2], -p.axes[3]].forEach((a, k) => v.setInt16(8 + 2 * k, s16(a), true));   // up is positive
      if (this.analogTriggers(p)) [6, 7].forEach((b, k) => v.setUint16(16 + 2 * k, u16(p.buttons[b] && p.buttons[b].v), true));
      const hat = HAT[bits >> 8 & 15];
      v.setUint8(31, hat === undefined ? 8 : hat);
      for (const b of p.pressure || []) v.setUint8(32 + PRESSURE[STANDARD[b]], Math.round(p.buttons[b].v * 255));
      if (this.simulate && !p.pressure) for (const [bit, index] of Object.entries(PRESSURE)) {
        if (!(bits >> bit & 1)) { delete s.held[bit]; continue; }
        if (s.held[bit] === undefined) s.held[bit] = now;
        v.setUint8(32 + index, Math.max(1, Math.min(255, Math.round((now - s.held[bit]) / PRESS_MS * 255))));
      }
    }
    this.M._opx_report(i, this.at);
  }

  // Before every field: what has come in since is now the newest snapshot.
  publish() { this.M._opx_publish(); }

  // After every field: the rumble that changed, as [{ index, large, small,
  // left, right }] from 0 to 1. All 0 means stop.
  feedback() {
    const out = [];
    this.slots.forEach((s, i) => {
      if (!s || !this.M._opx_feedback(i, this.at)) return;
      const v = new DataView(this.M.HEAPU8.buffer, this.at, 64);
      const [large, small, left, right] = [0, 2, 4, 6].map((o) => v.getUint16(o, true) / 65535);
      out.push({ index: s.index, large, small, left, right });
    });
    return out;
  }
}

module.exports = { OpxHost, identify };
