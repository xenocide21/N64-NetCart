/*
 * Orion NetCart driver (register map: SPEC.md in github.com/xenocide21/N64-NetCart).
 * All accesses are 32-bit words through the PI, in the N64's big-endian order.
 */
#include <libdragon.h>
#include <string.h>
#include "netcart.h"

#define ONET_BASE      0x13FE0000
#define R_ID           0x0000
#define R_STATUS       0x0008
#define R_NODE         0x000C
#define R_PEERS        0x0010
#define R_HOST         0x0014
#define R_RTT          0x0018
#define R_PEER_ADDR    0x0020
#define R_COMMAND      0x0030
#define R_TX_DEST      0x0034
#define R_TX_LEN       0x0038
#define R_RX_LEN       0x003C
#define R_RX_SRC       0x0040
#define TX_WINDOW      0x1000
#define RX_WINDOW      0x2000

#define ONET_ID        0x4F4E4554u   /* "ONET" */
#define R_VERSION      0x0004
#define ST_LINK        0x01
#define CMD_SEND       1
#define CMD_RX_NEXT    2

static inline uint32_t rd(uint32_t off) { return io_read(ONET_BASE + off); }
static inline void wr(uint32_t off, uint32_t v) { io_write(ONET_BASE + off, v); }

static int present = -1;

/* The adapter starts locked: until a game writes the key to the ID register,
 * the window belongs to the cartridge. Unlock, then check the ID. Without an
 * adapter the write goes to the cartridge (ROM ignores it) and the read
 * returns ROM data, so it can't match. */
bool net_present(void)
{
    if (present < 0) {
        wr(R_ID, ONET_ID);
        present = rd(R_ID) == ONET_ID && rd(R_VERSION) >= 2;
    }
    return present == 1;
}

bool net_linked(void) { return net_present() && (rd(R_STATUS) & ST_LINK); }

int net_node(void)
{
    if (!net_present()) return -1;
    uint32_t n = rd(R_NODE);
    return n < NET_MAX_NODES ? (int)n : -1;
}

int net_host(void)
{
    if (!net_present()) return -1;
    uint32_t n = rd(R_HOST);
    return n < NET_MAX_NODES ? (int)n : -1;
}

unsigned net_peers(void) { return net_present() ? rd(R_PEERS) & 0xF : 0; }
unsigned net_rtt_ms(void) { return net_present() ? rd(R_RTT) : 0; }
uint32_t net_addr(int node) { return (net_present() && node >= 0 && node < NET_MAX_NODES) ? rd(R_PEER_ADDR + node * 4) : 0; }

bool net_send(int dest, const void *data, int len)
{
    if (!net_linked() || len <= 0 || len > NET_MTU) return false;
    const uint8_t *b = data;
    for (int i = 0; i < len; i += 4) {
        uint32_t w = 0;
        for (int k = 0; k < 4; k++) w = (w << 8) | (i + k < len ? b[i + k] : 0);
        wr(TX_WINDOW + i, w);
    }
    wr(R_TX_DEST, (uint32_t)dest & 0xFF);
    wr(R_TX_LEN, (uint32_t)len);
    wr(R_COMMAND, CMD_SEND);
    return true;
}

int net_recv(void *buf, int cap, int *src)
{
    if (!net_present()) return 0;
    int len = (int)rd(R_RX_LEN);
    if (len <= 0) return 0;
    if (src) *src = (int)rd(R_RX_SRC);
    uint8_t *b = buf;
    int n = len < cap ? len : cap;
    for (int i = 0; i < n; i += 4) {
        uint32_t w = rd(RX_WINDOW + i);
        for (int k = 0; k < 4 && i + k < n; k++) b[i + k] = (uint8_t)(w >> (24 - 8 * k));
    }
    wr(R_COMMAND, CMD_RX_NEXT);
    return n;
}
