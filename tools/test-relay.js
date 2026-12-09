// Smoke test of the real WebSocket path: relay-server.js + orion-netcart.js.
//   node relay-server.js --port 8790 --latency 40 --jitter 15 --loss 0.01 &
//   node test-relay.js 8790
// Four page modules, each with a stand-in core that records what it is given.
"use strict";
const OrionNetCart = require("../web/orion-netcart");
const port = +(process.argv[2] || 8790);

function fakeCore(name) {
  const heap = new Uint8Array(65536);
  return {
    name, HEAPU8: heap, got: [], session: null, addrs: [],
    _malloc: () => 1024,
    _or_net_present: () => 1,
    _or_net_push(src, ptr, len) { this.got.push({ src, data: Buffer.from(heap.subarray(ptr, ptr + len)) }); return 1; },
    _or_net_session(link, node, peers, host, rtt) { this.session = { link, node, peers, host, rtt }; },
    _or_net_addr(node, ip) { this.addrs[node] = [ip >>> 24, (ip >> 16) & 255, (ip >> 8) & 255, ip & 255].join("."); },
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const loc = { protocol: "http:", host: "127.0.0.1:" + port, origin: "http://127.0.0.1:" + port, pathname: "/play" };

(async () => {
  const cores = [0, 1, 2, 3].map((i) => fakeCore("console " + (i + 1)));
  const nets = cores.map((M) => { const n = new OrionNetCart({ romId: "naval", WebSocket, location: loc }); n.attach(M); return n; });
  const ticker = setInterval(() => nets.forEach((n) => n.tick(performance.now())), 16);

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
  nets[0].sendPacket(255, Uint8Array.from([0x53, 1, 2, 3]));
  for (let i = 1; i < 4; i++) nets[i].sendPacket(0, Uint8Array.from([0x43, i]));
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

  const ok = cores.slice(1).every((M) => M.got.length === 1 && M.got[0].src === 0) && cores[0].got.length === 3
    && cores[0].session.peers === 0b0111;
  console.log(ok ? "RELAY TEST PASSED" : "RELAY TEST FAILED");
  clearInterval(ticker);
  nets.forEach((n) => n.disconnect());
  setTimeout(() => process.exit(ok ? 0 : 1), 200);
})();
