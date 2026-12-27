/*
 * Virtual OPX: the device as the N64 sees it, for any emulator.
 *
 * It models the bus side of protocol 0.2, one 16-bit transfer at a time, as
 * the console does it: the emulator gives an address, then reads or writes
 * halfwords, and the address goes up by itself. Nothing here knows about an
 * emulator or about real controllers; the host puts devices and reports in and
 * takes feedback out.
 *
 * It is not a model of the electrical side or of timing.
 *
 * Plain C99, no allocation. SPDX-License-Identifier: MIT
 */
#ifndef OPX_DEV_H
#define OPX_DEV_H

#include <stdint.h>
#include "opx_protocol.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    int      plugged;           /* 0: there is no OPX, the window is empty */
    uint32_t build;             /* VERSION's low half */
    uint32_t time;              /* microseconds, see opx_dev_time */

    /* bus */
    uint32_t cursor;
    uint16_t high;
    int      unlocked, key_stage;

    /* registers */
    uint32_t changed, error, sequence, timeout;
    /* data, big-endian as on the bus */
    uint8_t  next[OPX_SLOTS][64];           /* being filled by the host */
    uint8_t  newest[sizeof(opx_snapshot_t)];
    uint8_t  held[sizeof(opx_snapshot_t)];  /* what the N64 reads */
    uint8_t  info[OPX_SLOTS][128];
    uint8_t  window[OPX_SLOTS][64];         /* feedback as written */
    uint8_t  feedback[OPX_SLOTS][64];       /* feedback in force */
    uint8_t  connected;
    uint8_t  running;                       /* slots with feedback in force */
    uint8_t  dirty;                         /* slots the host has to look at */
    uint16_t connections[OPX_SLOTS];
    uint16_t reports[OPX_SLOTS];
    uint32_t last_go;
} opx_dev_t;

/* ---- the emulator's side ---- */

/* Power on or reset (also NMI): locks and stops all feedback. Devices that are
 * plugged in stay plugged in. Zero the structure once before the first call. */
void opx_dev_reset(opx_dev_t* d);

/* A transfer starts at this address. Returns 1 if it is OPX's window. */
int  opx_dev_address(opx_dev_t* d, uint32_t address);
/* The next halfword. Returns 0 if OPX does not answer (locked or unplugged):
 * the emulator then does what it does with an empty bus. */
int  opx_dev_read(opx_dev_t* d, uint16_t* data);
void opx_dev_write(opx_dev_t* d, uint16_t data);

/* The console's time in microseconds. Call it at least once per video field:
 * it also stops feedback that the game has not renewed. */
void opx_dev_time(opx_dev_t* d, uint32_t now);

/* ---- the host's side ---- */

/* Structures here are in the machine's own byte order. */
void opx_dev_plug(opx_dev_t* d, int on);
/* Puts a device in a slot. The connection count is filled in here. */
void opx_dev_connect(opx_dev_t* d, int slot, const opx_info_t* info);
void opx_dev_disconnect(opx_dev_t* d, int slot);
/* The device's state. Type, connection count, "connected" and the report's
 * number and time are filled in here, and pressure outside the device's
 * pressure mask is set to 0: the mask is a promise to the game. */
void opx_dev_report(opx_dev_t* d, int slot, const opx_record_t* record);
/* Makes the reports so far the newest snapshot. */
void opx_dev_publish(opx_dev_t* d);
/* 1 if the feedback of this slot changed since the last call. All zero means
 * stop. */
int  opx_dev_feedback(opx_dev_t* d, int slot, opx_feedback_t* out);

#ifdef __cplusplus
}
#endif
#endif
