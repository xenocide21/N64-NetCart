// The Recordings screen: every video in the recordings folder, by game, with a
// player to watch, rename or delete one. The files are the main process's
// business (../recordings.js).
"use strict";
/* global host, Recorder */

const megabytes = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`);
const KINDS = { all: () => true, clip: (v) => v.clip, recording: (v) => !v.clip };
const ORDERS = { newest: (a, b) => b.made - a.made, oldest: (a, b) => a.made - b.made, name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
                 longest: (a, b) => (b.seconds || 0) - (a.seconds || 0), largest: (a, b) => b.size - a.size };
const DELETE_AGAIN = 4000;                    // ms to press Delete a second time

class Recordings {
  // folder(): the setting; busy(): the file being recorded now; volume(): 0 to 1
  constructor({ folder, busy, volume }) {
    Object.assign(this, { folder, busy, volume });
    const get = (id) => document.querySelector(id);
    this.root = get("#recordings"); this.list = get("#recordings-list"); this.note = get("#recordings-note");
    this.kind = get("#recordings-kind"); this.order = get("#recordings-order"); this.search = get("#recordings-search");
    this.player = get("#recording"); this.video = get("#recording-video"); this.name = get("#recording-name"); this.message = get("#recording-message");
    this.at = get("#recording-at"); this.about = get("#recording-about"); this.time = get("#recording-time"); this.playButton = get("#recording-play"); this.deleteButton = get("#recording-delete");
    this.videos = []; this.free = null; this.now = null; this.sure = 0;
    // pictures are read when they come into sight, and forgotten when they leave it
    this.seen = new IntersectionObserver((all) => { for (const e of all) this.picture(e.target, e.isIntersecting); }, { root: this.list, rootMargin: "200px" });
    for (const el of [this.kind, this.order]) el.addEventListener("change", () => this.draw());
    this.search.addEventListener("input", () => this.draw());
    this.name.addEventListener("change", () => this.rename());
    this.playButton.addEventListener("click", () => this.play());
    get("#recording-back").addEventListener("click", () => this.jump(-5));
    get("#recording-ahead").addEventListener("click", () => this.jump(5));
    get("#recording-show").addEventListener("click", () => host.showRecording(this.folder(), this.now.file));
    this.deleteButton.addEventListener("click", () => this.remove());
    this.at.addEventListener("input", () => { if (this.video.duration) this.video.currentTime = this.at.value / 100 * this.video.duration; });
    for (const t of ["timeupdate", "play", "pause", "loadedmetadata", "ended"]) this.video.addEventListener(t, () => this.show());
    this.video.addEventListener("error", () => { if (this.video.getAttribute("src")) this.say("This video cannot be played here."); });
  }

  get isOpen() { return !this.root.hidden; }
  async open() { this.root.hidden = false; await this.load(); }
  close() { this.closeVideo(); this.root.hidden = true; this.list.textContent = ""; }
  // true: this key was for these screens
  key(e) {
    if (!this.isOpen) return false;
    if (e.code === "Escape") { if (!this.player.hidden) this.closeVideo(); else this.close(); return true; }
    if (e.code === "Space" && !this.player.hidden && !/INPUT|BUTTON/.test(e.target.tagName)) { this.play(); return true; }
    return false;
  }

  async load() {
    const r = await host.recordings(this.folder());
    this.videos = r.videos.filter((v) => v.file !== this.busy()); this.free = r.free;
    this.draw();
  }

  // ---- the list
  draw() {
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const q = this.search.value.trim().toLowerCase(), focused = document.activeElement && document.activeElement.dataset.video;
    const shown = this.videos.filter((v) => KINDS[this.kind.value](v) && (!q || v.name.toLowerCase().includes(q) || (v.game || "").toLowerCase().includes(q))).sort(ORDERS[this.order.value]);
    this.seen.disconnect(); this.list.textContent = "";
    // a game stands where its first video would; what is not from a game comes last
    const games = new Map();
    for (const v of shown) { const g = v.game || "Other videos"; if (!games.has(g)) games.set(g, []); games.get(g).push(v); }
    const other = games.get("Other videos");
    if (other) { games.delete("Other videos"); games.set("Other videos", other); }
    for (const [game, videos] of games) {
      const part = el("section", "game-videos"), grid = el("div", "videos");
      part.append(el("h3", "", game), grid);
      for (const v of videos) {
        const b = el("button", "video"); b.type = "button"; b.dataset.video = v.file; b.title = v.name;
        const picture = el("span", "picture"); picture.dataset.url = v.url; picture.dataset.at = v.seconds ? Math.min(v.seconds / 2, 60) : 0;
        if (v.seconds !== null) picture.append(el("span", "length", Recorder.time(v.seconds)));
        if (v.clip) picture.append(el("span", "kind", "Clip"));
        b.append(picture, el("b", "", v.name), el("small", "", `${this.date(v.made)} · ${megabytes(v.size)}`));
        b.addEventListener("click", () => this.openVideo(v));
        grid.append(b); this.seen.observe(picture);
        if (v.file === focused) this.focus = b;
      }
      this.list.append(part);
    }
    if (this.focus) { this.focus.focus(); this.focus = null; }
    const n = this.videos.length, all = this.videos.reduce((a, v) => a + v.size, 0);
    const free = this.free === null ? "" : ` ${megabytes(this.free)} free on this drive.`;
    this.note.textContent = !n ? "No recordings yet. In a game, hold the right stick or press F9 to record." : (shown.length < n ? `${shown.length} of ` : "") + `${n} video${n === 1 ? "" : "s"}, ${megabytes(all)}.${free}`;
  }
  date(ms) { return new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); }
  picture(at, on) {
    const old = at.querySelector("video");
    if (!on) { if (old) this.release(old); if (old) old.remove(); return; }
    if (old) return;
    const v = document.createElement("video");
    v.muted = true; v.preload = "metadata"; v.src = `${at.dataset.url}#t=${at.dataset.at}`;
    at.prepend(v);
  }
  release(video) { video.pause(); video.removeAttribute("src"); video.load(); }

  // ---- one video
  openVideo(v) {
    this.now = v; this.player.hidden = false; this.name.value = v.name; this.say(""); this.unsure();
    this.about.textContent = [v.game, v.clip ? "Clip" : "Recording", this.date(v.made), megabytes(v.size)].filter(Boolean).join(" · ");
    this.video.volume = this.volume(); this.video.src = v.url; this.show();
    this.video.play().catch(() => {});
    this.playButton.focus();
  }
  closeVideo() {
    if (this.player.hidden) return;
    this.release(this.video); this.player.hidden = true; this.unsure();
    const file = this.now.file; this.now = null;
    const b = [...this.list.querySelectorAll("[data-video]")].find((x) => x.dataset.video === file);
    if (b) b.focus();
  }
  play() { if (this.video.paused) this.video.play().catch(() => {}); else this.video.pause(); }
  jump(by) { this.video.currentTime = Math.max(0, Math.min(this.video.duration || 0, this.video.currentTime + by)); }
  show() {
    const { currentTime, duration, paused } = this.video, all = Number.isFinite(duration) ? duration : (this.now && this.now.seconds) || 0;
    this.playButton.textContent = paused ? "Play" : "Pause";
    this.at.value = all ? currentTime / all * 100 : 0;
    this.time.textContent = `${Recorder.time(currentTime)} / ${Recorder.time(all)}`;
  }
  say(text) { this.message.textContent = text; }

  // Windows does not rename or delete a file that is being shown
  letGo() {
    this.release(this.video);
    for (const p of this.list.querySelectorAll(".picture")) if (p.dataset.url === this.now.url) this.picture(p, false);
  }
  async rename() {
    const v = this.now;
    if (!v || this.name.value.trim() === v.name) return;
    const at = this.video.currentTime, played = !this.video.paused;
    this.letGo();
    const r = await host.renameRecording(this.folder(), v.file, this.name.value);
    await this.load();
    const now = this.videos.find((x) => x.file === (r.file || v.file));
    if (this.now !== v) return;                // closed meanwhile
    if (!now) { this.closeVideo(); return; }
    this.now = now; this.video.src = now.url; this.video.currentTime = at;
    if (played) this.video.play().catch(() => {});
    if (r.error) this.say(r.error); else { this.name.value = now.name; this.say("Renamed."); }
  }
  unsure() { clearTimeout(this.sure); this.sure = 0; this.deleteButton.textContent = "Delete"; }
  async remove() {
    if (!this.sure) { this.deleteButton.textContent = "Press again to delete"; this.sure = setTimeout(() => this.unsure(), DELETE_AGAIN); return; }
    this.unsure(); this.letGo();
    const v = this.now, r = await host.trashRecording(this.folder(), v.file);
    if (r.error) { await this.load(); if (this.now === v) { this.video.src = v.url; this.say(r.error); } return; }
    this.closeVideo(); await this.load();
    const first = this.list.querySelector("[data-video]"); if (first) first.focus();
  }
}
window.Recordings = Recordings;
