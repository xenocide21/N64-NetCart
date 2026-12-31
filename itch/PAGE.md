# itch.io page: NetCart Desktop

Everything for the app's own page on itch.io, so that players can update it without downloading a game again.
Paste the output of `python3 itch/build.py` into the Description box's HTML view (`<>`). The page has both parts since 0.7.0:
`python3 itch/build.py demo 0.7.0`.

## Settings

| Field | Value |
| --- | --- |
| Title | NetCart Desktop |
| Project URL | netcart-desktop |
| Short description | A free Nintendo 64 emulator for homebrew, with an HD picture and online play for up to four |
| Classification | Tool |
| Kind of project | HTML, for the browser demo |
| Release status | Released |
| **Pricing** | **No payments.** Not "$0 or donate": the MAME license of angrylion's RDP Plus forbids commercial use, and its FAQ counts donations as that |
| Tags | nintendo-64, n64, emulator, homebrew, multiplayer, online, retro, open-source, gamepad, libdragon |
| AI generation disclosure | Yes: code, text and dialog, graphics |
| Links | Source code: https://github.com/xenocide21/N64-NetCart |
| Community | Comments |
| Visibility | Draft, until everything is on it |

## Uploads

The files of the GitHub release, as they are: https://github.com/xenocide21/N64-NetCart/releases

| File | Tick | Display name |
| --- | --- | --- |
| `NetCart-Desktop-<version>-Setup.exe` | Windows | NetCart Desktop for Windows (installer) |
| `NetCart-Desktop-<version>-win.zip` | Windows | NetCart Desktop for Windows (zip, no installation) |
| `NetCart-Desktop-<version>-linux-x86_64.AppImage` | Linux | NetCart Desktop for Linux (AppImage) |
| `NetCart-Desktop-<version>-linux-x64.tar.gz` | Linux | NetCart Desktop for Linux (tar.gz) |
| `NetCart-Desktop-<version>-mac-intel.dmg` | macOS | NetCart Desktop for Intel Macs, macOS 12 or newer |
| `NetCart-Desktop-<version>-source.tar.gz` | nothing; type: source code | Source code and licenses |

**The source code has to be there with every version**, and match it: the GPL and the MAME license ask for it. Releases from 0.7.0 on
bring the file; for 0.6.2 it was made with `sh desktop/scripts/source.sh <file> desktop-v0.6.2`. `desktop/LICENSES.txt` says whose
work is in the app, and is in the downloads from 0.7.0 on (0.6.2 has it in the source file only).

## The browser demo

The NetCart simulator (`web/simulator/README.md`, pull request 8). Upload its zip at the top, tick "This file will be played in the browser", viewport 960 x 720;
SharedArrayBuffer support is not needed. Set the kind of project to HTML and Edit theme, Screenshots to Sidebar. Then paste the text with `demo`.

## Pictures

- **Cover:** `images/cover-630x500.png`, or `cover.png` (1260 x 1000) for sharp screens. Made by `cover.js`.
- **Screenshots:** `images/01-…` onwards, in that order. `shots.js` takes those of the app itself; take them again when the launcher changes.
  03 to 05 were taken by hand in 0.7.0: F9 while the game runs (Show FPS off), then Recordings in the launcher, with videos of both games.
- An HTML project hides the screenshots: Edit theme, Screenshots, Sidebar brings them back.

## For the next version

1. Upload the new files, and hide the old ones.
2. A line in `description.html` for what is new, and take "new in" away from older ones. Compare it with the live page first: pasting replaces it all.
3. The browser demo, if NetCart itself has changed.

## Colors (Edit theme)

BG `#0b1220`, BG 2 `#121c2e`, text `#e6ecf5`, link `#6fa8ff`: the app's own.
