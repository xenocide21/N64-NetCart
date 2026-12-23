# Core benchmark (temporary, not for main)

Runs NCO, DamN64 and optionally Zelda headless on four cores and prints the best fps of several interleaved rounds:

| Core | Where |
|---|---|
| st-old | `../dist` (shipped single-threaded core) |
| st-new | single-threaded, Orion 2026.12.22-5 source + NetCart patches, SIMD |
| mt-old | shipped threaded core (node build of `../dist-mt`) |
| mt-new | threaded, Orion 2026.12.22-5 source + NetCart patches (no ORION_ONE_WORKER) |

    node run-all.js <nco.z64> <dam.z64> [zelda.z64 or ""] [rounds]

With no Node.js, NetCart Desktop's Electron runs it: set `ELECTRON_RUN_AS_NODE=1` and run `"NetCart Desktop.exe" run-all.js ...`.
