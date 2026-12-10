# N64 NetCart

NetCart is a network adapter for the Nintendo 64 that exists in the **Orion**
web emulator. With it, up to 4 people play the same game online. Each person
has their own console, in their own browser, on their own screen, and the
consoles reach each other over the internet through a small relay server.

This is not emulator netplay. Each browser runs a complete console by itself,
and the game does its own networking. It decides what to send (commands,
positions, shots), and NetCart just carries the packets, like a network card
would. To the game it looks like real online hardware: each console has a node
number, an address and a measured ping, and packets arrive with real internet
delays.

![Four consoles in one online battle](docs/four-consoles-online.png)

*Four consoles in one 2v2 battle of Naval Combat Operations, each on a
different simulated internet connection (Seattle, Dallas, New York, London).*

## How it fits together

```
 browser 1 (host)                      relay server                browser 2..4
 ┌─────────────────────┐   WebSocket   ┌─────────────────┐  WebSocket ┌──────────┐
 │ game ROM            │ ───────────── │ room "DSWETT"   │ ────────── │ same     │
 │  └ NetCart driver   │               │ seats 0-3       │            │          │
 │ N64 core (wasm)     │               │ forwards bytes  │            │          │
 │  └ NetCart device   │               └─────────────────┘            └──────────┘
 │ orion-netcart.js    │
 └─────────────────────┘
```

1. **Hosting:** the host presses Invite on the player page, which creates a
   room on the relay and gives a link with an invite code.
2. **Joining:** friends open the link. Their page boots the same game and joins
   the room, up to 4 consoles in all.
3. **Inside the game:** the game sends and receives packets through the
   adapter's registers. Up to 1400 bytes go to one console or to all of them.

## What's here

| Folder | What it is |
|---|---|
| [`SPEC.md`](SPEC.md) | The full specification: register map, locking, ROM tag, page API, relay protocol, hardware notes, testing |
| `core/` | The adapter for the mupen64plus-libretro-nx core (`src/orion_net.c`) as an optional add-on, with patches for the core and Orion's frontend, plus a separate RSP fix for libdragon 3D games |
| `dist/` | The built core (`n64.js`, `n64.wasm`), ready to drop into the site |
| `driver/` | The game side: a libdragon driver (`netcart.c`/`netcart.h`) and the build script that tags a ROM as a NetCart game |
| `web/` | `orion-netcart.js`: connects the core to the relay, makes invite links, reconnects |
| `server/` | The relay room logic and a reference relay server (Node + `ws`) |
| `tools/` | `test-4p.js` runs 4 consoles on a simulated internet; `test-relay.js` checks a real relay over WebSockets |

## For game developers

1. **Add the driver:** copy `driver/netcart.c` and `netcart.h` into your
   libdragon game.
2. **Detect the adapter:** call `net_present()`. It unlocks the adapter with its
   key and returns true when the game runs in Orion with NetCart. Anywhere else
   (real hardware, other emulators) it returns false, and the game plays
   offline.
3. **Exchange packets:** use `net_send()` and `net_recv()`. `net_node()`,
   `net_host()`, `net_peers()` and `net_rtt_ms()` describe the session.
4. **Tag the ROM:** run `driver/netcart_tag.py` on the finished ROM, so the
   player page knows to show the invite button.

The adapter stays **locked** until a game writes its key, so games that don't
use NetCart can never run into it, whatever their size.

**libdragon:** the official repository was archived on 1 Oct 2026 with two
bugs in its OpenGL code that crash 3D games at random in this core and on
Ares. Build with the fixed copy at
[xenocide21/libdragon](https://github.com/xenocide21/libdragon) (default
branch `preview`). SPEC.md section 6 explains the bugs.

## For the site

1. **Core:** NetCart is an add-on that stays out of the way.
   - Apply `core/netcart-core.patch` to the N64 core, then build with
     `HAVE_ORION_NETCART=1`. Without that flag, the core is untouched.
   - Apply `core/netcart-frontend.patch` to `frontend.c`.
   - Separately, apply `core/libdragon-rsp-timeslice.patch`. It's a fix every
     libdragon 3D game needs, not part of NetCart.
   - Or skip all that and use the build in `dist/`.

   Even when built in, the adapter is **off** until the page turns it on, so
   every other game runs exactly as on a stock core.
2. **Page:** load `web/orion-netcart.js` on the player page. For NetCart games
   only (`OrionNetCart.isNetCartRom(rom)`), hook it in as SPEC.md section 4
   describes. That means attaching it to the core, ticking
   it every frame, and adding the Invite button and the `?net=CODE` join.
3. **Server:** route `/net/<romId>/<code>` WebSockets to the relay. Either port
   `server/relay-room.js` into your backend, or run `server/relay-server.js`.
   Security belongs to your backend: origin checks, rate limits and TLS.

## As real hardware

The same design works as a pass-through cartridge, the way a GameShark sits
between the console and the game, with a flash cart on top. The board would
carry:

- a bus chip (CPLD, small FPGA or RP2040)
- an ESP32 for Wi-Fi
- an SD card with the settings

Games, packets and the relay would not change. SPEC.md has the details.

## Games

- [Naval Combat Operations](https://github.com/xenocide21/Naval-Combat-Operations):
  WWII naval battles for up to 4 players. It is the first official NetCart game.

## License

MIT (see [LICENSE](LICENSE)): the spec, driver, page module, relay, tools and
the adapter source in `core/src/`. The exceptions are the patches to the
mupen64plus-libretro-nx core and the built core in `dist/`, which stay under
that core's GPL-2.0.

## Credits

Designed by Xenocide21, written with Claude (AI). The N64 core is
mupen64plus-libretro-nx.
