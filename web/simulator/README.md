# NetCart simulator

A web page that shows what NetCart does: one to four N64 emulators side by side, each with a NetCart plugged in. They find
each other, meet in a lobby and share a small 3D scene. By itself each console is played by the page, through its
controller; a key, a gamepad or a drag on the picture takes over the chosen one.

| Part | Real or simulated |
|---|---|
| Emulator | Real: the single-threaded Mupen64Plus core from `reference-emulator/dist`, one copy and one thread per console |
| ROM | Real: `rom/`, a libdragon game with the driver from `driver/` |
| NetCart | The reference model that NetCart Desktop uses: registers in the core, lobby and protocol in `emu/netcart-esp32.js` |
| Network | Simulated: `emu/air.js` in the page. A web page can't open UDP. The sliders set its delay and loss |

ares is not in it: its N64 graphics need Vulkan, which a web page does not have.

```sh
make -C web/simulator/rom                                       # needs libdragon, branch preview, in N64_INST
sh web/source.sh /tmp/emulator-source.tar.gz                    # the emulator's source code, which has to come along (GPL)
node web/simulator/build.js /tmp/netcart-simulator /tmp/emulator-source.tar.gz
node web/simulator/test.js /tmp/netcart-simulator /tmp/shots    # needs Playwright with Chromium
```

On itch.io: upload the zip, tick "This file will be played in the browser", viewport 960 x 720. It does not need
SharedArrayBuffer support. Keep it free of charge, for the same reason as the rest of `web/`.

Speed: about 9 ms of the 16.7 ms a field may take, for each of four consoles at once, in headless Chromium on a cloud
server with 4 cores at 2.1 GHz. A device with fewer than four processor threads starts with two consoles.

Not tried yet: Firefox, Safari, phones, a real gamepad.
