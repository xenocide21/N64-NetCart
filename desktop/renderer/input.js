// Keyboard and gamepads -> one N64 controller.
// The core runs with "independent C buttons", so each N64 button has its own
// RetroPad bit (see the core's emulate_game_controller_via_libretro.c).
//
// What does what can be changed in the Controls menu (controls.js). settings.json
// holds only what differs from the defaults below:
//   "keys": { "<KeyboardEvent.code>": "<action>" }, "" takes a default key away
//   "pads": { "<gamepad id>": { "<source>": "<action>" } }, the same for each gamepad
// A gamepad's sources: "b3" is a button, "a1-" and "a1+" are the two ends of an
// axis, "h9:2" is a direction (0 up, 2 right, 4 down, 6 left) of a D-pad that
// arrives as an axis.
"use strict";

const N64 = { A: 0, B: 1, L: 2, START: 3, D_UP: 4, D_DOWN: 5, D_LEFT: 6, D_RIGHT: 7,
              C_DOWN: 8, C_UP: 9, C_LEFT: 10, C_RIGHT: 11, Z: 12, R: 13 };

const DEFAULT_KEYS = {
  ArrowUp: "D_UP", ArrowDown: "D_DOWN", ArrowLeft: "D_LEFT", ArrowRight: "D_RIGHT",
  KeyI: "C_UP", KeyK: "C_DOWN", KeyJ: "C_LEFT", KeyL: "C_RIGHT",
  KeyU: "A", KeyO: "B", Space: "Z", KeyE: "R", KeyQ: "L", Enter: "START",
  KeyW: "STICK_UP", KeyS: "STICK_DOWN", KeyA: "STICK_LEFT", KeyD: "STICK_RIGHT",
  ShiftLeft: "STICK_HALF", F8: "CLIP", F9: "RECORD",
};

// for the browser's standard gamepad layout
const DEFAULT_PAD = {
  b0: "A", b2: "B", b6: "Z", b5: "R", b7: "R", b4: "L", b9: "START", b8: "MENU",
  b12: "D_UP", b13: "D_DOWN", b14: "D_LEFT", b15: "D_RIGHT",
  b3: "C_UP", b1: "C_DOWN", "a3-": "C_UP", "a3+": "C_DOWN", "a2-": "C_LEFT", "a2+": "C_RIGHT",
  "a1-": "STICK_UP", "a1+": "STICK_DOWN", "a0-": "STICK_LEFT", "a0+": "STICK_RIGHT",
  b11: "CLIP",
};
// For any other layout the numbers are a guess. The third and fourth axis are
// left out: on many pads they are triggers, which rest at one end and would
// hold a C button down. So is the clip button.
const DEFAULT_OTHER = {
  ...Object.fromEntries(Object.entries(DEFAULT_PAD).filter(([source]) => !/^(a[23]|b11$)/.test(source))),
  "h9:0": "D_UP", "h9:2": "D_RIGHT", "h9:4": "D_DOWN", "h9:6": "D_LEFT",
};
const DEADZONE = 0.15;
const PRESSED = 0.5;                       // how far an axis has to go to count as a button
const HOLD = 800;                          // ms: holding the clip button this long records
const FIXED_KEYS = ["Escape", "F11"];      // the pause menu and fullscreen

const merge = (defaults, changes) => Object.fromEntries(Object.entries({ ...defaults, ...(changes || {}) }).filter(([, action]) => action));
// what differs from the defaults: the part worth storing
function changesFrom(defaults, map) {
  const out = {};
  for (const k of Object.keys(map)) if (map[k] !== defaults[k]) out[k] = map[k];
  for (const k of Object.keys(defaults)) if (!map[k]) out[k] = "";
  return out;
}

// how far a source is pressed, 0 to 1
function strength(gp, source) {
  const m = /^(?:b(\d+)|a(\d+)([+-])|h(\d+):(\d))$/.exec(source);
  if (!m) return 0;
  if (m[1]) { const b = gp.buttons[m[1]]; return b ? Math.max(b.value, b.pressed ? 1 : 0) : 0; }
  if (m[2]) return Math.max(0, Math.min(1, (m[3] === "+" ? 1 : -1) * (gp.axes[m[2]] || 0)));
  const at = hatStep(gp.axes[m[4]]);
  return at >= 0 && [0, 1, 7].includes((at - m[5] + 8) % 8) ? 1 : 0;
}
// Such a D-pad gives -1 for up, then steps of 2/7 clockwise, and more than 1 at rest.
function hatStep(v) { return v === undefined || v > 1.05 || v < -1.05 ? -1 : Math.round((v + 1) * 3.5); }

class Input {
  constructor(keys, pads) {
    this.keys = merge(DEFAULT_KEYS, keys);
    this.pads = { ...(pads || {}) };
    this.padMaps = new Map();
    this.down = new Set();
    this.enabled = true;
    this.onMenu = null;
    this.onCapture = null;                 // ("clip" or "record")
    this.clipSince = 0; this.recordWasDown = false;
    this.menuWasDown = false;
    Input.heldBack = new Map();          // gamepad index -> its buttons that do not count yet
    addEventListener("keydown", (e) => {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (this.enabled && this.keys[e.code] || FIXED_KEYS.includes(e.code)) e.preventDefault();
      if (!e.repeat && e.code === "Escape" && this.onMenu) this.onMenu();
      const what = { CLIP: "clip", RECORD: "record" }[this.keys[e.code]];
      if (what && !e.repeat && this.enabled && this.onCapture) this.onCapture(what);
      this.down.add(e.code);
    });
    addEventListener("keyup", (e) => this.down.delete(e.code));
    addEventListener("blur", () => this.down.clear());
  }

  // The button that closed a menu or started the game is still down: it does not
  // count in the game until it was let go.
  holdBack() {
    for (const gp of Input.gamepads()) Input.heldBack.set(gp.index, new Set(gp.buttons.flatMap((b, i) => (b.pressed ? [i] : []))));
  }
  static isHeldBack(gp, i) {
    const held = Input.heldBack && Input.heldBack.get(gp.index);
    if (!held || !held.has(+i)) return false;
    if (gp.buttons[i] && gp.buttons[i].pressed) return true;
    held.delete(+i); return false;
  }

  // the browser's gamepads, and the ones xid.js reads by itself
  static gamepads() {
    const own = Input.extra ? Input.extra.list() : [];
    return [...(navigator.getGamepads ? navigator.getGamepads() : []), ...own].filter((gp) => gp && gp.connected);
  }

  padDefaults(id) {
    const gp = Input.gamepads().find((p) => p.id === id);
    return !gp || gp.mapping === "standard" ? DEFAULT_PAD : DEFAULT_OTHER;
  }
  padMap(id) {
    if (!this.padMaps.has(id)) this.padMaps.set(id, merge(this.padDefaults(id), this.pads[id]));
    return this.padMaps.get(id);
  }
  // both return what belongs in settings.json
  setKeys(map) { this.keys = merge({}, map); return changesFrom(DEFAULT_KEYS, map); }
  setPad(id, map) {
    this.padMaps.set(id, merge({}, map));
    const changes = changesFrom(this.padDefaults(id), map);
    if (Object.keys(changes).length) this.pads[id] = changes; else delete this.pads[id];
    return this.pads;
  }

  // -> { mask, ax, ay } for the core (ax/ay in -32767..32767, y down)
  read() {
    this.capture();
    if (!this.enabled) { this.menuWasDown = this.menuDown(); return { mask: 0, ax: 0, ay: 0 }; }
    let mask = 0, kx = 0, ky = 0, half = false;
    for (const code of this.down) {
      const b = this.keys[code];
      if (b === "STICK_UP") ky -= 1; else if (b === "STICK_DOWN") ky += 1;
      else if (b === "STICK_LEFT") kx -= 1; else if (b === "STICK_RIGHT") kx += 1;
      else if (b === "STICK_HALF") half = true;
      else if (N64[b] !== undefined) mask |= 1 << N64[b];
    }
    let ax = kx * (half ? 0.5 : 1), ay = ky * (half ? 0.5 : 1);
    if (kx && ky) { ax *= Math.SQRT1_2; ay *= Math.SQRT1_2; }

    for (const gp of Input.gamepads()) {
      const stick = { STICK_UP: 0, STICK_DOWN: 0, STICK_LEFT: 0, STICK_RIGHT: 0 };
      for (const [source, action] of Object.entries(this.padMap(gp.id))) {
        const v = strength(gp, source);
        if (source[0] === "b" && Input.isHeldBack(gp, source.slice(1))) continue;
        if (action in stick) stick[action] = Math.max(stick[action], v);
        else if (N64[action] !== undefined && this.isOn(gp, source, v)) mask |= 1 << N64[action];
      }
      const x = stick.STICK_RIGHT - stick.STICK_LEFT, y = stick.STICK_DOWN - stick.STICK_UP, r = Math.hypot(x, y);
      if (r > DEADZONE) {
        const k = Math.min(1, (r - DEADZONE) / (1 - DEADZONE)) / r;
        ax = x * k; ay = y * k;
      }
    }
    const menu = this.menuDown();
    if (menu && !this.menuWasDown && this.onMenu) this.onMenu();
    this.menuWasDown = menu;
    const clamp = (v) => Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
    return { mask, ax: clamp(ax), ay: clamp(ay) };
  }

  padHas(action) { return Input.gamepads().some((gp) => Object.entries(this.padMap(gp.id)).some(([s, a]) => a === action && this.isOn(gp, s) && !(s[0] === "b" && Input.isHeldBack(gp, s.slice(1))))); }
  menuDown() { return this.padHas("MENU"); }
  // A gamepad's clip button: a tap saves a clip, holding it starts or stops a
  // recording. (Keys act at once, in the constructor.)
  capture() {
    const clip = this.padHas("CLIP"), record = this.padHas("RECORD"), now = performance.now();
    const tell = (what) => { if (this.enabled && this.onCapture) this.onCapture(what); };
    if (record && !this.recordWasDown) tell("record");
    this.recordWasDown = record;
    if (!this.enabled) this.clipSince = clip ? Infinity : 0;       // held since a menu: it does not count
    else if (clip && !this.clipSince) this.clipSince = now;
    else if (clip && now - this.clipSince >= HOLD) { this.clipSince = Infinity; tell("record"); }
    else if (!clip) { if (this.clipSince && this.clipSince !== Infinity) tell("clip"); this.clipSince = 0; }
  }

  // a button counts as pressed when the browser says so, an axis from halfway
  isOn(gp, source, v = strength(gp, source)) {
    return source[0] === "b" ? !!(gp.buttons[source.slice(1)] || {}).pressed : v > PRESSED;
  }
}

// Which controllers these are. The main process knows the list, and can ask
// Windows (opx/controllers.js); that takes a moment, once for each gamepad.
class PadModels {
  constructor(ask, onNew) {
    this.ask = ask; this.onNew = onNew;
    this.found = new Map();              // gamepad index -> { id, since, info }
    this.queue = Promise.resolve();
    addEventListener("gamepaddisconnected", (e) => this.found.delete(e.gamepad.index));
  }
  // null while it is not known yet
  get(gp) {
    let f = this.found.get(gp.index);
    if (!f || f.id !== gp.id) {
      f = { id: gp.id, since: performance.now(), info: null };
      this.found.set(gp.index, f);
      // one after the other: what the first one is helps to name the second
      this.queue = this.queue.then(async () => {
        const hex = (n) => n.toString(16).padStart(4, "0");
        const taken = [...this.found.values()].filter((o) => o.info && o.info.vendor).map((o) => `${hex(o.info.vendor)}:${hex(o.info.product)}`);
        f.info = await this.ask(f.id, taken);
        this.onNew();
      }).catch((e) => console.warn("gamepad not identified", e));
    }
    return f.info;
  }
  // a game should not see a controller change its name: hold it back until then
  waiting(gp) { return !this.get(gp) && performance.now() - this.found.get(gp.index).since < 3000; }
  forget() { this.found.clear(); }
}

// Every gamepad in full, for the virtual OPX (opx/host.js). atRest: still
// there, but with nothing pressed (the menu is open).
function readPads(atRest) {
  const out = [];
  for (const gp of Input.gamepads()) {
    if (Input.models && Input.models.waiting(gp)) continue;
    const motor = gp.vibrationActuator, effects = (motor && motor.effects) || [];
    out.push({ index: gp.index, id: gp.id, standard: gp.mapping === "standard",
               buttons: gp.buttons.map((b, i) => (atRest || Input.isHeldBack(gp, i) ? { v: 0, p: false } : { v: b.value, p: b.pressed })), axes: gp.axes.map((a) => (atRest ? 0 : a)),
               pressure: gp.pressure || null, known: (Input.models && Input.models.get(gp)) || null, motors: !!motor, triggerMotors: effects.includes("trigger-rumble") });
  }
  return out;
}

// Rumble that OPX passes on. A game sends its wishes up to 60 times a second;
// the pad gets one when it changes, and again before the last one runs out.
class Rumble {
  constructor() { this.last = new Map(); }
  play({ index, large, small, left, right }) {
    const gp = Input.gamepads().find((p) => p.index === index), motor = gp && gp.vibrationActuator;
    if (!motor) { this.last.delete(index); return; }
    const key = [large, small, left, right].map((x) => Math.round(x * 100)).join(), was = this.last.get(index), now = performance.now();
    if (was && was.key === key && (key === "0,0,0,0" || now - was.at < 200)) return;
    this.last.set(index, { key, at: now });
    if (key === "0,0,0,0") { motor.reset().catch(() => {}); return; }
    const triggers = (motor.effects || []).includes("trigger-rumble") && (left || right);
    motor.playEffect(triggers ? "trigger-rumble" : "dual-rumble",
      { duration: 500, strongMagnitude: large, weakMagnitude: small, ...(triggers ? { leftTrigger: left, rightTrigger: right } : {}) }).catch(() => {});
  }
  stop() { for (const index of [...this.last.keys()]) this.play({ index, large: 0, small: 0, left: 0, right: 0 }); }
}

window.NetCartInput = { Input, DEFAULT_KEYS, FIXED_KEYS, PRESSED, strength, hatStep, readPads, Rumble, PadModels };
