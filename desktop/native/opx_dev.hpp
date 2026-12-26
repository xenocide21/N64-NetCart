// The virtual OPX (opx_dev.c) on ares' cartridge bus. While it is locked it
// claims its window but answers nothing, so the game reads an empty bus.
#include "opx_dev.h"
struct OpxDevice : ares::Nintendo64::PIDevice {
  opx_dev_t d = {};
  u64 cycles = 0; u32 seen = 0;

  // console time from the CPU's own counter, which runs at 93.75 MHz here
  auto time() -> void {
    u32 now = u32(ares::Nintendo64::cpu.effectiveCount());
    cycles += now - seen; seen = now;
    opx_dev_time(&d, u32(cycles * 4 / 375));
  }
  auto power() -> void { seen = u32(ares::Nintendo64::cpu.effectiveCount()); opx_dev_reset(&d); }

  auto piAddress(u32 address, ares::Nintendo64::PIDeviceTiming) -> bool override {
    if(!d.plugged || address - OPX_BASE >= OPX_WINDOW_SIZE) return false;
    time();
    return opx_dev_address(&d, address);
  }
  auto piReadHalf(ares::Nintendo64::PIDeviceTiming) -> maybe<u16> override {
    u16 data;
    if(opx_dev_read(&d, &data)) return data;
    return nothing;
  }
  auto piWriteHalf(u16 data, ares::Nintendo64::PIDeviceTiming) -> void override { opx_dev_write(&d, data); }
};
