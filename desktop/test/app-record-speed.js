// node test/app-record-speed.js <app exe> <rom> <out dir> [seconds]   Speed of NetCart Desktop with recording off and on.
// Plain Node 22+, no packages. Starts its own copies with settings of their own and ends only those.
const { spawn } = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
const [exe, rom, out, secs] = process.argv.slice(2), SECONDS = +secs || 62, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let port = 9340;
async function one(label, picture, quick, record, how) {
  const ud = fs.mkdtempSync(path.join(os.tmpdir(), "ncbench-")); port++;
  fs.writeFileSync(path.join(ud, "settings.json"), JSON.stringify({ rom, mode: "offline", core: process.env.CORE || "ares", picture, quickCapture: quick, recordDir: out, volume: 0, romDir: "" }));
  const p = spawn(exe, [`--remote-debugging-port=${port}`, "--remote-allow-origins=*", ...(process.env.EXTRA || "").split(" ").filter(Boolean)], { env: { ...process.env, NETCART_USER_DATA: ud, ...(how ? { NETCART_RECORD: how } : {}) }, stdio: process.env.SHOW ? "inherit" : "ignore" });
  try {
    let page; for (let i = 0; i < 24 && !page; i++) { await sleep(500); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page"); } catch (e) { if (i === 23) console.log(e); } }
    const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
    let id = 0; const wait = new Map(); ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) wait.get(m.id)(m.result); };
    const send = (method, params) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    const js = async (x) => (await send("Runtime.evaluate", { expression: x, awaitPromise: true, returnByValue: true })).result.value;
    await sleep(2000); await js('document.querySelector("[data-go=offline]").click()');
    for (let i = 0; i < 60 && await js('document.querySelector("#game").hidden'); i++) await sleep(250);
    if (record) { await sleep(500); await js('recorder.toggle()'); }
    const hud = []; for (let i = 0; i < SECONDS; i++) { await sleep(1000); hud.push(await js('document.querySelector("#hud-fps").textContent')); }
    if (record) { await js('recorder.toggle()'); await sleep(2000); }
    const speeds = hud.slice(5).map((h) => parseInt((/speed (\d+)%/.exec(h) || [, "0"])[1]));
    console.log(`\n== ${label}: speed mean ${(speeds.reduce((a, b) => a + b, 0) / speeds.length).toFixed(1)}%, lowest ${Math.min(...speeds)}%, seconds under 98%: ${speeds.filter((s) => s < 98).length}`);
    console.log(fs.readFileSync(path.join(ud, "log.txt"), "utf8").split("\n").filter((l) => /speed:|recorder:|sound:|emulator|graphics|threads/.test(l)).join("\n"));
    ws.close();
  } finally { p.kill(); await sleep(1500); }
}
(async () => {
  fs.mkdirSync(out, { recursive: true });
  const runs = (process.env.RUNS || "1:off 1:rec 4:off 4:rec 4:quick 2s:off 2s:rec").split(" ");
  for (const r of runs) { const [pic, what, how] = r.split(":"); await one(`picture ${pic}, ${what}${how ? ` (${how})` : ""}`, pic, what === "quick" ? 60 : 0, what === "rec", how); }
  process.exit(0);
})();
