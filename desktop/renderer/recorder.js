// The window's side of recording: starts recorder-worker.js for a session,
// passes on what the player asks for, and says what happened.
"use strict";

class Recorder {
  // changed(): something to draw anew; say(text, ms): a message for the player
  constructor({ changed, say }) { this.changed = changed; this.say = say; this.worker = null; this.reset(); }
  reset() { this.on = false; this.recording = false; this.asked = false; this.seconds = 0; this.file = null; }

  // emulator: the session's emu-worker. keep: seconds of quick capture, or 0
  start(emulator, { rate, aspect, name, game, dir, keep }) {
    this.reset(); this.keep = keep; this.emulator = emulator;
    const { port1, port2 } = new MessageChannel();
    emulator.postMessage({ type: "recorder-port", port: port1 }, [port1]);
    const w = this.worker = new Worker("recorder-worker.js");
    w.onmessage = (e) => { if (this.worker === w || e.data.type === "saved" || e.data.type === "log") this.heard(e.data); };
    w.onerror = (e) => { if (this.worker === w) { this.lost(e.message); } };
    w.postMessage({ type: "start", port: port2, rate, aspect, name, game, dir, keep }, [port2]);
    this.changed();
  }
  heard(m) {
    if (m.type === "log") { console.log(m.text); return; }
    if (m.type === "open") {
      this.on = true;
      if (!m.hardware) this.say("No video chip found here: the processor records, at 720 lines. The game may slow down.", 6000);
    } else if (m.type === "recording") { this.recording = true; this.asked = false; this.seconds = 0; this.file = m.file; }
    else if (m.type === "progress") this.seconds = m.seconds;
    else if (m.type === "saved") {
      if (!m.clip) { this.recording = this.asked = false; this.file = null; if (!this.keep) this.on = false; }
      if (m.nothing) this.say("Nothing to save yet.");
      else this.say(`${m.clip ? "Clip" : "Recording"} saved, ${Recorder.time(m.seconds)}: ${m.file.split(/[\\/]/).pop()}`, 5000);
    } else if (m.type === "failed") { this.reset(); this.say(`Recording stopped: ${m.text}`, 8000); }
    this.changed();
  }
  // the worker is gone, and with it the pictures it had
  lost(text) {
    console.error(`recorder: ${text}`);
    this.worker = null; this.reset();
    this.emulator.postMessage({ type: "recorder-lost" });
    this.say("Recording stopped working. It starts again with the next game.", 8000); this.changed();
  }

  toggle() {
    if (!this.worker || this.asked) return;
    this.asked = true;
    this.worker.postMessage({ type: this.recording ? "stop" : "record" });
  }
  clip() {
    if (!this.worker) return;
    if (!this.keep) this.say("Quick capture is off. Switch it on under Recording in the launcher. Hold this button to record.", 5000);
    else this.worker.postMessage({ type: "clip" });
  }
  picture(f) { this.worker.postMessage({ type: "picture", w: f.w, h: f.h, at: f.at, again: f.again, buffer: f.data.buffer }, [f.data.buffer]); }
  again(at) { this.worker.postMessage({ type: "again", at }); }

  // finishes the file; resolves when it is on the disk
  end() {
    const w = this.worker;
    this.worker = null; this.reset(); this.changed();
    if (!w) return Promise.resolve();
    return new Promise((ok) => {
      const done = () => { clearTimeout(t); w.terminate(); ok(); }, t = setTimeout(done, 5000);
      w.addEventListener("message", (e) => { if (e.data.type === "ended") done(); });
      w.addEventListener("error", done);
      w.postMessage({ type: "end" });
    });
  }
  static time(s) { s = Math.floor(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
}
window.Recorder = Recorder;
