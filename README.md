# NetCart

NetCart is a planned cartridge adapter that links up to four Nintendo 64
consoles over its own Wi-Fi, with no PC, router or internet. It plugs into the
console's cartridge slot and the game plugs into its top. The game talks to it
through a small register window on the cartridge bus; NetCart runs the lobby
and carries the game's packets.

The design is the **NetCart hardware specification rev 0**, approved on
10 Dec 2026: an iCE40UP5K FPGA on the bus, an ESP32-S3 for the network, a
register window at PI address `0x1FE00000` and a host-run Wi-Fi lobby. The
parts that games and emulators build against are in [SPEC.md](SPEC.md).

**Status:** no hardware has been built yet. Everything here runs today in
emulation, two games use it, and [NetCart Desktop](desktop/README.md) plays
them online on Windows, Linux and Intel Macs.

![Four consoles in one NetCart lobby](docs/lobby-4-consoles.png)

## Play it now

Download **NetCart Desktop** from the
[releases](https://github.com/xenocide21/N64-NetCart/releases) (0.5.1 is the
newest), open a game's ROM and choose **Host online game** or **Join online
game**. It is an installer or a zip for Windows, an AppImage or a tar.gz
for Linux, and a disk image for Intel Macs. [desktop/README.md](desktop/README.md) has the controls and how to
play over the internet.

## Commercial games and non-NetCart games with NetCart Desktop

NetCart Desktop will run non-NetCart games including Commercial Roms, through the mupen64Plus core, and homebrew games through Ares (especially libdragon games)

## Games that use NetCart

| Game | What NetCart does in it | `GAME_ID` |
|---|---|---|
| [Naval Combat Operations](https://github.com/xenocide21/Naval-Combat-Operations), a WWII naval battle game and the first to use NetCart | Battles for 2 to 4 consoles, each with its own ship and screen | `0x4E434F31` "NCO1" |
| [Street Racer 64](https://github.com/xenocide21/Street-Racing-64), an open-world street racer and the second | Quick races for up to 4 players, with bots in the empty places, and the campaign together in the host's city, each player from their own save. A race goes on when a player leaves or the link breaks | `0x53523634` "SR64" |

![Four consoles in one Street Racer 64 race](docs/street-racer-4-consoles.png)

Made another one? Pick a `GAME_ID` that is not in this table: a console only
sees lobbies of its own game. Then add it to `tools/games.json`, so that no
NetCart update can break it unnoticed.

## Games keep working

A game that was released for NetCart keeps working, however much NetCart
changes. [SPEC.md, section 5](SPEC.md#5-compatibility) has the rules. In short:

- A game carries its own driver, so a new driver cannot break it. No game ever
  has to be updated for a newer NetCart.
- The registers, commands and records a released game uses do not change. New
  things are added beside them.
- Every released game is in a list, and a test plays each of them online, on
  both emulator cores, whenever NetCart or the app changes. If one fails, the
  change does not go out.

It works both ways: games follow the specification. When something goes wrong
between a game and NetCart:

1. **Measure** it in the smallest ROM that shows it.
2. **Confirm** whose bug it is, against SPEC.md and on both cores.
3. **Check the other games** in the list: do they depend on the behaviour, and
   do they still pass with the change?
4. **Then decide.** If the game breaks the specification, the game is fixed. If
   NetCart or the driver does, that is fixed, provided every released game
   still passes. Otherwise the new behaviour is added beside the old one.

## What's in this repository

| Folder | What it is |
|---|---|
| [`SPEC.md`](SPEC.md) | Bus interface, register map, commands, INFO records and the multiplayer protocol |
| `driver/` | The game-side libdragon driver (`netcart.c`, `netcart.h`, [its changelog](driver/CHANGELOG.md)), and `netcart_tag.py`, which tags a ROM as a NetCart game |
| `reference-emulator/` | The NetCart bus side (the FPGA's registers, packet slots, lock and DMA) as a device for mupen64plus-libretro-nx: `src/`, a patch, and a ready-built web core in `dist/` |
| `emu/` | The network side (the ESP32-S3 firmware) in JavaScript (`netcart-esp32.js`), and `air.js`, a simulated Wi-Fi room for tests |
| `desktop/` | **NetCart Desktop**, the emulator app for Windows, Linux and Intel Macs with online play over UDP: host, join, or run a dedicated hub ([desktop/README.md](desktop/README.md)) |
| `desktop/native/` | The app's native engine: ares' N64 core with the NetCart on its cartridge bus ([desktop/native/README.md](desktop/native/README.md)) |
| `tools/` | Tests, `games.json`, the list of released games that have to keep working, and `naval_net.z64`, the Naval Combat Operations test ROM |
| [`web/simulator/`](web/simulator/README.md) | A web page with up to four emulators that meet over a simulated network, to show NetCart in a browser |
| `docs/` | Screenshots from the tests |
| `legacy/spec3/` | The earlier design for the Orion web emulator, which read the game's RAM. It cannot exist as hardware and is kept only for reference |

## Using NetCart in a game

Copy `driver/netcart.c` and `netcart.h` into a libdragon game.

1. **Detect:** call `net_set_game(game_id, version)` once, then
   `net_present()`. It unlocks NetCart and checks its ID; with no NetCart
   plugged in it returns false and the game plays offline.
2. **Host or join:**
   - Host: `net_command(NC_HOST, 4, 0)`.
   - Join: `net_command(NC_SCAN, 1500, 0)`, list lobbies with
     `net_lobby_count()` and `net_lobby()`, then `net_command(NC_JOIN, i, 0)`.
   - Commands run in the background: poll `net_command_result()` until it is
     no longer `NET_RUNNING`, then check for `NET_OK`.
3. **Lobby:** `net_player()` gives each seat's name and `net_ready_mask()`
   who is ready. Guests send `NC_READY`; the host sends `NC_START` once
   everyone is ready.
4. **Play:** once `net_state()` is `NS_GAME`, send packets with `net_send()`
   (one seat, or `NET_BROADCAST`) and read them with `net_recv()`. Packets
   are up to 1400 bytes and may be dropped, like UDP.
5. **Errors:** `net_error()` reports a lost link; show
   `net_error_text(code)` and call `net_clear_error()`.

Raise the version you give `net_set_game()` with every change that makes two
builds of your game disagree, such as a new packet layout or different
physics. Consoles with different versions cannot join each other.

**If your game runs libdragon's kernel** (`kernel_init()`), use driver 1.1 or
newer. With 1.0 such a game can hang in ares
([why](driver/CHANGELOG.md)). Games without the kernel can stay on 1.0.

**Try your game on both cores.** NetCart Desktop's *Emulator core* setting
switches between Mupen64Plus (the reference core) and ares, and they do not
forgive the same mistakes.

Add `driver/netcart_tag.py` to the build so emulator front ends can see the
ROM supports NetCart (it appends `ORION-NETCART:4:<TITLE>`).

## The reference emulator

The reference emulator models the hardware the way it is split in the real
device:

- **Bus side, in the emulator core** (`reference-emulator/src/netcart_dev.c`):
  the registers, 4 TX and 4 RX packet slots, the INFO and PARAM windows, the
  unlock key, open-bus behaviour while locked, and PI DMA.
- **Network side, in JavaScript** (`emu/netcart-esp32.js`): lobby, scanning,
  joining, ready states, start, leave, the reliable control channel and packet
  routing from SPEC.md section 4.
- **The link between them:** the core exports `nc_enable`, `nc_events`,
  `nc_get`, `nc_set`, `nc_tx_take`, `nc_rx_put`, `nc_rx_clear`,
  `nc_info_write` and `nc_param_read`, standing in for the SPI link.

To use the ready-built core, load `reference-emulator/dist/n64.js` like any
Orion-style N64 core, create a `NetCartESP32` for it with a medium, call
`attach()` and call `tick(time_ms)` after every frame. Two mediums exist:
`emu/air.js` for consoles in one process, and `desktop/net/udp-medium.js`
between machines, over UDP through a hub (`desktop/net/hub.js`). A browser
cannot open UDP ports; a WebRTC medium for it is still to be written.

The same bus side also exists for ares, as a device on its cartridge bus
(`desktop/native/netcart_dev.hpp`). Consoles on either core play together.

Both builds come from the source Orion publishes on its
[source page](https://orion.frjoga.com/source): its mupen64plus-libretro-nx
tree and its frontend and build scripts (used here: 8623e490a8 with Orion's
changes up to build 2026.12.26-4). To build them yourself, unpack the two
archives, put Emscripten 3.1.52 in your PATH and run

```bash
reference-emulator/build-cores.sh <mupen64plus-libretro-nx> <retro-src> <work folder>
```

It adds two patches to Orion's tree:

- `netcart-reference-core.patch` makes the NetCart device, which Orion's tree
  already has, present in every game. It also carries a speed fix: in libdragon
  games the RSP ends its time slice when it is polling a status register (the
  same register and value 16 times in a row, a few instructions apart). The
  interpreter and Orion's RSP recompiler both do it, at the same instruction.
- `opx-core.patch` adds the virtual OPX, which stays out of sight until it is
  plugged in. Its files are `src/opx_m64p.[ch]`, `desktop/native/opx_dev.[ch]`
  and `opx_protocol.h`.

`reference-emulator/dist` runs the N64 on one thread. In
`reference-emulator/dist-mt`, which NetCart Desktop uses for homebrew when its
ares core cannot run or is not chosen, the RDP draws on threads of its own, as
Orion's threaded build does. The page says how many threads to make
(`orionPool` in the module options) and how many of them help with drawing
(`_orion_n64_rdp_helpers(n)`, before the game loads). Both compute the same: in
NCO, Street Racer 64, DamN64 and Moonlap the console's memory and timing are
identical. In NCO the threaded build's picture differs from the other one in a
few dozen pixels by up to 6 of 255 levels, in Orion's own build as well.

On a 4-core cloud machine without a graphics card, Street Racer 64's benchmark
takes about 18 ms per field on `dist-mt`; the build before it, without the RSP
recompiler, took about 22 ms. `dist` also runs in Node, `dist-mt` only in a
browser.

How Orion supports NetCart is up to Orion; the registers in SPEC.md are the
contract.

## Tests

Run from `tools/`, with the reference core and the test ROM:

| Test | What it does |
|---|---|
| `node test-netcart.js ../reference-emulator/dist/n64.js naval_net.z64 out/` | Four consoles, driven through their controllers: console 1 hosts, consoles 2 to 4 search, join and ready up, everyone picks a ship, and the host starts a battle. Screenshots of each step |
| `node test-netcart-leave.js ../reference-emulator/dist/n64.js naval_net.z64 out/` | A guest leaves and joins again, then the host closes the lobby |
| `node test-menus.js <core n64.js> <rom> out/ [netcart]` | One console through the main menu, NetCart menu, single player and split screen. Without `netcart`, NetCart is absent |

NetCart Desktop has tests of its own, over real UDP and in the real app
([desktop/README.md](desktop/README.md#tests)).

Time in the tests is emulated time (60 frames = 1 second). The simulated
Wi-Fi room adds 3 to 7 ms of delay and 1% packet loss. Set `NC_DEBUG=1` to log
every command the game sends to NetCart.

![Four consoles in one battle](docs/battle-4-consoles.png)

## License

MIT (see [LICENSE](LICENSE)), except `reference-emulator/`, which patches the
GPL-2.0 mupen64plus core and is GPL-2.0 like that core. NetCart Desktop also
comes with the N64 core of ares, under the ISC license; the notices for it are
in the app's files, next to the core.

Designed by Xenocide21, written with Claude (AI). The Orion emulator is by
Joseph.
