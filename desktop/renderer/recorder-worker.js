// Records the game: encodes its pictures and sound, on a thread of its own so
// that neither the emulator nor the window waits for it. With "quick capture"
// it keeps the last moments in memory, and saves them as a clip when asked.
//
// Pictures are handed over, not copied: emulator -> window (draws it) -> here
// -> emulator. Encoding is the graphics card's video chip's work where it has
// one. When it cannot keep up, pictures are left out here; the game goes on.
//
// Times are the console's own (see Clock in emu-worker.js), so a hitch of the
// emulator is not in the video, and neither are the menu's pauses.
"use strict";
/* global self, require, importScripts, Mp4Writer, setRange, VideoEncoder, VideoFrame, AudioEncoder, AudioData */
importScripts("mp4.js");
const fs = require("fs"), path = require("path");

const HEIGHT = 1080, FPS = 60, BITRATE = 24e6;       // 1440 x 1080: a TV's 4:3 picture with a video site's 1080 lines
const SOFT_HEIGHT = 720, SOFT_BITRATE = 10e6;        // where the processor has to encode
const KEY_EVERY = 1;                                 // seconds; a clip can begin at any of these
const WAITING = 8;                                   // pictures in the encoder's queue before new ones are left out
const SOUND_BITRATE = 192000, SOUND_SLACK = 0.1;     // s

const post = (m) => self.postMessage(m);
const log = (text) => post({ type: "log", text: `recorder: ${text}` });

let emulator = null, rate = 44100, aspect = 4 / 3, name = "game", game = "", dir = "", keep = 0;
let video = null, audio = null, size = null, videoInfo = null, audioInfo = null, opening = null;
let ring = { pictures: [], sound: [] };              // encoded, oldest first: { data, at, key, duration }
let take = null;                                     // the recording under way
let fromMemory = false;                              // pictures come as bytes, not from the graphics card
let squeeze = false;                                 // make the picture's levels 16 to 235 here
let last = null;                                     // the last picture, to show it again
let newest = 0, goodFrom = 0;                        // the last picture handed to the encoder; the first with right levels
let settled = Infinity;                              // a file ends here
let lastKey = -Infinity, soundAt = null, left = 0, seen = 0;
let chain = Promise.resolve();                       // one order after the other

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === "picture") picture(m);
  else if (m.type === "again") again(m.at);
  else if (m.type === "start") {
    ({ rate, aspect, name, game, dir, keep } = m); emulator = m.port;
    emulator.onmessage = (ev) => (ev.data.frame ? frame(ev.data.frame) : sound(ev.data));
    chain = chain.then(() => (keep ? open() : null)).catch(fail);
  } else if (m.type === "keep") { keep = m.seconds; chain = chain.then(() => (keep ? open() : take ? null : close())).catch(fail); }
  else if (m.type === "record") chain = chain.then(record).catch(fail);
  else if (m.type === "stop") chain = chain.then(stop).catch(fail);
  else if (m.type === "clip") chain = chain.then(clip).catch(fail);
  else if (m.type === "end") chain = chain.then(stop).catch(fail).then(close).catch(() => {}).then(() => { post({ type: "ended" }); self.close(); });
};

function fail(err) {
  const text = err && err.message ? err.message : String(err);
  log(`failed: ${text}`);
  if (take) { try { fs.closeSync(take.fd); } catch (e) {} take = null; }     // what is in the file can be played
  close();
  post({ type: "failed", text });
}

// ---------------------------------------------------------------- encoders
const even = (n) => Math.round(n / 2) * 2;
async function choose() {
  for (const [hardwareAcceleration, height, bitrate] of [["prefer-hardware", HEIGHT, BITRATE], ["no-preference", SOFT_HEIGHT, SOFT_BITRATE]]) {
    for (const codec of ["avc1.64002a", "avc1.4d402a", "avc1.42002a"]) {
      const c = { codec, width: even(height * aspect), height, bitrate, framerate: FPS, hardwareAcceleration, bitrateMode: "variable", latencyMode: "realtime", avc: { format: "avc" } };
      try { if ((await VideoEncoder.isConfigSupported(c)).supported) return c; } catch (e) {}
    }
  }
  throw new Error("This PC has no H.264 video encoder.");
}
async function chooseSound() {
  for (const codec of ["mp4a.40.2", "opus"]) {
    const c = { codec, sampleRate: rate, numberOfChannels: 2, bitrate: SOUND_BITRATE };
    try { if ((await AudioEncoder.isConfigSupported(c)).supported) return c; } catch (e) {}
  }
  return null;
}

async function open() {
  if (video) return;
  const c = await choose(), s = await chooseSound();
  size = { width: c.width, height: c.height, hardware: c.hardwareAcceleration === "prefer-hardware" };
  log(`${c.codec} ${c.width}x${c.height}, ${size.hardware ? "video chip" : "processor"}; sound ${s ? s.codec : "none"} ${rate} Hz`);
  ring = { pictures: [], sound: [] }; lastKey = -Infinity; soundAt = null; videoInfo = audioInfo = null;
  let ready; opening = new Promise((ok) => { ready = ok; });
  const v = new VideoEncoder({
    error: (e) => { if (video === v) fail(e); },
    output: (chunk, meta) => {
      const d = meta && meta.decoderConfig;
      if (d && d.description) described(c, d);
      const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
      got(ring.pictures, { data, at: chunk.timestamp / 1e6, key: chunk.type === "key" });
      if (videoInfo && (audioInfo || !audio)) ready();
    } });
  v.configure(c); video = v;
  if (s) {
    const a = new AudioEncoder({
      error: (e) => { if (audio === a) fail(e); },
      output: (chunk, meta) => {
        const d = meta && meta.decoderConfig;
        if (d && d.description) audioInfo = { codec: s.codec === "opus" ? "opus" : "aac", sampleRate: rate, channels: 2, bitrate: SOUND_BITRATE, description: bytes(d.description) };
        const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
        got(ring.sound, { data, at: chunk.timestamp / 1e6, duration: chunk.duration / 1e6 });
        if (videoInfo && audioInfo) ready();
      } });
    a.configure(s); audio = a;
  }
  emulator.postMessage({ on: true });
  post({ type: "open", hardware: size.hardware });
}
// Videos have levels from 16 (black) to 235 (white), and every player takes
// them so. Some encoders keep a picture's 0 to 255 when it comes from memory,
// and say so (or not: Windows' puts the wrong flag into the video, and dark
// places turn black). Then the levels are brought to 16 to 235 before.
function described(c, d) {
  const full = !!(d.colorSpace && d.colorSpace.fullRange && !fromMemory);        // from the graphics card: as it is
  const color = d.colorSpace && { primaries: d.colorSpace.primaries, transfer: d.colorSpace.transfer, matrix: d.colorSpace.matrix, fullRange: full };
  if (d.colorSpace && d.colorSpace.fullRange && fromMemory && !squeeze) {
    // what was encoded until now had the wrong levels: no file begins with it
    squeeze = true; goodFrom = newest + 1; lastKey = -Infinity;
    log("the encoder keeps full levels, so they are adjusted here");
  }
  videoInfo = { width: c.width, height: c.height, description: setRange(bytes(d.description), full), colorSpace: color };
}
function levels(buffer) {
  const p = new Uint32Array(buffer);
  for (let i = 0; i < p.length; i++) {
    const x = p[i];
    p[i] = 0xff101010 + (Math.imul(x & 0xff00ff, 220) >>> 8 & 0xff00ff) + (Math.imul(x >>> 8 & 0xff, 220) & 0xff00);
  }
}
const bytes = (b) => (ArrayBuffer.isView(b) ? new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) : new Uint8Array(b.slice(0)));

function close() {
  if (emulator) emulator.postMessage({ on: false });
  const v = video, a = audio;
  if (last) last.close();
  video = audio = last = null; squeeze = false; goodFrom = 0; ring = { pictures: [], sound: [] };
  for (const x of [v, a]) try { if (x && x.state !== "closed") x.close(); } catch (e) {}
}

// ---------------------------------------------------------------- from the game
function picture(m) {
  try {
    if (video && room()) {
      fromMemory = true;
      if (squeeze) levels(m.buffer);
      const f = new VideoFrame(m.buffer, { format: "RGBX", codedWidth: m.w, codedHeight: m.h, timestamp: m.at });
      if (last) last.close();
      last = f; encode(f, m.at);
    }
  } catch (e) { fail(e); }
  emulator.postMessage({ back: m.buffer }, [m.buffer]);       // the emulator uses its memory again
  if (m.again) m.again.forEach(again);
}
// the same picture for another field: what was drawn last is still there
function again(at) {
  try {
    if (!video || !last || !room()) return;
    const f = new VideoFrame(last, { timestamp: at });
    try { encode(f, at); } finally { f.close(); }
  } catch (e) { fail(e); }
}
// a game on the hardware renderer (GLideN64)
function frame(f) { try { if (video && room()) encode(f, f.timestamp); } catch (e) { fail(e); } finally { f.close(); } }

function room() {
  seen++;
  if (video.encodeQueueSize < WAITING) return true;
  left++; return false;
}
// The encoder brings a picture to the video's size itself. (Drawing it on a
// canvas first costs the emulator 3 to 4 ms a field in HD.)
function encode(f, at) {
  const keyFrame = at / 1e6 - lastKey >= KEY_EVERY - 0.005;
  if (keyFrame) lastKey = at / 1e6;
  newest = at;
  video.encode(f, { keyFrame });
}

function sound({ samples, at }) {
  if (!audio) return;
  const add = (data) => {
    const d = new AudioData({ format: "s16", sampleRate: rate, numberOfFrames: data.length / 2, numberOfChannels: 2, timestamp: Math.round(soundAt / rate * 1e6), data });
    audio.encode(d); d.close(); soundAt += data.length / 2;
  };
  try {
    const here = Math.round(at / 1e6 * rate);
    if (soundAt === null) soundAt = here;
    // a game without sound at times: silence keeps the rest in its place
    if (here - soundAt > SOUND_SLACK * rate) add(new Int16Array((here - soundAt) * 2));
    if (samples.length && soundAt - here <= SOUND_SLACK * rate) add(samples);
  } catch (e) { fail(e); }
}

// ---------------------------------------------------------------- encoded
function got(list, s) {
  list.push(s);
  if (list !== ring.pictures) return;
  if (!s.key) return;
  if (take) { flush(take); progress(); }
  // what no clip and no recording needs any more; a clip begins with a key picture
  const from = s.at - keep;
  let first = 0;
  for (let i = 1; i < list.length && list[i].at <= from; i++) if (list[i].key) first = i;
  if (first) {
    list.splice(0, first);
    const n = ring.sound.findIndex((a) => a.at >= list[0].at - 0.5);
    if (n > 0) ring.sound.splice(0, n);
  }
}

// ---------------------------------------------------------------- files
const two = (n) => String(n).padStart(2, "0");
function newFile(kind) {
  fs.mkdirSync(dir, { recursive: true });
  const d = new Date(), stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}`;
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${name} ${stamp}${kind}${n > 1 ? ` (${n})` : ""}.mp4`);
    try { return { file, fd: fs.openSync(file, "wx") }; } catch (e) { if (e.code !== "EEXIST") throw e; }
  }
}
// from: the first picture, a key one
function begin(kind, from) {
  const { file, fd } = newFile(kind);
  const all = (b, at) => { for (let n = 0; n < b.length;) n += fs.writeSync(fd, b, n, b.length - n, at + n); };
  let end = 0;
  const t = { file, fd, pictures: from, sound: from, writer: null };
  t.writer = new Mp4Writer({ write: (b) => { all(b, end); end += b.length; }, patch: all, video: videoInfo, audio: audio ? audioInfo : null,
                             note: { game, clip: !!kind, made: Date.now() } });
  return t;
}
// writes what is there: whole groups of pictures, or everything at the end
function flush(t, last) {
  const p = ring.pictures.filter((x) => x.at >= t.pictures && (!last || x.at <= settled));
  let n = p.length;
  if (!last) while (n > 0 && !p[n - 1].key) n--;
  if (!last) n--;                              // that key picture begins the next group
  if (n <= 0) return;
  const pictures = p.slice(0, n).map((x, i) => ({ ...x, duration: p[i + 1] ? p[i + 1].at - x.at : 1 / FPS }));
  const end = p[n] ? p[n].at : pictures[n - 1].at + 1 / FPS;
  // Sound comes out of its encoder later than the picture: what is missing now
  // goes into the next fragment. It begins and ends with the packet nearest to
  // the picture's first and last moment.
  const sound = ring.sound.filter((a) => a.at + a.duration / 2 >= t.sound && a.at + a.duration / 2 < end);
  t.writer.add(pictures, sound);
  t.pictures = end;
  if (sound.length) { const a = sound[sound.length - 1]; t.sound = a.at + a.duration; }
}
function finish(t) {
  try { t.writer.finish(); } finally { fs.closeSync(t.fd); }
  return { file: t.file, seconds: t.writer.seconds };
}

function progress() {
  post({ type: "progress", seconds: take.writer.seconds });
  const now = performance.now();
  if (!take.said || now - take.said > 20000) { if (take.said) log(`${left} of ${seen} pictures left out`); take.said = now; left = seen = 0; }
}

async function record() {
  if (take) return;
  await open(); await opening;
  if (!video) return;
  // from the next key picture, which is asked for now
  const now = ring.pictures.length ? ring.pictures[ring.pictures.length - 1].at : 0;
  lastKey = -Infinity;
  take = begin("", now + 1e-4);
  post({ type: "recording", file: take.file });
}
// Everything up to now comes out of the encoders. The sound's is a little
// behind; while the game runs, waiting is enough, and it has no seam then.
async function settle() {
  await video.flush(); lastKey = -Infinity;
  if (!audio || !ring.pictures.length) return;
  const end = ring.pictures[ring.pictures.length - 1].at, there = () => { const a = ring.sound[ring.sound.length - 1]; return a && a.at + a.duration >= end; };
  for (let i = 0; i < 25 && !there(); i++) await new Promise((ok) => setTimeout(ok, 20));
  if (!there() && audio) await audio.flush();
  // and nothing that came in the meantime: its sound is not there yet
  settled = end;
}
async function stop() {
  if (!take) return;
  await settle();
  if (!take) return;
  flush(take, true);
  const t = take; take = null;
  if (!t.writer.fragments) { fs.closeSync(t.fd); fs.unlinkSync(t.file); post({ type: "saved", nothing: true }); }
  else post({ type: "saved", ...finish(t) });
  if (!keep) close();
}
async function clip() {
  if (!keep || !video) return;
  await settle();
  const first = ring.pictures.find((p) => p.key && p.at * 1e6 > goodFrom);
  if (!first) { post({ type: "saved", nothing: true }); return; }
  const t = begin(" clip", first.at);
  try { flush(t, true); } catch (e) { fs.closeSync(t.fd); throw e; }
  post({ type: "saved", clip: true, ...finish(t) });
}
