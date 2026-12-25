/*
 * NetCart driver: the register interface of the NetCart hardware
 * specification rev 0 (section C), at PI address 0x1FE00000.
 *
 * Registers are read and written as 32-bit words with io_read / io_write.
 * Packets and lobby information move by PI DMA through the buffer windows.
 */
#include <libdragon.h>
#include <string.h>
#include "netcart.h"

#define NC_BASE      0x1FE00000u
#define R_KEY        0x00
#define R_ID         0x04
#define R_VERSION    0x08
#define R_CAPS       0x0C
#define R_STATUS     0x10
#define R_CONTROL    0x14
#define R_SESSION    0x18
#define R_RTT        0x1C
#define R_CMD        0x20
#define R_ARG0       0x24
#define R_ARG1       0x28
#define R_RESULT     0x2C
#define R_ERROR      0x30
#define R_GAME_ID    0x34
#define R_GAME_VER   0x38
#define R_TX_DEST    0x40
#define R_TX_LEN     0x44
#define R_TX_GO      0x48
#define R_TX_FREE    0x4C
#define R_RX_COUNT   0x50
#define R_RX_SRC     0x54
#define R_RX_LEN     0x58
#define R_RX_POP     0x5C
#define R_LOBBY_CNT  0x60
#define W_TX         0x1000
#define W_RX         0x1800
#define W_INFO       0x2000
#define W_PARAM      0x2800

#define INFO_LOBBIES 0x000     /* 16 records of 32 bytes */
#define INFO_ROSTER  0x400     /* 4 records of 32 bytes  */

#define NC_ID        0x4E455443u    /* "NETC" */
#define NC_KEY2      0x41525433u    /* "ART3" */

#define ST_READY     0x01
#define ST_LINK      0x02
#define ST_HOST      0x04
#define ST_RX        0x08
#define ST_ERROR     0x40

static int present = -1;              /* -1 = not checked yet */
static uint32_t game_id, game_ver;
static uint8_t txbuf[NET_MTU + 8] __attribute__((aligned(16)));
static uint8_t rxbuf[NET_MTU + 8] __attribute__((aligned(16)));
static uint8_t infobuf[32 * NET_MAX_LOBBIES] __attribute__((aligned(16)));

static inline uint32_t rd(uint32_t r) { return io_read(NC_BASE + r); }
/* Leaves the bus idle. With libdragon's kernel running (kernel_init), a DMA started while a register write is still
 * on its way makes dma_wait sleep until an interrupt that only a DMA raises, and the game hangs. */
static inline void wr(uint32_t r, uint32_t v)
{
    io_write(NC_BASE + r, v);
    while (*(volatile uint32_t *)0xA4600010 & 3) { }    /* PI_STATUS: DMA or IO busy */
}

bool net_present(void)
{
    if (present < 0) {
        /* Unlock, then look for the ID. With nothing there the bus floats and
         * reads back the address, so ID cannot match by accident. */
        wr(R_KEY, 0);
        wr(R_KEY, NC_ID);
        wr(R_KEY, NC_KEY2);
        present = rd(R_ID) == NC_ID && (rd(R_VERSION) >> 24) == 0;
        if (present && game_id) { wr(R_GAME_ID, game_id); wr(R_GAME_VER, game_ver); }
    }
    return present == 1;
}

void net_set_game(uint32_t id, uint32_t ver)
{
    game_id = id; game_ver = ver;
    if (present == 1) { wr(R_GAME_ID, id); wr(R_GAME_VER, ver); }
}

void net_shutdown(void) { if (present == 1) wr(R_KEY, 0xFFFFFFFFu); present = -1; }

static uint32_t session(void) { return net_present() ? rd(R_SESSION) : 0; }
static uint32_t status(void)  { return net_present() ? rd(R_STATUS) : 0; }

int  net_state(void)    { return net_present() ? (int)(session() & 0xF) : NS_IDLE; }
bool net_is_host(void)  { return (status() & ST_HOST) != 0; }
bool net_linked(void)   { int s = net_state(); return s == NS_HOSTING || s == NS_LOBBY || s == NS_GAME; }

int net_node(void)
{
    if (!net_linked()) return -1;
    return (int)((session() >> 4) & 0xF) & 3;
}

int net_host(void)
{
    if (!net_linked()) return -1;
    return (int)((session() >> 8) & 0xF) & 3;
}

unsigned net_peers(void)      { return net_linked() ? (session() >> 12) & 0xF : 0; }
unsigned net_ready_mask(void) { return net_linked() ? (session() >> 16) & 0xF : 0; }
unsigned net_rtt_ms(void)     { return net_present() ? (rd(R_RTT) + 500) / 1000 : 0; }

int net_error(void)
{
    if (!net_present()) return 0;
    return (status() & ST_ERROR) ? (int)rd(R_ERROR) : 0;
}

void net_clear_error(void) { if (net_present()) wr(R_CONTROL, 2); }

bool net_command(int cmd, uint32_t a0, uint32_t a1)
{
    if (!net_present()) return false;
    wr(R_ARG0, a0);
    wr(R_ARG1, a1);
    wr(R_CMD, (uint32_t)cmd);
    return true;
}

int net_command_result(void) { return net_present() ? (int)rd(R_RESULT) : NE_RADIO_FAULT; }

const char *net_error_text(int code)
{
    switch (code) {
    case NET_OK:              return "OK";
    case NE_BUSY:             return "NETCART BUSY";
    case NE_BAD_STATE:        return "NOT ALLOWED NOW";
    case NE_NOT_HOST:         return "ONLY THE HOST CAN DO THAT";
    case NE_LOBBY_FULL:       return "THAT GAME IS FULL";
    case NE_VERSION_MISMATCH: return "GAME VERSIONS DIFFER";
    case NE_NOT_FOUND:        return "GAME NOT FOUND";
    case NE_TIMEOUT:          return "NO ANSWER";
    case NE_LINK_LOST:        return "CONNECTION LOST";
    case NE_RADIO_FAULT:      return "NETCART FAULT";
    default:                  return "NETCART ERROR";
    }
}

/* Lobby and roster records: big-endian, 32 bytes each (spec, INFO window). */
static void copy_name(char *dst, const uint8_t *src)
{
    for (int i = 0; i < 16; i++) {
        char c = (char)src[i];
        dst[i] = (c >= 32 && c < 127) ? c : 0;
        if (!src[i]) break;
    }
    dst[16] = 0;
}

int net_lobby_count(void)
{
    if (!net_present()) return 0;
    int n = (int)rd(R_LOBBY_CNT);
    return n > NET_MAX_LOBBIES ? NET_MAX_LOBBIES : n;
}

bool net_lobby(int i, net_lobby_t *out)
{
    if (i < 0 || i >= net_lobby_count()) return false;
    uint8_t *b = infobuf;
    data_cache_hit_writeback_invalidate(b, 32);
    dma_read(b, NC_BASE + W_INFO + INFO_LOBBIES + i * 32, 32);
    out->lobby_id    = ((uint32_t)b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
    out->game_id     = ((uint32_t)b[4] << 24) | (b[5] << 16) | (b[6] << 8) | b[7];
    out->game_ver    = (uint16_t)((b[8] << 8) | b[9]);
    out->players     = b[10];
    out->max_players = b[11];
    out->rssi        = (int8_t)b[12];
    out->in_game     = b[13] & 1;
    copy_name(out->name, &b[16]);
    return true;
}

bool net_player(int seat, net_player_t *out)
{
    if (seat < 0 || seat >= NET_MAX_NODES || !net_linked()) return false;
    uint8_t *b = infobuf;
    data_cache_hit_writeback_invalidate(b, 32);
    dma_read(b, NC_BASE + W_INFO + INFO_ROSTER + seat * 32, 32);
    out->present = b[0] != 0;
    out->ready   = b[1] != 0;
    copy_name(out->name, &b[4]);
    return out->present;
}

bool net_send(int dest, const void *data, int len)
{
    if (len <= 0 || len > NET_MTU || net_state() != NS_GAME) return false;
    if (rd(R_TX_FREE) == 0) return false;             /* full: drop, like UDP */
    memcpy(txbuf, data, len);
    int n = (len + 1) & ~1;                           /* DMA moves whole 16-bit words */
    if (n > len) txbuf[len] = 0;
    data_cache_hit_writeback(txbuf, n);
    dma_write(txbuf, NC_BASE + W_TX, n);
    wr(R_TX_DEST, (uint32_t)dest & 0xFF);
    wr(R_TX_LEN, (uint32_t)len);
    wr(R_TX_GO, 1);
    return true;
}

int net_recv(void *buf, int cap, int *src)
{
    if (!net_present() || !(rd(R_STATUS) & ST_RX)) return 0;
    int len = (int)rd(R_RX_LEN);
    int from = (int)rd(R_RX_SRC);
    if (len > NET_MTU) len = NET_MTU;
    if (len > 0) {
        int n = (len + 1) & ~1;
        data_cache_hit_writeback_invalidate(rxbuf, n);
        dma_read(rxbuf, NC_BASE + W_RX, n);
    }
    wr(R_RX_POP, 1);
    if (src) *src = from;
    int c = len < cap ? len : cap;
    memcpy(buf, rxbuf, c);
    return c;
}
