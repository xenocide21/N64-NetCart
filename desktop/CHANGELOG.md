# NetCart Desktop changelog

Each version here is a release: the version in `package.json`, this file and
the git tag `desktop-v<version>` go together (see "Releases" in README.md).
The window shows its version at the bottom of the launcher.

## 0.2.0 (2026-12-23)

- **ROM library.** Choose your ROM folder and every playable N64 ROM in it
  and its subfolders appears in a list, with the game's name from the ROM
  header and a NetCart tag on games with online play. Search the list, click
  to pick, double-click to start. Files that are not N64 ROMs are left out.
- **Commercial games** (Ocarina of Time, GoldenEye 007...) load and draw on
  the GPU with GLideN64 (WebGL 2), as on Orion's web player. Before, they
  failed to load. GoldenEye's Dam mission runs at 60 fps on a Ryzen 9 6900HX
  with an RX 6800S. Without WebGL 2 they draw in software.
- **Faster emulator core.** A threaded core draws homebrew on several CPU
  threads: Naval Combat Operations runs at 83-89 fps on a Ryzen 9 6900HX
  (60 is full speed), against about 51 on the single-threaded core. It falls
  back to the single-threaded core if it cannot start.
- Both cores are built on Orion's emulator build 2026.12.22-5 (WebAssembly
  SIMD, faster Angrylion, Controller Pak fix) plus the NetCart patches.
- libdragon homebrew no longer stalls when its RSP waits on a status
  register: DamN64's driving went from 15 to over 60 fps.
- Fixed a black screen on PCs with many CPU threads.

## 0.1.0 (2026-12-21)

- First version: an N64 emulator (the NetCart reference core) with NetCart
  online play over UDP. Host a game (with a built-in hub) or join one by
  address; a menu chooses between offline, host and join.
- Keyboard and gamepad controls, battery saves, fullscreen, fps display.
- `server.js` runs a dedicated hub.
