// The page of the browser version: the start screen, the picture, the sound and
// the menus. worker.js runs the emulator.
"use strict";
/* global Store, NetCartInput, ControlsMenu */

const $ = (s) => document.querySelector(s);
const { title: TITLE, save: SAVE_NAME } = document.body.dataset;
const canvas = $("#screen"), ctx2d = canvas.getContext("2d", { alpha: false });

// ---------------------------------------------------------------- settings
const settings = { keys: {}, pads: {}, volume: 0.8, showSpeed: false, opx: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem("netcart-web") || "{}")); } catch (e) { /* not allowed to keep any */ }
function save(part) {
  Object.assign(settings, part);
  try { localStorage.setItem("netcart-web", JSON.stringify(settings)); } catch (e) { /* they last until the tab closes */ }
}

const input = new NetCartInput.Input(settings.keys, settings.pads), rumble = new NetCartInput.Rumble();
const controls = new ControlsMenu({ input, save });
let worker = null, started = false, paused = false, audio = null, aspect = 4 / 3, threadedNow = false;
let picture = null, drawn = null, romBytes = null, slowFor = 0, toldSlow = false;

// ---------------------------------------------------------------- which way to play
// Full speed needs SharedArrayBuffer, so an isolated page. itch.io has a setting
// for it. Without it the game can still have that in a tab of its own, with the
// help of coi-sw.js; inside the page only the slower core runs.
const framed = window.top !== window.self;
const canThread = () => self.crossOriginIsolated && typeof SharedArrayBuffer === "function";

async function prepare() {
  if (canThread()) return;
  if (framed) {
    $("#new-tab").href = location.href; $("#new-tab").hidden = false;
    $("#play").textContent = "Play right here (slower)"; $("#play").classList.remove("primary");
    $("#start-note").textContent = "In its own tab the game can use more of your processor. The two keep separate saves.";
    return;
  }
  if (!navigator.serviceWorker || sessionStorage.getItem("isolating")) return;      // tried already
  try {
    $("#play").disabled = true;
    sessionStorage.setItem("isolating", "1");
    await navigator.serviceWorker.register("coi-sw.js");
    await navigator.serviceWorker.ready;
    location.reload();
  } catch (e) { $("#play").disabled = false; }
}

// ---------------------------------------------------------------- starting
function showError(text) { $("#error").textContent = text; $("#error").hidden = !text; }

async function loadRom() {
  if (romBytes) return romBytes;
  const r = await fetch("game.bin");
  if (!r.ok) throw new Error(`The game could not be loaded (${r.status}).`);
  // game.bin is the ROM, gzipped
  const total = +document.body.dataset.size || 1, parts = [];
  let got = 0;
  const bar = $("#progress i");
  $("#progress").hidden = false;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length;
    bar.style.width = `${Math.min(100, got / total * 100)}%`;
  }
  const blob = new Blob(parts);
  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  const rom = head[0] === 0x1f && head[1] === 0x8b ? blob.stream().pipeThrough(new DecompressionStream("gzip")) : blob;     // a server may have unpacked it
  romBytes = await new Response(rom).arrayBuffer();
  return romBytes;
}

async function play(threaded = canThread()) {
  showError(""); $("#play").disabled = true;
  openAudio(44100);                          // here, while the browser still counts the click
  try {
    const rom = (await loadRom()).slice(0);
    $("#start-note").textContent = "Starting…";
    const w = worker = new Worker("worker.js");
    w.onmessage = (e) => { if (worker === w) onWorker(e.data); };
    w.onerror = (e) => { if (worker === w) failed(threaded, e.message || "The emulator stopped."); };
    w.postMessage({ type: "start", rom, saveName: SAVE_NAME, threaded, opx: settings.opx }, [rom]);
    // a threaded core that shows nothing is stuck
    if (threaded) setTimeout(() => { if (worker === w && !picture) failed(true, "no picture"); }, 25000);
  } catch (e) { stop(); showError(e.message); }
}

function failed(threaded, text) {
  const running = started && picture;
  stop();
  if (threaded && !running) { console.warn("threaded core:", text); play(false); return; }
  showError(text);
}

function stop() {
  if (worker) worker.terminate();
  worker = null; started = false; picture = drawn = null; paused = false;
  rumble.stop();
  if (audio) audio.node.port.postMessage({ clear: true });
  $("#pause").hidden = true; $("#game").hidden = true; $("#start").hidden = false;
  $("#play").disabled = false; $("#progress").hidden = true; $("#start-note").textContent = "";
  input.enabled = true;
}

function onWorker(m) {
  switch (m.type) {
  case "started":
    started = true; aspect = m.aspect; threadedNow = m.threaded;
    if (audio && audio.ac.sampleRate !== m.sampleRate) openAudio(m.sampleRate);
    $("#start").hidden = true; $("#game").hidden = false;
    $("#pause-core").textContent = m.threaded ? "Emulator: Mupen64Plus, threaded" : "Emulator: Mupen64Plus, single-threaded (slower)";
    if (document.activeElement) document.activeElement.blur();
    fit(); wake();
    toast("Esc opens the menu", 4000);
    break;
  case "picture": picture = m; break;
  case "audio": if (audio && audio.node) audio.node.port.postMessage({ samples: m.samples }, [m.samples.buffer]); break;
  case "rumble": if (!paused) rumble.play(m); break;
  case "status": status(m); break;
  case "saved": $("#save-warning").hidden = true; break;
  case "no-saving": warnNoSaving(); toast("This browser does not let the game keep your save. Download it from the menu before you leave.", 9000); break;
  case "error": failed(threadedNow || canThread(), m.text); break;
  }
}

function status({ speed, ms }) {
  $("#hud-speed").textContent = settings.showSpeed ? `${Math.round(speed * 100)}%, ${ms.toFixed(1)} ms` : "";
  slowFor = speed < 0.85 ? slowFor + 1 : 0;
  if (slowFor > 12 && !toldSlow) { toldSlow = true; toast("This device runs the browser version in slow motion. The download plays much faster.", 9000); }
}

// ---------------------------------------------------------------- picture
function fit() {
  const w = Math.min(innerWidth, innerHeight * aspect);
  canvas.style.width = `${Math.floor(w)}px`; canvas.style.height = `${Math.floor(w / aspect)}px`;
}
function tick() {
  requestAnimationFrame(tick);
  if (!started) return;
  const p = input.read();
  worker.postMessage({ type: "input", ...p, pads: settings.opx ? NetCartInput.readPads(!input.enabled) : null });
  if (picture && picture !== drawn) {
    if (canvas.width !== picture.w || canvas.height !== picture.h) { canvas.width = picture.w; canvas.height = picture.h; }
    ctx2d.putImageData(new ImageData(picture.data, picture.w, picture.h), 0, 0);
    drawn = picture;
  }
}

// ---------------------------------------------------------------- sound
function openAudio(rate) {
  if (audio) { if (audio.ac.sampleRate === rate) { audio.ac.resume(); return; } audio.ac.close(); }
  let mine = null;
  try {
    const ac = new AudioContext({ sampleRate: rate, latencyHint: "interactive" });
    mine = audio = { ac, node: null };
    ac.resume();
    ac.audioWorklet.addModule("audio-worklet.js").then(() => {
      if (audio !== mine) return;
      const node = new AudioWorkletNode(ac, "ring-player", { numberOfInputs: 0, outputChannelCount: [2] });
      node.connect(ac.destination);
      node.port.postMessage({ volume: settings.volume });
      mine.node = node;
    }).catch((e) => console.warn("no sound:", e));
  } catch (e) { console.warn("no sound:", e); audio = null; }
}
// a browser may still hold the sound back until a key or click in the page
const wake = () => { if (audio && audio.ac.state === "suspended" && !paused) audio.ac.resume(); };
addEventListener("pointerdown", wake); addEventListener("keydown", wake);

// ---------------------------------------------------------------- save
function warnNoSaving() {
  $("#save-warning").textContent = "This browser does not let the game keep your save here (often because third-party cookies are blocked). Download your save before you leave.";
  $("#save-warning").hidden = false;
}
async function checkSaving() {
  // a frame marked credentialless forgets everything when the page closes
  if (window.credentialless) return warnNoSaving();
  try { await Store.open(); } catch (e) { return warnNoSaving(); }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
// the save of the running game, or the stored one
function currentSave() {
  if (!started) return Store.readSave(SAVE_NAME).catch(() => null);
  return new Promise((ok) => {
    const w = worker, on = (e) => { if (e.data.type === "save") { w.removeEventListener("message", on); ok(e.data.bytes); } };
    w.addEventListener("message", on); w.postMessage({ type: "save-now" });
  });
}
async function openSaves() {
  $("#saves").hidden = false; $("#saves-message").textContent = "";
  const b = await currentSave(), any = !!b && b.some((x) => x);
  $("#saves-state").textContent = any ? "There is a save in this browser." : "There is no save here yet.";
  $("#save-download").disabled = !any;
}
$("#save-download").onclick = async () => {
  const b = await currentSave();
  if (!b) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([b])); a.download = SAVE_NAME; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
$("#save-upload").onclick = () => $("#save-file").click();
$("#save-file").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = "";
  if (!f) return;
  const say = (t) => { $("#saves-message").textContent = t; }, b = new Uint8Array(await f.arrayBuffer());
  // the core's save file is one block with every kind of N64 save memory in it
  if (b.length !== 0x48800) return say("This is not a save from this page or from NetCart Desktop.");
  if (!confirmLoad(f.name)) return;
  try {
    const running = started;
    if (running) stop();                     // or the game would write its own save over it
    await Store.writeSave(SAVE_NAME, b);
    if (running) { closeAll(); play(); } else openSaves().then(() => say("Loaded."));
  } catch (err) { say("This browser does not let the game keep a save here."); }
};
// asks in the dialog itself: the second click on the same file loads it
let asked = "";
function confirmLoad(name) {
  if (asked === name || $("#save-download").disabled) { asked = ""; return true; }
  asked = name;
  $("#saves-message").textContent = "This replaces the save you have here. Choose the same file again to go ahead.";
  return false;
}

// ---------------------------------------------------------------- menus
const OVERLAYS = ["#saves", "#about"];
function closeAll() { controls.close(); for (const o of OVERLAYS) $(o).hidden = true; }
const anyOpen = () => controls.isOpen || OVERLAYS.some((o) => !$(o).hidden);

function pause(on = !paused) {
  if (!started) return;
  paused = on;
  $("#pause").hidden = !on; input.enabled = !on;
  worker.postMessage({ type: "pause", on });
  if (audio) { if (on) audio.ac.suspend(); else audio.ac.resume(); }
  if (on) { rumble.stop(); $("[data-act=resume]").focus(); } else if (document.activeElement) document.activeElement.blur();
}
input.onMenu = () => { if (anyOpen()) closeAll(); else pause(); };

function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => toast("Fullscreen is not allowed here.", 3000));
}
const ACTIONS_OF = {
  menu: () => pause(true), resume: () => pause(false), close: closeAll, fullscreen,
  controls: () => controls.open(), saves: openSaves, about: () => { $("#about").hidden = false; },
  reset: () => { worker.postMessage({ type: "reset" }); pause(false); },
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]");
  if (b) ACTIONS_OF[b.dataset.act]();
});
addEventListener("keydown", (e) => { if (controls.key(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener("visibilitychange", () => { if (document.hidden && started && !paused) pause(true); });
addEventListener("resize", fit);

let toastT = 0, cursorT = 0;
function toast(text, ms) {
  $("#toast").textContent = text; $("#toast").hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { $("#toast").hidden = true; }, ms);
}
$("#game").addEventListener("mousemove", () => {
  $("#game").classList.add("cursor"); clearTimeout(cursorT);
  cursorT = setTimeout(() => $("#game").classList.remove("cursor"), 1500);
});

$("#volume").value = settings.volume; $("#show-speed").checked = settings.showSpeed; $("#opx").checked = settings.opx;
$("#volume").addEventListener("input", () => { save({ volume: +$("#volume").value }); if (audio && audio.node) audio.node.port.postMessage({ volume: settings.volume }); });
$("#show-speed").onchange = () => save({ showSpeed: $("#show-speed").checked });
$("#opx").onchange = () => save({ opx: $("#opx").checked });
$("#play").onclick = () => play();
document.title = TITLE;
prepare(); checkSaving();
requestAnimationFrame(tick);
