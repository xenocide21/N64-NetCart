// The launcher and the menus with a gamepad. The stick or D-pad moves a
// highlight between the buttons and boxes on the screen, A uses the one it is
// on, B goes back, Start starts the selected ROM.
//
// It works on whatever is there: the last open .overlay, or else the launcher.
// Any button, box or list in one of those can be reached without code here, and
// B sends an overlay the Escape key.
"use strict";
/* global NetCartInput, PadNames */

const FIRST_REPEAT = 380, NEXT_REPEAT = 90;   // ms between steps while a direction is held
const LEAVE_TEST = 1000;                      // ms to hold B on the controller test page
const PAGE = 8;                               // ROMs that LT and RT skip
const STEPS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const REACH = "button:not([disabled]), select:not([disabled]), input:not([readonly]):not([disabled]), a[href]";
const KEYS = ["1234567890", "qwertyuiop", "asdfghjkl-", "zxcvbnm.:_"];

class PadNav {
  // start(rom): play this ROM, or the chosen one; asking(): the device the Controls menu waits for
  constructor({ input, start, tab, asking }) {
    Object.assign(this, { input, start, tab, asking });
    this.was = new Map();                     // gamepad index -> what was held at the last look
    this.last = new WeakMap();                // screen -> what the highlight was on
    this.root = null; this.at = null; this.box = null; this.dialog = null;
    this.on = false;                          // a gamepad was used last, not the mouse or keyboard
    this.held = null;                         // { dir, next }
    this.bSince = 0; this.wasAsking = null;
    this.hint = document.createElement("div");
    this.hint.id = "pad-hint"; this.hint.hidden = true;
    document.body.append(this.hint);
    const off = (e) => { if (e.isTrusted && (e.type !== "mousemove" || e.movementX || e.movementY)) this.use(false); };
    for (const t of ["mousemove", "mousedown", "keydown"]) addEventListener(t, off, true);
  }

  // Escape on the keyboard, for this file's own dialogs
  key(e) {
    if (!this.dialog || e.code !== "Escape") return false;
    this.dialog.cancel(); return true;
  }

  // ---- the gamepads
  look(gp) {
    const down = new Set(), b = (i) => !!(gp.buttons[i] || {}).pressed;
    let x = 0, y = 0;
    if (gp.mapping === "standard") {
      // the button that says A, which on Nintendo's pads is the right one
      const swap = (PadNames.info(gp) || {}).family === 3;
      const names = { [swap ? 1 : 0]: "a", [swap ? 0 : 1]: "b", 2: "x", 4: "lb", 5: "rb", 6: "lt", 7: "rt", 9: "start", 12: "up", 13: "down", 14: "left", 15: "right" };
      for (const [i, name] of Object.entries(names)) if (b(i)) down.add(name);
      x = gp.axes[0] || 0; y = gp.axes[1] || 0;
    } else {
      // no telling what is where: the buttons that are the N64's
      const names = { A: "a", B: "b", START: "start", D_UP: "up", D_DOWN: "down", D_LEFT: "left", D_RIGHT: "right" };
      const stick = { STICK_UP: 0, STICK_DOWN: 0, STICK_LEFT: 0, STICK_RIGHT: 0 };
      for (const [source, action] of Object.entries(this.input.padMap(gp.id))) {
        if (action in stick) stick[action] = Math.max(stick[action], NetCartInput.strength(gp, source));
        else if (names[action] && this.input.isOn(gp, source)) down.add(names[action]);
      }
      x = stick.STICK_RIGHT - stick.STICK_LEFT; y = stick.STICK_DOWN - stick.STICK_UP;
    }
    if (Object.entries(this.input.padMap(gp.id)).some(([s, a]) => a === "MENU" && this.input.isOn(gp, s))) down.add("menu");
    if (Math.max(Math.abs(x), Math.abs(y)) > NetCartInput.PRESSED) down.add(Math.abs(x) > Math.abs(y) ? (x < 0 ? "left" : "right") : (y < 0 ? "up" : "down"));
    return down;
  }

  // Once a picture, before the game reads the gamepads: what is pressed here
  // must not reach the game, and the other way round.
  poll() {
    const now = performance.now(), wasOn = this.on, pressed = new Set(), down = new Set(), pads = NetCartInput.Input.gamepads();
    for (const gp of pads) {
      const is = this.look(gp), was = this.was.get(gp.index);
      // a gamepad seen for the first time: what it holds may be how it rests
      if (was) for (const n of is) if (!was.has(n)) { pressed.add(n); this.pad = gp.index; }
      if (is.size) for (const n of is) down.add(n);
      this.was.set(gp.index, is);
      if (!was) { this.pad = gp.index; this.use(true); }
    }
    for (const i of this.was.keys()) if (!pads.some((gp) => gp.index === i)) this.was.delete(i);
    if (pressed.size) this.use(true);

    const root = [...document.querySelectorAll(".overlay")].filter((o) => !o.hidden).pop() || [document.querySelector("#launcher")].find((l) => !l.hidden) || null;
    const asking = this.asking(), wasAsking = this.wasAsking; this.wasAsking = asking;
    if (root !== this.root) { this.root = root; this.at = this.box = null; this.held = null; this.bSince = 0; }
    this.showHint(asking);
    // another program is in front: the buttons are for that one
    if (!root || !this.on || !document.hasFocus()) { this.held = null; return; }
    if (root.id === "pad-test") {             // every button is being tried out here
      if (pressed.has("b")) this.bSince = now;
      if (!down.has("b")) this.bSince = 0;
      if (this.bSince && now - this.bSince > LEAVE_TEST) { this.bSince = 0; this.back(); }
      return;
    }
    if (asking || wasAsking) {                // the Controls menu takes the next button
      if (asking === "key" && wasAsking && pressed.has("b")) this.back();
      return;
    }

    // a highlight nobody saw yet: this button only makes it appear
    const lost = !(wasOn && this.at);
    this.find();
    if (lost) pressed.delete("a");
    for (const dir of Object.keys(STEPS)) if (pressed.has(dir)) { this.held = { dir, next: now + FIRST_REPEAT }; if (!lost) this.move(dir); }
    if (this.held && !down.has(this.held.dir)) this.held = null;
    if (this.held && now >= this.held.next) { this.held.next = now + NEXT_REPEAT; this.move(this.held.dir); }

    // one of these can open or close a screen, so only one at a time
    if (pressed.has("b")) this.back();
    else if (pressed.has("menu") && root.id === "pause") this.back();
    else if (pressed.has("start") && this.dialog) this.dialog.done();
    else if (pressed.has("start") && root.id === "launcher") this.start(lost ? undefined : this.at.dataset.path);
    else if (pressed.has("a")) this.press();
    else if (pressed.has("x") && this.dialog && this.dialog.erase) this.dialog.erase();
    else if (root.id === "launcher") {
      if (pressed.has("lb")) this.tab(-1);
      if (pressed.has("rb")) this.tab(1);
      const page = pressed.has("rt") - pressed.has("lt");
      if (page && this.at && this.at.dataset.path) for (let n = 0; n < PAGE; n++) this.move(page > 0 ? "down" : "up", true);
    }
  }

  use(on) {
    this.on = on;
    document.body.classList.toggle("pad-nav", on);
    if (!on) this.hint.hidden = true;
  }

  // ---- the highlight
  all() { return [...this.root.querySelectorAll(REACH)].filter((el) => el.getClientRects().length); }

  // The highlight is the page's own focus. When what it was on is gone (a list
  // was drawn again), it goes to what is nearest now.
  find() {
    const all = this.all(), focus = document.activeElement;
    if (all.includes(focus)) return this.set(focus);
    if (this.at && !all.includes(this.at) && this.box) {
      const c = middle(this.box), far = (el) => { const m = middle(el.getBoundingClientRect()); return Math.hypot(m.x - c.x, (m.y - c.y) * 3); };
      const near = all.reduce((best, el) => (!best || far(el) < far(best) ? el : best), null);
      if (near) return this.set(near);
    }
    const known = this.at || this.last.get(this.root);
    const first = [".rom-item[aria-selected=true]", ".rom-item", "#choose-dir", ".chip[data-device=pad] .set", ".picked"].map((s) => this.root.querySelector(s));
    const el = [known, ...first, all[0]].find((e) => all.includes(e));
    if (el) this.set(el);
  }
  set(el) {
    if (document.activeElement !== el) el.focus({ preventScroll: true });
    if (this.at !== el) el.scrollIntoView({ block: "nearest" });
    this.at = el; this.box = el.getBoundingClientRect(); this.last.set(this.root, el);
  }

  move(dir, stay) {
    if (!this.at) return;
    const [dx, dy] = STEPS[dir], el = this.at;
    if (dx && el.type === "range") {
      if (dx > 0) el.stepUp(); else el.stepDown();
      tell(el, "input"); tell(el, "change"); return;
    }
    const from = el.getBoundingClientRect(), list = scroller(el);
    let best = null, least = Infinity;
    // first what scrolls together with it, so a long list is not left halfway
    for (const inside of stay ? [true] : [true, false]) {
      for (const other of this.all()) {
        const its = scroller(other);
        if (other === el || (its === list) !== inside) continue;
        const r = other.getBoundingClientRect();
        if (!inside && its && !shows(its, r)) continue;
        const ahead = dx ? (dx > 0 ? r.left - from.right : from.left - r.right) : (dy > 0 ? r.top - from.bottom : from.top - r.bottom);
        if (ahead < -3) continue;
        const aside = dx ? Math.max(0, r.top - from.bottom, from.top - r.bottom) : Math.max(0, r.left - from.right, from.left - r.right);
        if (dx && inside && aside) continue;                  // left and right stay in the line
        const a = middle(from), b = middle(r), off = Math.abs(dx ? a.y - b.y : a.x - b.x);
        const score = Math.max(0, ahead) + aside * 2 + off * 0.2;
        if (score < least) { least = score; best = other; }
      }
      if (best) break;
    }
    if (best) this.set(best);
  }

  // ---- A and B
  press() {
    const el = this.at;
    if (!el) return;
    if (el.tagName === "SELECT") this.pick(el);
    else if (el.tagName === "INPUT" && !["checkbox", "radio", "range", "button"].includes(el.type)) this.type(el);
    else if (el.type !== "range") el.click();
  }
  back() {
    if (this.dialog) { this.dialog.cancel(); return; }
    for (const t of ["keydown", "keyup"]) document.body.dispatchEvent(new KeyboardEvent(t, { code: "Escape", key: "Escape", bubbles: true, cancelable: true }));
  }

  // ---- lists and text boxes: the page's own need a mouse or a keyboard
  open(title, cls) {
    const over = make("div", "overlay"), box = make("div", `dialog ${cls}`);
    over.dataset.pad = cls; box.append(make("h2", "", title)); over.append(box); document.body.append(over);
    this.dialog = { over };
    return box;
  }
  close() { this.dialog.over.remove(); this.dialog = null; }

  pick(select) {
    const box = this.open(label(select), "pad-pick"), list = make("div", "stack");
    box.append(list);
    for (const o of select.options) {
      const b = make("button", o.selected ? "btn picked" : "btn", o.textContent);
      b.type = "button"; b.disabled = o.disabled;
      b.addEventListener("click", () => { this.close(); if (select.value !== o.value) { select.value = o.value; tell(select, "input"); tell(select, "change"); } });
      list.append(b);
    }
    this.dialog.cancel = this.dialog.done = () => this.close();
  }

  type(input) {
    const box = this.open(label(input), "pad-keys"), text = make("output", "typed"), rows = make("div", "keys"), before = input.value;
    const numbers = input.type === "number";
    let value = before, capitals = false;
    const letters = [];
    const show = () => { text.textContent = value; for (const [b, k] of letters) b.textContent = capitals ? k.toUpperCase() : k; };
    const put = (v) => { value = v; input.value = v; tell(input, "input"); show(); };
    const add = (c) => { if (value.length < (input.maxLength > 0 ? input.maxLength : numbers ? 5 : 200)) put(value + c); };
    const button = (row, name, f, cls = "") => { const b = make("button", `btn ${cls}`, name); b.type = "button"; b.addEventListener("click", f); row.append(b); return b; };
    for (const line of numbers ? KEYS.slice(0, 1) : KEYS) {
      const row = make("div", "key-row"); rows.append(row);
      for (const k of line) { const b = button(row, k, () => add(capitals ? k.toUpperCase() : k)); if (/[a-z]/.test(k)) letters.push([b, k]); if (k === "q") b.classList.add("picked"); }
    }
    const last = make("div", "key-row wide-keys"); rows.append(last);
    const erase = () => put(value.slice(0, -1)), done = () => { this.close(); if (value !== before) tell(input, "change"); };
    if (!numbers) { button(last, "Capitals", () => { capitals = !capitals; show(); }); button(last, "Space", () => add(" ")); }
    button(last, "Delete", erase); button(last, "Done", done, "primary");
    box.append(text, rows);
    Object.assign(this.dialog, { erase, done, cancel: () => { put(before); this.close(); } });
    show();
  }

  // ---- what the buttons do, at the bottom of the window
  showHint(asking) {
    const gp = NetCartInput.Input.gamepads().find((p) => p.index === this.pad);
    this.hint.hidden = !(this.on && this.root && gp);
    if (this.hint.hidden) return;
    const swap = (PadNames.info(gp) || {}).family === 3, standard = gp.mapping === "standard";
    const n = (i) => PadNames.sourceName(gp, `b${i}`), a = standard ? n(swap ? 1 : 0) : "N64 A", b = standard ? n(swap ? 0 : 1) : "N64 B", start = standard ? n(9) : "N64 Start";
    let text = `${a}: select    ${b}: back`;
    if (this.root.id === "pad-test") text = `Hold ${b} to go back`;
    else if (asking) text = asking === "key" ? `${b}: cancel` : "";
    else if (this.dialog && this.dialog.erase) text = `${a}: type    ${standard ? `${n(2)}: delete    ` : ""}${start}: done    ${b}: cancel`;
    else if (this.root.id === "pause") text = `${a}: select    ${b}: back to the game`;
    else if (this.root.id === "launcher") text = `${a}: select    ${start}: start the game${standard ? `    ${n(4)}, ${n(5)}: offline, host, join` : ""}`;
    if (this.hint.textContent !== text) this.hint.textContent = text;
    this.hint.hidden = !text;
  }
}

const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const tell = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
const middle = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
// the name next to a box, without the small print
function label(el) {
  const span = el.closest("label") && el.closest("label").querySelector("span");
  return (span && span.firstChild.textContent.trim()) || el.getAttribute("aria-label") || "";
}
// the part of the page that scrolls with this in it, if any
function scroller(el) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  return null;
}
function shows(list, r) { const l = list.getBoundingClientRect(), y = (r.top + r.bottom) / 2; return y > l.top && y < l.bottom; }

window.PadNav = PadNav;
