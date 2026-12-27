/* Virtual OPX, see opx_dev.h. SPDX-License-Identifier: MIT */
#include "opx_dev.h"
#include <string.h>

static void put16(uint8_t* b, uint16_t v) { b[0] = (uint8_t)(v >> 8); b[1] = (uint8_t)v; }
static void put32(uint8_t* b, uint32_t v) { put16(b, (uint16_t)(v >> 16)); put16(b + 2, (uint16_t)v); }
static uint16_t get16(const uint8_t* b) { return (uint16_t)(b[0] << 8 | b[1]); }

static uint32_t status(const opx_dev_t* d)
{
    return OPX_STATUS_READY | (d->changed ? OPX_STATUS_CHANGED : 0) | (d->error ? OPX_STATUS_ERROR : 0);
}

static void stop(opx_dev_t* d, unsigned slots)
{
    slots &= d->running;
    for (int i = 0; i < OPX_SLOTS; i++)
        if (slots >> i & 1) memset(d->feedback[i], 0, sizeof d->feedback[i]);
    d->running &= (uint8_t)~slots;
    d->dirty |= (uint8_t)slots;
}

/* what CONTROL's reset does, too: everything but the lock */
static void defaults(opx_dev_t* d)
{
    stop(d, 0xFF);
    memset(d->window, 0, sizeof d->window);
    d->error = OPX_ERROR_NONE;
    d->timeout = OPX_TIMEOUT_DEFAULT;
}

void opx_dev_reset(opx_dev_t* d)
{
    defaults(d);
    d->unlocked = d->key_stage = 0;
    d->cursor = 0; d->high = 0;
    d->changed = d->connected != 0;
}

/* ---- bus ---- */

int opx_dev_address(opx_dev_t* d, uint32_t address)
{
    if (!d->plugged || address - OPX_BASE >= OPX_WINDOW_SIZE) return 0;
    d->cursor = (address - OPX_BASE) & ~1u;
    if (d->unlocked && d->cursor == OPX_AREA_SNAPSHOT) memcpy(d->held, d->newest, sizeof d->held);
    return 1;
}

static uint32_t read_register(const opx_dev_t* d, uint32_t reg)
{
    uint32_t n = 0;
    switch (reg) {
    case OPX_REG_ID:       return OPX_ID;
    case OPX_REG_ID_INV:   return OPX_ID_INV;
    case OPX_REG_VERSION:  return (uint32_t)OPX_PROTOCOL_MAJOR << 24 | OPX_PROTOCOL_MINOR << 16 | (d->build & 0xFFFF);
    case OPX_REG_HARDWARE: return 0;                    /* board type 0: virtual */
    case OPX_REG_CAPS:     return OPX_CAP_RUMBLE | OPX_SLOTS << 8;
    case OPX_REG_STATUS:   return status(d);
    case OPX_REG_DEVICES:
        for (int i = 0; i < OPX_SLOTS; i++) n += d->connected >> i & 1;
        return n << 8 | d->connected;
    case OPX_REG_SEQUENCE: return d->sequence;
    case OPX_REG_TIME:     return d->time;
    case OPX_REG_ERROR:    return d->error;
    case OPX_REG_FEEDBACK_TIMEOUT: return d->timeout;
    default:               return 0;
    }
}

int opx_dev_read(opx_dev_t* d, uint16_t* data)
{
    uint32_t o = d->cursor;
    d->cursor = (o + 2) & (OPX_WINDOW_SIZE - 1);
    if (!d->plugged || !d->unlocked) return 0;
    if (o < 0x100) {
        uint32_t w = read_register(d, o & ~3u);
        *data = (uint16_t)(o & 2 ? w : w >> 16);
    }
    else if (o - OPX_AREA_SNAPSHOT < sizeof d->held) *data = get16(d->held + (o - OPX_AREA_SNAPSHOT));
    else if (o - OPX_AREA_INFO < sizeof d->info)     *data = get16(&d->info[0][0] + (o - OPX_AREA_INFO));
    else *data = 0;
    return 1;
}

static void write_register(opx_dev_t* d, uint32_t reg, uint32_t v)
{
    if (reg == OPX_REG_KEY) {                           /* the only one that listens while locked */
        if (v == OPX_KEY_LOCK) { stop(d, 0xFF); d->unlocked = 0; }
        else if (v == OPX_KEY_2 && d->key_stage && !d->unlocked) { defaults(d); d->unlocked = 1; }
        d->key_stage = v == OPX_KEY_1;
        return;
    }
    if (!d->unlocked) { d->key_stage = 0; return; }
    switch (reg) {
    case OPX_REG_CONTROL:
        if (v & OPX_CONTROL_RESET) defaults(d);
        if (v & OPX_CONTROL_ACK_CHANGED) d->changed = 0;
        if (v & OPX_CONTROL_ACK_ERROR) d->error = OPX_ERROR_NONE;
        if (v & OPX_CONTROL_STOP) stop(d, 0xFF);
        break;
    case OPX_REG_FEEDBACK_GO:
        v &= 0xFF;
        if (v & ~(uint32_t)d->connected) d->error = OPX_ERROR_FEEDBACK_SLOT;
        for (int i = 0; i < OPX_SLOTS; i++) {
            if (!((v & d->connected) >> i & 1)) continue;
            memcpy(d->feedback[i], d->window[i], sizeof d->feedback[i]);
            d->running |= (uint8_t)(1 << i);
            d->dirty |= (uint8_t)(1 << i);
        }
        d->last_go = d->time;
        break;
    case OPX_REG_FEEDBACK_TIMEOUT:
        d->timeout = v == 0 ? OPX_TIMEOUT_DEFAULT : v > OPX_TIMEOUT_MAX ? OPX_TIMEOUT_MAX : v;
        break;
    }
}

void opx_dev_write(opx_dev_t* d, uint16_t data)
{
    uint32_t o = d->cursor;
    d->cursor = (o + 2) & (OPX_WINDOW_SIZE - 1);
    if (!d->plugged) return;
    if (o < 0x100) {                                    /* registers take whole words */
        if (o & 2) write_register(d, o & ~3u, (uint32_t)d->high << 16 | data);
        else d->high = data;
    }
    else if (d->unlocked && o - OPX_AREA_FEEDBACK < sizeof d->window) put16(&d->window[0][0] + (o - OPX_AREA_FEEDBACK), data);
}

void opx_dev_time(opx_dev_t* d, uint32_t now)
{
    d->time = now;
    if (d->running && now - d->last_go >= d->timeout * 1000) stop(d, 0xFF);
}

/* ---- host ---- */

void opx_dev_plug(opx_dev_t* d, int on)
{
    if (!on) { stop(d, 0xFF); d->unlocked = d->key_stage = 0; }
    d->plugged = on != 0;
}

void opx_dev_connect(opx_dev_t* d, int slot, const opx_info_t* info)
{
    if (slot < 0 || slot >= OPX_SLOTS) return;
    uint8_t* b = d->info[slot];
    uint16_t count = ++d->connections[slot];
    stop(d, 1u << slot);
    memset(b, 0, sizeof d->info[slot]);
    b[0] = info->type; b[1] = info->link;
    put16(b + 2, count);
    put16(b + 4, info->vendor); put16(b + 6, info->product);
    put32(b + 8, info->buttons);
    put16(b + 12, info->axes); put16(b + 14, info->pressure);
    b[16] = info->pressure_bits; b[17] = info->axis_bits;
    put16(b + 18, info->feedback);
    put16(b + 20, info->steer_range); put16(b + 22, info->interval);
    b[24] = info->port; b[25] = info->family; put16(b + 26, info->model);
    memcpy(b + 64, info->name, 32);
    put16(b + 126, count);

    memset(d->next[slot], 0, sizeof d->next[slot]);     /* connected, no report yet */
    d->next[slot][0] = info->type;
    d->next[slot][1] = OPX_FLAG_CONNECTED;
    put16(d->next[slot] + 2, count);
    d->reports[slot] = 0;
    d->connected |= (uint8_t)(1 << slot);
    d->changed = 1;
}

void opx_dev_disconnect(opx_dev_t* d, int slot)
{
    if (slot < 0 || slot >= OPX_SLOTS || !(d->connected >> slot & 1)) return;
    stop(d, 1u << slot);
    d->connected &= (uint8_t)~(1 << slot);
    memset(d->next[slot], 0, sizeof d->next[slot]);
    memset(d->info[slot], 0, sizeof d->info[slot]);
    d->changed = 1;
}

void opx_dev_report(opx_dev_t* d, int slot, const opx_record_t* r)
{
    if (slot < 0 || slot >= OPX_SLOTS || !(d->connected >> slot & 1)) return;
    uint8_t* b = d->next[slot];
    uint8_t type = d->info[slot][0];
    uint16_t mask = get16(d->info[slot] + 14);
    memset(b + 4, 0, 60);
    b[1] = r->flags | OPX_FLAG_CONNECTED;
    switch (type) {
    case OPX_TYPE_KEYBOARD:
        memcpy(b + 4, r->keys, 32);
        break;
    case OPX_TYPE_MOUSE:
        put32(b + 4, r->mouse.buttons);
        put32(b + 8, (uint32_t)r->mouse.x); put32(b + 12, (uint32_t)r->mouse.y); put32(b + 16, (uint32_t)r->mouse.wheel);
        break;
    case OPX_TYPE_OTHER:
        put32(b + 4, r->other.buttons);
        for (int i = 0; i < 12; i++) put16(b + 8 + 2 * i, (uint16_t)r->other.axis[i]);
        break;
    default:
        put32(b + 4, r->pad.buttons);
        put16(b + 8, (uint16_t)r->pad.lx);  put16(b + 10, (uint16_t)r->pad.ly);
        put16(b + 12, (uint16_t)r->pad.rx); put16(b + 14, (uint16_t)r->pad.ry);
        put16(b + 16, r->pad.lt); put16(b + 18, r->pad.rt);
        put16(b + 20, (uint16_t)r->pad.steer);
        put16(b + 22, r->pad.accel); put16(b + 24, r->pad.brake);
        put16(b + 26, r->pad.clutch); put16(b + 28, r->pad.handbrake);
        b[30] = (uint8_t)r->pad.gear; b[31] = r->pad.hat;
        for (int i = 0; i < OPX_PRESSURE_COUNT; i++) b[32 + i] = mask >> i & 1 ? r->pad.pressure[i] : 0;
        for (int i = 0; i < 3; i++) { put16(b + 44 + 2 * i, (uint16_t)r->pad.gyro[i]); put16(b + 50 + 2 * i, (uint16_t)r->pad.motion[i]); }
    }
    put32(b + 56, d->time);
    put16(b + 60, ++d->reports[slot]);
}

void opx_dev_publish(opx_dev_t* d)
{
    uint8_t* h = d->newest;
    memset(h, 0, 32);
    put32(h, ++d->sequence);
    put32(h + 4, d->time);
    h[8] = d->connected;
    put16(h + 10, (uint16_t)status(d));
    put32(h + 28, d->sequence);
    memcpy(h + 32, d->next, sizeof d->next);
}

int opx_dev_feedback(opx_dev_t* d, int slot, opx_feedback_t* f)
{
    if (slot < 0 || slot >= OPX_SLOTS || !(d->dirty >> slot & 1)) return 0;
    const uint8_t* b = d->feedback[slot];
    d->dirty &= (uint8_t)~(1 << slot);
    memset(f, 0, sizeof *f);
    f->large = get16(b); f->small = get16(b + 2);
    f->trigger_left = get16(b + 4); f->trigger_right = get16(b + 6);
    f->force = (int16_t)get16(b + 8); f->spring_center = (int16_t)get16(b + 10);
    f->spring = get16(b + 12); f->damper = get16(b + 14); f->friction = get16(b + 16);
    memcpy(f->adaptive_mode, b + 18, 2); memcpy(f->adaptive, b + 20, 6);
    f->periodic = get16(b + 26); f->periodic_rate = get16(b + 28);
    return 1;
}
