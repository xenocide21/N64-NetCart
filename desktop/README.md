# NetCart Desktop

A desktop N64 emulator with NetCart online play, for Windows, Linux and Intel Macs. It has
two emulator cores: ares as native code, and the reference emulator's
Mupen64Plus (`reference-emulator/`). Both run with the same NetCart network
model (`emu/netcart-esp32.js`), and the app carries NetCart traffic between
players over UDP. It copies the shared files in at build time
(`scripts/vendor.js`).

## Installing

Download the newest version from the
[releases](https://github.com/xenocide21/N64-NetCart/releases):

| File | For |
| --- | --- |
| `NetCart-Desktop-<version>-Setup.exe` | Windows, installer |
| `NetCart-Desktop-<version>-win.zip` | Windows, unzip and run `NetCart Desktop.exe` |
| `NetCart-Desktop-<version>-linux-x86_64.AppImage` | Linux, `chmod +x` it and run it |
| `NetCart-Desktop-<version>-linux-x64.tar.gz` | Linux, unpack and run `netcart-desktop` |
| `NetCart-Desktop-<version>-mac-intel.dmg` | Mac, macOS 12 or newer: open it and drag the app to Applications |

All are for 64-bit PCs (x86-64). For full speed in homebrew, have a graphics
card with a current driver (Vulkan; on a Mac, Metal: System Report, Graphics,
shows it); on Linux the ares core also needs glibc
2.35 or newer (Ubuntu 22.04, Debian 12 or later). Without either, games play
on the slower core.

- **Windows** warns about the app because it is not code-signed: More info,
  then Run anyway.
- **macOS** does not open the app the first time, because it is not signed with
  an Apple developer account. Up to macOS 14: right-click the app, Open, then
  Open again. From macOS 15: try to open it once, then System Settings, Privacy &
  Security, Open Anyway. The Mac version is made for Intel processors; a Mac with
  an Apple processor needs Rosetta, which macOS offers to install. Settings and
  saves are in `~/Library/Application Support/NetCart Desktop`.
- **Ubuntu 24.04 and later** block Chromium's sandbox for programs from
  outside the package manager. If the app closes at once, start it with
  `--no-sandbox`.

Two games play online today:
[Naval Combat Operations](https://github.com/xenocide21/Naval-Combat-Operations)
and [Street Racer 64](https://github.com/xenocide21/Street-Racing-64).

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
     menu (in Naval Combat Operations and Street Racer 64: NETCART > HOST A
     GAME).
   - **Join online game**: type the host's address (`203.0.113.7:6464`, or
     just the IP when the port is 6464). Then use the game's NetCart menu to
     join (Naval Combat Operations: NETCART > JOIN A GAME; Street Racer 64:
     NETCART > FIND A GAME). Everyone needs the same version of the game.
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
| Save a clip | F8 | Right stick press |
| Record, start and stop | F9 | Right stick press, held |
| Fullscreen | F11 | |

The launcher and the menus work with a gamepad too, whatever the table above is
changed to:

| Gamepad | Launcher and menus |
| --- | --- |
| Left stick or D-pad | Moves the highlight; left and right change the volume |
| A | Selects. On a text box it opens an on-screen keyboard (X deletes, Start is done) |
| B | Back; from the pause menu, back to the game. Hold it to leave the controller test |
| Start | Plays the highlighted ROM, or the chosen one |
| LB / RB | Play offline, host, join |
| LT / RT | Eight ROMs up or down |

A gamepad without the standard layout uses its N64 A, B, Start, stick and D-pad.
The windows for choosing a file or folder belong to the system and need a mouse or
keyboard. `renderer/pad-nav.js` does this; `xvfb-run -a node test/app-pad-nav.js
<rom>` tests it.

The table shows the defaults. **Controls**, at the bottom of the launcher and in the
pause menu, changes them:

- Click a box and press the key or gamepad button you want there. A stick can go
  where a button goes, and the other way round.
- **Set all** asks for every N64 button in turn; **Skip** leaves one as it is.
- **+** adds a second key or button, **×** removes one, **Defaults** starts over.
- An input does one thing: giving it a new job takes it from its old one, and the
  menu says so.
- Every gamepad model keeps its own layout. The menu shows the one you touched
  last.

Changes are kept in `settings.json` (in the app's data folder:
`%APPDATA%\NetCart Desktop` on Windows, `~/.config/NetCart Desktop` on Linux)
under `keys` and `pads`; `renderer/input.js` describes them.

### Controller test

**Test controller**, next to Controls, shows what each button, trigger and stick
sends, tests the rumble, and says whether the face buttons are
pressure-sensitive. Press them slowly: it judges by the values that arrive.

Few controllers have such buttons. Xbox 360 and later pads, DualShock 4,
DualSense and Switch pads have none; most of them have pressure in the triggers
only. The original Xbox controller has them. So does the DualShock 3, but its
pressure does not reach this app yet.

### Which controller it is

The app knows 536 controllers by their USB vendor and product number: Xbox,
PlayStation, Switch, Steam, 8BitDo and many of other brands. It then shows their
real name and button names, and tells games with OPX support which model it is.
Numbers it does not know keep the name the controller gives itself.

Windows passes every Xbox-style gamepad on as "Xbox 360 Controller", an Xbox One
pad too. For those the app reads Windows' device list (`pnputil
/enum-devices /connected`). When several different ones are plugged in at the
start, that does not tell which is which, and they are called "Xbox controller".

`opx/controllers.json` and `models.json` are copies from the
Orion-Peripheral-Expansion project; `opx/controllers.js` uses them, and `node
test/controllers.js` tests it.

### Original Xbox controllers

NetCart Desktop reads them directly, with the pressure of A, B, X, Y, black and
white. They need an adapter from the Xbox plug to USB. On Windows:

1. Download [Xb2XInput](https://github.com/emoose/Xb2XInput/releases) and unpack
   it. In its `x64` folder, run `install drivers.bat` as administrator, with the
   controller plugged in, then restart the PC. This sets up Windows' own WinUSB
   driver for the controller.
2. Do not start Xb2XInput itself while NetCart Desktop runs. It would hold the
   controller, and it turns it into an Xbox 360 pad, which has no button
   pressure.
3. Open **Test controller** in NetCart Desktop.

This follows the report layout in Linux' driver and Xb2XInput's instructions. It
has been tested with a simulated controller only, not with a real one yet.

### Xbox 360 controllers on a Mac

macOS has no driver for wired Xbox 360 pads. Chromium, which the app is built on,
reads Microsoft's own; NetCart Desktop reads those of other brands directly over
USB. Tested with a simulated pad only. Wireless 360 pads do not work on a Mac.

Battery saves (EEPROM, SRAM, flash) are written to the `saves` folder next to
`settings.json`, within a second of the game writing them. A save is named
after the ROM file (`street_racing_64.z64` has `street_racing_64.srm`), so keep
a game's file name when you update it.

## Recording

Hold the right stick down for a moment, or press F9, to start a recording, and
again to stop it. The pause menu has a button for it too. **Quick capture** in the
launcher keeps the last 15, 30 or 60 seconds of a game in memory all the time;
pressing the right stick, or F8, saves them. Both can run at once, and both controls
can be changed in the Controls menu.

The videos are MP4 files, 1440 x 1080 at the console's 60 pictures a second (24
Mbit/s, about 180 MB a minute), with the game's picture and sound only. They go to
"NetCart Desktop" in your Videos folder, or where the launcher says. Time in them is
the console's: pausing the game pauses the recording, and an emulator hitch leaves
no trace. If the app crashes, what was recorded until then can still be played.

**Recordings**, at the bottom of the launcher and in the pause menu, shows them
sorted by game, and plays, renames and deletes them (to the recycle bin). The game's
name is inside each file, so renaming one does not lose it.

The graphics card's video chip encodes them. A PC without one (`log.txt` says
"processor") records at 960 x 720, which takes time from the game. Sound is AAC; on
Linux, where there is no AAC encoder, it is Opus.

## Emulator cores

The launcher's **Emulator core** choice:

- **Automatic** (the default): ares for libdragon homebrew, Mupen64Plus for
  commercial games.
- **ares**: the N64 core of [ares](https://ares-emu.net) as native code
  (`native/`). It translates the N64's code and draws on the graphics card
  with Vulkan, so it is the fastest: Street Racer 64's opening film, which
  fell to about 40 fps on Mupen64Plus, holds 60 on a Ryzen 9 6900HX laptop.
  Commercial games start on it too, but
  have not been tested. It comes with the Windows and the Linux version.
  Without Vulkan, or with a Vulkan driver that draws on the processor, the app
  plays on Mupen64Plus instead, and says so if you had picked ares.
- **Mupen64Plus**: WebAssembly, runs on any PC.

Both use the same save files and the same NetCart online play, and players on
different cores can play together. The pause menu shows which core is running.

### HD picture

The launcher's **Picture** choice, for the ares core only:

- **Original** (the default): as a real N64 draws it, 320 x 240 in most games.
- **HD (2x)** and **HD (4x)**: the graphics card draws the 3D with two or four
  times the lines and columns. At 4x most games get 1280 x 960. Textures, text and
  other 2D artwork keep the N64's detail.

- **Supersampling, medium**: drawn at 4x and averaged down to 2x, for medium
  graphics cards.
- **Supersampling, high**: drawn at 8x and averaged down to 4x, for high-end ones.
  Edges are smooth, and distant signs and road lines flicker less.

The game still gets the original picture in the console's memory, so its saves,
its speed inside and online play are the same, and players with different settings
can play together. HD costs graphics card time: if the fps counter turns yellow,
choose a lighter one. What a graphics card cannot start is left out, supersampling
first, then HD, and the app says so. `NETCART_PICTURE=2`, `4`, `2s` or `4s` sets it for the tests that run without the window.

Mupen64Plus has two renderers, picked for each ROM:

- **libdragon homebrew** (Naval Combat Operations, Street Racer 64, DamN64 and
  others) draws in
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

## OPX

The launcher's **OPX in the expansion port** choice plugs in a virtual
Orion Peripheral Expansion, an add-on in
development that gives homebrew modern controllers. It is off by default, and a
game that does not look for it cannot notice it.

- **With your gamepads**: every gamepad goes to OPX with its sticks, triggers
  and buttons, and gets the game's rumble. It also stays the N64 controller, as
  always. A gamepad the browser has no standard layout for arrives as "other",
  with its buttons and axes in its own order.
- **With simulated pressure**: the same, and each held button's pressure grows
  from 0 to full in half a second. For testing games without a controller that
  has pressure-sensitive buttons; the device's name says SIMULATED.

An [original Xbox controller](#original-xbox-controllers) sends its real button
pressure. The DualShock 3's, wheels' force feedback, keyboards and mice are not
supported yet. It works on every core.

Games that do not use OPX are not affected: the gamepads are the N64 controller
in port 1 for them, as without OPX. Real hardware will do the same through a lead
to the controller socket (section 12 of the protocol).

`opx/host.js` is the PC's side. The device is `native/opx_dev.c`; it,
`opx_dev.h` and `opx_protocol.h` are copies from the Orion-Peripheral-Expansion
project: change them there. Tests, with that project's test ROM (`tests/rom`):

| Test | What it does |
| --- | --- |
| `node test/opx.js native/dist/netcart-ares.node opx-test.z64` | The ROM checks the protocol from the N64's side; a trigger goes in and comes back as rumble. `WITH_NETCART=1` plugs in a NetCart too |
| `xvfb-run -a node test/app-opx-plain.js <rom> [out] [core]` | A game without OPX support still gets the gamepad as a normal controller. Compare the two pictures |
| `xvfb-run -a node test/app-opx.js opx-test.z64` | The same in the app, with a pretend gamepad; pausing stops the motors. Before giving out a build, run it on the packed app too, with `APP_EXE=dist/linux-unpacked/netcart-desktop`: files are found differently there |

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

A ROM given on the command line (`netcart-desktop game.z64`, or
`"NetCart Desktop.exe" game.z64`) opens as the chosen game, and its folder
becomes the ROM folder if none is set. So a game can ship with the app and a
one-line launcher, as Street Racer 64 does in its downloads
([play.bat and play.sh](https://github.com/xenocide21/Street-Racing-64/tree/main/itch)).

The **NetCart Desktop** GitHub Actions workflow builds both cores into the
Windows and the Linux version on every push that touches the app; download
them from the run's artifacts.

A version with `-test` in its number (`0.4.0-test.1`) keeps its settings and
saves apart, in a folder `NetCart Desktop (test)`, so trying it cannot harm
the ones you play with.

## Versions and releases

The version lives in `package.json`; the launcher shows it at the bottom,
and the release files carry it (`NetCart-Desktop-0.3.1-Setup.exe`,
`NetCart-Desktop-0.3.1-linux-x86_64.AppImage`). `CHANGELOG.md` says what each version
changed. To publish a release:

1. Set the new version in `package.json` (`npm version 0.4.0
   --no-git-tag-version` also updates `package-lock.json`), and add a
   `## 0.4.0 (date)` section to `CHANGELOG.md`.
2. Commit that to `main`, then push the tag `desktop-v0.4.0`:

   ```bash
   git tag desktop-v0.4.0 && git push origin desktop-v0.4.0
   ```

   Or, on GitHub, draft a new release with the new tag `desktop-v0.4.0`.

The **NetCart Desktop release** workflow then plays every released NetCart
game online on both cores (`test/games.js`), builds the installer and the zip
on GitHub's Windows machine and publishes them as the release, with the
changelog section as its notes. A Linux machine adds the AppImage, the
tar.gz and the source code a few minutes later, and a Mac the disk image and its zip. It stops, publishing nothing, if a game fails, if
the tag's version is not the one in `package.json` or if the changelog has no
section for it. `npm run release-notes 0.4.0` checks the last two.

The app also has its own page on itch.io: see [itch/PAGE.md](../itch/PAGE.md).

## Licenses

NetCart Desktop is under the MIT License, the emulators in it under their own:
[LICENSES.txt](LICENSES.txt) has them all and goes into every download. Two rules
follow from them: the app stays free of charge, donations included (angrylion's RDP
Plus), and every release comes with the complete source code (`scripts/source.sh`).

## How it works

- `main.js`: the Electron main process: window, settings, file dialogs.
- `renderer/app.js`: launcher, game screen, pause menu; draws frames and
  sends controller state.
- `native/`: the ares core as a Node addon ([native/README.md](native/README.md)).
- `renderer/audio-worklet.js`: plays the sound. When a game runs below full
  speed it plays a few milliseconds twice instead of leaving gaps; the pitch stays.
- `renderer/recorder-worker.js`: encodes recordings (WebCodecs) and keeps quick
  capture's last moments; `recorder.js` is its side in the window, and `mp4.js`
  writes the files. The emulator's picture goes window, recorder, emulator without
  being copied.
- `recordings.js` and `renderer/recordings.js`: the Recordings screen.
- `renderer/emu-worker.js`: one worker per play session that picks and runs
  the core, the NetCart model, the UDP link and (when hosting) the hub, paced
  at the console's frame rate.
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
xvfb-run -a node test/app-speed.js <ROM> [seconds]  # the frame rate over a while
node test/native-load.js native/dist/netcart-ares.node <ROM>   # the ares core loads, keeps a save, draws and unloads
node test/games.js <core>                           # every released NetCart game plays online: once for each core (its first lines say how)
xvfb-run -a node test/app-memory.js <ROM>           # memory stays flat at 4x: in sight, minimized and with the window stuck
node test/audio-slow.js                             # the sound stays whole below full speed, and ends when nothing comes
node test/audio-pause.js                            # the sound stops with the game, and comes back without a click
xvfb-run -a node test/app-pause.js <ROM>            # the same in the real app, with a ROM that makes sound
```

## Known limits

- The app runs on x86-64 Windows and Linux, and on Macs with an Intel processor.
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
