/*
 * NetCart reference model: the network side (the ESP32-S3 in the real
 * device), in C for native libretro builds such as RetroArch. It is a port
 * of emu/netcart-esp32.js with a real UDP medium in place of the in-process
 * test radio (emu/air.js), so consoles on different machines can play.
 *
 * It talks to the bus side (netcart_dev.c) only through the nc_* functions,
 * the way the real ESP32 talks to the FPGA over SPI. The frontend calls
 * netcart_esp32_tick() once per emulated frame.
 *
 * Reference emulator only. Built with HAVE_NETCART_REF=1.
 */
#ifndef M64P_DEVICE_CART_NETCART_ESP32_H
#define M64P_DEVICE_CART_NETCART_ESP32_H

#include <stdint.h>

#define NETCART_DEFAULT_PORT 6464   /* the first of 8 ports a NetCart tries */
#define NETCART_PORTS        8
#define NETCART_MAX_PEERS    8      /* extra addresses to look for lobbies at */

struct netcart_config {
    int enabled;                    /* a NetCart is plugged in */
    char name[17];                  /* player name shown in lobbies, "" for automatic */
    uint16_t port;                  /* first UDP port to try */
    int npeers;                     /* hosts outside the LAN to look for lobbies at */
    uint32_t peer_ip[NETCART_MAX_PEERS];      /* network byte order */
    uint16_t peer_port[NETCART_MAX_PEERS];    /* host byte order */
};

typedef void (*netcart_log_fn)(const char* msg);

/* Plug the NetCart in (or out) with this configuration; opens the socket. */
int  netcart_esp32_start(const struct netcart_config* cfg, netcart_log_fn log);
/* Leave any lobby and close the socket. */
void netcart_esp32_stop(void);
/* Once per emulated frame, after the frame has run. */
void netcart_esp32_tick(void);
/* Parse "name=..." and "host=ip[:port]" lines from a text file into cfg. */
void netcart_esp32_read_config(const char* path, struct netcart_config* cfg);

#endif
