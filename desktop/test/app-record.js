// Recording in the real app: a recording and a quick capture clip of a stand-in
// for the ares core (fake-flash/) that flashes white and beeps at the same
// moments, checked with ffmpeg: size, frame rate, no hole, picture and sound
// together, and the menu's pause not in it.
//   xvfb-run -a node test/app-record.js [out dir]          (needs ffmpeg and ffprobe)
// APP_EXE=<packaged program> tests a finished build. ROM=<file> plays that game instead, and checks only the files.
"use strict";
const { _electron: electron } = require("playwright");
const fs = require("fs"), path = require("path"), os = require("os"), assert = require("assert"), { spawnSync } = require("child_process");
const APP = path.resolve(__dirname, ".."), ROM = process.env.ROM;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const run = (cmd, ...args) => { const r = spawnSync(cmd, args, { maxBuffer: 1 << 30 }); assert.strictEqual(r.status, 0, `${cmd}: ${r.stderr}`); return r; };

function check(file, least, most) {
  const j = JSON.parse(run("ffprobe", "-v", "error", "-of", "json", "-show_streams", "-show_format", "-count_packets", file).stdout);
  const v = j.streams.find((s) => s.codec_type === "video"), a = j.streams.find((s) => s.codec_type === "audio");
  const seconds = +v.duration, fps = v.nb_read_packets / seconds;
  console.log(`${path.basename(file)}: ${v.codec_name} ${v.width}x${v.height}, ${seconds.toFixed(2)} s, ${fps.toFixed(2)} fps, ${(j.format.bit_rate / 1e6).toFixed(1)} Mbit/s, sound ${a && a.codec_name} ${a && (+a.duration).toFixed(2)} s, colors ${v.color_space} ${v.color_range}`);
  const errors = String(run("ffmpeg", "-v", "warning", "-i", file, "-f", "null", "-").stderr);
  assert.strictEqual(errors, "", errors);
  assert(seconds >= least && seconds <= most, `${seconds} s, not ${least} to ${most}`);
  assert.strictEqual(v.width * 3, v.height * 4);
  assert(a && Math.abs(a.duration - seconds) < 0.15, "sound and picture are not equally long");
  if (ROM) return;
  assert(fps > 57 && fps < 61, `${fps} fps`);
  // the flashes in the picture, and the beeps in the sound
  const light = run("ffmpeg", "-v", "error", "-i", file, "-vf", "scale=1:1,format=gray", "-fps_mode", "passthrough", "-f", "rawvideo", "-").stdout;
  const pcm = run("ffmpeg", "-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "48000", "-f", "s16le", "-").stdout, wave = new Int16Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~1)));
  const flashes = [], beeps = [];
  for (let i = 1; i < light.length; i++) if (light[i] > 150 && light[i - 1] <= 150) flashes.push(i / light.length * seconds);
  for (let i = 0, quiet = 0; i < wave.length; i++) { if (Math.abs(wave[i]) > 3000) { if (quiet > 9600) beeps.push(i / 48000); quiet = 0; } else quiet++; }
  const off = flashes.map((f) => beeps.map((b) => b - f).sort((x, y) => Math.abs(x) - Math.abs(y))[0]).filter((d) => d !== undefined && Math.abs(d) < 0.4);
  console.log(`  ${flashes.length} flashes, ${beeps.length} beeps, sound after picture by ${off.map((d) => Math.round(d * 1000)).join(" ")} ms`);
  assert(flashes.length >= Math.floor(seconds) - 1 && off.length >= flashes.length - 1, "flashes or beeps are missing");
  assert(off.every((d) => Math.abs(d) < 0.05), "sound and picture are apart");
  const gray = run("ffmpeg", "-v", "error", "-i", file, "-vf", "crop=iw:ih/8:0:0,scale=1:1,format=rgb24", "-f", "rawvideo", "-").stdout;
  const levels = [...new Set(gray)].sort((a, b) => a - b);
  console.log(`  gray 64 became ${levels.join(" ")}, the stream says ${v.color_range}`);
  assert(levels[0] >= 61 && levels[levels.length - 1] <= 67 && v.color_range !== "pc", "the levels are wrong");
  // one flash a second of the console's time: a hole or a pause in the recording would show here
  for (let i = 1; i < flashes.length; i++) assert(Math.abs(flashes[i] - flashes[i - 1] - 1) < 0.05, `flashes ${flashes[i - 1]} and ${flashes[i]}`);
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "netcart-record-")), videos = path.resolve(process.argv[2] || path.join(dir, "videos"));
  fs.rmSync(path.join(dir, "x"), { force: true });
  const rom = path.resolve(ROM || path.join(APP, "../tools/naval_net.z64"));
  fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ rom, mode: "offline", core: "ares", picture: process.env.PICTURE || "1", quickCapture: 15, recordDir: videos }));
  const app = await electron.launch({ executablePath: process.env.APP_EXE || require(path.join(APP, "node_modules", "electron")),
    args: [...(process.env.APP_EXE ? [] : [APP]), "--no-sandbox"], cwd: APP, env: { ...process.env, NETCART_USER_DATA: dir } });
  const win = await app.firstWindow(), errors = [];
  win.on("console", (m) => { if (/recorder:|emulator:|^speed|rror/.test(m.text())) console.log("  " + m.text()); });
  win.on("pageerror", (e) => errors.push(e.message));
  if (!ROM) {
    await app.evaluate(({ ipcMain }, native) => {
      const real = ipcMain._invokeHandlers.get("app:paths");
      ipcMain.removeHandler("app:paths");
      ipcMain.handle("app:paths", async (e) => ({ ...await real(e), native }));
    }, path.join(__dirname, "fake-flash", "native.js"));
    await win.reload();
  }
  await win.click("[data-go=offline]");
  await win.waitForSelector("#game:not([hidden])", { timeout: 60000 });
  const before = fs.existsSync(videos) ? fs.readdirSync(videos) : [], files = () => (fs.existsSync(videos) ? fs.readdirSync(videos) : []).filter((f) => !before.includes(f)).map((f) => path.join(videos, f));
  const said = async (what) => { await win.waitForFunction((w) => !document.querySelector("#toast").hidden && document.querySelector("#toast").textContent.includes(w), what, { timeout: 20000 }); };
  const menu = async () => { await win.keyboard.press("Escape"); await win.waitForSelector("#pause:not([hidden])"); };
  await sleep(4000);
  await win.keyboard.press("F9");
  await win.waitForFunction(() => /REC/.test(document.querySelector("#hud-rec").textContent), null, { timeout: 20000 });
  await sleep(3500);
  await menu(); await sleep(2000);                         // not in the video
  assert.strictEqual(await win.textContent("[data-act=record]"), "Stop recording");
  await win.click("[data-act=resume]"); await sleep(3500);
  await win.keyboard.press("F9"); await said("Recording saved");
  await win.screenshot({ path: path.join(dir, "saved.png") });
  const [one] = files(); assert(one);
  // a gamepad's right stick press: held, it starts and stops; a tap (below) saves a clip
  const hold = (on) => win.evaluate((on) => { window.pad.buttons[11] = { value: +on, pressed: on }; }, on);
  await win.evaluate(() => { window.pad = { index: 0, id: "Pad (STANDARD GAMEPAD)", mapping: "standard", connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) }; navigator.getGamepads = () => [window.pad]; });
  const rec = (on) => win.waitForFunction((on) => /REC/.test(document.querySelector("#hud-rec").textContent) === on, on, { timeout: 20000 });
  await hold(true); await rec(true); await sleep(300); await hold(false); await sleep(2500);
  await hold(true); await rec(false); await hold(false);
  const zero = files().find((f) => f !== one); assert(zero);
  await sleep(6000);
  await hold(true); await sleep(150); await hold(false); await said("Clip saved");
  const two = files().find((f) => / clip\.mp4$/.test(f)); assert(two);
  // a recording that is running when the game ends, or the window closes, is finished as well
  await win.keyboard.press("F9"); await win.waitForFunction(() => /REC/.test(document.querySelector("#hud-rec").textContent)); await sleep(3000);
  await menu(); await win.click("[data-act=quit]"); await said("Recording saved").catch(() => {}); await sleep(1000);
  const three = files().find((f) => ![zero, one, two].includes(f)); assert(three);
  await win.click("[data-go=offline]"); await win.waitForSelector("#game:not([hidden])", { timeout: 60000 }); await sleep(1500);
  await win.keyboard.press("F9"); await win.waitForFunction(() => /REC/.test(document.querySelector("#hud-rec").textContent)); await sleep(3000);
  const gone = app.waitForEvent("close");
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await gone;
  const four = files().find((f) => ![zero, one, two, three].includes(f)); assert(four);
  const slack = ROM ? 6 : 0.7;
  check(zero, 2, 5); check(one, 6.8 - slack, 8.5); check(two, ROM ? 1 : 14.5, 17); check(three, 2.5 - slack, 5); check(four, 2.5 - slack, 5);
  assert.deepStrictEqual(errors, []);
  console.log("OK");
})().catch((e) => { console.error(e); process.exit(1); });
