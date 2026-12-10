/*
 * Orion NetCart: a network adapter in the N64's cartridge address space.
 * Written for Orion (orion.frjoga.com). See ORION-NETCART.md for the spec.
 *
 * Up to 4 consoles share a session through Orion's relay server. Each
 * console only emulates itself; the adapter carries game packets (like UDP
 * datagrams over the internet) between them. The browser page moves the
 * packets: the core calls orion_net_tx() to send, and the page calls
 * orion_net_rx_push() / orion_net_session() (exported by the frontend as
 * or_net_push / or_net_session) when packets or session changes arrive.
 */
#ifndef M64P_DEVICE_CART_ORION_NET_H
#define M64P_DEVICE_CART_ORION_NET_H

#include <stdint.h>

#define ONET_MAX_NODES   4
#define ONET_MTU         1400          /* largest packet, bytes             */
#define ONET_RX_SLOTS    128           /* packets queued for the game       */
#define ONET_TX_BUF      0x600         /* 1536-byte transmit window         */

struct orion_net_packet
{
    uint16_t len;
    uint8_t src;
    uint8_t data[ONET_MTU];
};

struct orion_net
{
    /* session, set by the page */
    uint32_t link;                     /* 1 = connected to the relay        */
    uint32_t node;                     /* this console, 0-3 (0xff = none)   */
    uint32_t peers;                    /* bit n = node n present (incl. me) */
    uint32_t host;                     /* host node                         */
    uint32_t rtt_ms;                   /* round trip to the relay           */
    uint32_t addr[ONET_MAX_NODES];     /* virtual IPv4 address per node     */

    /* transmit */
    uint32_t tx_dest, tx_len;
    uint8_t tx[ONET_TX_BUF];

    /* receive queue; slot rx_head is the "current" packet */
    struct orion_net_packet rx[ONET_RX_SLOTS];
    uint32_t rx_head, rx_count;

    /* statistics */
    uint32_t tx_packets, rx_packets, rx_dropped;

    /* Locked at power-on and reset: until a game writes the key ('ONET') to
     * the ID register, the window passes reads and writes through to the
     * cartridge ROM, so a game that doesn't use NetCart (even a full 64 MB
     * one) never sees it. */
    uint32_t unlocked;
    void* rom;                         /* struct cart_rom*, for pass-through */
};

/* Page side: turn the adapter on or off (off by default; off = stock core). */
void orion_net_enable(int on);

void poweron_orion_net(struct orion_net* net);

void read_orion_net(void* opaque, uint32_t address, uint32_t* value);
void write_orion_net(void* opaque, uint32_t address, uint32_t value, uint32_t mask);

/* page -> core (the frontend exports these to JavaScript) */
int orion_net_rx_push(int src, const uint8_t* data, int len);
void orion_net_session(int link, int node, uint32_t peers, int host, uint32_t rtt_ms);
void orion_net_set_addr(int node, uint32_t ipv4);

/* core -> page: supplied by the frontend (EM_JS into Module.orionNet.send) */
extern void orion_net_tx(int dest, const uint8_t* data, int len);

#endif
