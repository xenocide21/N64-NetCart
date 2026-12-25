# NetCart driver changelog

Newest first. A game carries its own copy of the driver, so a new version never touches a game that is already out, and
no game has to take it. Updating means copying `netcart.c` and `netcart.h` over the old ones.

Within 1.x, functions, constants and structures are only added, never changed or removed: a game that builds with 1.0 builds
with every 1.x. A change that cannot keep that promise becomes 2.0, next to 1.x and not instead of it.

## 1.1 (2026-12-25)

- Waits until the bus is idle after every register write. In a game that runs libdragon's kernel (`kernel_init()`), a DMA
  started right after a write made libdragon's `dma_wait()` sleep for good. It hung in ares; the Mupen64Plus core does not
  show it. Games without the kernel never had the problem and can stay on 1.0. Found in Street Racer 64, which had this fix in
  its own copy
- `NET_DRIVER` names the version

Same registers and the same packets: consoles with 1.0 and 1.1 play together.

## 1.0 (2026-12-23)

- The first version, for NetCart specification rev 0. In Naval Combat Operations alpha 0.10
