// Orion NetCart reference relay (Node + ws). Serves  /net/<romId>/<code>?cid=<id>
//
//   node relay-server.js [--port 8790] [--latency 40] [--jitter 15] [--loss 0.01]
//
// --latency/--jitter/--loss add a simulated internet path to every packet in
// each direction (one-way milliseconds, random spread, drop chance), for
// testing. Leave them out in production. Security (accounts, rate limits,
// origin checks, TLS) belongs to the real site's backend in front of this.
"use strict";
const http = require("http");
const { WebSocketServer } = require("ws");
const { Rooms } = require("./relay-room");

const arg = (name, def) => { const i = process.argv.indexOf("--" + name); return i > 0 ? +process.argv[i + 1] : def; };
const PORT = arg("port", 8790), LAT = arg("latency", 0), JIT = arg("jitter", 0), LOSS = arg("loss", 0);

// Delayed, possibly lossy delivery that keeps each socket's order (like TCP:
// WebSocket never reorders, it only delays).
function impaired(ws) {
  let last = 0;
  return {
    send(data) {
      if (ws.readyState !== 1) return;
      if (!LAT && !JIT && !LOSS) return ws.send(data);
      if (data instanceof Uint8Array && Math.random() < LOSS) return;   // game packets only
      const at = Math.max(Date.now() + LAT + Math.random() * JIT, last);
      last = at;
      setTimeout(() => { if (ws.readyState === 1) ws.send(data); }, at - Date.now());
    },
    close() {   // after anything still queued (such as an error message)
      setTimeout(() => { try { ws.close(); } catch (e) {} }, Math.max(0, last - Date.now()) + 20);
    },
  };
}

const rooms = new Rooms({
  // Each seat gets an address on a shared private network (100.64/10), like a VPN.
  addrFor: (seat) => `100.64.${Math.floor(Math.random() * 250) + 1}.${10 + seat}`,
});

const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });

server.on("upgrade", (req, sock, head) => {
  const u = new URL(req.url, "http://x");
  const m = u.pathname.match(/^\/net\/([^/]{1,64})\/(new|[A-Z0-9]{6})$/);
  const cid = u.searchParams.get("cid") || "";
  if (!m || !/^[a-z0-9]{8,32}$/.test(cid)) { sock.destroy(); return; }
  wss.handleUpgrade(req, sock, head, (ws) => {
    const conn = impaired(ws);
    const joined = rooms.connect(m[1], m[2], cid, conn);
    if (!joined) return;
    const { room, seat } = joined;
    let uplast = 0;
    ws.on("message", (data, isBinary) => {
      const go = () => {
        if (isBinary) room.packet(seat, new Uint8Array(data));
        else { let msg; try { msg = JSON.parse(data.toString()); } catch (e) { return; } room.control(seat, msg); }
      };
      if (!LAT && !JIT && !LOSS) return go();
      if (isBinary && Math.random() < LOSS) return;
      const at = Math.max(Date.now() + LAT + Math.random() * JIT, uplast);
      uplast = at;
      setTimeout(go, at - Date.now());
    });
    ws.on("close", () => room.leave(seat, conn));
  });
});

server.listen(PORT, () => console.log(`NetCart relay on :${PORT}  latency ${LAT}ms jitter ${JIT}ms loss ${LOSS * 100}%`));
