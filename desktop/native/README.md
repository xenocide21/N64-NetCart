# The native N64 engine

ares' Nintendo 64 core (https://github.com/ares-emulator/ares, ISC license) as
a Node addon. It translates the console's code instead of interpreting it and
draws on the graphics card through Vulkan (paraLLEl-RDP), so it needs about
half the CPU time of the WebAssembly cores.

- `addon.cpp` offers the same calls as the WebAssembly cores (`or_*`, `nc_*`),
  and `native.js` turns them into the same kind of Module object.
- `netcart_dev.hpp` is the NetCart on ares' cartridge bus. Its registers are
  those of `reference-emulator/src/netcart_dev.c`: change both together.
- `opx_dev.hpp` puts the virtual OPX (`opx_dev.c`) on the same bus.
- Saves keep the layout of the `.srm` files the app already writes.
- `M.picture` ("1", "2" or "4", set before `_or_load`) is how much finer than the
  console it draws: ares' SD, HD and UHD. At 4 the addon hands on the mean of each
  pair of columns, because the video output has twice the columns of most games.
  With "2s" and "4s" ares draws twice as fine again, up to 8 times, and the
  graphics card averages it down (a small change to ares, in `build.sh`).
- `ares.patch` holds the larger changes to ares. `M.speed` (1 to 4) sets
  `cpu.overclock`: the CPU's clock is divided by it for video, sound and COUNT.
  `rsp.worker` (`rsp/worker.cpp`), on when overclocked and the PC has six processor threads: the RSP runs
  on a thread of its own, never behind the CPU by more than a slice and at most a quarter of a field ahead.
  Letting it fall further behind is faster still, but games see a slow RSP and draw less (tried: Street
  Racer 64 went from 100% to 40% detail). `NETCART_RSP_THREAD=1` or `0` forces it on or off.
  Whoever touches what the RSP uses from the CPU's thread must call `rsp.hold()` first.
  `vulkan.overlap`, on for every picture above 1 and when overclocked, lets the graphics card be one
  picture behind the CPU. `NETCART_NO_OVERLAP=1` turns that off, to compare.
- `build.sh` fetches ares at a fixed commit and builds the addon into `dist/`;
  `scripts/vendor.js` packs it when it is there. GitHub does this
  for Windows, Linux and Intel Macs.

The launcher's Emulator core setting picks it; Automatic uses it for homebrew
(libdragon). Without the file, without Vulkan,
or with a Vulkan driver that draws on the CPU (Mesa's llvmpipe, slower than the
WebAssembly cores), it plays on the WebAssembly cores as before; `NETCART_CORE=threaded` forces
that.

On Linux the addon brings its own C++ library and needs only glibc 2.35 or
newer (`glibc.c` says how), so one build runs on Ubuntu 22.04, Debian 12,
SteamOS and later ones. `NETCART_SOFTWARE_VULKAN=1` accepts a software Vulkan
driver, for tests on machines without a graphics card.

On a Mac it draws through MoltenVK, whose library lies next to the addon. A
graphics device that does not get along with it can end the whole process
(GitHub's virtual Macs do), so the app first tries the engine in a process of
its own (`try.js`) and plays on Mupen64Plus if that fails. A yes is remembered
until the app or macOS changes.
