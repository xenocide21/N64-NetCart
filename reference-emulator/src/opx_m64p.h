/*
 * The virtual OPX (desktop/native/opx_dev.c) on Mupen64Plus' cartridge bus.
 * Built with HAVE_OPX=1. SPDX-License-Identifier: MIT
 */
#ifndef M64P_DEVICE_CART_OPX_M64P_H
#define M64P_DEVICE_CART_OPX_M64P_H

#include <stdint.h>
#include "opx_dev.h"

struct r4300_core;

/* power on, reset and NMI */
void poweron_opx(struct r4300_core* r4300);

void read_opx(void* opaque, uint32_t address, uint32_t* value);
void write_opx(void* opaque, uint32_t address, uint32_t value, uint32_t mask);
unsigned int opx_dma_read(void* opaque, const uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length);
unsigned int opx_dma_write(void* opaque, uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length);

#endif
