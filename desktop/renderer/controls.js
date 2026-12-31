// The Controls menu: every N64 button with the keys and gamepad buttons that
// press it. Click a box and press the new one; "Set all" asks for each in turn.
// Rows light up while pressed, so the player can try the result right there.
"use strict";
/* global NetCartInput */

const ACTIONS = [
  ["A", "A"], ["B", "B"], ["Z", "Z trigger"], ["R", "R"], ["L", "L"], ["START", "Start"],
  ["STICK_UP", "Stick up"], ["STICK_DOWN", "Stick down"], ["STICK_LEFT", "Stick left"], ["STICK_RIGHT", "Stick right"],
  ["STICK_HALF", "Half tilt (hold)", "key"],
  ["C_UP", "C up"], ["C_DOWN", "C down"], ["C_LEFT", "C left"], ["C_RIGHT", "C right"],
  ["D_UP", "D-pad up"], ["D_DOWN", "D-pad down"], ["D_LEFT", "D-pad left"], ["D_RIGHT", "D-pad right"],
  ["MENU", "Pause menu", "pad"],
  ["CLIP", "Save clip (gamepad, held: record)", "", "extra"], ["RECORD", "Record, start and stop", "", "extra"],
];
const ACTION_NAMES = Object.fromEntries(ACTIONS);
const PAD_NAMES = {
  xbox: ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "Back", "Start", "Left stick press", "Right stick press", "D-pad up", "D-pad down", "D-pad left", "D-pad right", "Guide", "Share"],
  sony: ["Cross", "Circle", "Square", "Triangle", "L1", "R1", "L2", "R2", "Share", "Options", "L3", "R3", "D-pad up", "D-pad down", "D-pad left", "D-pad right", "PS", "Touchpad"],
  nintendo: ["B", "A", "Y", "X", "L", "R", "ZL", "ZR", "Minus", "Plus", "Left stick press", "Right stick press", "D-pad up", "D-pad down", "D-pad left", "D-pad right", "Home", "Capture"],
};
const STICK_NAMES = ["Left stick left", "Left stick right", "Left stick up", "Left stick down", "Right stick left", "Right stick right", "Right stick up", "Right stick down"];
const KEY_NAMES = { ArrowUp: "Up arrow", ArrowDown: "Down arrow", ArrowLeft: "Left arrow", ArrowRight: "Right arrow",
  ShiftLeft: "Left Shift", ShiftRight: "Right Shift", ControlLeft: "Left Ctrl", ControlRight: "Right Ctrl", AltLeft: "Left Alt", AltRight: "Right Alt",
  MetaLeft: "Left Win", MetaRight: "Right Win" };
if (/^Mac/.test(navigator.platform)) Object.assign(KEY_NAMES, { AltLeft: "Left Option", AltRight: "Right Option", MetaLeft: "Left Command", MetaRight: "Right Command" });

// What a gamepad and its parts are called; also used by the test page.
const PadNames = {
  // what controllers.js says; null until it has answered
  info(gp) { const m = NetCartInput.Input.models; return (gp && m && m.get(gp)) || null; },
  padName(gp) { const i = this.info(gp); return i ? i.name : gp.id.replace(/\s*\([^()]*(?:STANDARD GAMEPAD|Vendor:)[^()]*\)\s*$/i, "") || "Gamepad"; },
  sourceName(gp, source) {
    const standard = !gp || gp.mapping === "standard";
    const names = [...([PAD_NAMES.xbox, PAD_NAMES.xbox, PAD_NAMES.sony, PAD_NAMES.nintendo][(this.info(gp) || {}).family || 0])];
    if (gp && gp.pressure) { names[4] = "White"; names[5] = "Black"; }        // an original Xbox controller, from xid.js
    const m = /^([bah])(\d+)(.*)$/.exec(source), n = +m[2];
    if (m[1] === "b") return (standard && names[n]) || `Button ${n + 1}`;
    if (m[1] === "h") return `D-pad ${{ 0: "up", 2: "right", 4: "down", 6: "left" }[m[3].slice(1)]}`;
    return (standard && STICK_NAMES[n * 2 + (m[3] === "+")]) || `Axis ${n + 1} ${m[3]}`;
  },
};

class ControlsMenu {
  // save(part) stores { keys } or { pads } in the settings
  constructor({ input, save }) {
    this.input = input; this.save = save;
    this.root = document.querySelector("#controls");
    this.body = this.root.querySelector("#controls-body");
    this.message = this.root.querySelector("#controls-message");
    this.pad = null;              // id of the gamepad shown: the last one touched
    this.waiting = null;          // { action, device, add, queue, rest }
    this.layout = null;           // what the letter keys are called on this keyboard
    if (navigator.keyboard && navigator.keyboard.getLayoutMap) navigator.keyboard.getLayoutMap().then((m) => { this.layout = m; this.draw(); }).catch(() => {});
    const on = (id, f) => this.root.querySelector(id).addEventListener("click", f);
    on("#set-keys", () => this.setAll("key"));
    on("#set-pad", () => this.setAll("pad"));
    on("#default-keys", () => this.defaults("key"));
    on("#default-pad", () => this.defaults("pad"));
    on("#skip", () => this.next());
    on("#cancel", () => this.cancel());
    this.root.addEventListener("click", (e) => {
      const b = e.target.closest("[data-do]");
      if (!b) return;
      const { do: what, action, device, source } = b.dataset;
      if (what === "remove") { this.cancel(); this.unassign(device, source); }
      else this.ask({ action, device, add: what === "add" });
    });
    this.draw();
  }

  get isOpen() { return !this.root.hidden; }
  open() {
    const pads = NetCartInput.Input.gamepads();
    if (!pads.some((gp) => gp.id === this.pad)) this.pad = pads.length ? pads[0].id : null;
    this.root.hidden = false; this.say(""); this.draw(); this.watch();
  }
  close() { this.cancel(); this.root.hidden = true; }

  // Every key goes through here first; true: it was meant for this menu.
  key(e) {
    if (!this.isOpen) return false;
    if (!this.waiting) {
      if (e.code !== "Escape") return false;
      this.close(); return true;
    }
    if (e.repeat) return true;
    if (e.code === "Escape") this.cancel();
    else if (this.waiting.device === "key") {
      if (NetCartInput.FIXED_KEYS.includes(e.code) || !e.code) this.say(`${this.keyName(e.code)} cannot be used here. Press another key.`);
      else this.assign(e.code);
    }
    return true;
  }

  // ---- bindings
  map(device) { return device === "key" ? this.input.keys : this.pad ? this.input.padMap(this.pad) : {}; }
  store(device, map) {
    if (device === "key") this.save({ keys: this.input.setKeys(map) });
    else this.save({ pads: this.input.setPad(this.pad, map) });
    this.draw();
  }
  unassign(device, source) { const m = { ...this.map(device) }; delete m[source]; this.store(device, m); }
  defaults(device) {
    this.cancel();
    if (device === "pad" && !this.pad) return;
    this.store(device, { ...(device === "key" ? NetCartInput.DEFAULT_KEYS : this.input.padDefaults(this.pad)) });
    this.say(device === "key" ? "The keyboard is back to its defaults." : "This gamepad is back to its defaults.");
  }
  assign(source) {
    const { action, device, add } = this.waiting, m = { ...this.map(device) }, was = m[source];
    if (!add) for (const s of Object.keys(m)) if (m[s] === action) delete m[s];
    m[source] = action;
    const name = this.sourceName(device, source);
    this.store(device, m);
    this.say(`${ACTION_NAMES[action]} is now ${name}.` + (was && was !== action ? ` It was ${ACTION_NAMES[was]} before.` : ""));
    this.answered = true;         // that press was for here, not for pad-nav.js
    this.next();
  }
  // the device a press is waited for; also once after it came, however slow the pictures are
  asking() {
    if (!this.isOpen) return null;
    const just = this.answered; this.answered = false;
    return this.waiting ? this.waiting.device : just ? "pad" : null;
  }

  // ---- asking
  ask(w) { this.waiting = { ...w, rest: this.rest() }; this.draw(); }
  setAll(device) {
    this.say("");
    const [first, ...queue] = ACTIONS.filter(([, , only, extra]) => !extra && (!only || only === device)).map(([a]) => a);
    this.ask({ action: first, device, add: false, queue });
  }
  next() {
    const w = this.waiting;
    if (!w) return;
    if (w.queue && w.queue.length) this.ask({ ...w, action: w.queue[0], queue: w.queue.slice(1) });
    else { this.waiting = null; if (w.queue) this.say("All set. Press your buttons to try them."); this.draw(); }
  }
  cancel() { if (this.waiting) { this.waiting = null; this.draw(); } }

  // Where every gamepad stands now. Only what moves away from here counts, so a
  // trigger that rests at one end, or a button still held, is not taken.
  rest() { return new Map(NetCartInput.Input.gamepads().map((gp) => [gp.index, { axes: [...gp.axes], held: new Set(gp.buttons.flatMap((b, i) => (b.pressed ? [i] : []))) }])); }
  pressedNow(gp) {
    let was = this.waiting.rest.get(gp.index);
    if (!was) { was = { axes: gp.axes.map((a) => (Math.abs(a) > 0.9 ? a : 0)), held: new Set() }; this.waiting.rest.set(gp.index, was); }
    for (let i = 0; i < gp.buttons.length; i++) {
      if (!gp.buttons[i].pressed) was.held.delete(i);
      else if (!was.held.has(i)) return `b${i}`;
    }
    for (let i = 0; i < gp.axes.length; i++) {
      const v = gp.axes[i], r = was.axes[i] || 0;
      if (r > 1.05) { const step = NetCartInput.hatStep(v); if (step >= 0 && step % 2 === 0) return `h${i}:${step}`; continue; }
      if (Math.abs(v - r) > 0.6 && Math.abs(v) > NetCartInput.PRESSED) return `a${i}${v > 0 ? "+" : "-"}`;
      if (Math.abs(v) < 0.3) was.axes[i] = 0;                    // let go: the same stick may be used again
    }
    return null;
  }

  // While open: takes the gamepad's answer, follows the gamepad in use, lights up what is pressed.
  watch() {
    if (!this.isOpen) return;
    requestAnimationFrame(() => this.watch());
    const pads = NetCartInput.Input.gamepads();
    for (const gp of pads) {
      if (gp.id !== this.pad && (!pads.some((p) => p.id === this.pad) || gp.buttons.some((b) => b.pressed))) { this.pad = gp.id; this.draw(); }
      if (this.waiting && this.waiting.device === "pad") {
        const source = this.pressedNow(gp);
        if (!source) continue;
        this.pad = gp.id; this.assign(source); break;
      }
    }
    if (this.pad && !pads.some((gp) => gp.id === this.pad)) { this.pad = null; this.draw(); }
    const gp = pads.find((p) => p.id === this.pad);
    for (const chip of this.body.querySelectorAll(".chip")) {
      const { device, source } = chip.dataset;
      chip.classList.toggle("on", device === "key" ? this.input.down.has(source) : !!gp && this.input.isOn(gp, source));
    }
  }

  // ---- names
  keyName(code) {
    if (KEY_NAMES[code]) return KEY_NAMES[code];
    const letter = this.layout && this.layout.get(code);
    if (letter && letter.trim()) return letter.toUpperCase();
    return code.replace(/^Key|^Digit/, "").replace(/([a-z])([A-Z0-9])/g, "$1 $2");
  }
  sourceName(device, source) { return device === "key" ? this.keyName(source) : PadNames.sourceName(this.shown(), source); }
  shown() { return NetCartInput.Input.gamepads().find((p) => p.id === this.pad); }

  // ---- drawing
  say(text) { this.message.textContent = text; }
  draw() {
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const act = (cls, text, data, label) => { const b = el("button", cls, text); b.type = "button"; Object.assign(b.dataset, data); b.setAttribute("aria-label", label); b.title = label; return b; };
    const w = this.waiting;
    this.body.textContent = "";
    for (const [action, name, only] of ACTIONS) {
      const tr = el("tr"); tr.dataset.row = action;
      tr.append(el("th", "", name));
      for (const device of ["key", "pad"]) {
        const td = el("td"), box = el("div", "binds"); td.append(box); tr.append(td);
        if (only && only !== device || device === "pad" && !this.pad) continue;
        if (w && w.action === action && w.device === device) { box.append(el("span", "asking", device === "key" ? "Press a key…" : "Press a button or push a stick…")); continue; }
        const sources = Object.entries(this.map(device)).filter(([, a]) => a === action).map(([s]) => s);
        for (const source of sources) {
          const label = this.sourceName(device, source), chip = el("span", "chip");
          Object.assign(chip.dataset, { device, source });
          chip.append(act("set", label, { do: "set", action, device }, `Change ${name}`), act("remove", "×", { do: "remove", device, source }, `Remove ${label} from ${name}`));
          box.append(chip);
        }
        if (sources.length) box.append(act("add", "+", { do: "add", action, device }, `Add another for ${name}`));
        else box.append(act("add none", "Not set", { do: "set", action, device }, `Set ${name}`));
      }
      this.body.append(tr);
      if (w && w.action === action) tr.scrollIntoView({ block: "nearest" });
    }
    const pad = this.shown();
    this.root.querySelector("#pad-name").textContent = pad ? PadNames.padName(pad) : "none yet, press a button on it";
    for (const id of ["#set-pad", "#default-pad"]) this.root.querySelector(id).disabled = !this.pad;
    this.root.querySelector("#skip").hidden = !(w && w.queue);
    this.root.querySelector("#cancel").hidden = !w;
  }
}

window.ControlsMenu = ControlsMenu;
window.PadNames = PadNames;
