/*
 * Orion NetCart driver, spec 3: the RDRAM mailbox.
 *
 * The game keeps a small mailbox in its own RAM. The web page that runs the
 * emulator finds it (it reads the console's RAM through the frontend's
 * or_ram() export) and moves packets between it and the relay. Nothing in
 * the emulator core is involved, so any stock core works.
 *
 * Layout (SPEC.md): a 128-byte header of 32-bit words, then a TX ring
 * (game -> network) and an RX ring (network -> game). Each ring slot is
 * {u32 peer, u32 len, u8 data[1400]}. All access goes through uncached
 * addresses so the page (or real hardware) always sees what the CPU wrote.
 *
 * No page = net_present() stays false and the game plays offline.
 */
#include <libdragon.h>
#include <string.h>
#include "netcart.h"

#define MBX_MAGIC0     0x4F4E4554u   /* "ONET" */
#define MBX_MAGIC1     0x4D425833u   /* "MBX3" */
#define MBX_PAGE       0x50414745u   /* "PAGE": written by the page once it has found us */
#define TX_SLOTS       16
#define RX_SLOTS       32
#define SLOT_SIZE      1408          /* 8 + NET_MTU */
#define ST_LINK        0x01

enum {
    W_MAGIC0, W_MAGIC1, W_SELF, W_LAYOUT,    /* written by the game  */
    W_PAGE, W_STATUS, W_NODE, W_HOST,        /* written by the page  */
    W_PEERS, W_RTT, W_ADDR0, W_ADDR1, W_ADDR2, W_ADDR3,
    W_TX_HEAD,                               /* game  */
    W_TX_TAIL,                               /* page  */
    W_RX_HEAD,                               /* page  */
    W_RX_TAIL,                               /* game  */
    W_COUNT
};
#define HEADER_SIZE    128

typedef struct {
    uint32_t hdr[HEADER_SIZE / 4];
    uint8_t  tx[TX_SLOTS][SLOT_SIZE];
    uint8_t  rx[RX_SLOTS][SLOT_SIZE];
} mailbox_t;

static mailbox_t mbx_mem __attribute__((aligned(16)));
static volatile uint32_t *hdr;               /* uncached view of mbx_mem.hdr */
static volatile uint8_t  *txb, *rxb;

static void mbx_init(void)
{
    if (hdr) return;
    data_cache_hit_writeback_invalidate(&mbx_mem, sizeof(mbx_mem));
    mailbox_t *u = UncachedAddr(&mbx_mem);
    hdr = u->hdr;
    txb = &u->tx[0][0];
    rxb = &u->rx[0][0];
    for (int i = 0; i < HEADER_SIZE / 4; i++) hdr[i] = 0;
    hdr[W_SELF]   = PhysicalAddr(&mbx_mem);
    hdr[W_LAYOUT] = (TX_SLOTS << 24) | (RX_SLOTS << 16) | SLOT_SIZE;
    hdr[W_MAGIC1] = MBX_MAGIC1;
    hdr[W_MAGIC0] = MBX_MAGIC0;              /* last: the page looks for this */
}

bool net_present(void) { mbx_init(); return hdr[W_PAGE] == MBX_PAGE; }
bool net_linked(void)  { return net_present() && (hdr[W_STATUS] & ST_LINK); }

int net_node(void)
{
    if (!net_present()) return -1;
    uint32_t n = hdr[W_NODE];
    return n < NET_MAX_NODES ? (int)n : -1;
}

int net_host(void)
{
    if (!net_present()) return -1;
    uint32_t n = hdr[W_HOST];
    return n < NET_MAX_NODES ? (int)n : -1;
}

unsigned net_peers(void)  { return net_present() ? hdr[W_PEERS] & 0xF : 0; }
unsigned net_rtt_ms(void) { return net_present() ? hdr[W_RTT] : 0; }
uint32_t net_addr(int node) { return (net_present() && node >= 0 && node < NET_MAX_NODES) ? hdr[W_ADDR0 + node] : 0; }

bool net_send(int dest, const void *data, int len)
{
    if (!net_linked() || len <= 0 || len > NET_MTU) return false;
    uint32_t head = hdr[W_TX_HEAD], tail = hdr[W_TX_TAIL];
    if (head - tail >= TX_SLOTS) return false;              /* ring full: drop, like UDP */
    volatile uint8_t *s = txb + (head % TX_SLOTS) * SLOT_SIZE;
    volatile uint32_t *w = (volatile uint32_t *)s;
    const uint8_t *b = data;
    for (int i = 0; i < len; i++) s[8 + i] = b[i];
    w[0] = (uint32_t)dest & 0xFF;
    w[1] = (uint32_t)len;
    hdr[W_TX_HEAD] = head + 1;                              /* publish */
    return true;
}

int net_recv(void *buf, int cap, int *src)
{
    if (!net_present()) return 0;
    uint32_t head = hdr[W_RX_HEAD], tail = hdr[W_RX_TAIL];
    if (head == tail) return 0;
    volatile uint8_t *s = rxb + (tail % RX_SLOTS) * SLOT_SIZE;
    volatile uint32_t *w = (volatile uint32_t *)s;
    int len = (int)w[1];
    if (len > NET_MTU) len = NET_MTU;
    if (src) *src = (int)(w[0] & 0xFF);
    int n = len < cap ? len : cap;
    uint8_t *b = buf;
    for (int i = 0; i < n; i++) b[i] = s[8 + i];
    hdr[W_RX_TAIL] = tail + 1;
    return n;
}
