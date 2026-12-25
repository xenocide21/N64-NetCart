#ifndef NCO_NETCART_H
#define NCO_NETCART_H

/*
 * NetCart driver. NetCart is a cartridge pass-through adapter that links up
 * to 4 consoles over its own Wi-Fi network. The game talks to it through a
 * register window at PI address 0x1FE00000 (NetCart hardware specification
 * rev 0, section C). No NetCart = net_present() is false and nothing else
 * here does anything.
 */
#include <stdbool.h>
#include <stdint.h>

#define NET_DRIVER     "1.1"      /* this driver's version; CHANGELOG.md next to it says what changed */

#define NET_MAX_NODES  4
#define NET_BROADCAST  0xff
#define NET_MTU        1400

/* session states (SESSION[3:0]) */
enum { NS_IDLE, NS_HOSTING, NS_SCANNING, NS_JOINING, NS_LOBBY, NS_GAME, NS_ERROR };

/* commands */
enum { NC_HOST = 0x01, NC_SCAN = 0x02, NC_JOIN = 0x03, NC_READY = 0x04, NC_START = 0x05,
       NC_KICK = 0x06, NC_LEAVE = 0x07, NC_SET_NAME = 0x08, NC_END_GAME = 0x09 };

/* results and error codes */
#define NET_RUNNING    0x000
#define NET_OK         0x100
enum { NE_BUSY = 0x01, NE_BAD_CMD, NE_BAD_STATE, NE_NOT_HOST, NE_LOBBY_FULL, NE_VERSION_MISMATCH,
       NE_NOT_FOUND, NE_TIMEOUT, NE_LINK_LOST, NE_BAD_LEN, NE_TX_FULL, NE_RADIO_FAULT };

#define NET_MAX_LOBBIES 16

typedef struct {
    uint32_t lobby_id, game_id;
    uint16_t game_ver;
    uint8_t  players, max_players;
    int8_t   rssi;
    uint8_t  in_game;
    char     name[17];
} net_lobby_t;

typedef struct {
    bool present, ready;
    char name[17];
} net_player_t;

bool     net_present(void);        /* a NetCart is plugged in (unlocks it)    */
void     net_set_game(uint32_t game_id, uint32_t game_ver);
void     net_shutdown(void);       /* lock it again                          */

int      net_state(void);          /* NS_*                                    */
bool     net_is_host(void);
bool     net_linked(void);         /* in a lobby or a game                    */
int      net_node(void);           /* this console's seat, 0-3 (-1 = none)    */
int      net_host(void);           /* the host's seat (-1 = none)             */
unsigned net_peers(void);          /* bit n set = seat n present              */
unsigned net_ready_mask(void);     /* bit n set = seat n ready                */
unsigned net_rtt_ms(void);
int      net_error(void);          /* last error from the device (0 = none)  */
void     net_clear_error(void);

/* Commands run in the background: net_command() starts one, then poll
 * net_command_result() until it is no longer NET_RUNNING. */
bool     net_command(int cmd, uint32_t arg0, uint32_t arg1);
int      net_command_result(void);
const char *net_error_text(int code);

int      net_lobby_count(void);
bool     net_lobby(int i, net_lobby_t *out);       /* after a scan          */
bool     net_player(int seat, net_player_t *out);  /* the lobby roster       */

/* Send len bytes to a seat (or NET_BROADCAST = everyone else). */
bool     net_send(int dest, const void *data, int len);
/* Take the next packet: returns its length (0 = none), writes the sender. */
int      net_recv(void *buf, int cap, int *src);

#endif
