/*
 * NetCart reference model: the cartridge-bus side (the FPGA in the real
 * device). See netcart_dev.h and the NetCart hardware specification rev 0.
 *
 * The network side (the ESP32-S3 in the real device) runs outside the core,
 * in JavaScript for the web build. It reaches this model only through the
 * nc_* functions at the end of this file, which stand in for the SPI link
 * and the interrupt line between the FPGA and the ESP32.
 */
#include "netcart_dev.h"

#include "osal/preproc.h"
#include "device/r4300/r4300_core.h"

#include <string.h>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#define NC_EXPORT EMSCRIPTEN_KEEPALIVE
#else
#define NC_EXPORT
#endif

/* registers (offsets in the window) */
enum {
    R_KEY = 0x00, R_ID = 0x04, R_VERSION = 0x08, R_CAPS = 0x0C, R_STATUS = 0x10,
    R_CONTROL = 0x14, R_SESSION = 0x18, R_RTT = 0x1C, R_CMD = 0x20, R_ARG0 = 0x24,
    R_ARG1 = 0x28, R_RESULT = 0x2C, R_ERROR = 0x30, R_GAME_ID = 0x34, R_GAME_VER = 0x38,
    R_TX_DEST = 0x40, R_TX_LEN = 0x44, R_TX_GO = 0x48, R_TX_FREE = 0x4C,
    R_RX_COUNT = 0x50, R_RX_SRC = 0x54, R_RX_LEN = 0x58, R_RX_POP = 0x5C,
    R_LOBBY_COUNT = 0x60, R_STATS = 0x64,
};
#define W_TX     0x1000
#define W_RX     0x1800
#define W_INFO   0x2000
#define W_PARAM  0x2800

#define NC_ID       UINT32_C(0x4e455443)   /* "NETC" */
#define NC_KEY1     UINT32_C(0x4e455443)   /* "NETC" */
#define NC_KEY2     UINT32_C(0x41525433)   /* "ART3" */
#define NC_VERSION  UINT32_C(0x00000001)   /* spec 0.0, model build 1 */

/* STATUS bits */
#define ST_READY        0x01
#define ST_LINK         0x02
#define ST_HOST         0x04
#define ST_RX_PENDING   0x08
#define ST_TX_FULL      0x10
#define ST_CMD_BUSY     0x20
#define ST_ERROR        0x40
#define ST_INFO_CHANGED 0x80

/* error codes used by the bus side itself */
#define E_BAD_LEN  0x0A
#define E_TX_FULL  0x0B

/* interrupt lines to the network side */
#define EV_TX     0x01      /* TX_GO queued a packet */
#define EV_CMD    0x02      /* CMD written */
#define EV_RXPOP  0x04      /* the game took a packet: an RX slot is free */
#define EV_LOCK   0x08      /* locked or unlocked */
#define EV_RESET  0x10      /* CONTROL bit0, power-on or reset */
#define EV_CTRL   0x20      /* CONTROL bit1: the game cleared ERROR */

static struct netcart_dev* g_nc = NULL;
static int s_enabled = 0;                  /* a NetCart is plugged in (the page decides) */
static uint32_t s_rx_backlog = 0;          /* packets queued on the network side */

void poweron_netcart_dev(struct netcart_dev* nc)
{
    void* r4300 = nc->r4300;
    memset(nc, 0, sizeof(*nc));
    nc->r4300 = r4300;
    nc->locked = 1;
    nc->session = 0;
    nc->events = EV_RESET | EV_LOCK;
    g_nc = nc;
    s_rx_backlog = 0;
}

struct netcart_dev* netcart_dev_instance(void) { return g_nc; }

static uint32_t be32(const uint8_t* b) { return ((uint32_t)b[0] << 24) | ((uint32_t)b[1] << 16) | ((uint32_t)b[2] << 8) | b[3]; }

static uint32_t rx_count(const struct netcart_dev* nc) { return nc->rx_head - nc->rx_tail; }

static uint32_t status(const struct netcart_dev* nc)
{
    uint32_t s = nc->esp_status & (ST_READY | ST_LINK | ST_HOST);
    if (rx_count(nc)) s |= ST_RX_PENDING;
    if (nc->tx_head - nc->tx_tail >= NC_SLOTS) s |= ST_TX_FULL;
    if (nc->cmd_busy) s |= ST_CMD_BUSY;
    if (nc->error_flag) s |= ST_ERROR;
    if (nc->info_changed) s |= ST_INFO_CHANGED;
    return s;
}

static uint32_t read_word(struct netcart_dev* nc, uint32_t off)
{
    off &= NC_MASK & ~UINT32_C(3);
    if (off >= W_TX && off < W_TX + 0x800) return be32(&nc->tx_window[off - W_TX]);
    if (off >= W_RX && off < W_RX + 0x800) {
        if (!rx_count(nc)) return 0;
        return be32(&nc->rx[nc->rx_tail % NC_SLOTS].data[0] + (off - W_RX < NC_MTU ? off - W_RX : 0));
    }
    if (off >= W_INFO && off < W_INFO + 0x800) return be32(&nc->info[off - W_INFO]);
    switch (off) {
    case R_ID:          return NC_ID;
    case R_VERSION:     return NC_VERSION;
    case R_CAPS:        return 4u | ((uint32_t)NC_MTU << 4) | ((uint32_t)NC_SLOTS << 16) | ((uint32_t)NC_SLOTS << 24);
    case R_STATUS:      return status(nc);
    case R_SESSION:     return nc->session;
    case R_RTT:         return nc->rtt;
    case R_RESULT:      return nc->result;
    case R_ERROR:       return nc->error;
    case R_TX_FREE:     return NC_SLOTS - (nc->tx_head - nc->tx_tail);
    case R_RX_COUNT:    return rx_count(nc) + s_rx_backlog;
    case R_RX_SRC:      return rx_count(nc) ? nc->rx[nc->rx_tail % NC_SLOTS].peer : 0;
    case R_RX_LEN:      return rx_count(nc) ? nc->rx[nc->rx_tail % NC_SLOTS].len : 0;
    case R_LOBBY_COUNT: return nc->lobby_count;
    case R_STATS:       return nc->stats;
    default:            return 0;
    }
}

static void bus_error(struct netcart_dev* nc, uint32_t code)
{
    nc->error = code;
    nc->error_flag = 1;
    nc->stats = (nc->stats & 0xffff0000u) | ((nc->stats + 1) & 0xffffu);
}

static void write_word(struct netcart_dev* nc, uint32_t off, uint32_t v)
{
    off &= NC_MASK & ~UINT32_C(3);
    if (off >= W_TX && off < W_TX + 0x800) {
        uint8_t* b = &nc->tx_window[off - W_TX];
        b[0] = v >> 24; b[1] = v >> 16; b[2] = v >> 8; b[3] = v;
        return;
    }
    if (off >= W_PARAM && off < W_PARAM + 0x100) {
        uint8_t* b = &nc->param[off - W_PARAM];
        b[0] = v >> 24; b[1] = v >> 16; b[2] = v >> 8; b[3] = v;
        return;
    }
    switch (off) {
    case R_CONTROL:
        if (v & 1) nc->events |= EV_RESET;
        if (v & 2) { nc->error_flag = 0; nc->events |= EV_CTRL; }
        if (v & 4) nc->info_changed = 0;
        break;
    case R_CMD:
        if (nc->cmd_busy) { nc->result = 0x01; break; }      /* BUSY */
        nc->cmd = v; nc->cmd_busy = 1; nc->result = 0;
        nc->events |= EV_CMD;
        break;
    case R_ARG0:     nc->arg0 = v; break;
    case R_ARG1:     nc->arg1 = v; break;
    case R_GAME_ID:  nc->game_id = v; break;
    case R_GAME_VER: nc->game_ver = v; break;
    case R_TX_DEST:  nc->tx_dest = v & 0xff; break;
    case R_TX_LEN:   nc->tx_len = v; break;
    case R_TX_GO:
        if (nc->tx_len < 1 || nc->tx_len > NC_MTU) { bus_error(nc, E_BAD_LEN); break; }
        if (nc->tx_head - nc->tx_tail >= NC_SLOTS) { bus_error(nc, E_TX_FULL); break; }
        {
            struct nc_slot* s = &nc->tx[nc->tx_head % NC_SLOTS];
            s->peer = nc->tx_dest; s->len = nc->tx_len;
            memcpy(s->data, nc->tx_window, nc->tx_len);
            nc->tx_head++;
            nc->events |= EV_TX;
        }
        break;
    case R_RX_POP:
        if (rx_count(nc)) { nc->rx_tail++; nc->events |= EV_RXPOP; }
        break;
    default: break;
    }
}

static int nc_active(const struct netcart_dev* nc) { return s_enabled && nc && !nc->locked; }

void read_netcart_dev(void* opaque, uint32_t address, uint32_t* value)
{
    struct netcart_dev* nc = (struct netcart_dev*)opaque;
    if (!nc_active(nc)) {                  /* locked or absent: the bus floats */
        *value = (address & 0xffff) | ((address & 0xffff) << 16);
        return;
    }
    *value = read_word(nc, address);
}

void write_netcart_dev(void* opaque, uint32_t address, uint32_t value, uint32_t mask)
{
    struct netcart_dev* nc = (struct netcart_dev*)opaque;
    if (!s_enabled || !nc) return;
    uint32_t off = address & NC_MASK & ~UINT32_C(3);
    uint32_t v = value & mask;
    if (off == R_KEY) {                    /* KEY always listens */
        if (v == UINT32_C(0xffffffff)) {
            if (!nc->locked) nc->events |= EV_LOCK;
            nc->locked = 1; nc->key_stage = 0;
        } else if (v == NC_KEY1) {
            nc->key_stage = 1;
        } else if (v == NC_KEY2 && nc->key_stage == 1) {
            if (nc->locked) nc->events |= EV_LOCK;
            nc->locked = 0; nc->key_stage = 0;
        } else {
            nc->key_stage = 0;
        }
        return;
    }
    if (nc->locked) return;
    write_word(nc, off, v);
}

/* PI DMA. "dma_read" moves RDRAM -> device (the game writing a packet or
 * PARAM); "dma_write" moves device -> RDRAM (the game reading RX or INFO). */
unsigned int netcart_dev_dma_read(void* opaque, const uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length)
{
    struct netcart_dev* nc = (struct netcart_dev*)opaque;
    if (!nc_active(nc)) return length / 8 + 32;
    uint32_t off = cart_addr & NC_MASK;
    for (uint32_t i = 0; i < length; i++) {
        uint32_t o = off + i;
        uint8_t b = dram[(dram_addr + i) ^ S8];
        if (o >= W_TX && o < W_TX + 0x800) nc->tx_window[o - W_TX] = b;
        else if (o >= W_PARAM && o < W_PARAM + 0x100) nc->param[o - W_PARAM] = b;
    }
    return length / 8 + 32;
}

unsigned int netcart_dev_dma_write(void* opaque, uint8_t* dram, uint32_t dram_addr, uint32_t cart_addr, uint32_t length)
{
    struct netcart_dev* nc = (struct netcart_dev*)opaque;
    uint32_t off = cart_addr & NC_MASK;
    for (uint32_t i = 0; i < length; i++) {
        uint32_t o = off + i, w;
        if (nc_active(nc)) w = read_word(nc, o & ~UINT32_C(3));
        else { uint32_t a = (cart_addr + i) & 0xffff; w = a | (a << 16); }
        dram[(dram_addr + i) ^ S8] = (uint8_t)(w >> (24 - 8 * (o & 3)));
    }
    if (nc && nc->r4300) {
        invalidate_r4300_cached_code((struct r4300_core*)nc->r4300, 0x80000000 + dram_addr, length);
        invalidate_r4300_cached_code((struct r4300_core*)nc->r4300, 0xa0000000 + dram_addr, length);
    }
    return length / 8 + 32;
}

/* ------------------------------------------------------------------------
 * The network side's view (the SPI link and interrupt line). Called from
 * JavaScript in the web build.
 */
enum {
    NC_F_LOCKED = 0, NC_F_CMD, NC_F_ARG0, NC_F_ARG1, NC_F_GAME_ID, NC_F_GAME_VER,
    NC_F_ESP_STATUS = 10, NC_F_SESSION, NC_F_RTT, NC_F_RESULT, NC_F_ERROR, NC_F_LOBBY_COUNT,
    NC_F_STATS, NC_F_INFO_CHANGED, NC_F_RX_BACKLOG,
};

NC_EXPORT void nc_enable(int on) { s_enabled = on ? 1 : 0; }

NC_EXPORT uint32_t nc_events(void)
{
    if (!g_nc) return 0;
    uint32_t e = g_nc->events;
    g_nc->events = 0;
    return e;
}

NC_EXPORT uint32_t nc_get(int field)
{
    struct netcart_dev* nc = g_nc;
    if (!nc) return 0;
    switch (field) {
    case NC_F_LOCKED:   return (uint32_t)(nc->locked || !s_enabled);
    case NC_F_CMD:      return nc->cmd;
    case NC_F_ARG0:     return nc->arg0;
    case NC_F_ARG1:     return nc->arg1;
    case NC_F_GAME_ID:  return nc->game_id;
    case NC_F_GAME_VER: return nc->game_ver;
    case NC_F_SESSION:  return nc->session;
    default:            return 0;
    }
}

NC_EXPORT void nc_set(int field, uint32_t v)
{
    struct netcart_dev* nc = g_nc;
    if (!nc) return;
    switch (field) {
    case NC_F_ESP_STATUS:   nc->esp_status = v; break;
    case NC_F_SESSION:      nc->session = v; break;
    case NC_F_RTT:          nc->rtt = v; break;
    case NC_F_RESULT:       nc->result = v; nc->cmd_busy = 0; break;
    case NC_F_ERROR:        nc->error = v; nc->error_flag = v ? 1 : 0; break;
    case NC_F_LOBBY_COUNT:  nc->lobby_count = v; break;
    case NC_F_STATS:        nc->stats = v; break;
    case NC_F_INFO_CHANGED: nc->info_changed = v ? 1 : 0; break;
    case NC_F_RX_BACKLOG:   s_rx_backlog = v; break;
    default: break;
    }
}

/* Take the oldest queued TX packet: returns (dest << 16) | len, or 0 if none. */
NC_EXPORT uint32_t nc_tx_take(uint8_t* out)
{
    struct netcart_dev* nc = g_nc;
    if (!nc || nc->tx_head == nc->tx_tail) return 0;
    struct nc_slot* s = &nc->tx[nc->tx_tail % NC_SLOTS];
    memcpy(out, s->data, s->len);
    uint32_t r = (s->peer << 16) | s->len;
    nc->tx_tail++;
    return r;
}

/* Put a received packet into a free RX slot: 1 if it fit, 0 if all full. */
NC_EXPORT int nc_rx_put(uint32_t src, const uint8_t* data, uint32_t len)
{
    struct netcart_dev* nc = g_nc;
    if (!nc || len < 1 || len > NC_MTU || rx_count(nc) >= NC_SLOTS) return 0;
    struct nc_slot* s = &nc->rx[nc->rx_head % NC_SLOTS];
    s->peer = src; s->len = len;
    memcpy(s->data, data, len);
    nc->rx_head++;
    return 1;
}

NC_EXPORT void nc_rx_clear(void) { if (g_nc) { g_nc->rx_tail = g_nc->rx_head; s_rx_backlog = 0; } }

NC_EXPORT void nc_info_write(uint32_t off, const uint8_t* data, uint32_t len)
{
    if (!g_nc || off >= 0x800) return;
    if (off + len > 0x800) len = 0x800 - off;
    memcpy(&g_nc->info[off], data, len);
}

NC_EXPORT void nc_param_read(uint8_t* out) { if (g_nc) memcpy(out, g_nc->param, 0x100); }
