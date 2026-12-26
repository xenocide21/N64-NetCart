/* See opx_m64p.h. SPDX-License-Identifier: MIT */
#include "opx_m64p.h"

#include "device/r4300/r4300_core.h"

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#define OPX_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define OPX_EXPORT __attribute__((visibility("default")))
#endif

static opx_dev_t g_opx;
static struct r4300_core* g_r4300;
static uint64_t g_count;                /* the console's 46.875 MHz counter, without its wraps */
static uint32_t g_seen;

static uint32_t count_now(void) { return r4300_cp0_regs(&g_r4300->cp0)[CP0_COUNT_REG]; }

static void set_time(void)
{
    uint32_t now = count_now();
    g_count += now - g_seen; g_seen = now;
    opx_dev_time(&g_opx, (uint32_t)(g_count * 8 / 375));
}

void poweron_opx(struct r4300_core* r4300)
{
    g_r4300 = r4300;
    g_seen = count_now();
    opx_dev_reset(&g_opx);
}

static void bus_address(uint32_t address)
{
    if (g_opx.plugged) { cp0_update_count(g_r4300); set_time(); }
    opx_dev_address(&g_opx, address);
}

/* an empty bus gives the low half of the address, as in read_open_bus() */
static uint16_t bus_read(uint32_t address)
{
    uint16_t v;
    return opx_dev_read(&g_opx, &v) ? v : (uint16_t)address;
}

void read_opx(void* opaque, uint32_t address, uint32_t* value)
{
    address &= ~UINT32_C(3);
    bus_address(address);
    uint32_t high = bus_read(address);
    *value = high << 16 | bus_read(address);
}

void write_opx(void* opaque, uint32_t address, uint32_t value, uint32_t mask)
{
    value &= mask;
    bus_address(address & ~UINT32_C(3));
    opx_dev_write(&g_opx, (uint16_t)(value >> 16));
    opx_dev_write(&g_opx, (uint16_t)value);
}

unsigned int opx_dma_read(void* opaque, const uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length)
{
    bus_address(cart_addr);
    for (uint32_t i = 0; i + 1 < length; i += 2)
        opx_dev_write(&g_opx, (uint16_t)(dram[(dram_addr + i) ^ S8] << 8 | dram[(dram_addr + i + 1) ^ S8]));
    return length / 8 + 32;
}

unsigned int opx_dma_write(void* opaque, uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length)
{
    bus_address(cart_addr);
    for (uint32_t i = 0; i < length; i += 2) {
        uint16_t v = bus_read(cart_addr);
        dram[(dram_addr + i) ^ S8] = (uint8_t)(v >> 8);
        if (i + 1 < length) dram[(dram_addr + i + 1) ^ S8] = (uint8_t)v;
    }
    invalidate_r4300_cached_code(g_r4300, 0x80000000 + dram_addr, length);
    invalidate_r4300_cached_code(g_r4300, 0xa0000000 + dram_addr, length);
    return length / 8 + 32;
}

/* ---- the host's side, the same calls as in the ares core ---- */

OPX_EXPORT void opx_plug(int on) { opx_dev_plug(&g_opx, on); }
OPX_EXPORT void opx_connect(int slot, const opx_info_t* info) { opx_dev_connect(&g_opx, slot, info); }
OPX_EXPORT void opx_disconnect(int slot) { opx_dev_disconnect(&g_opx, slot); }
OPX_EXPORT void opx_report(int slot, const opx_record_t* record) { opx_dev_report(&g_opx, slot, record); }
/* called before every field, so it also moves OPX's clock on and stops feedback that has run out */
OPX_EXPORT void opx_publish(void) { if (g_r4300) set_time(); opx_dev_publish(&g_opx); }
OPX_EXPORT int opx_feedback(int slot, opx_feedback_t* out) { return opx_dev_feedback(&g_opx, slot, out); }
