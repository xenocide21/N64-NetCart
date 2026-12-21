/*
 * NetCart reference model: the network side, in C. See netcart_esp32.h.
 *
 * This follows emu/netcart-esp32.js line for line where it can (the same
 * states, commands, messages, timers and register updates), so the two
 * models behave alike. What differs is the medium:
 *
 *   - Datagrams travel over a real UDP socket. A device is addressed by its
 *     IPv4 address and port.
 *   - Beacons: in place of radio beacons, a scanning device sends a PROBE to
 *     the LAN broadcast address and to 127.0.0.1 on each of the 8 NetCart
 *     ports, and to every configured peer address. A hosting device answers
 *     each probe with its 32-byte beacon record. Probe and beacon packets
 *     start with "NC64", which the protocol parser rejects (its byte 2 must
 *     be PROTO 1), so they never mix with protocol traffic.
 *   - RSSI is fixed at -45 dBm.
 */
#include "netcart_esp32.h"

#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#ifdef _WIN32
#  ifndef WIN32_LEAN_AND_MEAN
#    define WIN32_LEAN_AND_MEAN
#  endif
#  include <winsock2.h>
#  include <ws2tcpip.h>
#  include <windows.h>
typedef SOCKET nc_sock_t;
#  define NC_BAD_SOCK INVALID_SOCKET
#  define nc_close closesocket
#else
#  include <sys/types.h>
#  include <sys/socket.h>
#  include <netinet/in.h>
#  include <arpa/inet.h>
#  include <netdb.h>
#  include <fcntl.h>
#  include <unistd.h>
typedef int nc_sock_t;
#  define NC_BAD_SOCK (-1)
#  define nc_close close
#endif

/* ---- the bus side (netcart_dev.c) ------------------------------------- */
extern void nc_enable(int on);
extern uint32_t nc_events(void);
extern uint32_t nc_get(int field);
extern void nc_set(int field, uint32_t v);
extern uint32_t nc_tx_take(uint8_t* out);
extern int nc_rx_put(uint32_t src, const uint8_t* data, uint32_t len);
extern void nc_rx_clear(void);
extern void nc_info_write(uint32_t off, const uint8_t* data, uint32_t len);
extern void nc_param_read(uint8_t* out);

/* session states, commands, errors (spec section C) */
enum { S_IDLE = 0, S_HOSTING, S_SCANNING, S_JOINING, S_LOBBY, S_GAME, S_ERROR };
enum { C_HOST = 1, C_SCAN, C_JOIN, C_READY, C_START, C_KICK, C_LEAVE, C_SET_NAME, C_END_GAME };
enum { E_OK = 0x100, E_BUSY = 1, E_BAD_CMD, E_BAD_STATE, E_NOT_HOST, E_LOBBY_FULL, E_VERSION_MISMATCH,
       E_NOT_FOUND, E_TIMEOUT, E_LINK_LOST, E_BAD_LEN, E_TX_FULL, E_RADIO_FAULT };
/* core fields (netcart_dev.c) */
enum { F_LOCKED = 0, F_CMD, F_ARG0, F_ARG1, F_GAME_ID, F_GAME_VER,
       F_ESP_STATUS = 10, F_SESSION, F_RTT, F_RESULT, F_ERROR, F_LOBBY_COUNT, F_STATS, F_INFO_CHANGED, F_RX_BACKLOG };
enum { EV_TX = 1, EV_CMD = 2, EV_RXPOP = 4, EV_LOCK = 8, EV_RESET = 16, EV_CTRL = 32 };
/* protocol message types (spec section E) */
enum { T_JOIN_REQ = 1, T_JOIN_ACK, T_JOIN_NAK, T_ROSTER, T_READY, T_START, T_END_GAME, T_LEAVE, T_KICK,
       T_PING = 0x10, T_PONG = 0x11, T_ACK = 0x12, T_DATA = 0x20 };
#define MAGIC 0x4e43
#define PROTO 1
#define HDR 12
#define MTU 1400
#define SEATS 4
#define RESEND_MS 50
#define RESEND_TRIES 20
#define PING_MS 250
#define DEAD_MS 3000
#define SEND_Q 16
#define RECV_Q 32
#define CTRL_MAX 96          /* largest control payload: ROSTER, 4 + 4 * 20 */
#define MAX_LOBBIES 16
#define PROBE_MS 300

static int is_control(int t) { return t >= T_JOIN_ACK && t <= T_KICK && t != T_LEAVE; }

typedef struct { uint32_t ip; uint16_t port; } addr_t;      /* both in network byte order */
static int addr_eq(addr_t a, addr_t b) { return a.ip == b.ip && a.port == b.port; }

typedef struct { uint16_t seq; uint8_t type, dst; uint16_t len; uint8_t payload[CTRL_MAX]; double next; int tries; } umsg_t;

/* One reliable control channel to one other device (section E, Rules). */
typedef struct {
    addr_t addr;
    uint16_t send_seq, recv_next;
    umsg_t unacked[SEND_Q]; int nunacked;
    double last_heard, last_ping, rtt;
} link_t;
static void link_init(link_t* l, addr_t a) { memset(l, 0, sizeof(*l)); l->addr = a; l->send_seq = 1; l->recv_next = 1; }
static uint16_t link_ack(const link_t* l) { return (uint16_t)(l->recv_next - 1); }

typedef struct { int used; addr_t addr; char name[17]; int ready; link_t link; } seat_t;
typedef struct { int present, ready; char name[17]; } roster_t;
typedef struct { addr_t addr; uint8_t record[32]; int rssi; } lobby_t;
typedef struct { uint32_t src; uint16_t len; uint8_t data[MTU]; } rxent_t;

static struct {
    int running;
    netcart_log_fn log;
    nc_sock_t sock;
    uint16_t port;                 /* our port, host byte order */
    struct netcart_config cfg;
    uint8_t mac[6];
    char name[17];
    double now;

    int state, seat, max_players;
    seat_t seats[SEATS];           /* host: per seat */
    roster_t roster[SEATS];        /* everyone */
    int has_link; link_t link;     /* guest: the link to the host */
    lobby_t lobbies[MAX_LOBBIES]; int nlobbies;
    uint32_t lobby_id, session_id;
    /* command in progress */
    int cmd; double cmd_until;
    int join_pending; addr_t join_addr; uint8_t join_p[28]; double join_next;
    double probe_next;
    rxent_t rxq[RECV_Q]; int rx_head, rx_count;
    int advertising; uint8_t beacon[32];
    int err;
} D;

static void logf_(const char* fmt, ...)
{
    char b[256];
    va_list ap; va_start(ap, fmt); vsnprintf(b, sizeof(b), fmt, ap); va_end(ap);
    if (D.log) D.log(b);
}

static double now_ms(void)
{
#ifdef _WIN32
    return (double)GetTickCount64();
#else
    struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
#endif
}

static void put16(uint8_t* b, unsigned v) { b[0] = (uint8_t)(v >> 8); b[1] = (uint8_t)v; }
static void put32(uint8_t* b, uint32_t v) { b[0] = (uint8_t)(v >> 24); b[1] = (uint8_t)(v >> 16); b[2] = (uint8_t)(v >> 8); b[3] = (uint8_t)v; }
static uint32_t get32(const uint8_t* b) { return (uint32_t)b[0] << 24 | (uint32_t)b[1] << 16 | (uint32_t)b[2] << 8 | b[3]; }
static void name_bytes(uint8_t* out, const char* s) { memset(out, 0, 16); for (int i = 0; i < 16 && s[i]; i++) out[i] = (uint8_t)(s[i] & 0x7f); }
static void name_str(char* out, const uint8_t* b) { int i = 0; for (; i < 16 && b[i]; i++) out[i] = (char)b[i]; out[i] = 0; }

/* ---- the medium: UDP ---------------------------------------------------- */
static void udp_send_to(addr_t to, const uint8_t* bytes, int len)
{
    if (D.sock == NC_BAD_SOCK) return;
    struct sockaddr_in sa; memset(&sa, 0, sizeof(sa));
    sa.sin_family = AF_INET; sa.sin_addr.s_addr = to.ip; sa.sin_port = to.port;
    sendto(D.sock, (const char*)bytes, len, 0, (struct sockaddr*)&sa, sizeof(sa));
}

static int udp_open(uint16_t first_port)
{
#ifdef _WIN32
    WSADATA w; if (WSAStartup(MAKEWORD(2, 2), &w)) return 0;
#endif
    for (int i = 0; i < NETCART_PORTS; i++) {
        nc_sock_t s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP);
        if (s == NC_BAD_SOCK) return 0;
        int one = 1;
        setsockopt(s, SOL_SOCKET, SO_BROADCAST, (const char*)&one, sizeof(one));
        struct sockaddr_in sa; memset(&sa, 0, sizeof(sa));
        sa.sin_family = AF_INET; sa.sin_addr.s_addr = htonl(INADDR_ANY); sa.sin_port = htons((uint16_t)(first_port + i));
        if (bind(s, (struct sockaddr*)&sa, sizeof(sa)) == 0) {
#ifdef _WIN32
            u_long nb = 1; ioctlsocket(s, FIONBIO, &nb);
#else
            fcntl(s, F_SETFL, fcntl(s, F_GETFL, 0) | O_NONBLOCK);
#endif
            D.sock = s; D.port = (uint16_t)(first_port + i);
            return 1;
        }
        nc_close(s);
    }
    return 0;
}

static void udp_close(void)
{
    if (D.sock != NC_BAD_SOCK) nc_close(D.sock);
    D.sock = NC_BAD_SOCK;
#ifdef _WIN32
    WSACleanup();
#endif
}

/* ---- the SPI side ------------------------------------------------------- */
static void set_f(int f, uint32_t v) { nc_set(f, v); }
static uint32_t get_f(int f) { return nc_get(f); }

static void publish(void)
{
    uint32_t peers = 0, ready = 0;
    for (int i = 0; i < SEATS; i++) if (D.roster[i].present) { peers |= 1u << i; if (D.roster[i].ready) ready |= 1u << i; }
    int linked = D.state == S_HOSTING || D.state == S_LOBBY || D.state == S_GAME;
    set_f(F_ESP_STATUS, 1 | (linked ? 2 : 0) | (linked && D.seat == 0 ? 4 : 0));
    uint32_t seat = linked ? (uint32_t)D.seat : 0xf, host = linked ? 0 : 0xf;
    set_f(F_SESSION, (uint32_t)D.state | seat << 4 | host << 8 | (linked ? peers : 0) << 12 | (linked ? ready : 0) << 16);
    double rtt = 0;
    if (D.seat == 0) { for (int i = 1; i < SEATS; i++) if (D.seats[i].used && D.seats[i].link.rtt > rtt) rtt = D.seats[i].link.rtt; }
    else if (D.has_link) rtt = D.link.rtt;
    set_f(F_RTT, (uint32_t)(rtt * 1000.0 + 0.5));
    set_f(F_RX_BACKLOG, (uint32_t)D.rx_count);
}

static void write_roster(void)
{
    uint8_t b[SEATS * 32]; memset(b, 0, sizeof(b));
    for (int i = 0; i < SEATS; i++) {
        if (!D.roster[i].present) continue;
        b[i * 32] = 1; b[i * 32 + 1] = D.roster[i].ready ? 1 : 0; b[i * 32 + 2] = (uint8_t)i;
        name_bytes(&b[i * 32 + 4], D.roster[i].name);
    }
    nc_info_write(0x400, b, sizeof(b));
    set_f(F_INFO_CHANGED, 1);
}

static void finish(uint32_t code) { if (D.cmd) { publish(); set_f(F_RESULT, code); D.cmd = 0; } }
static void fail(int code) { D.err = code; set_f(F_ERROR, (uint32_t)code); }

static void reset_session(void)
{
    D.state = S_IDLE; D.seat = -1;
    memset(D.seats, 0, sizeof(D.seats));
    memset(D.roster, 0, sizeof(D.roster));
    D.has_link = 0;
    D.nlobbies = 0; D.lobby_id = 0; D.session_id = 0;
    D.cmd = 0; D.join_pending = 0;
    D.rx_count = 0; D.rx_head = 0;
    D.advertising = 0;
    D.err = 0;
}

/* ---- traffic ------------------------------------------------------------- */
static void send_raw(addr_t to, int type, int src, int dst, uint16_t seq, uint16_t ack, const uint8_t* payload, int len)
{
    uint8_t b[HDR + MTU];
    if (len > MTU) return;
    put16(b, MAGIC); b[2] = PROTO; b[3] = (uint8_t)type; b[4] = (uint8_t)src; b[5] = (uint8_t)dst;
    put16(b + 6, seq); put16(b + 8, ack); put16(b + 10, (unsigned)len);
    if (len) memcpy(b + HDR, payload, (size_t)len);
    udp_send_to(to, b, HDR + len);
}

static void control(link_t* l, int type, int dst, const uint8_t* payload, int len)
{
    if (!l || len > CTRL_MAX) return;
    uint16_t seq = l->send_seq++;
    if (l->nunacked >= SEND_Q) { memmove(&l->unacked[0], &l->unacked[1], sizeof(umsg_t) * (SEND_Q - 1)); l->nunacked--; }
    umsg_t* m = &l->unacked[l->nunacked++];
    m->seq = seq; m->type = (uint8_t)type; m->dst = (uint8_t)dst; m->len = (uint16_t)len;
    if (len) memcpy(m->payload, payload, (size_t)len);
    m->next = D.now + RESEND_MS; m->tries = 1;
    send_raw(l->addr, type, D.seat & 0xff, dst, seq, link_ack(l), m->payload, len);
}

static void deliver(uint32_t src, const uint8_t* data, int len)
{
    if (len < 1 || len > MTU) return;
    if (D.rx_count >= RECV_Q) { D.rx_head = (D.rx_head + 1) % RECV_Q; D.rx_count--; }   /* full: oldest dropped */
    rxent_t* e = &D.rxq[(D.rx_head + D.rx_count) % RECV_Q];
    e->src = src; e->len = (uint16_t)len; memcpy(e->data, data, (size_t)len);
    D.rx_count++;
}

static void refill_rx(void)
{
    while (D.rx_count) {
        rxent_t* e = &D.rxq[D.rx_head];
        if (!nc_rx_put(e->src, e->data, e->len)) break;
        D.rx_head = (D.rx_head + 1) % RECV_Q; D.rx_count--;
    }
}

static void send_data(int src, int dest, const uint8_t* data, int len)
{
    if (D.seat == 0) {                          /* host: to one guest, or to every guest */
        for (int i = 1; i < SEATS; i++) {
            if (!D.seats[i].used || (dest != 0xff && dest != i)) continue;
            send_raw(D.seats[i].addr, T_DATA, src, dest, 0, link_ack(&D.seats[i].link), data, len);
        }
    } else if (D.has_link) {
        send_raw(D.link.addr, T_DATA, src, dest, 0, link_ack(&D.link), data, len);
    }
}

static void drain_tx(void)
{
    uint8_t buf[2048];
    for (;;) {
        uint32_t r = nc_tx_take(buf);
        if (!r) break;
        int dest = (int)(r >> 16), len = (int)(r & 0xffff);
        if (D.state == S_GAME) send_data(D.seat, dest, buf, len);
    }
}

/* ---- host side ----------------------------------------------------------- */
static void roster_bytes(uint8_t* b)        /* 4 + SEATS * 20 */
{
    memset(b, 0, 4 + SEATS * 20);
    put32(b, D.session_id);
    for (int i = 0; i < SEATS; i++) {
        if (!D.roster[i].present) continue;
        b[4 + i * 20] = 1; b[5 + i * 20] = D.roster[i].ready ? 1 : 0;
        name_bytes(&b[8 + i * 20], D.roster[i].name);
    }
}

static void read_roster(const uint8_t* p)
{
    for (int i = 0; i < SEATS; i++) {
        const uint8_t* o = p + 4 + i * 20;
        D.roster[i].present = o[0] != 0;
        D.roster[i].ready = o[0] && o[1];
        if (o[0]) name_str(D.roster[i].name, o + 4); else D.roster[i].name[0] = 0;
    }
    write_roster();
}

static int seats_used(void) { int n = 0; for (int i = 0; i < SEATS; i++) n += D.seats[i].used; return n; }

static void advertise(void)
{
    if (D.seat != 0) return;
    uint8_t* r = D.beacon; memset(r, 0, 32);
    put32(r, D.lobby_id); put32(r + 4, get_f(F_GAME_ID));
    uint32_t ver = get_f(F_GAME_VER); r[8] = (uint8_t)(ver >> 8); r[9] = (uint8_t)ver;
    r[10] = (uint8_t)seats_used(); r[11] = (uint8_t)D.max_players; r[13] = D.state == S_GAME ? 1 : 0;
    name_bytes(r + 16, D.name);
    D.advertising = 1;
}

static void sync_roster(void)
{
    for (int i = 0; i < SEATS; i++) {
        D.roster[i].present = D.seats[i].used;
        D.roster[i].ready = D.seats[i].used && (i == 0 || D.seats[i].ready);
        strcpy(D.roster[i].name, D.seats[i].used ? D.seats[i].name : "");
    }
    write_roster();
    if (D.seat == 0) {
        uint8_t p[4 + SEATS * 20]; roster_bytes(p);
        for (int i = 1; i < SEATS; i++) if (D.seats[i].used) control(&D.seats[i].link, T_ROSTER, i, p, sizeof(p));
        advertise();
    }
}

static void drop_seat(int i)
{
    if (!D.seats[i].used) return;
    logf_("seat %d (%s) left", i + 1, D.seats[i].name);
    memset(&D.seats[i], 0, sizeof(D.seats[i]));
    sync_roster();
}

static int seat_of(addr_t a) { for (int i = 0; i < SEATS; i++) if (D.seats[i].used && addr_eq(D.seats[i].addr, a)) return i; return -1; }

static void host_join(addr_t from, const uint8_t* p, int len)
{
    if (len < 28) return;
    uint32_t game_id = get32(p + 6); unsigned ver = (unsigned)p[10] << 8 | p[11];
    char name[17]; name_str(name, p + 12);
    int seat = seat_of(from);
    if (seat < 0) {
        uint8_t code = 0;
        if (game_id != get_f(F_GAME_ID) || ver != get_f(F_GAME_VER)) code = E_VERSION_MISMATCH;
        else if (D.state != S_HOSTING) code = E_BAD_STATE;
        else {
            for (int i = 1; i < D.max_players; i++) if (!D.seats[i].used) { seat = i; break; }
            if (seat < 0) code = E_LOBBY_FULL;
        }
        if (code) { send_raw(from, T_JOIN_NAK, 0, 0xf, 0, 0, &code, 1); return; }
        seat_t* s = &D.seats[seat];
        memset(s, 0, sizeof(*s));
        s->used = 1; s->addr = from; strcpy(s->name, name);
        link_init(&s->link, from); s->link.last_heard = D.now;
        logf_("seat %d joined: %s", seat + 1, name);
    }
    /* JOIN_ACK is not on the control channel: the guest repeats JOIN_REQ until it arrives. */
    sync_roster();
    uint8_t out[1 + 4 + SEATS * 20]; out[0] = (uint8_t)seat; roster_bytes(out + 1);
    send_raw(from, T_JOIN_ACK, 0, seat, 0, 0, out, sizeof(out));
}

static void leave(void)
{
    if (D.seat == 0) {
        for (int i = 1; i < SEATS; i++)
            if (D.seats[i].used) send_raw(D.seats[i].addr, T_LEAVE, 0, 0xff, 0, link_ack(&D.seats[i].link), NULL, 0);
    } else if (D.has_link) {
        send_raw(D.link.addr, T_LEAVE, D.seat & 0xff, 0, 0, link_ack(&D.link), NULL, 0);
    }
    reset_session();
}

static void lose(const char* why)
{
    logf_("link lost (%s)", why);
    reset_session();
    D.state = S_ERROR;
    fail(E_LINK_LOST);
}

/* ---- commands (section C) ------------------------------------------------ */
static void command(int code, uint32_t a0)
{
    int st = D.state;
    switch (code) {
    case C_HOST:
        if (st != S_IDLE) { set_f(F_RESULT, E_BAD_STATE); return; }
        D.state = S_HOSTING; D.seat = 0;
        D.max_players = a0 ? (int)a0 : SEATS;
        if (D.max_players < 2) D.max_players = 2;
        if (D.max_players > SEATS) D.max_players = SEATS;
        D.lobby_id = ((uint32_t)rand() << 16) ^ (uint32_t)rand() ^ (uint32_t)now_ms(); D.session_id = D.lobby_id;
        memset(D.seats, 0, sizeof(D.seats));
        D.seats[0].used = 1; strcpy(D.seats[0].name, D.name); D.seats[0].ready = 1;
        sync_roster();
        logf_("hosting lobby NC64-%08X on UDP port %u", D.lobby_id, D.port);
        set_f(F_RESULT, E_OK); return;
    case C_SCAN: {
        if (st != S_IDLE) { set_f(F_RESULT, E_BAD_STATE); return; }
        D.state = S_SCANNING;
        uint32_t t = a0 ? a0 : 1500; if (t < 200) t = 200; if (t > 10000) t = 10000;
        D.cmd = code; D.cmd_until = D.now + t;
        D.nlobbies = 0; D.probe_next = D.now;
        return;
    }
    case C_JOIN: {
        if (st != S_IDLE) { set_f(F_RESULT, E_BAD_STATE); return; }
        if (a0 >= (uint32_t)D.nlobbies) { set_f(F_RESULT, E_NOT_FOUND); return; }
        lobby_t* lb = &D.lobbies[a0];
        D.state = S_JOINING;
        link_init(&D.link, lb->addr); D.has_link = 1; D.link.last_heard = D.now;
        D.cmd = code; D.cmd_until = D.now + 1000;
        uint8_t* p = D.join_p;
        memcpy(p, D.mac, 6); put32(p + 6, get_f(F_GAME_ID));
        uint32_t ver = get_f(F_GAME_VER); p[10] = (uint8_t)(ver >> 8); p[11] = (uint8_t)ver;
        name_bytes(p + 12, D.name);
        send_raw(lb->addr, T_JOIN_REQ, 0xf, 0, 0, 0, p, 28);           /* repeated until answered */
        D.join_pending = 1; D.join_addr = lb->addr; D.join_next = D.now + RESEND_MS;
        return;
    }
    case C_READY: {
        if (st != S_LOBBY) { set_f(F_RESULT, E_BAD_STATE); return; }
        D.roster[D.seat].ready = a0 != 0;
        uint8_t b = a0 ? 1 : 0;
        control(&D.link, T_READY, 0, &b, 1);
        set_f(F_RESULT, E_OK); return;
    }
    case C_START: {
        if (D.seat != 0) { set_f(F_RESULT, E_NOT_HOST); return; }
        if (st != S_HOSTING) { set_f(F_RESULT, E_BAD_STATE); return; }
        int guests = 0, unready = 0;
        for (int i = 1; i < SEATS; i++) if (D.seats[i].used) { guests++; if (!D.seats[i].ready) unready++; }
        if (!guests || unready) { set_f(F_RESULT, E_BAD_STATE); return; }
        D.state = S_GAME;
        uint8_t sid[4]; put32(sid, D.session_id);
        for (int i = 1; i < SEATS; i++) if (D.seats[i].used) control(&D.seats[i].link, T_START, 0, sid, 4);
        advertise();
        logf_("lobby started");
        set_f(F_RESULT, E_OK); return;
    }
    case C_END_GAME:
        if (D.seat != 0) { set_f(F_RESULT, E_NOT_HOST); return; }
        if (st != S_GAME) { set_f(F_RESULT, E_BAD_STATE); return; }
        D.state = S_HOSTING;
        for (int i = 1; i < SEATS; i++) if (D.seats[i].used) { D.seats[i].ready = 0; control(&D.seats[i].link, T_END_GAME, i, NULL, 0); }
        sync_roster(); advertise();
        set_f(F_RESULT, E_OK); return;
    case C_KICK:
        if (D.seat != 0) { set_f(F_RESULT, E_NOT_HOST); return; }
        if (a0 == 0 || a0 >= SEATS || !D.seats[a0].used) { set_f(F_RESULT, E_NOT_FOUND); return; }
        control(&D.seats[a0].link, T_KICK, (int)a0, NULL, 0);
        drop_seat((int)a0);
        set_f(F_RESULT, E_OK); return;
    case C_LEAVE:
        if (st != S_IDLE) leave();
        set_f(F_RESULT, E_OK); return;
    case C_SET_NAME: {
        uint8_t param[0x100]; nc_param_read(param);
        char n[17]; name_str(n, param);
        if (n[0]) strcpy(D.name, n);
        set_f(F_RESULT, E_OK); return;
    }
    default:
        set_f(F_RESULT, E_BAD_CMD); return;
    }
}

/* ---- receiving ------------------------------------------------------------ */
static void on_control(int type, const uint8_t* p, int len, int from_seat)
{
    if (D.seat == 0) {                          /* host hears from a guest */
        if (!D.seats[from_seat].used) return;
        if (type == T_READY) { D.seats[from_seat].ready = len > 0 && p[0]; sync_roster(); }
        else if (type == T_LEAVE) drop_seat(from_seat);
        return;
    }
    switch (type) {                             /* guest hears from the host */
    case T_ROSTER: if (len >= 4 + SEATS * 20) read_roster(p); break;
    case T_START: if (D.state == S_LOBBY) { D.state = S_GAME; logf_("lobby started"); } break;
    case T_END_GAME: if (D.state == S_GAME) { D.state = S_LOBBY; D.roster[D.seat].ready = 0; } break;
    case T_KICK: lose("kicked"); break;
    case T_LEAVE: lose("host closed the lobby"); break;
    }
}

static void on_beacon_packet(addr_t from, const uint8_t* b, int len)
{
    if (len == 5 && b[4] == 'P') {                              /* PROBE */
        if (D.seat == 0 && D.advertising) {
            uint8_t out[5 + 32]; memcpy(out, "NC64B", 5); memcpy(out + 5, D.beacon, 32);
            udp_send_to(from, out, sizeof(out));
        }
        return;
    }
    if (len == 5 + 32 && b[4] == 'B' && D.cmd == C_SCAN) {        /* BEACON */
        const uint8_t* r = b + 5;
        if (get32(r + 4) != get_f(F_GAME_ID)) return;
        for (int i = 0; i < D.nlobbies; i++) if (get32(D.lobbies[i].record) == get32(r)) return;   /* seen */
        if (D.nlobbies >= MAX_LOBBIES) return;
        lobby_t* lb = &D.lobbies[D.nlobbies++];
        lb->addr = from; memcpy(lb->record, r, 32); lb->rssi = -45;
    }
}

static void receive(addr_t from, const uint8_t* b, int blen)
{
    if (blen >= 5 && memcmp(b, "NC64", 4) == 0) { on_beacon_packet(from, b, blen); return; }
    if (blen < HDR) return;
    if ((b[0] << 8 | b[1]) != MAGIC || b[2] != PROTO) return;
    int type = b[3], src = b[4], dst = b[5];
    uint16_t seq = (uint16_t)(b[6] << 8 | b[7]), ack = (uint16_t)(b[8] << 8 | b[9]);
    int len = b[10] << 8 | b[11];
    if (HDR + len > blen) return;
    const uint8_t* p = b + HDR;
    (void)src;

    /* ---- before a seat exists */
    if (type == T_JOIN_REQ) { if (D.seat == 0) host_join(from, p, len); return; }
    if (type == T_JOIN_ACK || type == T_JOIN_NAK) {
        if (D.state != S_JOINING || !D.has_link || !addr_eq(from, D.link.addr)) return;
        if (type == T_JOIN_NAK) { D.state = S_IDLE; D.has_link = 0; D.join_pending = 0; finish(len && p[0] ? p[0] : E_NOT_FOUND); return; }
        if (len < 1 + 4 + SEATS * 20) return;
        D.seat = p[0]; D.state = S_LOBBY; D.join_pending = 0;
        D.session_id = get32(p + 1);
        read_roster(p + 1);
        D.link.last_heard = D.now;
        logf_("joined as seat %d", D.seat + 1);
        finish(E_OK);
        return;
    }
    /* ---- from a known device */
    link_t* l; int from_seat;
    if (D.seat == 0) { from_seat = seat_of(from); if (from_seat <= 0) return; l = &D.seats[from_seat].link; }
    else { if (!D.has_link || !addr_eq(from, D.link.addr) || D.state == S_JOINING) return; l = &D.link; from_seat = 0; }
    l->last_heard = D.now;
    {   /* drop acknowledged */
        int k = 0;
        for (int i = 0; i < l->nunacked; i++)
            if (((uint16_t)(ack - l->unacked[i].seq)) >= 0x8000) l->unacked[k++] = l->unacked[i];
        l->nunacked = k;
    }
    if (is_control(type) || type == T_LEAVE) {
        if (type != T_LEAVE) {
            if (seq != l->recv_next) { send_raw(from, T_ACK, D.seat & 0xff, from_seat, 0, link_ack(l), NULL, 0); return; }
            l->recv_next++;
            send_raw(from, T_ACK, D.seat & 0xff, from_seat, 0, link_ack(l), NULL, 0);
        }
        on_control(type, p, len, from_seat);
        return;
    }
    switch (type) {
    case T_PING: send_raw(from, T_PONG, D.seat & 0xff, from_seat, 0, link_ack(l), p, len); break;
    case T_PONG:
        if (len >= 4) {
            uint32_t t = get32(p), rtt = (uint32_t)(uint64_t)D.now - t;
            if (rtt < 60000) l->rtt = l->rtt ? l->rtt * 0.8 + rtt * 0.2 : rtt;
        }
        break;
    case T_ACK: break;
    case T_DATA:
        if (D.state != S_GAME) break;
        if (D.seat == 0) {
            int s = from_seat;                      /* the host knows who sent it */
            if (dst == 0 || dst == 0xff) deliver((uint32_t)s, p, len);
            if (dst == 0xff) {
                for (int i = 1; i < SEATS; i++)
                    if (D.seats[i].used && i != s) send_raw(D.seats[i].addr, T_DATA, s, 0xff, 0, link_ack(&D.seats[i].link), p, len);
            } else if (dst > 0 && dst < SEATS && D.seats[dst].used) {
                send_raw(D.seats[dst].addr, T_DATA, s, dst, 0, link_ack(&D.seats[dst].link), p, len);
            }
        } else {
            deliver((uint32_t)b[4], p, len);
        }
        break;
    }
}

static void poll_socket(void)
{
    if (D.sock == NC_BAD_SOCK) return;
    uint8_t b[2048];
    for (int n = 0; n < 256; n++) {
        struct sockaddr_in sa; socklen_t sl = sizeof(sa);
        int r = (int)recvfrom(D.sock, (char*)b, sizeof(b), 0, (struct sockaddr*)&sa, &sl);
        if (r <= 0) break;
        addr_t from = { sa.sin_addr.s_addr, sa.sin_port };
        receive(from, b, r);
        publish();                    /* registers always match the state the game can see */
    }
}

/* ---- timers -------------------------------------------------------------- */
static void send_probes(void)
{
    static const uint8_t probe[5] = { 'N', 'C', '6', '4', 'P' };
    for (int i = 0; i < NETCART_PORTS; i++) {
        uint16_t port = htons((uint16_t)(D.cfg.port + i));
        addr_t bc = { htonl(INADDR_BROADCAST), port }, lo = { htonl(INADDR_LOOPBACK), port };
        udp_send_to(bc, probe, 5);
        if (port != htons(D.port)) udp_send_to(lo, probe, 5);
    }
    for (int i = 0; i < D.cfg.npeers; i++) {
        addr_t a = { D.cfg.peer_ip[i], htons(D.cfg.peer_port[i]) };
        udp_send_to(a, probe, 5);
    }
}

static void timers(void)
{
    double now = D.now;
    if (D.cmd == C_SCAN) {
        if (now >= D.probe_next) { D.probe_next = now + PROBE_MS; send_probes(); }
        if (now >= D.cmd_until) {
            uint8_t info[MAX_LOBBIES * 32]; memset(info, 0, sizeof(info));
            for (int i = 0; i < D.nlobbies; i++) { memcpy(&info[i * 32], D.lobbies[i].record, 32); info[i * 32 + 12] = (uint8_t)(D.lobbies[i].rssi & 255); }
            nc_info_write(0, info, sizeof(info));
            set_f(F_LOBBY_COUNT, (uint32_t)D.nlobbies);
            set_f(F_INFO_CHANGED, 1);
            D.state = S_IDLE;
            logf_("scan found %d lobb%s", D.nlobbies, D.nlobbies == 1 ? "y" : "ies");
            finish(E_OK);
        }
    }
    if (D.cmd == C_JOIN) {
        if (now >= D.cmd_until) { D.state = S_IDLE; D.has_link = 0; D.join_pending = 0; finish(E_TIMEOUT); }
        else if (D.join_pending && now >= D.join_next) {
            D.join_next = now + RESEND_MS;
            send_raw(D.join_addr, T_JOIN_REQ, 0xf, 0, 0, 0, D.join_p, 28);
        }
    }
    for (int i = 0; i < SEATS; i++) {
        link_t* l;
        if (D.seat == 0) { if (i == 0 || !D.seats[i].used) continue; l = &D.seats[i].link; }
        else { if (i > 0 || !D.has_link || D.state == S_JOINING) break; l = &D.link; }
        if (now - l->last_heard > DEAD_MS) {
            if (D.seat == 0) { drop_seat(i); continue; }
            lose("host silent for 3 s"); return;
        }
        int dropped = 0;
        for (int k = 0; k < l->nunacked; k++) {
            umsg_t* u = &l->unacked[k];
            if (now < u->next) continue;
            if (u->tries >= RESEND_TRIES) {
                if (D.seat == 0) { drop_seat(i); dropped = 1; break; }
                lose("no acknowledgement"); return;
            }
            u->tries++; u->next = now + RESEND_MS;
            send_raw(l->addr, u->type, D.seat & 0xff, u->dst, u->seq, link_ack(l), u->payload, u->len);
        }
        if (dropped) continue;
        if (now - l->last_ping >= PING_MS) {
            l->last_ping = now;
            uint8_t t[4]; put32(t, (uint32_t)(uint64_t)now);
            send_raw(l->addr, T_PING, D.seat & 0xff, i, 0, link_ack(l), t, 4);
        }
    }
}

/* ---- the frontend's calls --------------------------------------------- */
int netcart_esp32_start(const struct netcart_config* cfg, netcart_log_fn log)
{
    if (D.running) netcart_esp32_stop();
    memset(&D, 0, sizeof(D));
    D.sock = NC_BAD_SOCK;
    D.log = log;
    D.cfg = *cfg;
    if (!D.cfg.port) D.cfg.port = NETCART_DEFAULT_PORT;
    reset_session();
    if (!cfg->enabled) { nc_enable(0); return 1; }
    srand((unsigned)now_ms());
    for (int i = 0; i < 6; i++) D.mac[i] = (uint8_t)(rand() >> 4);
    D.mac[0] = (uint8_t)((D.mac[0] & 0xfe) | 0x02);              /* locally administered */
    if (cfg->name[0]) snprintf(D.name, sizeof(D.name), "%s", cfg->name);
    else snprintf(D.name, sizeof(D.name), "NETCART-%02X%02X", D.mac[4], D.mac[5]);
    if (!udp_open(D.cfg.port)) {
        logf_("no free UDP port from %u to %u: NetCart offline", D.cfg.port, D.cfg.port + NETCART_PORTS - 1);
        nc_enable(0);
        return 0;
    }
    D.running = 1;
    nc_enable(1);                                               /* the cart is plugged in */
    logf_("NetCart ready as \"%s\" on UDP port %u", D.name, D.port);
    return 1;
}

void netcart_esp32_stop(void)
{
    if (!D.running) return;
    if (D.state != S_IDLE) leave();
    nc_enable(0);
    udp_close();
    D.running = 0;
}

void netcart_esp32_tick(void)
{
    if (!D.running) return;
    D.now = now_ms();
    uint32_t ev = nc_events();
    if (ev & (EV_RESET | EV_LOCK)) {
        if (get_f(F_LOCKED) || (ev & EV_RESET)) { if (D.state != S_IDLE) leave(); nc_rx_clear(); D.rx_count = 0; }
    }
    if ((ev & EV_CTRL) && D.state == S_ERROR) { D.state = S_IDLE; memset(D.roster, 0, sizeof(D.roster)); }
    if (ev & EV_CMD) command((int)get_f(F_CMD), get_f(F_ARG0));
    poll_socket();
    drain_tx();
    timers();
    refill_rx();
    publish();
}

static int parse_host(const char* s, uint32_t* ip, uint16_t* port)
{
    char h[128]; unsigned p = NETCART_DEFAULT_PORT;
    snprintf(h, sizeof(h), "%s", s);
    char* c = strrchr(h, ':');
    if (c) { *c = 0; p = (unsigned)atoi(c + 1); if (!p || p > 65535) return 0; }
    struct addrinfo hints, *res = NULL;
    memset(&hints, 0, sizeof(hints)); hints.ai_family = AF_INET; hints.ai_socktype = SOCK_DGRAM;
    if (getaddrinfo(h, NULL, &hints, &res) || !res) return 0;
    *ip = ((struct sockaddr_in*)res->ai_addr)->sin_addr.s_addr;
    freeaddrinfo(res);
    *port = (uint16_t)p;
    return 1;
}

void netcart_esp32_read_config(const char* path, struct netcart_config* cfg)
{
    FILE* f = fopen(path, "r");
    if (!f) return;
#ifdef _WIN32
    WSADATA w; WSAStartup(MAKEWORD(2, 2), &w);                  /* for getaddrinfo */
#endif
    char line[256];
    while (fgets(line, sizeof(line), f)) {
        char* s = line;
        while (*s == ' ' || *s == '\t') s++;
        char* e = s + strlen(s);
        while (e > s && (e[-1] == '\n' || e[-1] == '\r' || e[-1] == ' ' || e[-1] == '\t')) *--e = 0;
        if (!*s || *s == '#' || *s == ';') continue;
        if (!strncmp(s, "name=", 5)) snprintf(cfg->name, sizeof(cfg->name), "%s", s + 5);
        else if (!strncmp(s, "port=", 5)) { int p = atoi(s + 5); if (p > 0 && p < 65536 - NETCART_PORTS) cfg->port = (uint16_t)p; }
        else if (!strncmp(s, "host=", 5) && cfg->npeers < NETCART_MAX_PEERS) {
            if (parse_host(s + 5, &cfg->peer_ip[cfg->npeers], &cfg->peer_port[cfg->npeers])) cfg->npeers++;
        }
    }
#ifdef _WIN32
    WSACleanup();
#endif
    fclose(f);
}
