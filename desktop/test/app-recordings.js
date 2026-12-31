// The Recordings screen in the real app, with three small videos made here:
// the list by game, watching, renaming (also to names that do not work),
// deleting, and the way there and back with a gamepad.
//   xvfb-run -a node test/app-recordings.js [out dir]          (needs ffmpeg)
// APP_EXE=<packaged program> tests a finished build instead of the source.
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert"), { spawnSync } = require("child_process");
const { NOTE_ID } = require("../renderer/mp4.js");
const OUT = path.resolve(process.argv[2] || "test-shots"), APP = path.resolve(__dirname, "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

function make(dir, name, note, seconds, color) {
  const file = path.join(dir, `${name}.mp4`);
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=s=320x240:d=${seconds},hue=h=${color}`, "-f", "lavfi", "-i", `sine=d=${seconds}`, "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", "-movflags", "faststart", file]);
  assert.strictEqual(r.status, 0, String(r.stderr));
  if (!note) return file;
  // the note goes after "ftyp"; the index before the pictures would point wrong, so the file's index is kept by an ordinary box at its end instead
  const b = fs.readFileSync(file), n = b.readUInt32BE(0), body = Buffer.from(JSON.stringify(note)), box = Buffer.concat([Buffer.alloc(4), Buffer.from(`uuid${NOTE_ID}`), body]);
  box.writeUInt32BE(box.length);
  const moved = Buffer.concat([b.subarray(0, n), box, b.subarray(n)]);
  // chunk offsets (stco) move along
  for (let at = moved.indexOf("stco"); at > 0; at = moved.indexOf("stco", at + 4)) { const count = moved.readUInt32BE(at + 8); for (let i = 0; i < count; i++) { const p = at + 12 + i * 4; moved.writeUInt32BE(moved.readUInt32BE(p) + box.length, p); } }
  fs.writeFileSync(file, moved); return file;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-recordings-")), videos = path.join(dir, "videos"); fs.mkdirSync(videos);
  const day = 864e5, now = Date.now();
  make(videos, "street race", { game: "STREET RACER 64", clip: true, made: now, seconds: 4 }, 4, 0);
  make(videos, "long race", { game: "STREET RACER 64", clip: false, made: now - 2 * day, seconds: 6 }, 6, 120);
  make(videos, "battle #1 50%", { game: "NAVAL COMBAT OPERATIONS", clip: false, made: now - day, seconds: 3 }, 3, 240);
  make(videos, "holiday", null, 2, 60);
  fs.writeFileSync(path.join(videos, "broken.mp4"), "nothing"); fs.writeFileSync(path.join(videos, "readme.txt"), "x");
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ recordDir: videos, rom: path.join(APP, "../tools/naval_net.z64") }));
  const app = await electron.launch({ executablePath: process.env.APP_EXE || require(path.join(APP, "node_modules", "electron")),
    args: [...(process.env.APP_EXE ? [] : [APP]), "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow(), errors = [];
  win.on("pageerror", (e) => errors.push(e.message));
  // a machine without a desktop has no recycle bin
  await app.evaluate(({ shell }) => { shell.trashItem = async (f) => { global.trashed = f; process.getBuiltinModule("fs").unlinkSync(f); }; });
  await win.waitForFunction(() => document.querySelector("#version").textContent);
  const names = () => win.$$eval("#recordings .video b", (a) => a.map((x) => x.textContent)), games = () => win.$$eval("#recordings h3", (a) => a.map((x) => x.textContent));
  const there = () => fs.readdirSync(videos).sort();
  await win.click("#show-recordings"); await win.waitForSelector(".video");
  assert.deepStrictEqual((await names()).sort(), ["battle #1 50%", "broken", "holiday", "long race", "street race"]);
  assert.deepStrictEqual((await games()).sort(), ["NAVAL COMBAT OPERATIONS", "Other videos", "STREET RACER 64"]);
  await win.waitForFunction(() => [...document.querySelectorAll(".picture video")].filter((v) => v.videoWidth === 320 && v.readyState >= 2).length === 4);
  await win.screenshot({ path: path.join(OUT, "recordings.png") });
  await win.selectOption("#recordings-kind", "clip"); assert.deepStrictEqual(await names(), ["street race"]);
  await win.selectOption("#recordings-kind", "all"); await win.selectOption("#recordings-order", "longest"); assert.deepStrictEqual((await names()).slice(0, 2), ["long race", "street race"]);
  await win.fill("#recordings-search", "naval"); assert.deepStrictEqual(await names(), ["battle #1 50%"]); await win.fill("#recordings-search", "");

  // ---- watch and rename
  await win.click('.video:has-text("battle")');
  await win.waitForFunction(() => document.querySelector("#recording-video").currentTime > 0.3);
  await win.screenshot({ path: path.join(OUT, "recording.png") });
  await win.click("#recording-ahead"); assert(await win.evaluate(() => document.querySelector("#recording-video").currentTime) > 2.5);
  const rename = async (to) => { await win.fill("#recording-name", to); await win.press("#recording-name", "Enter"); await sleep(700); return win.textContent("#recording-message"); };
  assert.match(await rename("a/b"), /cannot have/); assert.match(await rename("  "), /at least one/); assert.match(await rename("holiday"), /Another/); assert.match(await rename("..\\x"), /cannot have/);
  assert.strictEqual(await rename("Bismarck sinks. "), "Renamed."); assert.strictEqual(await win.inputValue("#recording-name"), "Bismarck sinks");
  assert(there().includes("Bismarck sinks.mp4") && !there().includes("battle #1 50%.mp4"));
  await win.click("#recording-play"); await win.keyboard.press("Escape");
  assert(await win.isHidden("#recording")); assert(await win.isVisible("#recordings"));
  assert((await games()).includes("NAVAL COMBAT OPERATIONS"));                   // it still knows its game

  // ---- delete, only on the second press
  await win.click('.video:has-text("holiday")'); await win.click("#recording-delete"); await sleep(300); assert(there().includes("holiday.mp4"));
  await win.click("#recording-delete"); await win.waitForSelector("#recording", { state: "hidden" }); assert(!there().includes("holiday.mp4")); assert(there().includes("readme.txt"));
  // nothing outside the folder
  assert(await win.evaluate((f) => host.trashRecording("", f).then(() => false, () => true), path.join(dir, "settings.json")));
  await win.keyboard.press("Escape"); assert(await win.isHidden("#recordings"));

  // ---- with a gamepad: open, choose, watch, back
  await win.evaluate(() => { window.pad = { index: 0, id: "Pad (STANDARD GAMEPAD)", mapping: "standard", connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) }; navigator.getGamepads = () => [window.pad]; });
  const tap = async (b) => { for (const on of [true, false]) { await win.evaluate(([b, on]) => { window.pad.buttons[b] = { value: +on, pressed: on }; }, [b, on]); await sleep(90); } };
  await sleep(200); await win.evaluate(() => padNav.set(document.querySelector("#show-recordings"))); await tap(0); await win.waitForSelector(".video"); await tap(13);
  await win.evaluate(() => padNav.set(document.querySelector(".video"))); await tap(15);
  const chosen = await win.evaluate(() => document.activeElement.title); assert(chosen);
  await tap(0); assert(await win.isVisible("#recording")); assert.strictEqual(await win.inputValue("#recording-name"), chosen);
  const reach = await win.evaluate(() => { const all = padNav.all(), queue = [all[0]], seen = new Set(queue); while (queue.length) { const from = queue.shift(); for (const d of ["up", "down", "left", "right"]) { if (from.type === "range" && /left|right/.test(d)) continue; padNav.set(from); padNav.move(d); if (!seen.has(padNav.at)) { seen.add(padNav.at); queue.push(padNav.at); } } } return all.filter((e) => !seen.has(e)).map((e) => e.id || e.textContent); });
  assert.deepStrictEqual(reach, []);
  await tap(1); assert(await win.isHidden("#recording")); assert.strictEqual(await win.evaluate(() => document.activeElement.title), chosen);
  await tap(1); assert(await win.isHidden("#recordings")); assert.strictEqual(await win.evaluate(() => document.activeElement.id), "show-recordings");
  assert.deepStrictEqual(errors, []);
  await app.close(); console.log("OK: recordings list, player, rename, delete, gamepad"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
