// NetCart Desktop window: the launcher, the game screen and the menus.
// The emulator runs in emu-worker.js; this file draws its frames, plays its
// audio and sends it the controller state.
"use strict";
/* global host, Recorder, Recordings, NetCartInput, NetCartXid, ControlsMenu, PadNames, PadTest, PadNav */

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const SESSION = ["idle", "hosting a lobby", "searching", "joining", "in lobby", "in game", "error"];

let settings, paths, input, controls, padTest, padNav;
const rumble = new NetCartInput.Rumble();
let recorder, recordings;
let worker = null, session = null;     // session: { mode, started, net... }
let frame = null, audio = null, paused = false;
const CORE_NOTES = {
  auto: "ares for homebrew, Mupen64Plus for commercial games.",
  ares: "Fastest. Draws on your graphics card and needs Vulkan. Commercial games are not tested on it yet.",
  mupen: "Runs on any PC, but slower with homebrew.",
};
const PICTURE_NOTES = {
  1: "As a real N64 draws it.",
  2: "Sharper 3D: twice the lines and columns. Needs the ares core and a graphics card.",
  "2s": "For medium graphics cards: drawn at 4x and averaged down to 2x. Smooth edges, less flicker. Needs the ares core.",
  4: "Sharpest 3D: 1280 x 960 in most games. Needs the ares core and a good graphics card. If a game slows down, choose 2x.",
  "4s": "For high-end graphics cards, the best picture: drawn at 8x and averaged down to 4x. Needs the ares core.",
};
const CORE_NAMES = { native: "ares", threaded: "Mupen64Plus", "single-threaded": "Mupen64Plus (single-threaded)" };
const canvas = $("#screen"), ctx2d = canvas.getContext("2d", { alpha: false });

// ---------------------------------------------------------------- launcher
async function init() {
  settings = await host.getSettings();
  paths = await host.paths();
  input = new NetCartInput.Input(settings.keys, settings.pads);
  const xid = NetCartInput.Input.extra = new NetCartXid.XidPads(navigator.usb);
  controls = new ControlsMenu({ input, save });
  NetCartInput.Input.models = new NetCartInput.PadModels(host.identifyPad, () => { controls.draw(); padTest.build(); });
  padTest = new PadTest({ input, names: PadNames, xid });
  recorder = new Recorder({ changed: showRecorder, say: toast });
  recordings = new Recordings({ folder: () => settings.recordDir, busy: () => recorder.file, volume: () => settings.volume });
  input.onCapture = (what) => { if (session && session.started) act(what); };
  // a recording is finished before the window closes
  addEventListener("beforeunload", (e) => { if (recorder.recording) { e.preventDefault(); recorder.end().then(() => close()); } });
  padNav = new PadNav({ input, asking: () => (controls.isOpen && controls.waiting ? controls.waiting.device : null),
    start: async (rom) => { if (rom && rom !== settings.rom) await pickRom(rom); launch(settings.mode || "offline"); },
    tab: (by) => { const all = $$(".mode"), at = all.findIndex((b) => b.dataset.mode === settings.mode); selectMode(all[(at + by + all.length) % all.length].dataset.mode); } });
  input.onMenu = () => { if (session && session.started) togglePause(); };

  $("#version").textContent = `v${paths.version}`;
  $("#rom").value = settings.rom || "";
  $("#name").value = settings.name || "";
  $("#port").value = settings.port || 6464;
  $("#join-address").value = settings.joinAddress || "";
  if (!CORE_NOTES[settings.core]) settings.core = "auto";
  $("#core").value = settings.core;
  const coreNote = () => { $("#core-note").textContent = CORE_NOTES[settings.core]; };
  coreNote();
  $("#core").addEventListener("change", () => { settings.core = $("#core").value; coreNote(); save({ core: settings.core }); });
  settings.picture = PICTURE_NOTES[settings.picture] ? String(settings.picture) : "1";
  $("#picture").value = settings.picture;
  const pictureNote = () => { $("#picture-note").textContent = settings.picture !== "1" && settings.core === "mupen" ? "Mupen64Plus draws the original picture. Choose ares for HD." : PICTURE_NOTES[settings.picture]; };
  pictureNote();
  $("#picture").addEventListener("change", () => { settings.picture = $("#picture").value; pictureNote(); save({ picture: settings.picture }); });
  $("#core").addEventListener("change", pictureNote);
  if (!["off", "on", "simulate"].includes(settings.opx)) settings.opx = "off";
  $("#opx").value = settings.opx;
  $("#opx").addEventListener("change", () => save({ opx: $("#opx").value }));
  if (![0, 15, 30, 60].includes(settings.quickCapture)) settings.quickCapture = 0;
  $("#quick-capture").value = settings.quickCapture;
  $("#quick-capture").addEventListener("change", () => save({ quickCapture: +$("#quick-capture").value }));
  const showDir = async () => { $("#record-dir").textContent = await host.recordDir(settings.recordDir); };
  showDir();
  $("#choose-record-dir").onclick = async () => { const d = await host.chooseRecordDir(settings.recordDir); if (d) { await save({ recordDir: d }); showDir(); } };
  for (const id of ["#open-record-dir", "#recordings-folder"]) $(id).onclick = () => host.openRecordDir(settings.recordDir);
  $("#show-recordings").onclick = () => recordings.open();
  $("#volume").value = settings.volume;
  $("#show-fps").checked = settings.showFps;

  const ips = await host.addresses();
  const portNow = () => $("#port").value || 6464;
  const showIps = () => {
    $("#local-ips").innerHTML = ips.length
      ? ips.map((a) => `<li title="${a.name}">${a.address}:${portNow()}</li>`).join("")
      : "<li>no network found</li>";
  };
  showIps(); $("#port").addEventListener("input", showIps);
  renderRecent();

  $("#choose-rom").onclick = async () => {
    const f = await host.chooseRom();
    if (f) await pickRom(f);
  };
  $("#choose-dir").onclick = async () => {
    const d = await host.chooseRomDir();
    if (d) { await save({ romDir: d }); $("#rom-filter").value = ""; loadLibrary(); }
  };
  $("#rescan").onclick = () => loadLibrary();
  $("#rom-filter").addEventListener("input", renderLibrary);
  loadLibrary();
  $("#name").addEventListener("change", () => save({ name: $("#name").value.trim() }));
  $$(".mode").forEach((b) => b.onclick = () => selectMode(b.dataset.mode));
  $$(".go").forEach((b) => b.onclick = () => launch(b.dataset.go));
  $("#join-address").addEventListener("keydown", (e) => { if (e.key === "Enter") launch("join"); });
  $("#show-controls").onclick = () => controls.open();
  $("#show-pad-test").onclick = () => padTest.open();
  selectMode(settings.mode || "offline");

  $("#pause").addEventListener("click", (e) => { if (e.target.id === "pause") togglePause(false); });
  $$("[data-act]").forEach((b) => b.onclick = () => act(b.dataset.act));
  $("#volume").addEventListener("input", () => {
    settings.volume = +$("#volume").value;
    if (audio) audio.node.port.postMessage({ volume: settings.volume });
  });
  $("#volume").addEventListener("change", () => save({ volume: settings.volume }));
  $("#show-fps").addEventListener("change", () => save({ showFps: $("#show-fps").checked }));

  addEventListener("keydown", (e) => {
    if (padNav.key(e) || padTest.key(e) || recordings.key(e) || controls.key(e)) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.code === "F11") { e.preventDefault(); host.fullscreen(); }
  }, true);
  addEventListener("resize", fit);
  let hideT = 0;
  $("#game").addEventListener("mousemove", () => {
    $("#game").classList.add("cursor"); clearTimeout(hideT);
    hideT = setTimeout(() => $("#game").classList.remove("cursor"), 1500);
  });
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- ROM library
let library = [];
async function loadLibrary() {
  const dir = settings.romDir;
  $("#rom-dir").value = dir || "";
  $("#rescan").hidden = !dir; $("#library").hidden = !dir;
  if (!dir) return;
  $("#rom-note").textContent = "Looking for ROMs…";
  const r = await host.listRoms(dir);
  library = r.roms;
  renderLibrary();
  if (r.error) $("#rom-note").textContent = r.error;
}

function renderLibrary() {
  const q = $("#rom-filter").value.trim().toLowerCase();
  const shown = library.filter((r) => !q || r.title.toLowerCase().includes(q) || r.file.toLowerCase().includes(q));
  const list = $("#rom-list");
  list.textContent = "";
  for (const r of shown) {                  // names come from files: text only, never HTML
    const b = document.createElement("button");
    b.type = "button"; b.className = "rom-item"; b.title = r.path; b.dataset.path = r.path;
    b.setAttribute("role", "option"); b.setAttribute("aria-selected", String(r.path === settings.rom));
    const t = document.createElement("b"); t.textContent = r.title || r.file;
    const f = document.createElement("small"); f.textContent = r.file;
    b.append(t, f);
    if (r.netcart) { const n = document.createElement("span"); n.className = "tag"; n.textContent = "NetCart"; b.append(n); }
    b.onclick = () => pickRom(r.path);
    b.ondblclick = async () => { await pickRom(r.path); launch(settings.mode || "offline"); };
    list.append(b);
  }
  const net = library.filter((r) => r.netcart).length;
  $("#rom-note").textContent = !library.length ? "No N64 ROMs (.z64, .n64, .v64) in this folder."
    : `${q ? `${shown.length} of ` : ""}${library.length} ROM${library.length === 1 ? "" : "s"}` +
      (net ? `, ${net} with NetCart online play` : "");
}

async function pickRom(p) {
  $("#rom").value = p;
  await save({ rom: p });
  $$(".rom-item").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.path === p)));
}

async function save(part) { Object.assign(settings, part); settings = await host.setSettings(settings); }

function selectMode(mode) {
  $$(".mode").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === mode)));
  $$(".panel").forEach((p) => { p.hidden = p.dataset.panel !== mode; });
  settings.mode = mode;
}

function renderRecent() {
  const list = settings.recentServers || [];
  $("#recent").innerHTML = list.map((s) => `<button type="button" data-addr="${s}">${s}</button>`).join("");
  $$("#recent button").forEach((b) => b.onclick = () => { $("#join-address").value = b.dataset.addr; });
}

function parseAddress(text) {
  const t = text.trim();
  const m = /^([A-Za-z0-9.-]+)(?::(\d{1,5}))?$/.exec(t);
  if (!m) return null;
  const port = m[2] ? +m[2] : 6464;
  if (port < 1 || port > 65535) return null;
  return { host: m[1], port };
}

function launchError(text) {
  const el = $("#launch-error");
  el.textContent = text; el.hidden = !text;
}

let launching = false;
async function launch(mode, compat) {
  if (launching || session) return;
  launching = true;
  try { await startGame(mode, compat); } finally { launching = false; }
}

async function startGame(mode, compat) {
  launchError("");
  const rom = $("#rom").value;
  if (!rom) return launchError("Choose a ROM first.");
  const name = $("#name").value.trim();
  const opts = { mode, name };
  if (mode === "host") {
    const port = +$("#port").value;
    if (!(port >= 1024 && port <= 65535)) return launchError("Choose a UDP port from 1024 to 65535.");
    opts.port = port;
  } else if (mode === "join") {
    const a = parseAddress($("#join-address").value);
    if (!a) return launchError("Enter the host's address, like 203.0.113.7:6464 or myhost.example.com.");
    Object.assign(opts, a);
  }
  let romData;
  try { romData = await host.readRom(rom); }
  catch (e) { return launchError(`Could not read the ROM: ${e.message}`); }

  const part = { mode, name, rom };
  if (mode === "host") part.port = opts.port;
  if (mode === "join") {
    const s = `${opts.host}${opts.port === 6464 ? "" : ":" + opts.port}`;
    part.joinAddress = $("#join-address").value.trim();
    part.recentServers = [s, ...(settings.recentServers || []).filter((x) => x !== s)].slice(0, 6);
  }
  await save(part); renderRecent();

  $$(".go").forEach((b) => { b.disabled = true; });
  session = { mode, started: false, opts, compat: !!compat, rom, romName: rom.split(/[\\/]/).pop() };
  // the first time on a Mac: a trial of ares, see engine:works in main.js
  const trying = setTimeout(() => toast("Trying the fast ares core on this Mac. It happens once and can take a few minutes.", 180000), 1500);
  let picture = settings.picture;
  const works = (p) => host.aresWorks(paths.native, rom, settings.aresWorks, p);
  let aresWorks = settings.core === "mupen" || !!compat || await works(picture);
  while (!aresWorks && picture !== "1") { picture = /s$/.test(picture) ? picture.slice(0, -1) : "1"; aresWorks = await works(picture); }
  clearTimeout(trying); $("#toast").hidden = true;
  if (typeof aresWorks === "string") await save({ aresWorks });
  worker = new Worker("emu-worker.js");
  worker.onmessage = (e) => onWorker(e.data);
  worker.onerror = (e) => onWorker({ type: "error", text: e.message || "The emulator stopped." });
  // A canvas the worker can draw on with WebGL, for games on the hardware
  // renderer (GLideN64): commercial games. A canvas hands over its drawing
  // only once, so each session gets a new one.
  const glCanvas = newGlCanvas();
  const transfer = [romData];
  if (glCanvas) transfer.push(glCanvas);
  worker.postMessage({ type: "start", paths, compat: !!compat, core: settings.core, aresWorks: !!aresWorks, picture, wantedPicture: settings.picture, opx: settings.opx, rom: romData, romName: session.romName, glCanvas, ...opts }, transfer);
}

function newGlCanvas() {
  const old = $("#gl-screen"), c = document.createElement("canvas");
  c.id = "gl-screen"; c.hidden = true;
  old.replaceWith(c);
  try { return c.transferControlToOffscreen(); } catch (e) { return null; }
}

// ---------------------------------------------------------------- session
function onWorker(m) {
  if (!session) return;
  switch (m.type) {
  case "started":
    session.started = true; session.port = m.port;
    input.holdBack();
    $$(".go").forEach((b) => { b.disabled = false; });
    $("#launcher").hidden = true; $("#game").hidden = false;
    host.setTitle(session.romName.replace(/\.[^.]+$/, ""));
    startAudio(m.sampleRate);
    session.aspect = m.aspect;
    if (session.mode === "host") toast(`Hosting on UDP port ${m.port}. Open the game's NetCart menu and host a lobby.`, 6000);
    if (session.mode === "join") toast(`Connecting to ${session.opts.host}:${session.opts.port}…`, 3000);
    fit();
    startRecorder(m);
    break;
  case "core":
    session.core = m.name;
    $("#pause-core").textContent = `Core: ${CORE_NAMES[m.name] || m.name}${m.picture && m.picture !== "1" ? `, HD picture ${parseInt(m.picture, 10)}x${/s$/.test(m.picture) ? ", supersampled" : ""}` : ""}`;
    // a fast core that shows nothing for 10 s is stuck: play on the
    // single-threaded core instead (HD has more to prepare: 20 s)
    if (m.name !== "single-threaded") {
      const s = session;
      setTimeout(() => {
        if (session !== s || s.gotFrame) return;
        endSession();
        toast("The fast emulator core did not start on this PC; using single-threaded Mupen64Plus.", 6000);
        setTimeout(() => launch(s.mode, true), 2000);
      }, m.picture && m.picture !== "1" ? 20000 : 10000);
    }
    break;
  case "note": toast(m.text, 6000); break;
  case "rumble": if (!paused || session.mode !== "offline") rumble.play(m); break;
  case "rumble-stop": rumble.stop(); break;
  case "frame": pictureBack(); frame = m; session.gotFrame = true; break;
  // the last picture stays; the recorder shows it for longer (after it has got it)
  case "again": if (recorder.on && recorder.worker) { if (frame) (frame.again = frame.again || []).push(m.at); else recorder.again(m.at); } break;
  case "renderer":
    // the hardware renderer draws on #gl-screen itself
    session.hw = m.hw; if (m.hw) session.gotFrame = true;
    canvas.hidden = m.hw; $("#gl-screen").hidden = !m.hw;
    break;
  case "audio": if (audio) audio.node.port.postMessage({ samples: m.samples }, [m.samples.buffer]); break;
  case "status": showStatus(m); break;
  case "log": console.log(m.text); break;
  case "error":
    console.error(`the emulator stopped: ${m.text}`);
    if (session.started) { endSession(); launchError(m.text); }
    else { endSession(); launchError(m.text); }
    break;
  case "stopped": if (worker) { worker.terminate(); worker = null; } break;
  }
}

function endSession() {
  if (worker) {
    const w = worker;
    // a recording is on the disk before the emulator ends
    if (recorder.recording) w.postMessage({ type: "pause", on: true });
    recorder.end().then(() => { w.postMessage({ type: "stop" }); setTimeout(() => w.terminate(), 1500); });
    worker = null;
  }
  stopAudio(); rumble.stop();
  session = null; frame = null; paused = false;
  canvas.hidden = false; $("#gl-screen").hidden = true;
  input.enabled = true;
  $("#pause").hidden = true; controls.close(); padTest.close(); recordings.close();
  $("#game").hidden = true; $("#launcher").hidden = false;
  $$(".go").forEach((b) => { b.disabled = false; });
  $("#hud-net").textContent = ""; $("#hud-fps").textContent = "";
  host.setTitle("");
  host.fullscreen(false);
}

function togglePause(on) {
  if (!session || !session.started) return;
  paused = on === undefined ? !paused : on;
  $("#pause").hidden = !paused;
  input.enabled = !paused;
  if (!paused) input.holdBack();
  // online play cannot stop the console: the others would time out
  if (session.mode === "offline") worker.postMessage({ type: "pause", on: paused });
  if (paused) $("[data-act=resume]").focus();
}

function act(a) {
  if (a === "resume") togglePause(false);
  else if (a === "record") { recorder.toggle(); if (paused) togglePause(false); }
  else if (a === "clip") { recorder.clip(); if (paused) togglePause(false); }
  else if (a === "recordings") recordings.open();
  else if (a === "close-recordings") recordings.close();
  else if (a === "close-recording") recordings.closeVideo();
  else if (a === "fullscreen") host.fullscreen();
  else if (a === "controls") controls.open();
  else if (a === "close-controls") controls.close();
  else if (a === "pad-test") { controls.close(); padTest.open(); }
  else if (a === "close-pad-test") padTest.close();
  else if (a === "reset") { if (worker) worker.postMessage({ type: "reset" }); togglePause(false); }
  else if (a === "quit") endSession();
}

async function startRecorder(m) {
  const s = session, dir = await host.recordDir(settings.recordDir), name = s.romName.replace(/\.[^.]+$/, "");
  const game = await host.romTitle(s.rom) || name;
  if (session !== s || !worker) return;
  recorder.start(worker, { rate: m.sampleRate, aspect: m.aspect || 4 / 3, name, game, dir, keep: settings.quickCapture });
}
function showRecorder() {
  const { recording, seconds, keep, worker: there } = recorder;
  $("#hud-rec").textContent = recording ? `● REC ${Recorder.time(seconds)}` : "";
  $("[data-act=record]").textContent = recording ? "Stop recording" : "Start recording";
  $("[data-act=clip]").textContent = `Save the last ${keep || 30} seconds`;
  $("[data-act=clip]").hidden = !there || !keep;
}

let toastT = 0;
function toast(text, ms) {
  const t = $("#toast");
  t.textContent = text; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms || 3000);
}

function showStatus(m) {
  const fpsEl = $("#hud-fps");
  // with ares: the pictures a second the game really shows, and the emulator's speed
  const speed = Math.min(100, Math.round(m.fps / m.target * 100));
  fpsEl.textContent = !settings.showFps ? "" : m.pictures == null ? `${m.fps.toFixed(0)} fps` : `${m.pictures.toFixed(0)} fps, speed ${speed}%`;
  fpsEl.className = m.fps < m.target * 0.9 ? "warn" : "";
  const n = m.net, el = $("#hud-net");
  if (!n) { el.textContent = ""; $("#pause-net").textContent = "Offline"; return; }
  let text, cls;
  if (n.full) { text = "Host is full"; cls = "bad"; }
  else if (!n.connected) { text = session.mode === "host" ? "Starting host…" : "Connecting…"; cls = "warn"; }
  else if (session.mode === "host") { text = `Hosting :${n.port} · ${n.hubPlayers} connected`; cls = "ok"; }
  else { text = `Online · ${n.rtt} ms`; cls = n.rtt > 150 ? "warn" : "ok"; }
  if (n.connected && n.state >= 1 && n.state <= 5) text += ` · ${SESSION[n.state]}${n.state >= 4 || n.state === 1 ? ` (${n.players}/4)` : ""}`;
  el.textContent = text; el.className = cls;
  $("#pause-net").textContent = session.mode === "host"
    ? `Hosting on UDP port ${n.port}. Online games keep running while this menu is open.`
    : `Connected to ${session.opts.host}:${session.opts.port}. Online games keep running while this menu is open.`;
}

// ---------------------------------------------------------------- video
function fit() {
  if (!session) return;
  const W = innerWidth, H = innerHeight, aspect = session.aspect || 4 / 3;
  let w = W, h = W / aspect;
  if (h > H) { h = H; w = H * aspect; }
  for (const c of [canvas, $("#gl-screen")]) { c.style.width = `${Math.floor(w)}px`; c.style.height = `${Math.floor(h)}px`; }
}

// the emulator uses the picture's memory again
function pictureBack() {
  if (frame && worker && recorder.on && recorder.worker && frame.at !== null) recorder.picture(frame);     // it hands the memory back
  else if (frame && worker) worker.postMessage({ type: "picture-back", buffer: frame.data.buffer }, [frame.data.buffer]);
  frame = null;
}

function tick() {
  requestAnimationFrame(tick);
  padNav.poll();
  if (!session || !session.started || !worker) return;
  const p = input.read();
  worker.postMessage({ type: "input", mask: p.mask, ax: p.ax, ay: p.ay,
    pads: settings.opx === "off" ? null : NetCartInput.readPads(!input.enabled) });
  if (frame) {
    if (canvas.width !== frame.w || canvas.height !== frame.h) { canvas.width = frame.w; canvas.height = frame.h; }
    ctx2d.putImageData(new ImageData(frame.data, frame.w, frame.h), 0, 0);
    pictureBack();
  }
}

// ---------------------------------------------------------------- audio
async function startAudio(rate) {
  try {
    const ac = new AudioContext({ sampleRate: rate, latencyHint: "interactive" });
    await ac.audioWorklet.addModule("audio-worklet.js");
    const node = new AudioWorkletNode(ac, "ring-player", { numberOfInputs: 0, outputChannelCount: [2] });
    node.connect(ac.destination);
    node.port.postMessage({ volume: settings.volume });
    // the sound goes straight from the emulator's thread to the player: drawing here must not hold it up
    const { port1, port2 } = new MessageChannel();
    node.port.postMessage({ port: port1 }, [port1]);
    if (worker) worker.postMessage({ type: "sound-port", port: port2 }, [port2]);
    node.port.onmessage = (e) => console.log(`sound: in ${e.data.seconds} s, ${e.data.joins} joins to keep up, ran dry ${e.data.dry} times`);
    if (ac.state === "suspended") ac.resume();
    audio = { ac, node };
  } catch (e) { console.warn("audio unavailable", e); audio = null; }
}
function stopAudio() { if (audio) { audio.ac.close(); audio = null; } }

init();
