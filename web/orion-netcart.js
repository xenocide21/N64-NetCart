// Orion NetCart: page side. Connects an N64 core's NetCart adapter to the relay.
//
//   const net = new OrionNetCart({ romId, base: "" });
//   net.attach(Module);              // after the core is created (stock core: uses or_ram)
//   net.connect("new");              // host: makes an invite  -> net.inviteUrl()
//   net.connect(codeFromLink);       // guest: joins it
//   // once per emulated frame (or on a timer):
//   net.tick(performance.now());
//
// Up to 4 consoles. Each console runs its own copy of the game in its own
// browser and sees the others only through packets, exactly like consoles on
// the internet. Wire protocol: NETCART-RELAY.md. Game side: SPEC.md (spec 3, RDRAM mailbox).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.OrionNetCart = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const PROTOCOL = "netcart-1";
  const MTU = 1400;
  const MAGIC0 = 0x4F4E4554, MAGIC1 = 0x4D425833, PAGE = 0x50414745;   // "ONET" "MBX3" "PAGE"
  const W = { PAGE: 4, STATUS: 5, NODE: 6, HOST: 7, PEERS: 8, RTT: 9, ADDR0: 10, TX_HEAD: 14, TX_TAIL: 15, RX_HEAD: 16, RX_TAIL: 17 };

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
      this.M = null; this.mbx = -1; this.rxq = [];
      this.ws = null; this.code = null; this.seat = -1;
      this.peers = 0; this.addrs = [null, null, null, null]; this.rtts = [0, 0, 0, 0];
      this.rtt = 0; this.lastPing = -1e9; this.lastNow = 0; this.lastRttSent = -1;
      this.state = "off"; this.closedByUser = false; this.fatal = false; this.retry = 0; this.retryAt = 0;
      this.stats = { sent: 0, received: 0, bytesOut: 0, bytesIn: 0 };
    }

    // ---- core ----------------------------------------------------------
    // Spec 3: the game keeps a mailbox in its own RAM (see SPEC.md). This
    // module reads and writes the console's RAM through the frontend's
    // or_ram() export, so it works with a stock core: no core changes.
    // Call attach() only for NetCart games (isNetCartRom), then call tick()
    // once per emulated frame, after or_run().
    attach(Module) {
      this.M = Module; this.mbx = -1; this.nextScan = 0; this.rxq = [];
    }

    detach() {
      this.disconnect();
      if (this.M && this.mbx >= 0) this.w32(W.PAGE, 0);
      this.M = null; this.mbx = -1; this.rxq = [];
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

    present() { return this.mbx >= 0; }

    // RDRAM keeps each 32-bit word in host order, so a word at N64 address A
    // is a plain Uint32 at ram + A, and a byte at A sits at ram + (A ^ 3).
    heap() {
      const buf = this.M.HEAPU8.buffer;
      if (this.h32buf !== buf) { this.h32buf = buf; this.h8 = new Uint8Array(buf); this.h32 = new Uint32Array(buf); }
    }
    r32(word) { return this.h32[(this.ram + this.mbx) / 4 + word]; }
    w32(word, v) { this.heap(); this.h32[(this.ram + this.mbx) / 4 + word] = v >>> 0; }

    // Look through the console's RAM for the mailbox the game set up.
    scan() {
      const size = this.M._or_ram_size(), base = this.ram / 4, h = this.h32;
      for (let a = 0; a + 128 <= size; a += 8) {
        if (h[base + a / 4] !== MAGIC0 || h[base + a / 4 + 1] !== MAGIC1 || h[base + a / 4 + 2] !== a) continue;
        const lay = h[base + a / 4 + 3];
        this.txSlots = lay >>> 24; this.rxSlots = (lay >>> 16) & 255; this.slotSize = lay & 0xFFFF;
        if (!this.txSlots || !this.rxSlots || this.slotSize < MTU + 8) continue;
        this.mbx = a; this.txBase = a + 128; this.rxBase = this.txBase + this.txSlots * this.slotSize;
        this.w32(W.PAGE, PAGE);
        this.onStatus({ state: this.state, detail: "game found", code: this.code, seat: this.seat, peers: this.peers, rtt: this.rtt, invite: this.inviteUrl() });
        return true;
      }
      return false;
    }

    // Once per frame: find the mailbox, publish the session, move packets.
    service(now) {
      const M = this.M;
      if (!M || !M._or_ram) return;
      this.ram = M._or_ram();
      this.heap();
      if (this.mbx >= 0 && (this.r32(0) !== MAGIC0 || this.r32(1) !== MAGIC1 || this.r32(2) !== this.mbx)) this.mbx = -1;  // reset / new game
      if (this.mbx < 0) {
        if (now < this.nextScan) { this.rxq.length = 0; return; }
        if (!this.scan()) { this.nextScan = now + 500; this.rxq.length = 0; return; }
      }
      this.pushSession();
      // game -> network
      let tail = this.r32(W.TX_TAIL);
      const head = this.r32(W.TX_HEAD);
      for (let n = 0; tail !== head && n < this.txSlots; n++, tail = (tail + 1) >>> 0) {
        const s = this.txBase + (tail % this.txSlots) * this.slotSize;
        const dest = this.h32[(this.ram + s) / 4] & 255, len = this.h32[(this.ram + s) / 4 + 1];
        if (len > 0 && len <= MTU) {
          const out = new Uint8Array(len);
          for (let i = 0; i < len; i++) out[i] = this.h8[this.ram + ((s + 8 + i) ^ 3)];
          this.sendPacket(dest, out);
        }
      }
      this.w32(W.TX_TAIL, tail);
      // network -> game
      let rh = this.r32(W.RX_HEAD);
      const rt = this.r32(W.RX_TAIL);
      while (this.rxq.length && ((rh - rt) >>> 0) < this.rxSlots) {
        const [src, p] = this.rxq.shift();
        const s = this.rxBase + (rh % this.rxSlots) * this.slotSize;
        for (let i = 0; i < p.length; i++) this.h8[this.ram + ((s + 8 + i) ^ 3)] = p[i];
        this.h32[(this.ram + s) / 4] = src;
        this.h32[(this.ram + s) / 4 + 1] = p.length;
        rh = (rh + 1) >>> 0;
      }
      this.w32(W.RX_HEAD, rh);
    }

    pushSession() {
      if (!this.M || this.mbx < 0) return;
      const linked = this.state === "linked" && this.seat >= 0;
      if (!linked) { this.w32(W.STATUS, 0); this.w32(W.NODE, 0xFFFFFFFF); this.w32(W.HOST, 0xFFFFFFFF); this.w32(W.PEERS, 0); return; }
      // Round trip to the host: up to the relay and down again on both legs.
      let rtt;
      if (this.seat === 0) { rtt = 0; for (let i = 1; i < 4; i++) if (this.peers & (1 << i)) rtt = Math.max(rtt, this.rtt + this.rtts[i]); }
      else rtt = this.rtt + this.rtts[0];
      this.w32(W.NODE, this.seat); this.w32(W.HOST, 0); this.w32(W.PEERS, this.peers);
      this.w32(W.RTT, Math.round(rtt));
      for (let i = 0; i < 4; i++) this.w32(W.ADDR0 + i, ipv4(this.addrs[i]));
      this.w32(W.STATUS, 1);                              // LINK, last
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

    // network -> core (queued; service() copies it into the game's RX ring)
    deliver(src, payload) {
      if (!this.M || this.mbx < 0 || payload.length > MTU) return;
      if (this.rxq.length >= 256) this.rxq.shift();
      this.rxq.push([src, payload.slice()]);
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

    // Call once per emulated frame, after or_run(): services the game's
    // mailbox, pings and reconnects.
    tick(now) {
      this.lastNow = now;
      this.service(now);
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
