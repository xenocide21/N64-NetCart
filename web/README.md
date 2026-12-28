# NetCart in the browser

Packs one game and the emulator into a folder that plays on a web page, made for itch.io. No online play (a page cannot send UDP) and no ares.

```sh
sh web/source.sh /tmp/emulator-source.tar.gz          # the emulator's source code, which has to come along (GPL)
node web/build.js street-racer-64 street_racing_64.z64 0.25.0 /tmp/emulator-source.tar.gz /tmp/StreetRacer64-0.25.0-browser
node web/test.js /tmp/StreetRacer64-0.25.0-browser    # needs Playwright with Chromium
```

The result is the folder and a zip of it to upload. A game is a file in `games/`: title, name of the save, cover and keys.

## Speed

Two cores come along, and the page picks one:

- **threaded**, where the page is cross-origin isolated (it needs SharedArrayBuffer)
- **single-threaded** everywhere else

0.25.0's benchmark ROM in headless Chromium on a cloud server with 4 cores at 2.1 GHz, share of full speed, on the page as built here: threaded 85%,
single-threaded 58%. Below full speed the game runs in slow motion and the sound with it; the page tells the player after a while.

## On itch.io

- Kind of project: HTML. Upload the zip and tick "This file will be played in the browser". Other files can stay as downloads.
- Viewport 960 x 720. The page has its own Play and Fullscreen buttons.
- **SharedArrayBuffer support** (Embed options). On: the fast core right in the page; the YouTube trailer becomes a picture that opens YouTube.
  Off: the start screen offers "Play in its own tab", where `coi-sw.js` turns on the same thing, and "Play right here (slower)".
- A project that already has zips: itch may try to run an old one ("There was a problem loading your project"). Check after saving that the tick is
  on the browser zip, save again if not, and move that zip to the top.
- An HTML project hides the trailer and the screenshots. Edit theme, Screenshots: Sidebar brings them back.
- itch's limits: 1,000 files, 500 MB unpacked, 200 MB for a file.
- Keep the project free of charge: angrylion's RDP Plus, which draws the picture, comes from MAME code that may not be sold or used commercially.

## Saves

They are in the browser (IndexedDB), written within a second of the game saving. "Your save" downloads and loads them as `.srm`, the same format as
NetCart Desktop's. The game in the page and in its own tab have separate saves. Where a browser keeps nothing, the page says so.

## Not tried yet

Firefox, Safari, phones (there are no touch controls), and a real gamepad.
