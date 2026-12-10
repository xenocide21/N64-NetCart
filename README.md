# NetCart

NetCart is a planned cartridge pass-through adapter that links up to four
Nintendo 64 consoles over its own Wi-Fi, with no PC, router or internet. The
console sees a small register window on the cartridge bus; the adapter runs
the lobby and carries the game's packets.

The design is set out in the **NetCart hardware specification, rev 0**
(approved 10 Dec 2026): an iCE40UP5K FPGA on the bus and an ESP32-S3 for the
network, a register window at PI address `0x1FE00000`, a host-run Wi-Fi lobby
and a small UDP protocol. No hardware has been built yet.

This repository holds what can be built and tested today:

| Folder | What it is |
|---|---|
| `driver/` | The game-side libdragon driver for the rev 0 registers (`netcart.c`, `netcart.h`) and the ROM tag tool. Copy it into a game |
| `reference-emulator/` | The NetCart bus side (the FPGA's registers, slots, lock and DMA) as a device for mupen64plus-libretro-nx: `src/netcart_dev.c` and `netcart-reference-core.patch`, built with `HAVE_NETCART_REF=1` |
| `emu/` | The network side (the ESP32-S3 firmware) in JavaScript, `netcart-esp32.js`, and `air.js`, a simulated Wi-Fi room for tests |
| `tools/` | Tests: `test-netcart.js` (4 consoles from the menus into a battle), `test-netcart-leave.js` (leave, rejoin, host closes), `test-menus.js` (one console's menus) |
| `legacy/spec3/` | The earlier RDRAM-mailbox design for the Orion web emulator, kept for reference. It cannot exist as hardware |

![Four consoles in one NetCart lobby](docs/lobby-4-consoles.png)

## How a game uses it

1. Call `net_set_game(id, version)` once, then `net_present()`. It unlocks the
   adapter and checks its ID; without a NetCart it returns false.
2. Host or join: `net_command(NC_HOST, 4, 0)`, or `NC_SCAN`, then
   `net_lobby()` to list lobbies and `NC_JOIN` to join one. Poll
   `net_command_result()` until it is no longer `NET_RUNNING`.
3. In the lobby, `net_player()` gives the roster and `net_ready_mask()` who is
   ready; guests send `NC_READY`, the host sends `NC_START`.
4. Once `net_state()` is `NS_GAME`, the game sends its own packets with
   `net_send()` and reads them with `net_recv()`.

Naval Combat Operations (alpha 0.10) is the first game to use it.

## Running the reference emulator

1. Apply `reference-emulator/netcart-reference-core.patch` to
   mupen64plus-libretro-nx (tested on the Orion build, 8623e490a8) and build
   with `HAVE_NETCART_REF=1` added to the usual make line. Without the flag the
   core is unchanged.
2. The core exports `nc_enable` (plug the cart in), `nc_events`, `nc_get`,
   `nc_set`, `nc_tx_take`, `nc_rx_put`, `nc_rx_clear`, `nc_info_write` and
   `nc_param_read`: the SPI link between the FPGA and the ESP32.
3. `emu/netcart-esp32.js` drives those exports. Give it a medium: `air.js` for
   tests in one process, or a UDP or WebRTC medium between machines (to be
   written).
4. `node tools/test-netcart.js <n64.js> <rom> <outdir>` runs four consoles
   through the menus into one battle and writes screenshots.

How Orion implements NetCart is up to Orion. The registers in the
specification are the contract.

## License

MIT (see [LICENSE](LICENSE)), except `reference-emulator/`, which patches the
GPL-2.0 mupen64plus core and is GPL-2.0 like that core.

Designed by Xenocide21, written with Claude (AI). The Orion emulator is by
Joseph.
