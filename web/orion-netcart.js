// Orion NetCart: page side. Connects an N64 core's NetCart adapter to the relay.
//
//   const net = new OrionNetCart({ romId, base: "" });
//   net.attach(Module);              // after the core is created, before or after boot
//   net.connect("new");              // host: makes an invite  -> net.inviteUrl()
//   net.connect(codeFromLink);       // guest: joins it
//   // once per emulated frame (or on a timer):
//   net.tick(performance.now());
//
// Up to 4 consoles. Each console runs its own copy of the game in its own
// browser and sees the others only through packets, exactly like consoles on
// the internet. Wire protocol: NETCART-RELAY.md. Core side: ORION-NETCART.md.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OrionNetCart = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const PROTOCOL = "netcart-1";
  const MTU = 1400;

  function ipv4(s) {
    if (typeof s !== "string") return 0;
    const p = s.split(".").map(Number);
    return p.length === 4 && p.every((x) => x >= 0 && x < 256) ? ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0 : 0;
  }

  class OrionNetCart {
    constructor(opts = {}) {
      this.romId = opts.romId || "game";
      this.base = opts.base || "";
      this.WS = opts.WebSocket || (typeof WebSocket !== "undefined" ? WebSocket : null);
      this.loc = opts.location || (typeof location !== "undefined" ? location : { protocol: "http:", host: "localhost", origin: "http://localhost", pathname: "/" });
      this.onStatus = opts.onStatus || (() => {});
      this.cid = opts.cid || Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
      this.M = null; this.scratch = 0;
      this.ws = null; this.code = null; this.seat = -1;
      this.peers = 0; this.addrs = [null, null, null, null]; this.rtts = [0, 0, 0, 0];
      this.rtt = 0; this.lastPing = -1e9; this.lastNow = 0; this.lastRttSent = -1;
      this.state = "off"; this.closedByUser = false; this.fatal = false; this.retry = 0; this.retryAt = 0;
      this.stats = { sent: 0, received: 0, bytesOut: 0, bytesIn: 0 };
    }

    // ---- core ----------------------------------------------------------
    // Turns the core's adapter on (it is off by default, so the core acts like
    // a stock core) and connects it to this module. Call it only for NetCart
    // games: ones whose ROM contains "ORION-NETCART:".
    attach(Module) {
      this.M = Module;
      if (Module._or_net_enable) Module._or_net_enable(1);
      Module.orionNet = { send: (dest, bytes) => this.sendPacket(dest, bytes) };
      if (Module._malloc) this.scratch = Module._malloc(MTU + 16);
      this.pushSession();
    }

    // Turn the adapter off again (the core goes back to behaving like stock).
    detach() {
      this.disconnect();
      if (this.M && this.M._or_net_enable) this.M._or_net_enable(0);
      if (this.M) delete this.M.orionNet;
      this.M = null;
    }

    // True if a ROM image (Uint8Array) is a NetCart game.
    static isNetCartRom(rom) {
      const tag = [79, 82, 73, 79, 78, 45, 78, 69, 84, 67, 65, 82, 84, 58];   // "ORION-NETCART:"
      for (let i = Math.max(0, rom.length - 4096); i <= rom.length - tag.length; i++) {
        let k = 0;
        while (k < tag.length && rom[i + k] === tag[k]) k++;
        if (k === tag.length) return true;
      }
      return false;
    }

    present() { return !!(this.M && this.M._or_net_present && this.M._or_net_present()); }

    pushSession() {
      const M = this.M;
      if (!M || !M._or_net_session) return;
      const linked = this.state === "linked" && this.seat >= 0;
      if (!linked) { M._or_net_session(0, -1, 0, -1, 0); return; }
      // Round trip to the host: up to the relay and down again on both legs.
      let rtt;
      if (this.seat === 0) { rtt = 0; for (let i = 1; i < 4; i++) if (this.peers & (1 << i)) rtt = Math.max(rtt, this.rtt + this.rtts[i]); }
      else rtt = this.rtt + this.rtts[0];
      M._or_net_session(1, this.seat, this.peers, 0, Math.round(rtt));
      for (let i = 0; i < 4; i++) M._or_net_addr(i, ipv4(this.addrs[i]));
    }

    // core -> network
    sendPacket(dest, bytes) {
      if (!this.ws || this.ws.readyState !== 1 || bytes.length > MTU) return;
      const out = new Uint8Array(bytes.length + 1);
      out[0] = dest & 255;
      out.set(bytes, 1);
      this.ws.send(out);
      this.stats.sent++; this.stats.bytesOut += out.length;
    }

    // network -> core
    deliver(src, payload) {
      const M = this.M;
      if (!M || !this.scratch || payload.length > MTU) return;
      M.HEAPU8.set(payload, this.scratch);
      M._or_net_push(src, this.scratch, payload.length);
      this.stats.received++; this.stats.bytesIn += payload.length + 1;
    }

    // ---- relay ---------------------------------------------------------
    url(code) {
      const proto = this.loc.protocol === "https:" ? "wss:" : "ws:";
      return `${proto}//${this.loc.host}${this.base}/net/${encodeURIComponent(this.romId)}/${code}?cid=${this.cid}`;
    }

    inviteUrl() {
      return this.code && this.code !== "new" ? `${this.loc.origin}${this.loc.pathname}?net=${this.code}` : null;
    }

    connect(code) {
      this.closedByUser = false; this.fatal = false;
      this.code = code || this.code || "new";
      const ws = new this.WS(this.url(this.code));
      ws.binaryType = "arraybuffer";
      this.ws = ws;
      this.setState("connecting");
      ws.onmessage = (ev) => this.onMessage(ev.data);
      ws.onclose = () => {
        if (this.ws !== ws) return;
        this.ws = null; this.seat = this.closedByUser ? -1 : this.seat;
        if (this.fatal) return;                       // already reported as "error"
        if (this.closedByUser) { this.setState("off"); return; }
        this.setState("reconnecting");
        this.retryAt = [1000, 2000, 4000, 8000][Math.min(this.retry++, 3)];
        this.retryClock = null;
      };
    }

    disconnect() {
      this.closedByUser = true;
      if (this.ws) try { this.ws.close(); } catch (e) {}
      this.ws = null; this.seat = -1; this.code = null; this.peers = 0;
      this.setState("off");
    }

    // Call often (every frame is fine): pings and reconnects.
    tick(now) {
      this.lastNow = now;
      if (this.state === "reconnecting" && !this.ws) {
        if (this.retryClock == null) this.retryClock = now;
        if (now - this.retryClock >= this.retryAt) this.connect(this.code);
        return;
      }
      if (!this.ws || this.ws.readyState !== 1) return;
      if (now - this.lastPing >= 1000) { this.lastPing = now; this.ws.send(JSON.stringify(["ping", now])); }
    }

    onMessage(data) {
      if (typeof data !== "string") {
        const b = new Uint8Array(data);
        if (b.length >= 2) this.deliver(b[0], b.subarray(1));
        return;
      }
      let m; try { m = JSON.parse(data); } catch (e) { return; }
      if (!Array.isArray(m)) return;
      switch (m[0]) {
        case "hello":
          if (m[3] !== PROTOCOL) { this.fatal = true; this.setState("error", "The server runs a different NetCart protocol."); this.ws.close(); return; }
          this.code = m[1]; this.seat = m[2]; this.retry = 0;
          this.setState("linked");
          break;
        case "room":
          this.peers = m[1] >>> 0; this.addrs = m[3] || this.addrs; this.rtts = m[4] || this.rtts;
          this.pushSession(); this.setState(this.state);
          break;
        case "pong": {
          this.samplePong(this.lastNow - m[1]);   // same clock as tick()
          break;
        }
        case "error":
          this.fatal = true; this.setState("error", String(m[1] || "NetCart error"));
          break;
      }
    }

    samplePong(sample) {
      if (!(sample >= 0)) return;
      this.rtt = this.rtt ? this.rtt * 0.7 + sample * 0.3 : sample;
      if (Math.abs(this.rtt - this.lastRttSent) > 5 && this.ws && this.ws.readyState === 1) {
        this.lastRttSent = this.rtt;
        this.ws.send(JSON.stringify(["rtt", Math.round(this.rtt)]));
      }
      this.pushSession();
    }

    setState(state, detail) {
      this.state = state;
      if (state !== "linked") this.pushSession();
      this.onStatus({ state, detail, code: this.code, seat: this.seat, peers: this.peers, rtt: this.rtt, invite: this.inviteUrl() });
    }
  }

  OrionNetCart.PROTOCOL = PROTOCOL;
  return OrionNetCart;
});
