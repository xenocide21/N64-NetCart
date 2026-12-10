/*
 * NetCart reference model: the cartridge-bus side (the FPGA in the real
 * device). Register map: NetCart hardware specification rev 0, section C.
 * The network side (the ESP32-S3 in the real device) is modelled outside the
 * core and talks to this file through the nc_* functions, the way the real
 * ESP32 talks to the FPGA over SPI.
 *
 * Reference emulator only. Built with HAVE_NETCART_REF=1.
 */
#ifndef M64P_DEVICE_CART_NETCART_DEV_H
#define M64P_DEVICE_CART_NETCART_DEV_H

#include <stdint.h>

#define NC_BASE        UINT32_C(0x1fe00000)
#define NC_MASK        UINT32_C(0x0000ffff)
#define NC_SLOTS       4
#define NC_MTU         1400

struct nc_slot { uint32_t peer, len; uint8_t data[NC_MTU]; };

struct netcart_dev
{
    void* r4300;                /* for cached-code invalidation after DMA */
    int locked, key_stage;
    /* registers */
    uint32_t esp_status;        /* READY, LINK, HOST bits, set by the network side */
    uint32_t error_flag;        /* STATUS.ERROR */
    uint32_t info_changed;
    uint32_t session, rtt, result, error, game_id, game_ver;
    uint32_t cmd, arg0, arg1, cmd_busy;
    uint32_t tx_dest, tx_len, lobby_count, stats;
    /* packet RAM */
    uint8_t tx_window[0x800];
    struct nc_slot tx[NC_SLOTS]; uint32_t tx_head, tx_tail;
    struct nc_slot rx[NC_SLOTS]; uint32_t rx_head, rx_tail;
    uint8_t info[0x800];
    uint8_t param[0x100];
    uint32_t events;            /* interrupt lines to the network side */
};

void poweron_netcart_dev(struct netcart_dev* nc);
struct netcart_dev* netcart_dev_instance(void);

void read_netcart_dev(void* opaque, uint32_t address, uint32_t* value);
void write_netcart_dev(void* opaque, uint32_t address, uint32_t value, uint32_t mask);

unsigned int netcart_dev_dma_read(void* opaque, const uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length);
unsigned int netcart_dev_dma_write(void* opaque, uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length);

#endif
