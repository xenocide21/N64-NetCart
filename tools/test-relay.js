// Smoke test of the real WebSocket path: relay-server.js + orion-netcart.js.
//   node relay-server.js --port 8790 --latency 40 --jitter 15 --loss 0.01 &
//   node test-relay.js 8790
// Four page modules, each servicing the mailbox in a stand-in console's RAM.
"use strict";
const OrionNetCart = require("../web/orion-netcart");
const port = +(process.argv[2] || 8790);

// A stand-in console: 1 MB of "RDRAM" holding a spec 3 mailbox, plus helpers
// that act like the game's driver (queue a packet, take received packets).
const MBX = 0x40000, TXS = 16, RXS = 32, SLOT = 1408;
function fakeCore(name) {
  const heap = new Uint8Array(4 << 20), ramBase = 65536, h32 = new Uint32Array(heap.buffer);
  const w = (i, v) => (h32[(ramBase + MBX) / 4 + i] = v >>> 0), r = (i) => h32[(ramBase + MBX) / 4 + i];
  w(2, MBX); w(3, (TXS << 24) | (RXS << 16) | SLOT); w(1, 0x4D425833); w(0, 0x4F4E4554);
  return {
    name, HEAPU8: heap, got: [],
    _or_ram: () => ramBase, _or_ram_size: () => 1 << 20,
    get session() { return { link: r(5) & 1, node: r(6) | 0, peers: r(8), host: r(7) | 0, rtt: r(9) }; },
    get addrs() { return [0, 1, 2, 3].map((n) => { const ip = r(10 + n); return [ip >>> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255].join("."); }); },
    send(dest, bytes) {                       // game side: net_send
      const head = r(14), s = MBX + 128 + (head % TXS) * SLOT;
      bytes.forEach((x, i) => (heap[ramBase + ((s + 8 + i) ^ 3)] = x));
      h32[(ramBase + s) / 4] = dest; h32[(ramBase + s) / 4 + 1] = bytes.length; w(14, head + 1);
    },
    poll() {                                  // game side: net_recv until empty
      let tail = r(17);
      while (tail !== r(16)) {
        const s = MBX + 128 + TXS * SLOT + (tail % RXS) * SLOT, len = h32[(ramBase + s) / 4 + 1];
        const d = Buffer.alloc(len); for (let i = 0; i < len; i++) d[i] = heap[ramBase + ((s + 8 + i) ^ 3)];
        this.got.push({ src: h32[(ramBase + s) / 4], data: d }); tail = (tail + 1) >>> 0;
      }
      w(17, tail);
    },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const loc = { protocol: "http:", host: "127.0.0.1:" + port, origin: "http://127.0.0.1:" + port, pathname: "/play" };

(async () => {
  const cores = [0, 1, 2, 3].map((i) => fakeCore("console " + (i + 1)));
  const nets = cores.map((M) => { const n = new OrionNetCart({ romId: "naval", WebSocket, location: loc }); n.attach(M); return n; });
  const ticker = setInterval(() => nets.forEach((n, i) => { n.tick(performance.now()); cores[i].poll(); }), 16);

  nets[0].connect("new");
  for (let i = 0; i < 50 && !nets[0].inviteUrl(); i++) await sleep(20);
  const invite = nets[0].inviteUrl();
  console.log("invite:", invite);
  const code = new URL(invite).searchParams.get("net");
  for (let i = 1; i < 4; i++) { nets[i].connect(code); await sleep(100); }
  await sleep(2500);                                   // let pings settle

  cores.forEach((M) => console.log(`${M.name}: session ${JSON.stringify(M.session)} addrs ${M.addrs.join(" ")}`));

  // host broadcasts, each guest sends to the host
  cores.forEach((M) => (M.got = []));
  cores[0].send(255, [0x53, 1, 2, 3]);                 // through the mailbox, as a game would
  for (let i = 1; i < 4; i++) cores[i].send(0, [0x43, i]);
  await sleep(600);
  cores.forEach((M) => console.log(`${M.name} received: ${M.got.map((g) => `from ${g.src}: ${g.data.toString("hex")}`).join(", ")}`));

  // a fifth console is refused
  const extra = new OrionNetCart({ romId: "naval", WebSocket, location: loc, onStatus: (s) => s.state === "error" && console.log("console 5:", s.detail) });
  extra.attach(fakeCore("console 5"));
  extra.connect(code);
  await sleep(500);

  // a guest drops: the others see the peers mask change
  nets[3].disconnect();
  await sleep(500);
  console.log("after console 4 leaves, host sees peers", cores[0].session.peers.toString(2).padStart(4, "0"));

  const found = nets.every((n) => n.present());
  const ok = found && cores.slice(1).every((M) => M.got.length === 1 && M.got[0].src === 0) && cores[0].got.length === 3
    && cores[0].session.peers === 0b0111;
  console.log(ok ? "RELAY TEST PASSED" : "RELAY TEST FAILED");
  clearInterval(ticker);
  nets.forEach((n) => n.disconnect());
  setTimeout(() => process.exit(ok ? 0 : 1), 200);
})();
