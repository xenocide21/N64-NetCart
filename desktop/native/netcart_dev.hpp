// The NetCart on ares' cartridge bus. Same registers as the reference model
// (reference-emulator/src/netcart_dev.c, hardware specification rev 0).
struct NetCartDevice : ares::Nintendo64::PIDevice {
  static constexpr u32 Slots = 4, Mtu = 1400;
  enum : u32 { Key = 0, Id = 4, Version = 8, Caps = 0xc, Status = 0x10, Control = 0x14, Session = 0x18, Rtt = 0x1c,
    Cmd = 0x20, Arg0 = 0x24, Arg1 = 0x28, Result = 0x2c, Error = 0x30, GameId = 0x34, GameVer = 0x38,
    TxDest = 0x40, TxLen = 0x44, TxGo = 0x48, TxFree = 0x4c, RxCount = 0x50, RxSrc = 0x54, RxLen = 0x58, RxPop = 0x5c,
    LobbyCount = 0x60, Stats = 0x64, WTx = 0x1000, WRx = 0x1800, WInfo = 0x2000, WParam = 0x2800 };
  enum : u32 { EvTx = 1, EvCmd = 2, EvRxPop = 4, EvLock = 8, EvReset = 16, EvCtrl = 32 };
  struct Slot { u32 peer, len; u8 data[Mtu + 8]; };
  struct State {
    bool locked = true, cmdBusy = false, errorFlag = false, infoChanged = false;
    u32 keyStage = 0, events = EvReset | EvLock, espStatus = 0, session = 0, rtt = 0, cmd = 0, arg0 = 0, arg1 = 0,
        result = 0, error = 0, gameId = 0, gameVer = 0, txDest = 0, txLen = 0, lobbyCount = 0, stats = 0, backlog = 0,
        txHead = 0, txTail = 0, rxHead = 0, rxTail = 0;
    Slot tx[Slots] = {}, rx[Slots] = {};
    u8 txWindow[0x800] = {}, info[0x800] = {}, param[0x100] = {};
  } s;
  bool enabled = false;
  u32 address = 0; u16 high = 0;

  auto power() -> void { s = {}; }
  auto active() const -> bool { return enabled && !s.locked; }
  static auto be32(const u8* b) -> u32 { return b[0] << 24 | b[1] << 16 | b[2] << 8 | b[3]; }

  // bus side: claims its window whenever a NetCart is plugged in
  auto piAddress(u32 a, ares::Nintendo64::PIDeviceTiming) -> bool override {
    if(!enabled || a < Base || a >= Base + Window) return false;
    address = a; return true;
  }
  auto piReadHalf(ares::Nintendo64::PIDeviceTiming) -> maybe<u16> override {
    u32 a = address; address += 2;
    if(!active()) return u16(a & ~2);
    u32 w = readWord(a & (Window - 1) & ~3);
    return u16(a & 2 ? w : w >> 16);
  }
  auto piWriteHalf(u16 data, ares::Nintendo64::PIDeviceTiming) -> void override {
    u32 a = address; address += 2;
    // the packet and PARAM windows take DMA, which may end on half a word
    u32 o = a & (Window - 1);
    if(o >= 0x1000) {
      u8* b = s.locked ? nullptr : o >= WTx && o < WTx + 0x800 ? &s.txWindow[o - WTx]
            : o >= WParam && o < WParam + 0x100 ? &s.param[o - WParam] : nullptr;
      if(b) { b[0] = data >> 8; b[1] = data; }
      return;
    }
    if(a & 2) writeWord(a & (Window - 1) & ~3, high << 16 | data); else high = data;
  }

  auto rxCount() const -> u32 { return s.rxHead - s.rxTail; }
  auto readWord(u32 o) -> u32 {
    if(o >= WTx && o < WTx + 0x800) return be32(&s.txWindow[o - WTx]);
    if(o >= WRx && o < WRx + 0x800) return rxCount() ? be32(&s.rx[s.rxTail % Slots].data[o - WRx < Mtu ? o - WRx : 0]) : 0;
    if(o >= WInfo && o < WInfo + 0x800) return be32(&s.info[o - WInfo]);
    switch(o) {
    case Id: return 0x4e455443;
    case Version: return 1;
    case Caps: return 4u | Mtu << 4 | Slots << 16 | Slots << 24;
    case Status: return (s.espStatus & 7) | (rxCount() ? 8 : 0) | (s.txHead - s.txTail >= Slots ? 16 : 0) | (s.cmdBusy ? 32 : 0)
                      | (s.errorFlag ? 64 : 0) | (s.infoChanged ? 128 : 0);
    case Session: return s.session;
    case Rtt: return s.rtt;
    case Result: return s.result;
    case Error: return s.error;
    case TxFree: return Slots - (s.txHead - s.txTail);
    case RxCount: return rxCount() + s.backlog;
    case RxSrc: return rxCount() ? s.rx[s.rxTail % Slots].peer : 0;
    case RxLen: return rxCount() ? s.rx[s.rxTail % Slots].len : 0;
    case LobbyCount: return s.lobbyCount;
    case Stats: return s.stats;
    }
    return 0;
  }
  auto busError(u32 code) -> void { s.error = code; s.errorFlag = true; s.stats = (s.stats & 0xffff0000) | ((s.stats + 1) & 0xffff); }
  auto writeWord(u32 o, u32 v) -> void {
    if(o == Key) {
      if(v == 0xffffffff) { if(!s.locked) s.events |= EvLock; s.locked = true; s.keyStage = 0; }
      else if(v == 0x4e455443) s.keyStage = 1;
      else if(v == 0x41525433 && s.keyStage == 1) { if(s.locked) s.events |= EvLock; s.locked = false; s.keyStage = 0; }
      else s.keyStage = 0;
      return;
    }
    if(s.locked) return;
    switch(o) {
    case Control:
      if(v & 1) s.events |= EvReset;
      if(v & 2) { s.errorFlag = false; s.events |= EvCtrl; }
      if(v & 4) s.infoChanged = false;
      return;
    case Cmd:
      if(s.cmdBusy) { s.result = 1; return; }
      s.cmd = v; s.cmdBusy = true; s.result = 0; s.events |= EvCmd; return;
    case Arg0: s.arg0 = v; return;
    case Arg1: s.arg1 = v; return;
    case GameId: s.gameId = v; return;
    case GameVer: s.gameVer = v; return;
    case TxDest: s.txDest = v & 0xff; return;
    case TxLen: s.txLen = v; return;
    case TxGo: {
      if(s.txLen < 1 || s.txLen > Mtu) return busError(0x0a);
      if(s.txHead - s.txTail >= Slots) return busError(0x0b);
      auto& t = s.tx[s.txHead++ % Slots];
      t.peer = s.txDest; t.len = s.txLen; memcpy(t.data, s.txWindow, t.len);
      s.events |= EvTx; return; }
    case RxPop: if(rxCount()) { s.rxTail++; s.events |= EvRxPop; } return;
    }
  }

  // network side: the SPI link and interrupt line
  auto takeEvents() -> u32 { u32 e = s.events; s.events = 0; return e; }
  auto get(u32 f) -> u32 {
    switch(f) { case 0: return !active(); case 1: return s.cmd; case 2: return s.arg0; case 3: return s.arg1;
      case 4: return s.gameId; case 5: return s.gameVer; case 11: return s.session; }
    return 0;
  }
  auto set(u32 f, u32 v) -> void {
    switch(f) {
    case 10: s.espStatus = v; break; case 11: s.session = v; break; case 12: s.rtt = v; break;
    case 13: s.result = v; s.cmdBusy = false; break; case 14: s.error = v; s.errorFlag = v; break;
    case 15: s.lobbyCount = v; break; case 16: s.stats = v; break; case 17: s.infoChanged = v; break; case 18: s.backlog = v; break;
    }
  }
  auto txTake(u8* out) -> u32 {
    if(s.txHead == s.txTail) return 0;
    auto& t = s.tx[s.txTail++ % Slots]; memcpy(out, t.data, t.len); return t.peer << 16 | t.len;
  }
  auto rxPut(u32 src, const u8* data, u32 len) -> bool {
    if(len < 1 || len > Mtu || rxCount() >= Slots) return false;
    auto& r = s.rx[s.rxHead++ % Slots]; r.peer = src; r.len = len; memcpy(r.data, data, len); return true;
  }
  auto rxClear() -> void { s.rxTail = s.rxHead; s.backlog = 0; }
  auto infoWrite(u32 o, const u8* data, u32 len) -> void { if(o < 0x800) memcpy(&s.info[o], data, min(len, 0x800 - o)); }
  auto paramRead(u8* out) -> void { memcpy(out, s.param, 0x100); }

  static constexpr u32 Base = 0x1fe0'0000, Window = 0x1'0000;
};
