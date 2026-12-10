# Orion NetCart: 4-console online play for the N64 core

NetCart is an N64 network adapter that exists only in the emulator. It lets up
to 4 people play a homebrew game together. Each person runs their own console,
in their own browser, on their own screen, and the consoles talk over the
internet through the Orion server.

The design follows a real online console, not netplay:

- **Each browser emulates one console.** No emulator states are shared or synced.
- **The game does its own networking.** The game decides what to send, such as
  commands, ship positions and shots. The adapter only carries the packets,
  like UDP datagrams.
- **The page and the relay just move packets.** The page sends the core's
  packets over a WebSocket to the relay, which forwards them to the right seat.
- **The game sees an internet connection.** Each console gets a node number, a
  virtual IP address and a measured ping. Packets arrive with real internet
  latency.

```
 browser 1 (host)                      Orion server                 browser 2..4
 ┌─────────────────────┐   WebSocket   ┌─────────────────┐  WebSocket ┌──────────┐
 │ game ROM            │ ───────────── │ relay room      │ ────────── │ same     │
 │  └ NetCart regs     │  /net/<rom>/  │  code "DSWETT"  │            │          │
 │ n64.wasm (core)     │   <code>      │  seats 0-3      │            │          │
 │  └ orion_net.c      │               │  forwards bytes │            │          │
 │ orion-netcart.js    │               └─────────────────┘            └──────────┘
 └─────────────────────┘
```

## 1. Files

| In this repo | Goes to | What it is |
|---|---|---|
| `core/src/orion_net.c`, `orion_net.h` | `mupen64plus-core/src/device/cart/` | The adapter device |
| `core/netcart-core.patch` | the mupen64plus-libretro-nx core | The adapter as an add-on, built only with `HAVE_ORION_NETCART=1` (section 3) |
| `core/netcart-frontend.patch` | Orion's `retro-src/frontend.c` | `or_net_*` exports and `Module.orionNet` |
| `core/libdragon-rsp-timeslice.patch` | the core's RSP (`su.c`) | Separate fix for libdragon 3D games (section 6), not part of NetCart |
| `dist/n64.js`, `dist/n64.wasm` | the site's cores folder | The built core with all three patches, ready to drop in (NetCart off until the page turns it on) |
| `driver/netcart.c`, `netcart.h` | a libdragon game | The game-side driver |
| `driver/netcart_tag.py` | a game's build | Marks a ROM as a NetCart game (section 2) |
| `web/orion-netcart.js` | site static JS | Page side: WebSocket, invite link, packets to and from the core |
| `server/relay-room.js` | server | Room logic, with no I/O of its own |
| `server/relay-server.js` | server | Reference relay (Node + `ws`). Port the routing into your backend, or run it behind your proxy |
| `tools/test-4p.js` | your machine | Runs 4 consoles on a simulated internet (section 7) |
| `tools/test-relay.js` | your machine | Checks the real WebSocket path against `relay-server.js` |

The built core drops in for the current one. Ordinary ROMs never touch the
adapter (it stays locked), and they run exactly as before.

## 2. The adapter, as the game sees it

The adapter's registers are at physical address `0x13FE0000` (cartridge domain
1, next to the IS-Viewer). Software reaches them with 32-bit PI reads and
writes, which in libdragon are `io_read` / `io_write`.

### Locked until a game asks for it

The window is near the top of the 64 MB cartridge space, so a full-size ROM
could have data there. The adapter therefore starts **locked** at power-on and
after every reset. While locked, it is a pure pass-through: reads and writes in
its window go to the cartridge, and the game sees its own ROM.

- **Unlock:** a NetCart game writes the key `0x4F4E4554` ("ONET") to the ID
  register (offset 0x0000) with a 32-bit write. From then on the window is the
  adapter's.
- **Lock again:** the game writes 0 to the ID register. A reset also locks it.
- **Detection:** after unlocking, read ID (it must be "ONET") and VERSION (it
  must be at least 2). Without an adapter, the key write goes to the cartridge
  (a ROM ignores it) and the read returns ROM data, so detection fails safely.

A game that knows nothing about NetCart never writes the key, so it can never
collide with the adapter, whatever its size.

### Marking a ROM as a NetCart game

A NetCart game carries the text `ORION-NETCART:<spec>:<TITLE>` in a 64-byte
block appended to the end of the ROM file. Naval Combat Operations has
`ORION-NETCART:2:NAVAL COMBAT OPERATIONS`.

A frontend can search a ROM for `ORION-NETCART:` to decide, without running
it, whether to show the invite button. The tag sits outside anything the game
loads. `tools/netcart_tag.py` in the game repo adds it at build time.

| Offset | Name | R/W | Meaning |
|---|---|---|---|
| 0x0000 | ID | R/W | Read: `0x4F4E4554` "ONET" once unlocked; any other value means no adapter, so play offline. Write: the key "ONET" unlocks, 0 locks |
| 0x0004 | VERSION | R | 2 (version 1 had no lock) |
| 0x0008 | STATUS | R | bit0 LINK (in a session), bit1 RX_READY, bit2 TX_READY, bit3 HOST (this console is the host) |
| 0x000C | NODE | R | This console's node, 0-3. 0xFF when not in a session |
| 0x0010 | PEERS | R | Bit n is set when node n is present (this console included) |
| 0x0014 | HOST | R | Host node. Always 0, the console that made the invite |
| 0x0018 | RTT | R | Round trip to the host in ms. On the host, the worst round trip to any guest |
| 0x001C | MY_ADDR | R | This console's IPv4 address, packed as `a<<24\|b<<16\|c<<8\|d` |
| 0x0020-0x002C | PEER_ADDR[4] | R | IPv4 address of each node |
| 0x0030 | COMMAND | W | 1 SEND, 2 RX_NEXT (drop the current packet), 3 RX_FLUSH |
| 0x0034 | TX_DEST | R/W | 0-3, or 0xFF for all other nodes |
| 0x0038 | TX_LEN | R/W | Bytes to send, 1-1400 |
| 0x003C | RX_LEN | R | Length of the current received packet. 0 when none |
| 0x0040 | RX_SRC | R | Node that sent the current packet |
| 0x0044 | RX_PENDING | R | Packets waiting (queue of 128) |
| 0x0048 / 0x004C / 0x0050 | TX_PACKETS / RX_PACKETS / RX_DROPPED | R | Counters |
| 0x0054 | MTU | R | 1400 |
| 0x1000-0x15FF | TX window | W | Packet to send, big-endian like N64 memory |
| 0x2000-0x257F | RX window | R | The current received packet |

- **Sending:** write the bytes to the TX window, then write TX_DEST and TX_LEN,
  then write 1 to COMMAND.
- **Receiving:** while RX_LEN is not 0, read RX_SRC and the bytes from the RX
  window, then write 2 to COMMAND.
- **Guarantees:** packets from one node arrive in order and are never
  duplicated, because a WebSocket is ordered. A packet can still be dropped if
  the 128-slot queue is full, or across a reconnect. Treat the adapter as UDP
  with good manners.
- **Driver:** `src/netcart.c` / `netcart.h` in the Naval Combat Operations
  repo is a complete libdragon driver of about 100 lines, unlock included.
  Copy it into any game.

### As real hardware

The same design works as a pass-through cartridge, the way a GameShark sits
between the console and the game. The adapter would have:

- **A bus chip** (CPLD, small FPGA or RP2040) that answers only in this window,
  and only once unlocked.
- **An ESP32** for Wi-Fi and the relay connection.
- **An SD card** holding Wi-Fi details, the server and the invite code.

A flash cart can sit on top, because flash carts keep their own registers
elsewhere:

| Flash cart | Its registers start at |
|---|---|
| SummerCart64 | 0x1FFF0000 |
| EverDrive | 0x1F800000 |
| 64drive | 0x18000000 |

Games, packets and the relay would not change.

## 3. Core changes (mupen64plus-next)

NetCart is an **add-on**: it is switched off twice over, so a core with it
behaves exactly like a stock core until a NetCart game runs.

- **At build time**, nothing changes unless you build with `HAVE_ORION_NETCART=1`
  (for example `emmake make platform=emscripten ... HAVE_ORION_NETCART=1`).
  Without it, `orion_net.c` isn't compiled and every hook below is `#ifdef`'d
  out.
- **At run time**, the adapter starts **off**. The page turns it on with
  `_or_net_enable(1)` (done by `orion-netcart.js`'s `attach()`), and should do
  that only for ROMs that contain `ORION-NETCART:`. While off, the adapter can't
  be unlocked, and its window is just the cartridge ROM. Even when on, it stays
  locked until the game writes the key (section 2).

The patches (`core/`), against mupen64plus-libretro-nx as used by Orion:

| Patch | Touches | What it does |
|---|---|---|
| `netcart-core.patch` | `Makefile.common` | Compiles `orion_net.c` and defines `HAVE_ORION_NETCART`, only when built with `HAVE_ORION_NETCART=1` |
| | `device.h` | Includes `cart/orion_net.h`, defines `MM_ORION_NET 0x13fe0000`, adds `struct orion_net onet;` to `struct device` (all `#ifdef`'d) |
| | `device.c` | One memory-map entry after the IS-Viewer: `{ A(MM_ORION_NET, 0xffff), M64P_MEM_NOTHING, { &dev->onet, RW(orion_net) } }`. In `poweron_device`: `dev->onet.rom = &dev->cart.cart_rom;` (pass-through target) then `poweron_orion_net(&dev->onet)` (all `#ifdef`'d) |
| | `cart/orion_net.c`, `.h` (new) | The adapter |
| `netcart-frontend.patch` | Orion's `retro-src/frontend.c` | The `EM_JS` hook `orion_net_tx` and the `or_net_*` exports (section 4). They use weak symbols, so cores built without NetCart still link and `_or_net_present()` returns 0 |
| `libdragon-rsp-timeslice.patch` | `mupen64plus-rsp-cxd4/su.c` | **Not NetCart:** a fix for libdragon 3D games (section 6). Apply it whether or not you use NetCart |

The adapter is not part of save states, on purpose. The network is outside the
console.

## 4. Frontend (frontend.c) and the JavaScript surface

The frontend uses an `EM_JS` hook: `orion_net_tx(dest, ptr, len)` calls
`Module.orionNet.send(dest, Uint8Array)`.

It exports these to JavaScript (`KEEP`, so they show up as `Module._or_net_*`):

| Function | Use |
|---|---|
| `_or_net_present()` | 1 when the core was built with the adapter |
| `_or_net_enable(on)` | Turn the adapter on (1) or off (0, the default: the core acts like stock) |
| `_or_net_push(src, ptr, len)` | Hand one received packet to the console. Copy it into wasm memory first |
| `_or_net_session(link, node, peers, host, rtt_ms)` | Session state. Use `link` = 0 when disconnected |
| `_or_net_addr(node, ipv4)` | Address of each node |

`orion-netcart.js` does all of this for you:

```js
const net = new OrionNetCart({ romId: "naval-combat-operations", base: "", onStatus });
if (OrionNetCart.isNetCartRom(romBytes))   // only NetCart games
  net.attach(Module);               // turns the adapter on; net.detach() turns it off
// host:   net.connect("new");  ->  onStatus gives { invite: "https://.../play?net=DSWETT" }
// guest:  net.connect(new URLSearchParams(location.search).get("net"));
// every frame, in the same loop that calls _or_run():
net.tick(performance.now());
```

`onStatus({ state, detail, code, seat, peers, rtt, invite })` is called with
these states: `connecting`, `linked`, `reconnecting`, `error` and `off`. Use it
for the invite box, the same way the PS1 link UI uses `LinkPort`. The page
should show the invite URL with a Copy button, as it does now. Opening the link
boots the same ROM and joins the room.

### Where it goes in `retro-player.js`

1. **Load the module:** add `<script src="/static/js/orion-netcart.js">` next to
   `serial.js`.
2. **Attach after `createCore()`, for NetCart games only:**
   `if (M._or_net_present && M._or_net_present() && OrionNetCart.isNetCartRom(romBytes)) netcart.attach(M);`
   For every other game, don't attach: the adapter stays off.
3. **Tick every frame:** in the frame loop, next to `M._or_run()` (line ~281),
   call `netcart.tick(performance.now())`.
4. **Invite button:** a game uses NetCart if its ROM contains `ORION-NETCART:`,
   or if you mark it in its CFG, for example `CFG.netcart = true`. For such a
   game, the existing **Invite** button calls `netcart.connect("new")` instead
   of `link.connect("new")`. Show
   `status.invite` in the same link box with its Copy button.
5. **Joining:** a page opened with `?net=CODE` calls `netcart.connect(CODE)` at
   boot. That works the same way `?link=` does today.
6. **Keep the two systems apart:** NetCart and the 2-seat input netplay
   (`LinkPort`) are different. A NetCart game uses only NetCart.
   - Do not run the lockstep netplay on it.
   - Leave the local controller on port 1: each browser is one console with one
     player.
7. **Server:** route `/net/` WebSockets to the relay. Either port
   `relay-room.js` into your backend, which needs about 120 lines and no
   dependencies, or run `relay-server.js` behind the same proxy as `/link/`.

**Reconnects:** if a socket drops, the module reconnects with the same `cid`
after 1, 2, 4 and then 8 seconds, and the relay gives it back the same seat. The
game sees LINK drop and come back. Naval Combat Operations returns to the lobby
when the host is lost, and hands a lost guest's ship to the AI.

## 5. Relay protocol (`/net/<romId>/<code>?cid=<id>`)

`<code>` is `new` to create a room, or a 6-character invite code. `cid` is a
random ID per page (8-32 characters of `a-z0-9`) that keeps the seat across
reconnects. Seat 0 is the creator, which is the host. Guests take seats 1-3,
and a fifth guest gets an error.

**Text frames** are JSON arrays.

| Direction | Message | Meaning |
|---|---|---|
| server → client | `["hello", code, seat, "netcart-1"]` | Joined |
| server → client | `["room", peersMask, 0, [addr0..addr3], [rtt0..rtt3]]` | Sent on every join or leave, and when someone's ping changes by more than 10 ms |
| server → client | `["pong", t]` | Echo of a ping |
| server → client | `["error", message]` | Fatal. The socket then closes |
| client → server | `["ping", t]` | Once a second |
| client → server | `["rtt", ms]` | This seat's smoothed round trip to the relay |

**Binary frames** carry game packets.

| Direction | Layout |
|---|---|
| client → server | `[dest u8][payload ≤1400]` |
| server → client | `[src u8][payload]` |

`dest` 255 means everyone except the sender. The relay rewrites byte 0 to the
sender's seat. It never reads the payload.

**Addresses:** the relay hands each seat a virtual IPv4 address. The reference
relay uses the shared range 100.64.0.0/10, like a VPN. The game only displays
it.

**Traffic:** Naval Combat Operations 2v2 is about 4 KB/s per guest and about
10 KB/s for the host. That comes to 1 small packet per frame up, plus 15 state
packets a second and shot events down.

**Security:** the security work belongs in your backend, which you already
handle. That covers origin checks, rate limits (300 packets a second per seat
is generous), room expiry and TLS. The reference server enforces the code
format, a 4 KB frame cap, the 1400-byte MTU and the seat limit, and drops
anything else.

## 6. Fixes needed for libdragon 3D in this core

Before these fixes, any libdragon game using OpenGL crashed in the Orion core
with "rspq_next_buffer wait loop timed out". That includes the live site's
current core. There were two causes:

1. **libdragon bugs (fixed in the game's toolchain):** the GL vertex-loader
   command could make the RSP run stale memory as instructions inside a
   display list. Unused loader slots were never cleared, and the 48-byte DMA
   pulls in one more word than the 44-byte loader, which the RSP also runs.
   The result was a `BREAK` ("rspq_next_buffer wait loop timed out"), an
   "Invalid overlay" assertion or stray triangles, depending on the build.
   The fix pads every slot, plus that extra word, with NOPs. Official
   libdragon was archived on 1 Oct 2026, so the fixed version lives at
   github.com/xenocide21/libdragon (default branch `preview`). ROMs built with
   it are clean on any emulator and on real hardware.
2. **Core: RSP time slices.** For libdragon ROMs, the CXD4 RSP's "busy-wait"
   heuristic is off, because it froze rspq. Without it, a microcode that polls a
   register never returned control to the CPU, which hung the page. CXD4 now
   runs a libdragon RSP program for at most 100,000 instructions, then yields
   (`run_task` in `su.c`), and `rsp_core.c` schedules the next slice. This
   mirrors real hardware, where the RSP and CPU run side by side. Commercial
   ROMs are unaffected.

## 7. Testing on a simulated internet

```
node tools/test-4p.js dist/n64.js naval_net.z64 2400 shots/
```

`naval_net.z64` is a hands-free build of Naval Combat Operations
(github.com/xenocide21/Naval-Combat-Operations,
`make AUTOTEST=1 NETPLAYERS=4 ROMNAME=naval_net`). The test boots 4 copies of
the core with 4 copies of `orion-netcart.js`, all connected to the real relay
room logic:

- **Network paths:** each connection gets its own one-way latency, jitter and
  TCP-retransmit stalls: Seattle 14 ms, Dallas 32 ms, New York 41 ms and London
  72 ms.
- **Virtual clock:** time runs on emulated time, so 60 frames is 1 second.
- **Invites:** console 1 makes the invite, and the others open the invite URL.
  The test ROM's host starts once all 4 are in.

The test writes a screenshot of every console every 150 frames, and logs the
handshake and traffic. `relay-server.js --latency 40 --jitter 15 --loss 0.01`
applies the same impairments to real browsers.
