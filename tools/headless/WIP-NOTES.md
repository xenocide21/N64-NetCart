# RetroArch / libretro NetCart core — work in progress (paused)

Base: mupen64plus-libretro-nx commit 8623e49. Apply `reference-emulator/libretro-core-wip.patch`
(adds NetCart device + libretro options, plus libdragon accuracy fixes: XKPHYS addressing,
LLD/SCD, MI repeat mode, RSP resume/pending IRQ, DP IRQ only on SYNC_FULL, 24-bit DPC_START/END,
Cause ExcCode/IP handling, CHECK_INT re-check).

Build (Linux): make -j HAVE_NETCART_REF=1 HAVE_PARALLEL_RDP=1 HAVE_PARALLEL_RSP=1 HAVE_THR_AL=1 LLE=1
(no header deps in the Makefile: delete .o files after header/struct changes)

Status:
- Works: NCO boots, menus, NetCart UDP host/scan/join/lobby with 4 headless instances.
- Broken: battle 3D view (sea/ship) garbled with CXD4 RSP + Angrylion; HUD is fine.
  paraLLEl RSP crashes at battle start (rspq_next_buffer timeout).
- libdragon testrom_emu: rspq deferred_call crash also happens in the Orion reference, so not the cause.
  Next: run only test_rdpq*/test_gl* tests (filter in testrom.c main loop) to find the GL/RSP divergence.
- TODO: remove RSPDBG debug logging in rsp_core.c; auto-select cxd4+angrylion for libdragon ROMs;
  Windows cross-compile (platform=win64, mingw-w64 posix toolchain).
Headless harness: tools/headless/libretro-headless.c (env NC_RSP, NC_RDP, NC_CPUCORE, NC_OPTS).
