/*
 * OPX protocol 0.2: the register window as constants and structures.
 * The text that explains it is docs/protocol/opx-protocol.md; the test
 * tests/check_spec.py keeps the two in step.
 *
 * Plain C, no dependencies: for games, firmware, emulators and tests. On the
 * wire everything is big-endian, so on the N64 the structures can be laid over
 * the data as it arrives. Other machines have to swap the values.
 *
 * SPDX-License-Identifier: MIT
 */
#ifndef OPX_PROTOCOL_H
#define OPX_PROTOCOL_H

#include <stdint.h>

/* Not final: it is settled only after measurements on a real console. */
#define OPX_BASE                0x05F00000u
#define OPX_WINDOW_SIZE         0x00010000u

#define OPX_PROTOCOL_MAJOR      0
#define OPX_PROTOCOL_MINOR      2

#define OPX_SLOTS               8

/* areas of the window */
#define OPX_AREA_REGISTERS      0x0000
#define OPX_AREA_SNAPSHOT       0x0400
#define OPX_AREA_INFO           0x0800
#define OPX_AREA_FEEDBACK       0x0C00

/* registers */
#define OPX_REG_KEY             0x00
#define OPX_REG_ID              0x04
#define OPX_REG_ID_INV          0x08
#define OPX_REG_VERSION         0x0C
#define OPX_REG_HARDWARE        0x10
#define OPX_REG_CAPS            0x14
#define OPX_REG_STATUS          0x18
#define OPX_REG_CONTROL         0x1C
#define OPX_REG_DEVICES         0x20
#define OPX_REG_SEQUENCE        0x24
#define OPX_REG_TIME            0x28
#define OPX_REG_ERROR           0x2C
#define OPX_REG_IRQ_ENABLE      0x30
#define OPX_REG_IRQ_STATUS      0x34
#define OPX_REG_IRQ_ACK         0x38
#define OPX_REG_FEEDBACK_GO     0x3C
#define OPX_REG_FEEDBACK_TIMEOUT 0x40

#define OPX_KEY_1               0x4F505831u     /* "OPX1" */
#define OPX_KEY_2               0x554E4C4Bu     /* "UNLK" */
#define OPX_KEY_LOCK            0xFFFFFFFFu
#define OPX_ID                  0x4F505831u
#define OPX_ID_INV              0xB0AFA7CEu

/* CAPS */
#define OPX_CAP_IRQ             (1u << 0)
#define OPX_CAP_EVENTS          (1u << 1)
#define OPX_CAP_BLUETOOTH       (1u << 2)
#define OPX_CAP_RUMBLE          (1u << 3)
#define OPX_CAP_FORCE           (1u << 4)
#define OPX_CAP_ADAPTIVE        (1u << 5)
#define OPX_CAPS_SLOTS(caps)    (((caps) >> 8) & 0xFF)

/* STATUS */
#define OPX_STATUS_READY        (1u << 0)
#define OPX_STATUS_CHANGED      (1u << 1)
#define OPX_STATUS_ERROR        (1u << 2)
#define OPX_STATUS_PAIRING      (1u << 3)

/* CONTROL */
#define OPX_CONTROL_RESET       (1u << 0)
#define OPX_CONTROL_ACK_CHANGED (1u << 1)
#define OPX_CONTROL_ACK_ERROR   (1u << 2)
#define OPX_CONTROL_STOP        (1u << 3)
#define OPX_CONTROL_PAIR        (1u << 4)
#define OPX_CONTROL_PAIR_STOP   (1u << 5)

/* IRQ_ENABLE, IRQ_STATUS, IRQ_ACK */
#define OPX_IRQ_CHANGED         (1u << 0)
#define OPX_IRQ_SNAPSHOT        (1u << 1)

/* ERROR */
#define OPX_ERROR_NONE          0
#define OPX_ERROR_FEEDBACK_SLOT 1
#define OPX_ERROR_UNSUPPORTED   2
#define OPX_ERROR_DEVICE        3
#define OPX_ERROR_POWER         4
#define OPX_ERROR_INTERNAL      5

#define OPX_TIMEOUT_DEFAULT     250
#define OPX_TIMEOUT_MAX         1000

/* device types */
#define OPX_TYPE_NONE           0
#define OPX_TYPE_GAMEPAD        1
#define OPX_TYPE_WHEEL          2
#define OPX_TYPE_KEYBOARD       3
#define OPX_TYPE_MOUSE          4
#define OPX_TYPE_FLIGHT         5
#define OPX_TYPE_OTHER          6

/* record flags */
#define OPX_FLAG_CONNECTED      (1u << 0)
#define OPX_FLAG_WIRELESS       (1u << 1)
#define OPX_FLAG_BATTERY_LOW    (1u << 2)
#define OPX_FLAG_MOTION         (1u << 3)

/* buttons, by position */
#define OPX_BTN_SOUTH           (1u << 0)
#define OPX_BTN_EAST            (1u << 1)
#define OPX_BTN_WEST            (1u << 2)
#define OPX_BTN_NORTH           (1u << 3)
#define OPX_BTN_L1              (1u << 4)
#define OPX_BTN_R1              (1u << 5)
#define OPX_BTN_L2              (1u << 6)
#define OPX_BTN_R2              (1u << 7)
#define OPX_BTN_UP              (1u << 8)
#define OPX_BTN_DOWN            (1u << 9)
#define OPX_BTN_LEFT            (1u << 10)
#define OPX_BTN_RIGHT           (1u << 11)
#define OPX_BTN_SELECT          (1u << 12)
#define OPX_BTN_START           (1u << 13)
#define OPX_BTN_L3              (1u << 14)
#define OPX_BTN_R3              (1u << 15)
#define OPX_BTN_HOME            (1u << 16)
#define OPX_BTN_EXTRA           (1u << 17)
#define OPX_BTN_SHIFT_UP        (1u << 18)
#define OPX_BTN_SHIFT_DOWN      (1u << 19)

/* index into pressure[], and bit in the pressure mask */
#define OPX_PRESSURE_SOUTH      0
#define OPX_PRESSURE_EAST       1
#define OPX_PRESSURE_WEST       2
#define OPX_PRESSURE_NORTH      3
#define OPX_PRESSURE_L1         4
#define OPX_PRESSURE_R1         5
#define OPX_PRESSURE_UP         6
#define OPX_PRESSURE_DOWN       7
#define OPX_PRESSURE_LEFT       8
#define OPX_PRESSURE_RIGHT      9
#define OPX_PRESSURE_COUNT      10

/* analog axes a device has */
#define OPX_AXIS_LX             (1u << 0)
#define OPX_AXIS_LY             (1u << 1)
#define OPX_AXIS_RX             (1u << 2)
#define OPX_AXIS_RY             (1u << 3)
#define OPX_AXIS_LT             (1u << 4)
#define OPX_AXIS_RT             (1u << 5)
#define OPX_AXIS_STEER          (1u << 6)
#define OPX_AXIS_ACCEL          (1u << 7)
#define OPX_AXIS_BRAKE          (1u << 8)
#define OPX_AXIS_CLUTCH         (1u << 9)
#define OPX_AXIS_HANDBRAKE      (1u << 10)
#define OPX_AXIS_SHIFTER        (1u << 11)

/* feedback a device accepts */
#define OPX_FB_LARGE            (1u << 0)
#define OPX_FB_SMALL            (1u << 1)
#define OPX_FB_TRIGGERS         (1u << 2)
#define OPX_FB_FORCE            (1u << 3)
#define OPX_FB_SPRING           (1u << 4)
#define OPX_FB_DAMPER           (1u << 5)
#define OPX_FB_FRICTION         (1u << 6)
#define OPX_FB_ADAPTIVE         (1u << 7)
#define OPX_FB_PERIODIC         (1u << 8)

/* connection */
#define OPX_CONN_USB            0
#define OPX_CONN_BT_CLASSIC     1
#define OPX_CONN_BT_LE          2
#define OPX_CONN_VIRTUAL        3

/* how the buttons are labelled */
#define OPX_FAMILY_UNKNOWN      0
#define OPX_FAMILY_XBOX         1
#define OPX_FAMILY_PLAYSTATION  2
#define OPX_FAMILY_NINTENDO     3

/* which controller it is, or behaves as. controllers/models.json has the same
 * list; new models are added at the end of a group. */
#define OPX_MODEL_UNKNOWN         0
#define OPX_MODEL_XBOX            0x0101
#define OPX_MODEL_XBOX_360        0x0102
#define OPX_MODEL_XBOX_ONE        0x0103
#define OPX_MODEL_XBOX_ONE_S      0x0104
#define OPX_MODEL_XBOX_SERIES     0x0105
#define OPX_MODEL_XBOX_ELITE      0x0106
#define OPX_MODEL_XBOX_ELITE_2    0x0107
#define OPX_MODEL_XBOX_ADAPTIVE   0x0108
#define OPX_MODEL_PS2             0x0202
#define OPX_MODEL_PS3             0x0203
#define OPX_MODEL_PS4             0x0204
#define OPX_MODEL_PS5             0x0205
#define OPX_MODEL_PS5_EDGE        0x0206
#define OPX_MODEL_PS5_ACCESS      0x0207
#define OPX_MODEL_SWITCH          0x0301
#define OPX_MODEL_SWITCH_PRO      0x0302
#define OPX_MODEL_SWITCH_JOYCONS  0x0303
#define OPX_MODEL_SWITCH_JOYCON_L 0x0304
#define OPX_MODEL_SWITCH_JOYCON_R 0x0305
#define OPX_MODEL_SWITCH2_PRO     0x0306
#define OPX_MODEL_SWITCH2         0x0307
#define OPX_MODEL_SWITCH_N64      0x0308
#define OPX_MODEL_SWITCH_SNES     0x0309
#define OPX_MODEL_SWITCH_GENESIS  0x030A
#define OPX_MODEL_GAMECUBE        0x030B
#define OPX_MODEL_STEAM           0x0401
#define OPX_MODEL_STEAM_DECK      0x0402
#define OPX_MODEL_STEAM_2         0x0403
#define OPX_MODEL_STADIA          0x0404
#define OPX_MODEL_LUNA            0x0405
#define OPX_MODEL_SHIELD          0x0406
#define OPX_MODEL_EIGHTBITDO      0x0407
#define OPX_MODEL_HORI_STEAM      0x0408
#define OPX_MODEL_LOGITECH_F      0x0409
#define OPX_MODEL_EIGHTBITDO_PC   0x040A

typedef struct {
    uint32_t sequence;
    uint32_t time;
    uint8_t  connected;         /* one bit per slot */
    uint8_t  reserved0;
    uint16_t status;            /* low half of STATUS */
    uint32_t reserved1[4];
    uint32_t sequence_end;
} opx_header_t;

typedef struct {
    uint8_t  type;
    uint8_t  flags;
    uint16_t connection;
    union {
        struct {                /* gamepad, wheel, flight stick */
            uint32_t buttons;
            int16_t  lx, ly, rx, ry;
            uint16_t lt, rt;
            int16_t  steer;
            uint16_t accel, brake, clutch, handbrake;
            int8_t   gear;
            uint8_t  hat;
            uint8_t  pressure[12];
            int16_t  gyro[3], motion[3];
        } pad;
        struct {
            uint32_t buttons;
            int32_t  x, y, wheel;
        } mouse;
        struct {                /* any other device, in its own order */
            uint32_t buttons;
            int16_t  axis[12];
        } other;
        uint8_t keys[32];       /* keyboard: bit (code & 7) of byte code / 8 */
        uint8_t bytes[52];
    };
    uint32_t report_time;
    uint16_t report_count;
    uint16_t reserved;
} opx_record_t;

typedef struct {
    opx_header_t header;
    opx_record_t slot[OPX_SLOTS];
} opx_snapshot_t;

typedef struct {
    uint8_t  type;
    uint8_t  link;              /* OPX_CONN_... */
    uint16_t connection;
    uint16_t vendor, product;
    uint32_t buttons;
    uint16_t axes;
    uint16_t pressure;
    uint8_t  pressure_bits;
    uint8_t  axis_bits;
    uint16_t feedback;
    uint16_t steer_range;
    uint16_t interval;          /* 0.1 ms */
    uint8_t  port;              /* N64 controller port it also plays as, 0 if none */
    uint8_t  family;            /* OPX_FAMILY_... */
    uint16_t model;             /* OPX_MODEL_..., 0 if unknown */
    uint8_t  reserved0[36];
    char     name[32];
    uint8_t  reserved1[30];
    uint16_t connection_end;
} opx_info_t;

typedef struct {
    uint16_t large, small;
    uint16_t trigger_left, trigger_right;
    int16_t  force;
    int16_t  spring_center;
    uint16_t spring, damper, friction;
    uint8_t  adaptive_mode[2];
    uint8_t  adaptive[2][3];    /* start, end, strength */
    uint16_t periodic;
    uint16_t periodic_rate;     /* 0.1 Hz */
    uint8_t  reserved[34];
} opx_feedback_t;

#ifdef __cplusplus
#define OPX_CHECK(c) static_assert(c, #c)
#else
#define OPX_CHECK(c) _Static_assert(c, #c)
#endif
OPX_CHECK(sizeof(opx_header_t) == 32);
OPX_CHECK(sizeof(opx_record_t) == 64);
OPX_CHECK(sizeof(opx_snapshot_t) == 544);
OPX_CHECK(sizeof(opx_info_t) == 128);
OPX_CHECK(sizeof(opx_feedback_t) == 64);

#endif
