/*
 * Orion NetCart device. Written for Orion (orion.frjoga.com).
 * Register map and behaviour: see SPEC.md in github.com/xenocide21/N64-NetCart.
 *
 * All registers are 32-bit words. Buffers are byte arrays read and written
 * as big-endian words, the N64's own byte order.
 */
#include "orion_net.h"
#include "cart_rom.h"

#include <string.h>

#define ONET_MASK        UINT32_C(0x0000ffff)

/* registers */
#define R_ID             0x0000        /* 'ONET'                             */
#define R_VERSION        0x0004
#define R_STATUS         0x0008
#define R_NODE           0x000c
#define R_PEERS          0x0010
#define R_HOST           0x0014
#define R_RTT            0x0018
#define R_MY_ADDR        0x001c
#define R_PEER_ADDR      0x0020        /* 4 words, one per node              */
#define R_COMMAND        0x0030
#define R_TX_DEST        0x0034
#define R_TX_LEN         0x0038
#define R_RX_LEN         0x003c
#define R_RX_SRC         0x0040
#define R_RX_PENDING     0x0044
#define R_TX_PACKETS     0x0048
#define R_RX_PACKETS     0x004c
#define R_RX_DROPPED     0x0050
#define R_MTU            0x0054
#define TX_WINDOW        0x1000        /* 0x1000-0x15ff                      */
#define RX_WINDOW        0x2000        /* 0x2000-0x257f                      */

#define ONET_ID          UINT32_C(0x4f4e4554)    /* "ONET" */
#define ONET_VERSION     2       /* 2: locked until unlocked by key */

#define ST_LINK          0x01
#define ST_RX_READY      0x02
#define ST_TX_READY      0x04
#define ST_HOST          0x08

#define CMD_SEND         1
#define CMD_RX_NEXT      2
#define CMD_RX_FLUSH     3

#define BROADCAST        0xff

/* The page talks to the one adapter in the console. */
static struct orion_net* g_net = NULL;

/* Off until the page turns it on (or_net_enable), which it does only for a
 * NetCart game. While off, the adapter can't be unlocked: the window is just
 * the cartridge ROM, so the core behaves exactly like a stock core. */
static int s_enabled = 0;
void orion_net_enable(int on) { s_enabled = on ? 1 : 0; if (!s_enabled && g_net) g_net->unlocked = 0; }

void poweron_orion_net(struct orion_net* net)
{
    /* keep the session (the page set it); clear traffic */
    uint32_t link = net->link, node = net->node, peers = net->peers, host = net->host, rtt = net->rtt_ms;
    uint32_t addr[ONET_MAX_NODES];
    int first = (g_net != net);
    void* rom = net->rom;
    memcpy(addr, net->addr, sizeof(addr));
    memset(net, 0, sizeof(*net));
    net->rom = rom;
    if (first) {
        net->node = 0xff;
        net->host = 0xff;
    } else {
        net->link = link; net->node = node; net->peers = peers; net->host = host; net->rtt_ms = rtt;
        memcpy(net->addr, addr, sizeof(addr));
    }
    net->unlocked = 0;                 /* every reset locks the adapter */
    g_net = net;
}

static uint32_t buf_word(const uint8_t* b, uint32_t size, uint32_t off)
{
    uint32_t v = 0;
    for (int i = 0; i < 4; i++)
        v = (v << 8) | (off + i < size ? b[off + i] : 0);
    return v;
}

static void buf_store(uint8_t* b, uint32_t size, uint32_t off, uint32_t value, uint32_t mask)
{
    for (int i = 0; i < 4; i++) {
        uint32_t sh = 24 - 8 * i;
        if (((mask >> sh) & 0xff) && off + i < size)
            b[off + i] = (uint8_t)(value >> sh);
    }
}

static uint32_t status(const struct orion_net* net)
{
    uint32_t s = 0;
    if (net->link) s |= ST_LINK | ST_TX_READY;
    if (net->rx_count) s |= ST_RX_READY;
    if (net->link && net->node == net->host && net->node != 0xff) s |= ST_HOST;
    return s;
}

void read_orion_net(void* opaque, uint32_t address, uint32_t* value)
{
    struct orion_net* net = (struct orion_net*)opaque;
    const struct orion_net_packet* cur = net->rx_count ? &net->rx[net->rx_head] : NULL;
    if (!s_enabled || !net->unlocked) { /* off or locked: the cartridge answers */
        if (net->rom) read_cart_rom(net->rom, address, value); else *value = 0;
        return;
    }
    address &= ONET_MASK & ~UINT32_C(3);

    if (address >= TX_WINDOW && address < TX_WINDOW + ONET_TX_BUF) {
        *value = buf_word(net->tx, ONET_TX_BUF, address - TX_WINDOW);
        return;
    }
    if (address >= RX_WINDOW && address < RX_WINDOW + ONET_MTU + 4) {
        *value = cur ? buf_word(cur->data, cur->len, address - RX_WINDOW) : 0;
        return;
    }
    switch (address) {
    case R_ID:         *value = ONET_ID; break;
    case R_VERSION:    *value = ONET_VERSION; break;
    case R_STATUS:     *value = status(net); break;
    case R_NODE:       *value = net->node; break;
    case R_PEERS:      *value = net->link ? net->peers : 0; break;
    case R_HOST:       *value = net->host; break;
    case R_RTT:        *value = net->rtt_ms; break;
    case R_MY_ADDR:    *value = net->node < ONET_MAX_NODES ? net->addr[net->node] : 0; break;
    case R_PEER_ADDR + 0: case R_PEER_ADDR + 4: case R_PEER_ADDR + 8: case R_PEER_ADDR + 12:
                       *value = net->addr[(address - R_PEER_ADDR) / 4]; break;
    case R_TX_DEST:    *value = net->tx_dest; break;
    case R_TX_LEN:     *value = net->tx_len; break;
    case R_RX_LEN:     *value = cur ? cur->len : 0; break;
    case R_RX_SRC:     *value = cur ? cur->src : 0xff; break;
    case R_RX_PENDING: *value = net->rx_count; break;
    case R_TX_PACKETS: *value = net->tx_packets; break;
    case R_RX_PACKETS: *value = net->rx_packets; break;
    case R_RX_DROPPED: *value = net->rx_dropped; break;
    case R_MTU:        *value = ONET_MTU; break;
    default:           *value = 0; break;
    }
}

void write_orion_net(void* opaque, uint32_t address, uint32_t value, uint32_t mask)
{
    struct orion_net* net = (struct orion_net*)opaque;
    uint32_t off = address & ONET_MASK & ~UINT32_C(3);

    /* the key register (ID): 'ONET' unlocks, 0 locks again */
    if (s_enabled && off == R_ID && mask == UINT32_C(0xffffffff)) {
        if (value == ONET_ID) { net->unlocked = 1; return; }
        if (value == 0 && net->unlocked) { net->unlocked = 0; return; }
    }
    if (!net->unlocked) {               /* locked: the write goes to the cartridge */
        if (net->rom) write_cart_rom(net->rom, address, value, mask);
        return;
    }
    address = off;

    if (address >= TX_WINDOW && address < TX_WINDOW + ONET_TX_BUF) {
        buf_store(net->tx, ONET_TX_BUF, address - TX_WINDOW, value, mask);
        return;
    }
    value &= mask;
    switch (address) {
    case R_TX_DEST: net->tx_dest = value & 0xff; break;
    case R_TX_LEN:  net->tx_len = value; break;
    case R_COMMAND:
        switch (value) {
        case CMD_SEND:
            if (net->link && net->tx_len > 0 && net->tx_len <= ONET_MTU &&
                (net->tx_dest < ONET_MAX_NODES || net->tx_dest == BROADCAST)) {
                orion_net_tx((int)net->tx_dest, net->tx, (int)net->tx_len);
                net->tx_packets++;
            }
            break;
        case CMD_RX_NEXT:
            if (net->rx_count) {
                net->rx_head = (net->rx_head + 1) % ONET_RX_SLOTS;
                net->rx_count--;
            }
            break;
        case CMD_RX_FLUSH:
            net->rx_head = 0;
            net->rx_count = 0;
            break;
        }
        break;
    default: break;
    }
}

/* ---- page -> core ------------------------------------------------------- */

int orion_net_rx_push(int src, const uint8_t* data, int len)
{
    struct orion_net* net = g_net;
    if (!net || len <= 0 || len > ONET_MTU) return -1;
    if (net->rx_count >= ONET_RX_SLOTS) { net->rx_dropped++; return 0; }
    struct orion_net_packet* p = &net->rx[(net->rx_head + net->rx_count) % ONET_RX_SLOTS];
    p->len = (uint16_t)len;
    p->src = (uint8_t)src;
    memcpy(p->data, data, (size_t)len);
    net->rx_count++;
    net->rx_packets++;
    return 1;
}

void orion_net_session(int link, int node, uint32_t peers, int host, uint32_t rtt_ms)
{
    struct orion_net* net = g_net;
    if (!net) return;
    net->link = link ? 1 : 0;
    net->node = (node >= 0 && node < ONET_MAX_NODES) ? (uint32_t)node : 0xff;
    net->peers = peers & 0xf;
    net->host = (host >= 0 && host < ONET_MAX_NODES) ? (uint32_t)host : 0xff;
    net->rtt_ms = rtt_ms;
    if (!link) { net->rx_head = 0; net->rx_count = 0; }
}

void orion_net_set_addr(int node, uint32_t ipv4)
{
    if (g_net && node >= 0 && node < ONET_MAX_NODES) g_net->addr[node] = ipv4;
}
