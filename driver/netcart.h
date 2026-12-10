#ifndef NCO_NETCART_H
#define NCO_NETCART_H

/*
 * Orion NetCart driver (spec 3: a mailbox in the console's RAM that the
 * emulator's web page services; see SPEC.md). It carries datagrams of up to
 * 1400 bytes between up to 4 consoles in a session, like UDP over the internet.
 */
#include <stdbool.h>
#include <stdint.h>

#define NET_MAX_NODES  4
#define NET_BROADCAST  0xff
#define NET_MTU        1400

bool     net_present(void);        /* adapter found                          */
bool     net_linked(void);         /* connected to a session                 */
int      net_node(void);           /* this console's node, 0-3 (-1 = none)   */
int      net_host(void);           /* the session host's node (-1 = none)    */
unsigned net_peers(void);          /* bit n set = node n present (incl. me)  */
unsigned net_rtt_ms(void);         /* round trip to the relay                */
uint32_t net_addr(int node);       /* virtual IPv4 address of a node         */

/* Send len bytes to a node (or NET_BROADCAST = everyone else). */
bool     net_send(int dest, const void *data, int len);
/* Take the next packet: returns its length (0 = none), writes the sender. */
int      net_recv(void *buf, int cap, int *src);

#endif
