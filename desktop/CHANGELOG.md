# NetCart Desktop changelog

Each version here is a release: the version in `package.json`, this file and
the git tag `desktop-v<version>` go together (see "Releases" in README.md).
The window shows its version at the bottom of the launcher.

## 0.7.0 (2026-12-31)

- **Record your games.** Hold the right stick down for a moment, or press F9, to start
  and to stop a recording: an MP4 video with the game's picture and sound, 1440 x 1080
  with 60 pictures a second, without the menus, the fps counter or the mouse. It goes
  to the folder "NetCart Desktop" in your Videos (the launcher can change that).
- **Quick capture.** Switched on in the launcher, it keeps the last 15, 30 or 60
  seconds ready. Press the right stick, or F8, and they are saved as a video.
- **A Recordings screen**, in the launcher and the pause menu: all your videos with
  pictures, sorted by game. Watch, rename or delete them there (deleted ones go to
  the recycle bin), or show one in its folder. It works with a gamepad too.
- The graphics card's video chip does the encoding, on a thread of its own, and when
  something cannot keep up the video loses pictures, not the game. Recordings run on the
  console's clock, so a hitch of the emulator is not in the video.
- **The whole app works with a gamepad.** The stick or D-pad moves a highlight, A
  selects, B goes back. In the menu that Back opens, B or Back returns to the game.
  In the launcher, Start plays the highlighted ROM, LB and RB change between
  offline, host and join, and LT and RT skip through the ROM list. Text boxes open
  an on-screen keyboard. Only the windows for choosing a file or folder still need a
  mouse or keyboard. The buttons that work are shown at the bottom of the window.
- The button that closes the menu or starts a game no longer reaches the game.
- Every download comes with the licenses of what it is made of (`LICENSES.txt`), and
  every release with its source code.

## 0.6.2 (2026-12-30)

- **The menu is silent again.** In 0.6.1, opening the menu in an offline game left a
  buzzing noise: the sound player kept repeating the last few milliseconds. It now
  goes quiet at once, and also ends the sound if the emulator ever stands still.

## 0.6.1 (2026-12-30)

- **Music keeps its pitch when the emulator is held up.** The sound player used to
  slow down after every short hitch and then speed up again, so music wavered: one
  hitch of 0.1 s pulled the pitch down to 70%. Now a few milliseconds are played
  twice, or left out, where the sound fits together. `node test/audio-slow.js`
  checks the pitch, gaps and clicks.
- Sound goes straight from the emulator to the player, so drawing a large picture
  cannot hold it up. `log.txt` says every 20 seconds how often the sound ran short.

## 0.6.0 (2026-12-29)

- **HD picture.** The launcher has a Picture setting: Original (the default, as
  before), HD (2x) or HD (4x). With the ares core, games' 3D is drawn with two or
  four times the lines and columns, 1280 x 960 at 4x for most games, so edges and
  distant signs are clear. Textures and 2D artwork keep the N64's detail. Saves
  and online play do not change. 4x needs a good graphics card. If the HD picture
  does not start, the game plays with the original one and says so.
- **Supersampling** in two levels, also under Picture: medium draws at 4x and
  averages down to 2x, high draws at 8x and averages down to 4x. Edges are smooth
  and distant detail flickers less. High is for high-end graphics cards.
- **HD and supersampling are faster**: the graphics card draws one picture while the
  emulator works on the next. Before, each waited for the other.
- **The ares core needs less of the processor**: it skips the console's idle
  loop, keeps the RSP's translated programs when a game switches between them, and
  copies the RSP's memory a row at a time. Games run the same.
  The drawing thread is no longer woken for every graphics command.
  Its store for translated code is four times as big (256 MB of address space).
- **Every picture is shown when the emulator is a little too slow.** Before, it could
  then show only one in four, so 95% speed looked like 15 pictures a second.
- **The fps counter tells more.** With ares it shows how many different pictures the
  game really shows a second, and the emulator's speed: "30 fps, speed 100%".
- `log.txt` says every 20 seconds where the time goes: emulating, waiting for the
  graphics card, and handing the picture over.
- **Pictures no longer pile up in memory** when the window cannot draw for a
  while, which could end a long session with "Array buffer allocation failed".
  The game goes on without them. Earlier versions had this too, but the
  HD (4x) picture filled the memory eight times faster.
- `log.txt` says when things happened, why the emulator stopped, and when the PC
  went to sleep or was locked.

## 0.5.1 (2026-12-27)

- **Mupen64Plus is faster in homebrew.** Both its cores are rebuilt from Orion's
  newest one (2026.12.26-4): the RSP's programs are translated to WebAssembly,
  and several threads share the drawing. Street Racer 64's benchmark needs about
  18% less time per frame on a 4-core test machine. This helps where the ares
  core cannot run. NetCart and OPX work as before. Commercial games use a rebuilt
  core too, and have not been tried on it yet.
- **For Macs with an Intel processor**, macOS 12 Monterey or newer. A Mac with
  an Apple processor may run it through Rosetta; that is not tried. The ares core
  draws through MoltenVK, which comes with it, and has not been tried on a real
  Mac's graphics yet. A Mac without Metal plays on Mupen64Plus: an old Mac mini
  (Intel HD 4000) ran Street Racer 64 at about 10 fps on the core of 0.5.0.
- On a Mac, wired Xbox 360 pads are read directly over USB, because macOS has no
  driver for them. Tried with a simulated pad only.
- A game that does not load says why, and `log.txt` next to `settings.json` has
  the details of the last start. If the threaded core refuses a ROM, the
  single-threaded one tries it.

## 0.5.0 (2026-12-26)

- **Controllers are recognized by model**: Xbox, Xbox 360, One, One S/X, Series,
  Elite, PlayStation 3, 4 and 5, Switch, Steam, 8BitDo and others, 536 USB
  numbers in all (`opx/controllers.json`). Controls, the controller test and OPX
  games use the real name and the button names printed on that controller.
- **Windows** calls every Xbox-style gamepad "Xbox 360 Controller". The app now
  asks Windows which one is plugged in. If it cannot tell, it says "Xbox
  controller" and does not guess. Pads of other brands get the name that
  Windows' Game Controllers panel shows. Tried with two
  Rock Candy 360 pads; Xbox One pads are not tried yet.
- **OPX protocol 0.2**: games learn the model and the button labels.
- The triggers of Switch-style pads of other brands no longer count as analog.

## 0.4.0 (2026-12-26)

- **A virtual OPX** (Orion Peripheral Expansion, protocol 0.1) in the
  expansion port, on all cores. The launcher's **OPX** choice plugs it in;
  off by default. Homebrew that supports it gets each gamepad in full: both
  sticks, analog triggers, all buttons, and rumble. Buttons
  have pressure with an original Xbox controller; **With simulated pressure**
  stands in for it with any other. Games without OPX support get a normal N64
  controller, as always.
- The Mupen64Plus cores are rebuilt on Orion 2026.12.26-1, with its fix for
  libdragon games that froze when they were reset.
- **A Controls menu.** Click an N64 button and press the key or gamepad button
  you want for it, or let **Set all** ask for each in turn. Every gamepad model
  keeps its own layout. Key changes made in `settings.json` still count.
- **A controller test page**: what every button and stick sends, a rumble test,
  and whether the controller's buttons are pressure-sensitive.
- **Original Xbox controllers** are read directly over USB, with the pressure of
  their buttons. They need the WinUSB driver (see README.md). Not yet tried with
  a real one.
- Gamepads without a standard layout: the third and fourth axis no longer press C
  buttons by default. On many of them those are triggers, which held C-up down.
  Their D-pad works by default when it arrives as an axis.

## 0.3.1 (2026-12-24)

- **The ares core on Linux.** The AppImage and the tar.gz now bring it too,
  with the same launcher choice, saves and online play as on Windows. It needs
  a graphics card with a Vulkan driver and a distribution from about 2022 on
  (glibc 2.35: Ubuntu 22.04, Debian 12, a current SteamOS).
- A Vulkan driver that draws on the processor (Mesa's llvmpipe, common on
  Linux PCs without a graphics driver) counts as no Vulkan: Mupen64Plus is
  faster there, so the app plays on that.

## 0.3.0 (2026-12-24)

- **A second emulator core: ares.** It runs the N64's code natively and draws
  on the graphics card (Vulkan), so demanding homebrew holds full speed where
  the old core slowed down: Street Racer 64 plays its opening film at a solid
  60 on a Ryzen 9 6900HX laptop. NetCart online play works on it, also with
  players on the other core or on older versions.
- **Choose your core.** The launcher has an Emulator core setting: Automatic
  (ares for homebrew, Mupen64Plus for commercial games), ares, or Mupen64Plus.
  Both use the same saves. The pause menu shows which one is running. On a PC
  without Vulkan the app plays on Mupen64Plus. ares comes with the Windows
  version; the Linux one has Mupen64Plus only for now.
- **Orion's logo** is the app's icon, in the window bar, the taskbar and the
  launcher.
- **Saves reach the disk within a second** of the game writing them (it was
  five), also while paused, so closing the window right after saving is safe.

## 0.2.3 (2026-12-24)

- **Fixes "RangeError: Invalid typed array length" when a game starts.** If the
  threaded core needed more memory at the wrong moment, the app went on reading
  the old, smaller size and stopped. Whether it happened depended on the ROM
  and the PC.

## 0.2.2 (2026-12-23)

- **Sound no longer breaks up when a game runs below full speed.** The player
  used to fill the gaps with silence, which crackled even at 97% speed. It now
  plays a little slower instead, so the pitch dips with the game's speed. At
  full speed nothing changes, apart from up to 0.1 s of extra sound kept in
  hand. `node test/audio-slow.js` checks it at several speeds.

## 0.2.1 (2026-12-23)

- **Linux build**: an AppImage and a tar.gz for x86-64 Linux, published with
  each release next to the Windows installer and zip. If it closes at once
  on Ubuntu 24.04 or later (which blocks Chromium's sandbox for apps outside
  its package manager), start it with `--no-sandbox`.
- A ROM named on the command line (`"NetCart Desktop.exe" game.z64`) opens as
  the chosen game, and its folder becomes the ROM folder if none is set, so a
  game can ship with the app and a one-click launcher.
- The launcher fits the window without scrolling: games on the left (the
  ROM list fills the height and scrolls by itself), player name in the
  header, mode and start on the right. The window's smallest size is now
  800x600.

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
