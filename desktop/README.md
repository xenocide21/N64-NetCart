# NetCart Desktop

A desktop N64 emulator with NetCart online play. It runs the same reference
core as the browser emulator (`reference-emulator/dist`) and the same NetCart
network model (`emu/netcart-esp32.js`), inside an Electron window, and carries
NetCart traffic between players over UDP.

The browser emulator and its tests are unchanged; this app copies their files
in at build time (`scripts/vendor.js`).

## Playing

1. Pick a game and type a player name (shown in lobbies). Either:
   - **ROM folder…**: choose the folder your ROMs are in. Every N64 ROM in
     it and its subfolders (`.z64`, `.v64`, `.n64`, up to 4 folders deep)
     appears in a list, with the game's name from the ROM header and a
     **NetCart** tag on games with online play. Type to search; click a game
     to pick it, or double-click to start it in the chosen mode. **Refresh**
     looks again after you add ROMs. Files that only look like ROMs are left
     out. Or:
   - **Choose ROM…**: pick any single ROM file.
2. Pick a mode:
   - **Play offline**: the game with no NetCart plugged in.
   - **Host online game**: opens a UDP port (default **6464**) that the
     other players connect to. Then host a lobby from the game's own NetCart
     menu (in Naval Combat Operations: NETCART > HOST A GAME).
   - **Join online game**: type the host's address (`203.0.113.7:6464`, or
     just the IP when the port is 6464). Then use the game's NetCart menu to
     join (NETCART > JOIN A GAME).
3. **Esc** (or Back on a gamepad) opens the pause menu. Offline games pause;
   online games keep running so the other players don't time out.

### Hosting over the internet

Players on your own network can join with the address shown on the Host
panel. For players elsewhere, forward the UDP port (6464 by default) on your
router to your PC, allow NetCart Desktop through the Windows firewall when it
asks, and give players your public IP address. Joining players need no port
forwarding.

### Dedicated server

Any always-on machine with Node.js can run the hub on its own, without the
emulator. Then every player, including the one who hosts the lobby in game,
chooses **Join online game** with that machine's address:

```bash
node server.js 6464
```

## Controls

| N64 | Keyboard | Gamepad (Xbox layout) |
| --- | --- | --- |
| Control stick | W A S D (Left Shift: half tilt) | Left stick |
| D-pad (menus) | Arrow keys | D-pad |
| A / B | U / O | A / X |
| Z trigger | Space | Left trigger |
| R / L | E / Q | Right bumper or trigger / Left bumper |
| C buttons | I J K L | Right stick, also Y = C-up, B = C-down |
| Start | Enter | Start |
| Pause menu | Esc | Back |
| Fullscreen | F11 | |

Keys can be remapped with a `"keys"` object in `settings.json` (in the app's
data folder, `%APPDATA%\NetCart Desktop` on Windows), mapping a
[KeyboardEvent.code](https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_code_values)
to an N64 button name, e.g. `{ "keys": { "KeyZ": "A", "KeyX": "B" } }`.
Button names: `A B Z L R START D_UP D_DOWN D_LEFT D_RIGHT C_UP C_DOWN C_LEFT
C_RIGHT STICK_UP STICK_DOWN STICK_LEFT STICK_RIGHT STICK_HALF`.

Battery saves (EEPROM, SRAM, flash) are written to the `saves` folder next to
`settings.json`.

## Emulator cores

The launcher's **Emulator core** choice:

- **Automatic** (the default): ares for libdragon homebrew, Mupen64Plus for
  commercial games.
- **ares**: the N64 core of [ares](https://ares-emu.net) as native code
  (`native/`). It translates the N64's code and draws on the graphics card
  with Vulkan, so it is the fastest. Commercial games start on it too, but
  have not been tested. It comes with the Windows and the Linux version.
  Without Vulkan, or with a Vulkan driver that draws on the processor, the app
  plays on Mupen64Plus instead, and says so if you had picked ares.
- **Mupen64Plus**: WebAssembly, runs on any PC.

Both use the same save files and the same NetCart online play. The pause menu
shows which core is running.

Mupen64Plus has two renderers, picked for each ROM:

- **libdragon homebrew** (Naval Combat Operations, DamN64 and others) draws in
  software (Angrylion RDP, CXD4 RSP) on the threaded core.
- **Commercial games** draw with GLideN64 on the GPU (WebGL 2) and the HLE
  RSP, as on Orion's web player. The window hands the emulator's worker a
  canvas (`OffscreenCanvas`) to draw on. A WebGL context works only on the
  thread that made it, and the threaded core runs the N64 on threads of its
  own, so these games use the single-threaded core; with the GPU doing the
  drawing it is fast enough. On a Ryzen 9 6900HX with an RX 6800S,
  GoldenEye 007 ran its Dam mission at a full 60 fps.

Without WebGL 2, or with `NETCART_RENDERER=software`, commercial games draw in
software too (Ocarina of Time's title screen: about 42 fps on the threaded
core on a 4-core cloud Xeon). No BIOS is needed for any game.

`test/app-1p.js` plays one ROM in the app and reports the renderer and fps
(`TEST_SWIFTSHADER=1` gives it software WebGL on a machine with no GPU).

## Building

```bash
cd desktop
npm install
npm start                # run from source
npm run dist:win         # Windows installer + portable zip in dist/ (the installer needs Windows or Wine)
npx electron-builder --linux AppImage tar.gz --x64   # Linux AppImage + tar.gz in dist/
```

The ares core is packed in when `native/build.sh` has built it before
(`native/README.md`); without it the app has Mupen64Plus only.

On Linux, `chmod +x` the AppImage and run it. Ubuntu 24.04 and later block
Chromium's sandbox for programs outside the package manager; if the app
closes at once, start it with `--no-sandbox`.

A ROM given on the command line (`netcart-desktop game.z64`, or
`"NetCart Desktop.exe" game.z64`) opens as the chosen game, and its folder
becomes the ROM folder if none is set. A game can ship next to the app with
a one-line launcher.

The **NetCart Desktop** GitHub Actions workflow builds the Windows installer
and zip on every push that touches the app; download them from the run's
artifacts.

## Versions and releases

The version lives in `package.json`; the launcher shows it at the bottom,
and the release files carry it (`NetCart-Desktop-0.2.0-Setup.exe`,
`NetCart-Desktop-0.2.0-win.zip`). `CHANGELOG.md` says what each version
changed. To publish a release:

1. Set the new version in `package.json` (`npm version 0.3.0
   --no-git-tag-version` also updates `package-lock.json`), and add a
   `## 0.3.0 (date)` section to `CHANGELOG.md`.
2. Commit that to `main`, then push the tag `desktop-v0.3.0`:

   ```bash
   git tag desktop-v0.3.0 && git push origin desktop-v0.3.0
   ```

   Or, on GitHub, draft a new release with the new tag `desktop-v0.3.0`.

The **NetCart Desktop release** workflow then builds the installer and the
zip on GitHub's Windows machine and publishes them as the release, with the
changelog section as its notes. It stops, publishing nothing, if the tag's
version is not the one in `package.json` or the changelog has no section for
it. `npm run release-notes 0.3.0` runs the same check.

## How it works

- `main.js`: the Electron main process: window, settings, file dialogs.
- `renderer/app.js`: launcher, game screen, pause menu; draws frames and
  sends controller state.
- `renderer/emu-worker.js`: one worker per play session that runs the core,
  the NetCart model, the UDP link and (when hosting) the hub, paced at the
  console's frame rate.
- `net/hub.js`: the hub, a UDP relay. It keeps each player's address and
  lobby beacon, sends everyone the beacon list, and forwards NetCart datagrams
  between players. It only forwards from the address a player registered from.
- `net/udp-medium.js`: the NetCart "medium" over UDP, the same interface as
  the in-process test room in `emu/air.js`.
- `net/proto.js`: the hub packet format.

## Tests

```bash
npm run test:net   # 4 consoles in one process, real UDP through a hub on localhost, into a battle
npm run test:app   # 2 copies of the app (host + guest) driven by keyboard into one lobby (needs Playwright and xvfb)
xvfb-run -a node test/app-library.js <ROM folder>   # the ROM library lists, searches and starts games
xvfb-run -a node test/app-1p.js <ROM>               # one game offline: renderer and fps
xvfb-run -a node test/app-save.js <ROM> <save.srm>  # a save survives loading, playing and closing the window
```

## Known limits

- Mupen64Plus is WebAssembly. For homebrew it draws in software (Angrylion), and the app
  runs the threaded core (`vendor/core-mt`): the RDP draws on several threads.
  If that core cannot start, it falls back to the single-threaded one, and
  `NETCART_CORE=compat` forces that one. The N64 CPU and RSP still share one
  thread, so a busy 3D scene may run below 60 fps on a 4-core PC. On a test
  machine, a Naval Combat Operations battle ran at 32 fps, against 18 with the
  single-threaded core. The FPS counter (top right) turns yellow below 90% of
  full speed. `test/app-speed.js` measures it.
- One controller per copy of the app (port 1).
- IPv4 only.
