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
 │  └ mailbox in RAM   │               │ seats 0-3       │            │          │
 │ N64 core (stock)    │               │ forwards bytes  │            │          │
 │ orion-netcart.js    │               └─────────────────┘            └──────────┘
 │  └ services mailbox │
 └─────────────────────┘
```

1. **Hosting:** the host presses Invite on the player page, which creates a
   room on the relay and gives a link with an invite code.
2. **Joining:** friends open the link. Their page boots the same game and joins
   the room, up to 4 consoles in all.
3. **Inside the game:** the game keeps a small mailbox in its own RAM. Once per
   frame the page reads the console's RAM, sends what the game queued and
   delivers what arrived. Up to 1400 bytes go to one console or to all of them.

**No core changes.** The page uses the frontend's existing `or_ram()` export,
so NetCart works with the stock Orion N64 core.

## What's here

| Folder | What it is |
|---|---|
| [`SPEC.md`](SPEC.md) | The full specification: mailbox layout, ROM tag, page API, relay protocol, testing |
| `driver/` | The game side: a libdragon driver (`netcart.c`/`netcart.h`) and the build script that tags a ROM as a NetCart game |
| `web/` | `orion-netcart.js`: services the game's mailbox, connects to the relay, makes invite links, reconnects |
| `server/` | The relay room logic and a reference relay server (Node + `ws`) |
| `tools/` | `test-4p.js` runs 4 consoles on a simulated internet; `test-relay.js` checks a real relay over WebSockets |

## For game developers

1. **Add the driver:** copy `driver/netcart.c` and `netcart.h` into your
   libdragon game.
2. **Detect NetCart:** call `net_present()` (every frame is fine). The first
   call sets up the mailbox. It returns true once the Orion page has found it.
   Anywhere else (real hardware, other emulators) it stays false, and the game
   plays offline.
3. **Exchange packets:** use `net_send()` and `net_recv()`. `net_node()`,
   `net_host()`, `net_peers()` and `net_rtt_ms()` describe the session.
4. **Tag the ROM:** run `driver/netcart_tag.py` on the finished ROM, so the
   player page knows to show the invite button.

The mailbox is ordinary RAM inside the game, so games that don't use NetCart
are never affected.

**libdragon:** the official repository was archived on 1 Oct 2026 with two
bugs in its OpenGL code that crash 3D games at random in this core and on
Ares. Build with the fixed copy at
[xenocide21/libdragon](https://github.com/xenocide21/libdragon) (default
branch `preview`). SPEC.md section 6 explains the bugs.

## For the site

1. **Core:** nothing to do. NetCart works with the stock N64 core.
2. **Page:** load `web/orion-netcart.js` on the player page. For NetCart games
   only (`OrionNetCart.isNetCartRom(rom)`), attach it to the core and call
   `tick()` right after each `_or_run()`. Add the Invite button and the
   `?net=CODE` join. SPEC.md section 3 has the steps.
3. **Server:** route `/net/<romId>/<code>` WebSockets to the relay. Either port
   `server/relay-room.js` into your backend, or run `server/relay-server.js`.
   Security belongs to your backend: origin checks, rate limits and TLS.

## As real hardware

A physical adapter can't read the console's RAM, so it would need its own way
in, such as a pass-through cartridge with an ESP32 for Wi-Fi. Games would keep
the same driver API; only the inside of `netcart.c` would change.

## Games

- [Naval Combat Operations](https://github.com/xenocide21/Naval-Combat-Operations):
  WWII naval battles for up to 4 players. It is the first official NetCart game.

## License

MIT (see [LICENSE](LICENSE)): everything in this repository.

## Credits

Designed by Xenocide21, written with Claude (AI). The Orion emulator is by
Joseph; its N64 core is mupen64plus-libretro-nx.
