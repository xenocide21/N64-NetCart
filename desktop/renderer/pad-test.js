// The controller test page: what every button, trigger and stick sends, and
// whether the buttons can tell how hard they are pressed. It judges by what
// arrives: a button that has shown a value between off and fully pressed has
// pressure, one that has only ever jumped is on or off.
"use strict";
/* global NetCartInput */

const FACE = [0, 1, 2, 3];
const ENOUGH = 3;                          // presses of each face button before saying no

class PadTest {
  constructor({ input, names, xid }) {
    this.input = input; this.names = names; this.xid = xid;
    this.root = document.querySelector("#pad-test");
    this.pad = null; this.seen = new Map();
    this.$ = (s) => this.root.querySelector(s);
    this.$("#pad-test-rumble").addEventListener("click", () => {
      const gp = this.current();
      if (gp && gp.vibrationActuator) gp.vibrationActuator.playEffect("dual-rumble", { duration: 600, strongMagnitude: 0.8, weakMagnitude: 0.5 }).catch(() => {});
    });
    this.$("#pad-test-again").addEventListener("click", () => { this.seen.clear(); this.xid.look(true); NetCartInput.Input.models.forget(); this.build(); });
  }
  get isOpen() { return !this.root.hidden; }
  open() { this.root.hidden = false; this.seen.clear(); this.xid.look(true); this.pad = null; this.build(); this.watch(); }
  close() { this.root.hidden = true; }
  key(e) {
    if (!this.isOpen) return false;
    if (e.code !== "Escape") return false;
    this.close(); return true;
  }
  current() { return NetCartInput.Input.gamepads().find((gp) => gp.index === this.pad); }

  build() {
    const gp = this.current(), list = this.$("#pad-test-buttons");
    this.rows = []; this.shape = gp && `${gp.id} ${gp.buttons.length}`;
    list.textContent = "";
    this.$("#pad-test-body").hidden = !gp;
    this.$("#pad-test-name").textContent = gp ? this.names.padName(gp) : "No controller yet. Press a button on it.";
    const info = gp && this.names.info(gp), hex = (n) => n.toString(16).padStart(4, "0");
    this.$("#pad-test-kind").textContent = !info ? "" : [info.kind && info.kind !== info.name ? `works as ${info.kind}` : "",
      info.vendor ? `${hex(info.vendor)}:${hex(info.product)}` : "", info.kind ? "" : "exact model unknown"].filter(Boolean).join(", ");
    this.$("#pad-test-rumble").disabled = !(gp && gp.vibrationActuator);
    if (!gp) return;
    gp.buttons.forEach((b, i) => {
      const row = document.createElement("div"), name = document.createElement("span"), bar = document.createElement("span"),
        fill = document.createElement("i"), value = document.createElement("span"), kind = document.createElement("small");
      row.className = "test-row"; bar.className = "bar"; value.className = "value";
      name.textContent = this.names.sourceName(gp, `b${i}`);
      bar.append(fill); row.append(name, bar, value, kind); list.append(row);
      this.rows.push({ row, fill, value, kind });
    });
  }

  watch() {
    if (!this.isOpen) return;
    requestAnimationFrame(() => this.watch());
    const pads = NetCartInput.Input.gamepads();
    const touched = pads.find((gp) => gp.index !== this.pad && gp.buttons.some((b) => b.pressed));
    if (touched) this.pad = touched.index;
    else if (!pads.some((gp) => gp.index === this.pad)) this.pad = pads.length ? pads[0].index : null;
    const gp = this.current();
    if ((gp && `${gp.id} ${gp.buttons.length}`) !== this.shape) this.build();
    if (gp) this.show(gp);
    this.verdict(gp);
  }

  show(gp) {
    if (!this.seen.has(gp.id)) this.seen.set(gp.id, gp.buttons.map(() => ({ presses: 0, between: false, down: false })));
    const seen = this.seen.get(gp.id);
    gp.buttons.forEach((b, i) => {
      const s = seen[i], r = this.rows[i];
      if (b.value > 0.02 && b.value < 0.98) s.between = true;
      if (b.pressed && !s.down) s.presses++;
      s.down = b.pressed;
      r.fill.style.width = `${Math.round(b.value * 100)}%`;
      r.value.textContent = Math.round(b.value * 255);
      r.row.classList.toggle("on", b.pressed);
      const kind = s.between ? "pressure" : s.presses ? "on / off" : "";
      r.kind.textContent = kind; r.kind.className = s.between ? "yes" : "";
    });
    for (const [id, x, y] of [["#pad-test-left", 0, 1], ["#pad-test-right", 2, 3]]) {
      const dot = this.$(id);
      dot.setAttribute("cx", 50 + 42 * Math.max(-1, Math.min(1, gp.axes[x] || 0)));
      dot.setAttribute("cy", 50 + 42 * Math.max(-1, Math.min(1, gp.axes[y] || 0)));
    }
  }

  verdict(gp) {
    const el = this.$("#pad-test-verdict"), blocked = this.$("#pad-test-blocked");
    blocked.hidden = !this.xid.blocked;
    if (this.xid.blocked && /^Mac/.test(navigator.platform)) blocked.textContent = `An Xbox controller is plugged in, but it could not be opened (${this.xid.blocked}). Another program or a controller driver may be holding it.`;
    let text = "", cls = "";
    if (gp) {
      const seen = this.seen.get(gp.id) || [], names = FACE.map((i) => this.names.sourceName(gp, `b${i}`));
      const pressure = FACE.filter((i) => seen[i] && seen[i].between), left = FACE.filter((i) => !(seen[i] && seen[i].presses >= ENOUGH));
      if (pressure.length) { text = "Yes: this controller has pressure-sensitive buttons."; cls = "yes"; }
      else if (left.length) text = `Press ${left.map((i) => names[i]).join(", ")} slowly, from very light to hard, ${ENOUGH} times each.`;
      else {
        text = `No: ${names.join(", ")} only say on or off.`; cls = "no";
        if ([6, 7].some((i) => seen[i] && seen[i].between)) text += " The triggers do have pressure.";
      }
    }
    if (el.textContent !== text) el.textContent = text;
    el.className = `verdict ${cls}`;
  }
}

window.PadTest = PadTest;
