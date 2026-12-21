// Keyboard and gamepad -> one N64 controller.
// The core runs with "independent C buttons", so each N64 button has its own
// RetroPad bit (see the core's emulate_game_controller_via_libretro.c).
"use strict";

const N64 = { A: 0, B: 1, L: 2, START: 3, D_UP: 4, D_DOWN: 5, D_LEFT: 6, D_RIGHT: 7,
              C_DOWN: 8, C_UP: 9, C_LEFT: 10, C_RIGHT: 11, Z: 12, R: 13 };

// KeyboardEvent.code -> N64 button. Can be overridden with "keys" in settings.json.
const DEFAULT_KEYS = {
  ArrowUp: "D_UP", ArrowDown: "D_DOWN", ArrowLeft: "D_LEFT", ArrowRight: "D_RIGHT",
  KeyI: "C_UP", KeyK: "C_DOWN", KeyJ: "C_LEFT", KeyL: "C_RIGHT",
  KeyU: "A", KeyO: "B", Space: "Z", KeyE: "R", KeyQ: "L", Enter: "START",
  KeyW: "STICK_UP", KeyS: "STICK_DOWN", KeyA: "STICK_LEFT", KeyD: "STICK_RIGHT",
  ShiftLeft: "STICK_HALF",
};

// Standard gamepad layout (Xbox names) -> N64 button
const PAD_BUTTONS = { 0: "A", 2: "B", 3: "C_UP", 1: "C_DOWN", 6: "Z", 5: "R", 7: "R", 4: "L", 9: "START",
                      12: "D_UP", 13: "D_DOWN", 14: "D_LEFT", 15: "D_RIGHT" };
const DEADZONE = 0.15;

const HELP = [
  ["Control stick", "W A S D (hold Left Shift for half tilt)", "Left stick"],
  ["D-pad (menus)", "Arrow keys", "D-pad"],
  ["A", "U", "A"],
  ["B", "O", "X"],
  ["Z trigger", "Space", "Left trigger"],
  ["R", "E", "Right bumper / right trigger"],
  ["L", "Q", "Left bumper"],
  ["C buttons", "I J K L", "Right stick (also Y = C-up, B = C-down)"],
  ["Start", "Enter", "Start / Menu"],
  ["Pause menu", "Esc", "Back / View"],
  ["Fullscreen", "F11", ""],
];

class Input {
  constructor(keys) {
    this.keys = { ...DEFAULT_KEYS, ...(keys || {}) };
    this.down = new Set();
    this.enabled = true;
    this.onMenu = null;
    this.backWasDown = false;
    addEventListener("keydown", (e) => {
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (this.keys[e.code] || e.code === "Escape" || e.code === "F11") e.preventDefault();
      if (!e.repeat && e.code === "Escape" && this.onMenu) this.onMenu();
      this.down.add(e.code);
    });
    addEventListener("keyup", (e) => this.down.delete(e.code));
    addEventListener("blur", () => this.down.clear());
  }

  // -> { mask, ax, ay } for the core (ax/ay in -32767..32767, y down)
  read() {
    if (!this.enabled) return { mask: 0, ax: 0, ay: 0 };
    let mask = 0, kx = 0, ky = 0, half = false;
    for (const code of this.down) {
      const b = this.keys[code];
      if (!b) continue;
      if (b === "STICK_UP") ky -= 1; else if (b === "STICK_DOWN") ky += 1;
      else if (b === "STICK_LEFT") kx -= 1; else if (b === "STICK_RIGHT") kx += 1;
      else if (b === "STICK_HALF") half = true;
      else if (N64[b] !== undefined) mask |= 1 << N64[b];
    }
    let ax = kx * (half ? 0.5 : 1), ay = ky * (half ? 0.5 : 1);
    if (kx && ky) { ax *= Math.SQRT1_2; ay *= Math.SQRT1_2; }

    let back = false;
    for (const gp of navigator.getGamepads ? navigator.getGamepads() : []) {
      if (!gp || !gp.connected) continue;
      gp.buttons.forEach((btn, i) => {
        if (!btn.pressed) return;
        const b = PAD_BUTTONS[i];
        if (b) mask |= 1 << N64[b];
        if (i === 8) back = true;
      });
      const [lx, ly, rx, ry] = [gp.axes[0] || 0, gp.axes[1] || 0, gp.axes[2] || 0, gp.axes[3] || 0];
      const r = Math.hypot(lx, ly);
      if (r > DEADZONE) {
        const k = Math.min(1, (r - DEADZONE) / (1 - DEADZONE)) / r;
        ax = lx * k; ay = ly * k;
      }
      if (rx < -0.5) mask |= 1 << N64.C_LEFT; if (rx > 0.5) mask |= 1 << N64.C_RIGHT;
      if (ry < -0.5) mask |= 1 << N64.C_UP;   if (ry > 0.5) mask |= 1 << N64.C_DOWN;
    }
    if (back && !this.backWasDown && this.onMenu) this.onMenu();
    this.backWasDown = back;
    const clamp = (v) => Math.max(-32767, Math.min(32767, Math.round(v * 32767)));
    return { mask, ax: clamp(ax), ay: clamp(ay) };
  }
}

window.NetCartInput = { Input, HELP };
