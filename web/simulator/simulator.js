// The page: up to four consoles (worker.js), the simulated network between
// them (emu/air.js, the one NetCart's tests use), and players that press the
// controllers' buttons while nobody else does.
"use strict";
/* global Air */

const $ = (s) => document.querySelector(s);
const S = { IDLE: 0, HOSTING: 1, SCANNING: 2, JOINING: 3, LOBBY: 4, GAME: 5, ERROR: 6 };      // SPEC.md, session states
const B = { A: 1 << 0, B: 1 << 1, L: 1 << 2, START: 1 << 3, UP: 1 << 4, DOWN: 1 << 5, LEFT: 1 << 6, RIGHT: 1 << 7, Z: 1 << 12 };
const KEYS = { Space: B.A, KeyB: B.B, KeyC: B.Z, Enter: B.START, ArrowUp: B.UP, KeyW: B.UP, ArrowDown: B.DOWN, KeyS: B.DOWN,
  ArrowLeft: B.LEFT, KeyA: B.LEFT, ArrowRight: B.RIGHT, KeyD: B.RIGHT };
const PAD = { 0: B.A, 2: B.B, 6: B.Z, 9: B.START, 12: B.UP, 13: B.DOWN, 14: B.LEFT, 15: B.RIGHT };
const COLORS = ["#4a90ff", "#ff5c50", "#46d682", "#ffc438"];
const HANDS_OFF = 5000;                    // a console plays by itself again this long after the last key
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

let files = null, chosen = 0, held = new Set(), drag = null, padBusy = false, slow = 0;
const consoles = [0, 1, 2, 3].map((i) => ({ i, name: `PLAYER ${i + 1}`, addr: "", worker: null, on: false, net: null, bot: null, touched: -1e9, pressUntil: 0, pressMask: 0 }));

// ---------------------------------------------------------------- the network
const air = new Air({ delay: () => +$("#delay").value, jitter: () => 1 + $("#delay").value / 5, loss: () => $("#loss").value / 100, rssi: () => -48 });
const dots = [], count = { sent: 0, lost: 0 };
function send(c, addr, to, bytes) {
  const lost = air.stats.lost;
  air.send(addr, to, bytes, performance.now());
  const d = consoles.find((x) => x.addr === to), gone = air.stats.lost > lost;
  count.sent++; if (gone) count.lost++;
  if (d && dots.length < 400) dots.push({ from: c.i, to: d.i, kind: bytes[3], gone, at: performance.now(), life: 260 + +$("#delay").value * 3 });
}
setInterval(() => air.deliver(performance.now()), 4);
function beacons() {
  const list = air.scan("");
  for (const c of consoles) if (c.worker) c.worker.postMessage({ type: "beacons", list });
}

// ---------------------------------------------------------------- the windows
for (const c of consoles) {
  const w = c.el = document.createElement("section");
  w.className = "window"; w.style.setProperty("--p", COLORS[c.i]);
  w.innerHTML = `<div class="bar"><i></i><b>Player ${c.i + 1}</b><span></span><button class="grow" aria-label="Enlarge player ${c.i + 1}" title="Enlarge">□</button><button class="quit" aria-label="Close player ${c.i + 1}" title="Close">×</button></div>
    <div class="view"><div class="launcher"><div class="rom"><b>NetCart Demo</b><small>netcart_demo.z64</small><em>NetCart</em></div><div class="go"><button class="run primary">Start this console</button></div></div></div>`;
  $("#desk").append(w);
  w.querySelector(".run").onclick = () => { choose(c); boot(c); };
  w.querySelector(".quit").onclick = () => quit(c);
  w.querySelector(".grow").onclick = () => { choose(c); w.classList.toggle("big"); for (const o of consoles) if (o !== c) o.el.classList.remove("big"); };
  w.addEventListener("pointerdown", (e) => {
    const was = chosen; choose(c);
    if (e.target.tagName === "CANVAS") { drag = { c, id: e.pointerId, x: e.clientX, y: e.clientY, sx: 0, sy: 0, moved: false, tap: was === c.i }; e.target.setPointerCapture(e.pointerId); }
  });
  w.addEventListener("pointermove", (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const x = e.clientX - drag.x, y = e.clientY - drag.y, l = Math.hypot(x, y);
    if (l > 8) drag.moved = true;
    if (drag.moved) { const k = 1 / Math.max(60, l); drag.sx = x * k; drag.sy = y * k; c.touched = performance.now(); }
  });
  for (const t of ["pointerup", "pointercancel"]) w.addEventListener(t, (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (t === "pointerup" && !drag.moved && drag.tap) { press(c, B.A); c.touched = performance.now(); }
    drag = null;
  });
}
function choose(c) {
  chosen = c.i;
  for (const o of consoles) { o.el.classList.toggle("chosen", o === c); if (o.worker) o.worker.postMessage({ type: "sound", on: o === c }); }
  if (audio) audio.node.port.postMessage({ clear: true });
}

function boot(c) {
  if (c.worker || !files) return;
  startSound();
  const canvas = document.createElement("canvas"); canvas.setAttribute("aria-label", `Player ${c.i + 1}'s screen`);
  c.el.querySelector(".launcher").hidden = true; c.el.querySelector(".view").append(canvas);
  const mac = Uint8Array.from([0x24, 0x6f, 0x28, 0x10 + c.i, Math.random() * 256, Math.random() * 256]);
  c.addr = Array.from(mac, (x) => x.toString(16).padStart(2, "0")).join(":");
  const w = c.worker = new Worker("worker.js");
  c.on = false; c.net = null; c.bot = { at: performance.now() + 1500, turn: 1, angle: c.i * 1.57, hop: 0, look: 0 };
  air.attach(c.addr, { onDatagram: (from, bytes) => w.postMessage({ type: "packet", from, bytes }) });
  w.onmessage = ({ data: m }) => {
    if (m.type === "packet") send(c, c.addr, m.to, m.bytes);
    else if (m.type === "beacon") { air.advertise(c.addr, m.record); beacons(); }
    else if (m.type === "net") news(c, m.net);
    else if (m.type === "audio") { if (audio && c.i === chosen && $("#sound").checked) audio.node.port.postMessage({ samples: m.samples }, [m.samples.buffer]); }
    else if (m.type === "started") { c.on = true; }
    else if (m.type === "speed") speed(c, m);
    else if (m.type === "error") { say(c, "stopped: " + m.text); quit(c, true); }
  };
  w.onerror = (e) => { say(c, "stopped: " + (e.message || "the emulator did not load")); quit(c, true); };
  const off = canvas.transferControlToOffscreen();
  w.postMessage({ type: "start", canvas: off, rom: files.rom, wasm: files.wasm, mac, name: c.name }, [off]);
  w.postMessage({ type: "sound", on: c.i === chosen });
  if (document.hidden) w.postMessage({ type: "pause", on: true });
  beacons(); say(c, "switched on"); counted();
}

function quit(c, now) {
  const w = c.worker, addr = c.addr;
  if (!w) return;
  c.worker = null; c.on = false; c.net = null; c.speed = 0;
  let ended = false;                       // the window may be in use again by then, with a new address
  const end = () => { if (ended) return; ended = true; w.terminate(); air.advertise(addr, null); air.nodes.delete(addr); beacons(); };
  if (now) end();
  else {                                   // it says goodbye to the others first
    w.onmessage = ({ data: m }) => { if (m.type === "packet") send(c, addr, m.to, m.bytes); else if (m.type === "bye") end(); };
    w.postMessage({ type: "quit" }); setTimeout(end, 1000);
  }
  c.el.querySelector("canvas").remove(); c.el.querySelector(".launcher").hidden = false;
  c.el.querySelector(".bar span").textContent = ""; c.el.classList.remove("big");
  if (!now) say(c, "switched off");
  counted();
}

const running = () => consoles.filter((c) => c.worker);
function counted() { const n = running().length; document.querySelectorAll("[data-n]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.n === n))); }
let waves = [];
function setCount(n) {
  waves.forEach(clearTimeout); waves = [];
  const up = running();
  for (const c of up.slice(n)) quit(c);
  consoles.filter((c) => !c.worker).slice(0, Math.max(0, n - up.length)).forEach((c, k) => waves.push(setTimeout(() => boot(c), k * 1300)));
}
document.querySelectorAll("[data-n]").forEach((b) => { b.onclick = () => setCount(+b.dataset.n); });

function speed(c, m) {
  c.speed = m.speed;
  c.el.querySelector(".bar span").textContent = `${Math.min(100, Math.round(m.speed * 100))}% speed`;
  c.el.dataset.ms = m.ms.toFixed(1);
  const all = running();
  slow = all.length > 1 && all.some((x) => x.speed && x.speed < 0.85) ? slow + 1 : 0;
  if (slow === 8 * all.length) say(null, "This device can't run them all at full speed. Try fewer consoles.");
}

// ---------------------------------------------------------------- what happened
function news(c, net) {
  const old = c.net; c.net = net;
  const was = old ? old.state : S.IDLE;
  if (net.state === was) return;
  if (net.state === S.HOSTING && was === S.IDLE) say(c, "opened a lobby");
  if (net.state === S.LOBBY && was === S.JOINING) say(c, `joined as seat ${net.seat + 1}`);
  if (net.state === S.GAME && net.seat === 0) say(c, "started the game");
  if (was === S.GAME && net.state === S.HOSTING) say(c, "went back to the lobby");
  if (net.state === S.ERROR) say(c, "lost the connection");
}
function say(c, text) {
  const li = document.createElement("li");
  if (c) { const b = document.createElement("b"); b.textContent = `Player ${c.i + 1} `; b.style.color = COLORS[c.i]; li.append(b); }
  li.append(text); $("#log").prepend(li);
  while ($("#log").children.length > 12) $("#log").lastChild.remove();
}

// ---------------------------------------------------------------- players
function press(c, mask) { c.pressMask = mask; c.pressUntil = performance.now() + 90; }

// Presses what a person would, on the controller. It knows only what its own NetCart says.
function think(c, now) {
  const b = c.bot, n = c.net, out = { mask: 0, x: 0, y: 0 };
  if (!n || !c.on) return out;
  const hosting = consoles.find((o) => o.net && (o.net.state === S.HOSTING || (o.net.state === S.GAME && o.net.seat === 0)));
  const outside = running().filter((o) => !o.net || ![S.HOSTING, S.LOBBY, S.GAME].includes(o.net.state));
  if (n.state === S.GAME) {
    if (n.seat === 0 && (outside.length || n.seats.filter(Boolean).length < 2)) { if (now > b.at) { press(c, B.START); b.at = now + 1500; } }        // let new ones in
    if (now > b.hop) { if (b.hop) press(c, B.A); b.hop = now + 2500 + Math.random() * 3500; }
    else if (now > b.look) { if (b.look) press(c, Math.random() < .5 ? B.B : B.Z); b.look = now + 6000 + Math.random() * 7000; b.turn = Math.random() < .5 ? -1 : 1; }
    b.angle += b.turn * .03; out.x = Math.cos(b.angle); out.y = Math.sin(b.angle);
    return out;
  }
  b.hop = b.look = 0;
  if (now < b.at) return out;
  const step = (mask, wait) => { press(c, mask); b.at = now + wait; };
  if (n.state === S.ERROR) step(B.A, 600);
  else if (n.state === S.LOBBY) { if (n.seats[n.seat] && !n.seats[n.seat].ready) step(B.A, 900); }
  else if (n.state === S.HOSTING) {
    const guests = n.seats.filter((s, i) => s && i);
    if (guests.length && guests.every((s) => s.ready) && !outside.length) { if (b.go) { step(B.START, 1500); b.go = false; } else { b.go = true; b.at = now + 900; } } else b.go = false;
  } else if (n.state === S.IDLE) {
    b.plan = b.plan && b.plan.length ? b.plan : null;
    if (!b.plan) {
      if (!hosting && running()[0] === c) b.plan = [[B.B, 300], [B.UP, 400], [B.A, 1200]];
      else if (hosting && hosting.net.state === S.HOSTING) b.plan = [[B.B, 300], [B.DOWN, 400], [B.A, 1400], [B.A, 1300]];     // JOIN A GAME, wait for the list, join
      else { b.at = now + 200; return out; }
    }
    const [mask, wait] = b.plan.shift(); step(mask, wait);
  }
  if (n.state !== S.IDLE && n.state !== S.SCANNING) b.plan = null;
  return out;
}

function gamepad() {
  const out = { mask: 0, x: 0, y: 0 };
  for (const g of navigator.getGamepads ? navigator.getGamepads() : []) {
    if (!g || g.mapping !== "standard") continue;
    for (const [k, bit] of Object.entries(PAD)) if (g.buttons[k] && g.buttons[k].pressed) out.mask |= bit;
    const l = Math.hypot(g.axes[0], g.axes[1]); if (l > .15) { out.x = g.axes[0]; out.y = g.axes[1]; }
  }
  return out;
}
const dpad = (m) => [(m & B.RIGHT ? 1 : 0) - (m & B.LEFT ? 1 : 0), (m & B.DOWN ? 1 : 0) - (m & B.UP ? 1 : 0)];

function controllers(now) {
  const g = gamepad(); padBusy = !!(g.mask || g.x || g.y);
  for (const c of running()) {
    let mask = 0, x = 0, y = 0;
    if (c.i === chosen) {
      for (const k of held) mask |= KEYS[k];
      mask |= g.mask; [x, y] = dpad(mask); if (g.x || g.y) { x = g.x; y = g.y; }
      if (held.size || padBusy) c.touched = now;
      if (drag && drag.c === c && drag.moved) { x = drag.sx; y = drag.sy; }
    }
    if (now - c.touched > HANDS_OFF && $("#auto").checked) { const t = think(c, now); x = t.x; y = t.y; }
    if (now < c.pressUntil) mask |= c.pressMask;
    const l = Math.max(1, Math.hypot(x, y)), pad = { type: "pad", mask, ax: Math.round(x / l * 32000), ay: Math.round(y / l * 32000) }, key = `${pad.mask},${pad.ax},${pad.ay}`;
    if (key !== c.padSent) { c.padSent = key; c.worker.postMessage(pad); }
  }
}

addEventListener("keydown", (e) => {
  if (!(e.code in KEYS) || e.ctrlKey || e.metaKey || e.altKey || !$("#intro").hidden) return;
  if (e.target.closest && e.target.closest("button, input, a") && /^(Space|Enter|Arrow)/.test(e.code)) return;
  e.preventDefault(); held.add(e.code);
});
addEventListener("keyup", (e) => held.delete(e.code));
addEventListener("blur", () => held.clear());
// after a click on a button or a slider the keys belong to the game again
addEventListener("pointerup", () => setTimeout(() => { if (document.activeElement && document.activeElement.matches("button, input")) document.activeElement.blur(); }, 0));
document.addEventListener("visibilitychange", () => { for (const c of running()) c.worker.postMessage({ type: "pause", on: document.hidden }); held.clear(); if (audio) audio.node.port.postMessage({ paused: document.hidden }); });

// ---------------------------------------------------------------- the picture of the network
const net = $("#net"), g2 = net.getContext("2d");
function drawNet(now) {
  const k = devicePixelRatio || 1, w = net.clientWidth, h = net.clientHeight;
  if (net.width !== Math.round(w * k)) { net.width = Math.round(w * k); net.height = Math.round(h * k); }
  g2.setTransform(k, 0, 0, k, 0, 0); g2.clearRect(0, 0, w, h);
  const at = (i) => [i & 1 ? w - 24 : 24, i > 1 ? h - 34 : 34];
  const host = consoles.find((c) => c.net && c.net.seat === 0 && [S.HOSTING, S.GAME].includes(c.net.state));
  g2.lineWidth = 2; g2.strokeStyle = "#2c3e5e";
  if (host) for (const c of consoles) if (c !== host && c.net && (c.net.state === S.LOBBY || c.net.state === S.GAME)) { g2.beginPath(); g2.moveTo(...at(host.i)); g2.lineTo(...at(c.i)); g2.stroke(); }
  for (let i = dots.length - 1; i >= 0; i--) {
    const d = dots[i], t = (now - d.at) / d.life;
    if (t >= (d.gone ? .6 : 1)) { dots.splice(i, 1); continue; }
    if (calm) continue;
    const [x0, y0] = at(d.from), [x1, y1] = at(d.to), l = Math.hypot(x1 - x0, y1 - y0) || 1, ox = (y1 - y0) / l * 4, oy = -(x1 - x0) / l * 4;     // each way on its own side
    g2.fillStyle = d.gone ? "#ff7b72" : d.kind === 0x20 ? COLORS[d.from] : "#dfe7f3"; g2.globalAlpha = d.gone ? 1 - t / .6 : 1;
    g2.beginPath(); g2.arc(x0 + (x1 - x0) * t + ox, y0 + (y1 - y0) * t + oy + (d.gone ? t * t * 40 : 0), d.kind === 0x20 ? 2.2 : 3, 0, 7); g2.fill(); g2.globalAlpha = 1;
  }
  g2.font = "600 14px system-ui, sans-serif"; g2.textAlign = "center"; g2.textBaseline = "middle";
  for (const c of consoles) {
    const [x, y] = at(c.i);
    g2.beginPath(); g2.arc(x, y, 17, 0, 7); g2.fillStyle = c.worker ? COLORS[c.i] : "#121c2e"; g2.fill(); g2.lineWidth = 2; g2.strokeStyle = c === host ? "#fff" : c.worker ? COLORS[c.i] : "#2c3e5e"; g2.stroke();
    g2.fillStyle = c.worker ? "#0b1220" : "#9aa8bf"; g2.fillText(c.i + 1, x, y + .5);
  }
  if (host) { g2.font = "13px system-ui, sans-serif"; g2.fillStyle = "#e6ecf5"; const [x, y] = at(host.i); g2.fillText("host", x, y + (host.i > 1 ? 26 : -25)); }
}
let counts = [];
setInterval(() => {
  counts.push({ ...count }); if (counts.length > 3) counts.shift();
  const a = counts[0], s = Math.max(1, counts.length - 1), sent = Math.round((count.sent - a.sent) / s);
  $("#flow").textContent = sent ? `${sent} packets/s, ${Math.round((count.lost - a.lost) / s)} lost` : "No traffic yet";
}, 1000);
const dials = () => { $("#delay-now").textContent = `${$("#delay").value} ms`; $("#loss-now").textContent = `${$("#loss").value}%`; };
$("#delay").oninput = $("#loss").oninput = dials; dials();

function frame(now) { controllers(performance.now()); drawNet(performance.now()); requestAnimationFrame(frame); }

// ---------------------------------------------------------------- sound: of the chosen console
let audio = null;
function startSound() {
  if (audio || startSound.tried || !self.AudioContext || !self.AudioWorkletNode) return;
  startSound.tried = true;
  const ac = new AudioContext({ sampleRate: 44100, latencyHint: "interactive" }); ac.resume();
  ac.audioWorklet.addModule("audio-worklet.js").then(() => {
    const node = new AudioWorkletNode(ac, "ring-player", { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(ac.destination); node.port.postMessage({ volume: .7 }); audio = { ac, node };
  }).catch(() => say(null, "Sound can't play in this browser."));
}
$("#sound").onchange = () => { if (audio) audio.node.port.postMessage({ clear: true }); };

// ---------------------------------------------------------------- the start
async function load() {
  const get = async (f) => { const r = await fetch(f); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.arrayBuffer(); };
  if (!HTMLCanvasElement.prototype.transferControlToOffscreen) throw new Error("this browser is too old");
  const [rom, wasm] = await Promise.all([get("netcart_demo.bin"), get("core/n64.wasm").then((b) => WebAssembly.compile(b))]);
  files = { rom, wasm };
  const b = $("#start"); b.disabled = false; b.textContent = "Start the demo"; b.focus();
  b.onclick = () => { $("#intro").hidden = true; b.blur(); startSound(); setCount((navigator.hardwareConcurrency || 4) >= 4 ? 4 : 2); };
}
choose(consoles[0]); counted(); requestAnimationFrame(frame);
load().catch((e) => { $("#start").hidden = true; $("#problem").hidden = false; $("#problem").textContent = `The simulator could not load (${e.message}).`; });
