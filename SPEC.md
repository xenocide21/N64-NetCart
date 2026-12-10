# Orion NetCart: 4-console online play for the N64 core

NetCart lets up to 4 people play a homebrew N64 game together in the Orion web
emulator. Each person runs their own console, in their own browser, on their
own screen, and the consoles talk over the internet through a relay server.

The design follows a real online console, not netplay:

- **Each browser emulates one console.** No emulator states are shared or synced.
- **The game does its own networking.** The game decides what to send, such as
  commands, ship positions and shots. NetCart only carries the packets, like
  UDP datagrams.
- **The page and the relay just move packets.** The page carries packets
  between the game and a WebSocket to the relay, which forwards them to the
  right seat.
- **The game sees an internet connection.** Each console gets a node number, a
  virtual IP address and a measured ping. Packets arrive with real internet
  latency.

**Spec 3 needs no changes to the emulator core.** The game keeps a mailbox in
its own RAM, and the player page reads and writes the console's RAM through the
frontend's existing `or_ram()` export. The core stays exactly as it is.

```
 browser 1 (host)                         Orion server              browser 2..4
 ┌──────────────────────────────┐ WebSocket ┌──────────────┐ WebSocket ┌────────┐
 │ game ROM                     │ ───────── │ relay room   │ ───────── │ same   │
 │  └ mailbox in console RAM    │ /net/<rom>│ seats 0-3    │           │        │
 │ n64.wasm (stock core)        │  /<code>  │ forwards     │           │        │
 │  └ or_ram() (already there)  │           │ bytes        │           │        │
 │ orion-netcart.js ── reads/writes the mailbox once per frame          │        │
 └──────────────────────────────┘           └──────────────┘           └────────┘
```

## 1. Files

| In this repo | Goes to | What it is |
|---|---|---|
| `driver/netcart.c`, `netcart.h` | a libdragon game | The game-side driver: sets up the mailbox |
| `driver/netcart_tag.py` | a game's build | Marks a ROM as a NetCart game (section 2) |
| `web/orion-netcart.js` | site static JS | Page side: finds the mailbox, WebSocket, invite link |
| `server/relay-room.js` | server | Room logic, with no I/O of its own |
| `server/relay-server.js` | server | Reference relay (Node + `ws`). Port the routing into your backend, or run it behind your proxy |
| `tools/test-4p.js` | your machine | Runs 4 consoles on a simulated internet (section 6) |
| `tools/test-relay.js` | your machine | Checks the real WebSocket path against `relay-server.js` |

Nothing goes into the core or `frontend.c`.

## 2. The mailbox, as the game sees it

The driver reserves one block of RAM (about 67 KB) and fills in a header. The
page finds it by looking for the header, then services it once per emulated
frame.

All header fields are 32-bit words, big-endian like all N64 memory. The game
accesses the block through uncached addresses (`UncachedAddr`), so what the CPU
writes is in RAM at once.

| Word | Name | Written by | Meaning |
|---|---|---|---|
| 0 | MAGIC0 | game | `0x4F4E4554` "ONET" (written last, once the rest is ready) |
| 1 | MAGIC1 | game | `0x4D425833` "MBX3" |
| 2 | SELF | game | Physical address of the mailbox. The page only accepts a match whose SELF equals where it found it, so stray copies of the magic are ignored |
| 3 | LAYOUT | game | `tx_slots<<24 \| rx_slots<<16 \| slot_size` (the driver uses 16, 32, 1408) |
| 4 | PAGE | page | `0x50414745` "PAGE" once the page has found the mailbox. Anything else means no NetCart, so play offline |
| 5 | STATUS | page | bit0 LINK (in a session) |
| 6 | NODE | page | This console's node, 0-3. 0xFFFFFFFF when not in a session |
| 7 | HOST | page | Host node. Always 0, the console that made the invite |
| 8 | PEERS | page | Bit n is set when node n is present (this console included) |
| 9 | RTT | page | Round trip to the host in ms. On the host, the worst round trip to any guest |
| 10-13 | ADDR[4] | page | Virtual IPv4 address of each node, packed as `a<<24\|b<<16\|c<<8\|d` |
| 14 | TX_HEAD | game | Packets the game has queued to send |
| 15 | TX_TAIL | page | Packets the page has sent |
| 16 | RX_HEAD | page | Packets the page has delivered |
| 17 | RX_TAIL | game | Packets the game has taken |
| 18-31 | | | Reserved, 0 |

The header is 128 bytes. The TX ring (`tx_slots` slots) follows it, then the RX
ring (`rx_slots` slots). Each slot is `slot_size` bytes:
`{u32 peer, u32 len, u8 data[1400]}`. In TX, `peer` is the destination (0-3, or
0xFF for every other node). In RX, `peer` is the sender. The counters only go
up and wrap at 2^32. A slot is `counter % slots`.

- **Sending:** if `TX_HEAD - TX_TAIL < tx_slots`, fill slot `TX_HEAD`, then
  increment TX_HEAD. A full ring drops the packet, like UDP.
- **Receiving:** while `RX_TAIL != RX_HEAD`, read slot `RX_TAIL`, then
  increment RX_TAIL.
- **Guarantees:** packets from one node arrive in order and are never
  duplicated, because a WebSocket is ordered. A packet can still be dropped if
  a ring is full, or across a reconnect. Treat NetCart as UDP with good manners.
- **Reset:** a reset wipes the magic. The page notices, finds the new mailbox
  when the game boots again, and carries on.
- **Driver:** `driver/netcart.c` is a complete libdragon driver of about 120
  lines. Copy it into any game. Its API is unchanged from spec 2:
  `net_present`, `net_linked`, `net_node`, `net_host`, `net_peers`,
  `net_rtt_ms`, `net_addr`, `net_send`, `net_recv`.

### Marking a ROM as a NetCart game

A NetCart game carries the text `ORION-NETCART:<spec>:<TITLE>` in a 64-byte
block appended to the end of the ROM file. Naval Combat Operations has
`ORION-NETCART:3:NAVAL COMBAT OPERATIONS`.

The page searches a ROM for `ORION-NETCART:` to decide, without running it,
whether to show the invite button and service a mailbox. The tag sits outside
anything the game loads. `driver/netcart_tag.py` adds it at build time.

### Real hardware and other emulators

Without the Orion page, nobody writes PAGE, so `net_present()` stays false and
the game plays offline. The mailbox is only RAM, so it can never collide with
anything on the cartridge bus.

A physical adapter can't read the console's RAM, so it would need its own
transport, for example a register window on a pass-through cartridge with an
ESP32 for Wi-Fi. The driver API would stay the same: only the inside of
`netcart.c` would change.

## 3. The page

`orion-netcart.js` uses only what a stock core already exports:

| Export | Use |
|---|---|
| `_or_ram()` | Where the console's 8 MB of RDRAM lives in wasm memory |
| `_or_ram_size()` | Its size |
| `HEAPU8` | The wasm memory |

RDRAM keeps each 32-bit word in host (little-endian) order, so a word at N64
address `A` is a plain `Uint32` at `ram + A`, and a byte at `A` sits at
`ram + (A ^ 3)`.

Each frame, after `_or_run()`, `tick()` does this:

1. **Find:** if no mailbox is known, scan RAM for the header (every 500 ms
   until found; a scan of 8 MB takes a few ms). Then write PAGE.
2. **Check:** if the magic or SELF has changed (reset, other game), forget the
   mailbox and scan again.
3. **Session:** write STATUS, NODE, HOST, PEERS, RTT and ADDR.
4. **Send:** move every packet from TX_TAIL to TX_HEAD to the relay, then
   update TX_TAIL.
5. **Deliver:** copy packets that came from the relay into free RX slots, then
   update RX_HEAD. Packets wait in a queue of 256 if the ring is full.

```js
const net = new OrionNetCart({ romId: "naval-combat-operations", base: "", onStatus });
if (OrionNetCart.isNetCartRom(romBytes))   // only NetCart games
  net.attach(Module);                       // net.detach() undoes it
// host:   net.connect("new");  ->  onStatus gives { invite: "https://.../play?net=DSWETT" }
// guest:  net.connect(new URLSearchParams(location.search).get("net"));
// every frame, right after _or_run():
net.tick(performance.now());
```

`onStatus({ state, detail, code, seat, peers, rtt, invite })` is called with
these states: `connecting`, `linked`, `reconnecting`, `error` and `off`, and
with `detail: "game found"` when the mailbox turns up. Use it for the invite
box, the same way the PS1 link UI uses `LinkPort`.

### Where it goes in `retro-player.js`

1. **Load the module:** add `<script src="/static/js/orion-netcart.js">` next to
   `serial.js`.
2. **Attach after `createCore()`, for NetCart games only:**
   `if (OrionNetCart.isNetCartRom(romBytes)) netcart.attach(M);`
3. **Tick every frame:** in the frame loop, right after `M._or_run()`, call
   `netcart.tick(performance.now())`.
4. **Invite button:** for a NetCart game, the existing **Invite** button calls
   `netcart.connect("new")` instead of `link.connect("new")`. Show
   `status.invite` in the same link box with its Copy button.
5. **Joining:** a page opened with `?net=CODE` calls `netcart.connect(CODE)` at
   boot, the same way `?link=` works today.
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

## 4. Relay protocol (`/net/<romId>/<code>?cid=<id>`)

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


## 5. libdragon 3D games

The official libdragon repository was archived on 1 Oct 2026 with two bugs in
its OpenGL vertex loader. They could make the RSP run stale memory as
instructions inside a display list, which crashed 3D games at random ("rspq
wait loop timed out", "Invalid overlay", or stray triangles). The fixed copy is
at github.com/xenocide21/libdragon (default branch `preview`). ROMs built with
it are clean on any emulator and on real hardware.

## 6. Testing on a simulated internet

```
node tools/test-4p.js <path>/n64.js naval_net.z64 1200 shots/
```

Use the site's own `n64.js` / `n64.wasm`: the test needs nothing beyond a stock
Orion core. `naval_net.z64` is a hands-free build of Naval Combat Operations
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

## History

- **Spec 1-2** put NetCart in the core as a register device at `0x13FE0000`
  (spec 2 added an unlock key). That needed core and frontend patches.
- **Spec 3** (current) moves it to a mailbox in the game's RAM, serviced by the
  page, so the core stays stock.
