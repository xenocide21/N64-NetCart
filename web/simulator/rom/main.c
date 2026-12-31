/* NetCart Demo: a small game that shows what NetCart does. Every console has a solid of its own; once a game has
 * started, each one sends where its solid is 30 times a second, and draws everyone's.
 *
 * Made to be light, because the simulator (web/simulator) runs four of these at once in a browser: no Z buffer (solids
 * are convex and drawn back to front), no textures but the text, no RSP sound. */
#include <libdragon.h>
#include <math.h>
#include <string.h>
#include "netcart.h"

#define GAME_ID   0x4E434454          /* "NCDT" */
#define GAME_VER  1
#define ARENA     100.0f              /* half the floor's side */
#define SIZE      13.0f               /* a solid's radius */
#define RATE      22050

enum { TITLE = 1, TEXT = 2 };
enum { WHITE, GREY, GREEN, YELLOW, P1, P2, P3, P4 };
enum { MENU, SEARCH, LOBBY, PLAY, LOST, NOCART };

static const color_t COLORS[8] = {
    { 74, 144, 255, 255 }, { 255, 92, 80, 255 }, { 70, 214, 130, 255 }, { 255, 196, 56, 255 },
    { 190, 110, 255, 255 }, { 255, 130, 200, 255 }, { 60, 220, 230, 255 }, { 240, 240, 245, 255 },
};
static const char *SHAPE[4] = { "CUBE", "PYRAMID", "CRYSTAL", "BALL" };

/* ---- solids ---- */
typedef struct { float v[12][3]; uint8_t f[20][3]; float n[20][3]; int nv, nf; } solid_t;
static solid_t solids[4];

static void face(solid_t *s, int a, int b, int c)
{
    float *p = s->v[a], *q = s->v[b], *r = s->v[c], u[3], w[3], n[3];
    for (int i = 0; i < 3; i++) { u[i] = q[i] - p[i]; w[i] = r[i] - p[i]; }
    n[0] = u[1] * w[2] - u[2] * w[1]; n[1] = u[2] * w[0] - u[0] * w[2]; n[2] = u[0] * w[1] - u[1] * w[0];
    float d = n[0] * p[0] + n[1] * p[1] + n[2] * p[2], l = sqrtf(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
    if (d < 0) l = -l;                /* outwards */
    for (int i = 0; i < 3; i++) s->n[s->nf][i] = n[i] / l;
    s->f[s->nf][0] = a; s->f[s->nf][1] = b; s->f[s->nf][2] = c; s->nf++;
}
static void vert(solid_t *s, float x, float y, float z) { float *v = s->v[s->nv++]; v[0] = x; v[1] = y; v[2] = z; }

static void make_solids(void)
{
    solid_t *s = &solids[0];
    for (int i = 0; i < 8; i++) vert(s, i & 1 ? .72f : -.72f, i & 2 ? .72f : -.72f, i & 4 ? .72f : -.72f);
    static const uint8_t q[6][4] = { {0,1,3,2}, {4,5,7,6}, {0,1,5,4}, {2,3,7,6}, {0,2,6,4}, {1,3,7,5} };
    for (int i = 0; i < 6; i++) { face(s, q[i][0], q[i][1], q[i][2]); face(s, q[i][0], q[i][2], q[i][3]); }
    s = &solids[1];
    vert(s, 0, 1.1f, 0); vert(s, -.8f, -.7f, -.8f); vert(s, .8f, -.7f, -.8f); vert(s, .8f, -.7f, .8f); vert(s, -.8f, -.7f, .8f);
    for (int i = 0; i < 4; i++) face(s, 0, 1 + i, 1 + (i + 1) % 4);
    face(s, 1, 2, 3); face(s, 1, 3, 4);
    s = &solids[2];
    vert(s, 0, 1.25f, 0); vert(s, 0, -1.0f, 0);
    for (int i = 0; i < 6; i++) vert(s, .8f * cosf(i * 1.0472f), .15f, .8f * sinf(i * 1.0472f));
    for (int i = 0; i < 6; i++) { face(s, 0, 2 + i, 2 + (i + 1) % 6); face(s, 1, 2 + i, 2 + (i + 1) % 6); }
    s = &solids[3];
    vert(s, 0, 1, 0); vert(s, 0, -1, 0);
    for (int i = 0; i < 5; i++) vert(s, .894f * cosf(i * 1.25664f), .447f, .894f * sinf(i * 1.25664f));
    for (int i = 0; i < 5; i++) vert(s, .894f * cosf((i + .5f) * 1.25664f), -.447f, .894f * sinf((i + .5f) * 1.25664f));
    for (int i = 0; i < 5; i++) {
        int j = (i + 1) % 5;
        face(s, 0, 2 + i, 2 + j); face(s, 1, 7 + i, 7 + j); face(s, 2 + i, 2 + j, 7 + i); face(s, 7 + i, 7 + j, 2 + j);
    }
}

/* ---- camera ---- */
static float eye[3], right[3], up[3], ahead[3];
#define LENS 260.0f

static void look(float ex, float ey, float ez, float tx, float ty, float tz)
{
    float d[3] = { tx - ex, ty - ey, tz - ez }, l = sqrtf(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
    eye[0] = ex; eye[1] = ey; eye[2] = ez;
    for (int i = 0; i < 3; i++) ahead[i] = d[i] / l;
    float h = sqrtf(ahead[0] * ahead[0] + ahead[2] * ahead[2]);
    right[0] = -ahead[2] / h; right[1] = 0; right[2] = ahead[0] / h;
    up[0] = right[1] * ahead[2] - right[2] * ahead[1];
    up[1] = right[2] * ahead[0] - right[0] * ahead[2];
    up[2] = right[0] * ahead[1] - right[1] * ahead[0];
}
static float project(const float *p, float *o)
{
    float x = p[0] - eye[0], y = p[1] - eye[1], z = p[2] - eye[2];
    float d = x * ahead[0] + y * ahead[1] + z * ahead[2], k = LENS / (d < 8 ? 8 : d);
    o[0] = 160 + k * (x * right[0] + z * right[2]);
    o[1] = 122 - k * (x * up[0] + y * up[1] + z * up[2]);
    return d;
}

static void shade_mode(void) { rdpq_set_mode_standard(); rdpq_mode_combiner(RDPQ_COMBINER_SHADE); }
static void flat_mode(void)
{
    rdpq_set_mode_standard(); rdpq_mode_combiner(RDPQ_COMBINER_FLAT); rdpq_mode_blender(RDPQ_BLENDER_MULTIPLY);
}

static void draw_solid(const float *at, float size, float yaw, float tilt, int shape, int color)
{
    solid_t *s = &solids[shape & 3];
    float cy = cosf(yaw), sy = sinf(yaw), ct = cosf(tilt), st = sinf(tilt), v[12][6];
    color_t c = COLORS[color & 7];
    for (int i = 0; i < s->nv; i++) {
        float *q = s->v[i], y = q[1] * ct - q[2] * st, z = q[1] * st + q[2] * ct;
        float w[3] = { at[0] + size * (q[0] * cy + z * sy), at[1] + size * y, at[2] + size * (z * cy - q[0] * sy) };
        project(w, v[i]);
    }
    for (int i = 0; i < s->nf; i++) {
        float *a = v[s->f[i][0]], *b = v[s->f[i][1]], *d = v[s->f[i][2]], *q = s->n[i];
        float y = q[1] * ct - q[2] * st, z = q[1] * st + q[2] * ct, n[3] = { q[0] * cy + z * sy, y, z * cy - q[0] * sy };
        float *p = s->v[s->f[i][0]], py = p[1] * ct - p[2] * st, pz = p[1] * st + p[2] * ct;
        float to = (eye[0] - at[0] - size * (p[0] * cy + pz * sy)) * n[0] + (eye[1] - at[1] - size * py) * n[1]
                 + (eye[2] - at[2] - size * (pz * cy - p[0] * sy)) * n[2];
        if (to <= 0) continue;
        /* the light hangs over the viewer's left shoulder, so every console sees a lit side */
        float l = -.45f * (n[0] * right[0] + n[2] * right[2]) + .75f * n[1] - .5f * (n[0] * ahead[0] + n[2] * ahead[2]);
        l = .38f + .62f * (l < 0 ? 0 : l > 1 ? 1 : l);
        float *t[3] = { a, b, d };
        for (int k = 0; k < 3; k++) {              /* a little lighter towards the top */
            float m = (l + (t[k] == a ? .0f : -.08f)) / 255.0f;
            t[k][2] = c.r * m; t[k][3] = c.g * m; t[k][4] = c.b * m; t[k][5] = 1;
        }
        rdpq_triangle(&TRIFMT_SHADE, a, b, d);
    }
}

static void draw_floor(void)
{
    static const float B[3] = { 11, 18, 32 };
    float v[7][7][6];
    for (int i = 0; i < 7; i++) for (int j = 0; j < 7; j++) {
        float p[3] = { (i - 3) * (ARENA + 14) / 3, 0, (j - 3) * (ARENA + 14) / 3 };
        project(p, v[i][j]);
        v[i][j][5] = 1;
    }
    shade_mode();
    for (int i = 0; i < 6; i++) for (int j = 0; j < 6; j++) {
        float *q[4] = { v[i][j], v[i + 1][j], v[i + 1][j + 1], v[i][j + 1] };
        for (int k = 0; k < 4; k++) {
            float a = ((k == 1 || k == 2) ? i + 1 : i) - 3, b = (k > 1 ? j + 1 : j) - 3;
            float g = 1 - (a * a + b * b) / 17, m = (i + j) & 1 ? 1.0f : .62f;
            if (g < .1f) g = .1f;
            q[k][2] = (B[0] + 40 * g * m) / 255; q[k][3] = (B[1] + 62 * g * m) / 255; q[k][4] = (B[2] + 112 * g * m) / 255;
        }
        rdpq_triangle(&TRIFMT_SHADE, q[0], q[1], q[2]);
        rdpq_triangle(&TRIFMT_SHADE, q[0], q[2], q[3]);
    }
}

static void draw_disc(float x, float z, float in, float out, color_t c)
{
    float a[2], b[2], d[2], e[2];
    rdpq_set_prim_color(c);
    for (int i = 0; i <= 12; i++) {
        float s = sinf(i * .5236f), k = cosf(i * .5236f);
        float p[3] = { x + in * k, .1f, z + in * s }, q[3] = { x + out * k, .1f, z + out * s };
        project(p, d); project(q, e);
        if (i) { rdpq_triangle(&TRIFMT_FILL, b, e, a); if (in > 0) rdpq_triangle(&TRIFMT_FILL, a, e, d); }
        memcpy(a, d, sizeof a); memcpy(b, e, sizeof b);
    }
}

/* ---- sound: a few notes, made on the CPU ---- */
static float note_hz[4], note_left[4], note_wait[4]; static uint32_t note_at[4];
static void chime(float a, float b, float c)
{
    float hz[3] = { a, b, c };
    for (int i = 0; i < 3; i++) { note_hz[i] = hz[i]; note_wait[i] = i * .09f * RATE; note_left[i] = hz[i] > 0 ? 1 : 0; note_at[i] = 0; }
}
static void blip(float hz) { note_hz[3] = hz; note_wait[3] = 0; note_left[3] = .6f; note_at[3] = 0; }
static void sound(void)
{
    while (audio_can_write()) {
        int n = audio_get_buffer_length();
        short *o = audio_write_begin();
        memset(o, 0, n * 4);
        for (int k = 0; k < 4; k++) {
            if (note_left[k] < .004f) continue;
            uint32_t step = (uint32_t)(note_hz[k] * (4294967296.0f / RATE));
            for (int i = 0; i < n; i++) {
                if (note_wait[k] > 0) { note_wait[k]--; continue; }
                int32_t t = (int32_t)note_at[k] >> 16; note_at[k] += step;
                t = (t < 0 ? -t : t) - 16384;                /* a triangle wave */
                int v = (int)(t * note_left[k] * .28f);
                o[i * 2] += v; o[i * 2 + 1] += v;
                note_left[k] *= .99965f;
            }
        }
        audio_write_end();
    }
}

/* ---- the game ---- */
typedef struct __attribute__((packed)) { uint8_t kind, seat, shape, color; uint16_t seq, hops; int16_t x, y, z, vx, vz; } packet_t;
typedef struct {
    bool here; float x, y, z, vx, vy, vz, tx, ty, tz, yaw, ring; int shape, color, hops, age; uint16_t seq;
} thing_t;

static thing_t things[4];
static int page = MENU, pick, seat, error, frame, got, got_now, sent_seq;
static unsigned peers_were;
static bool busy, scanned;
static float t60;

/* which of the four looks a player gets: by the number in names like PLAYER 2, or else by seat */
static int look_of(int i)
{
    net_player_t p;
    if (!net_player(i, &p)) return i;
    int n = strlen(p.name), d = n ? p.name[n - 1] - '1' : -1;
    return !strncmp(p.name, "PLAYER ", 7) && d >= 0 && d < 4 ? d : i;
}

static void put_thing(int i)
{
    thing_t *p = &things[i];
    float a = i * 1.5708f;
    memset(p, 0, sizeof *p);
    p->x = p->tx = 55 * sinf(a); p->z = p->tz = 55 * cosf(a); p->shape = p->color = look_of(i); p->ring = 1; p->here = true;
}

static void say(int font, int style, int align, float x, float y, const char *fmt, ...)
{
    char s[80]; va_list a; va_start(a, fmt); int n = vsnprintf(s, sizeof s, fmt, a); va_end(a);
    if (n > 79) n = 79;
    float x0 = align == ALIGN_CENTER ? x - 160 : align == ALIGN_RIGHT ? x - 320 : x;
    rdpq_text_printn(&(rdpq_textparms_t){ .style_id = style, .width = 320, .align = align }, font, (int)x0, (int)y, s, n);
}

static void begin_picture(surface_t *d)
{
    rdpq_attach(d, NULL);
    rdpq_set_mode_fill(RGBA32(11, 18, 32, 255));
    for (int i = 0; i < 12; i++) {                           /* the sky: bands, one fill each */
        rdpq_set_fill_color(RGBA32(11 + i, 18 + i * 2, 32 + i * 4, 255));
        rdpq_fill_rectangle(0, i * 20, 320, i * 20 + 20);
    }
}

static void title(void)
{
    say(TITLE, WHITE, ALIGN_CENTER, 160, 44, "NETCART DEMO");
}

static void leave_to(int p) { page = p; pick = 0; busy = false; scanned = false; }

static void menu(joypad_buttons_t b, surface_t *d)
{
    if (b.d_up || b.d_down) { pick = b.d_down; blip(520); }
    if (b.a || b.start) {
        if (pick == 0) { net_command(NC_HOST, 4, 0); chime(392, 494, 587); page = LOBBY; }
        else { blip(660); leave_to(SEARCH); }
        peers_were = 1;
    }
    begin_picture(d); shade_mode();
    look(0, 30, 120, 0, 2, 0);
    for (int i = 0; i < 4; i++) { float p[3] = { (i - 1.5f) * 34, 4, 0 }; draw_solid(p, SIZE, t60 * 1.1f + i, .35f, i, i); }
    title();
    say(TEXT, GREY, ALIGN_CENTER, 160, 62, "FOUR CONSOLES, ONE WORLD");
    say(TEXT, pick == 0 ? YELLOW : WHITE, ALIGN_CENTER, 160, 182, pick == 0 ? "> HOST A GAME <" : "HOST A GAME");
    say(TEXT, pick == 1 ? YELLOW : WHITE, ALIGN_CENTER, 160, 202, pick == 1 ? "> JOIN A GAME <" : "JOIN A GAME");
}

static void search(joypad_buttons_t b, surface_t *d)
{
    static bool joining; static int wait;
    int r = net_command_result(), n = net_lobby_count();
    if (!busy && (!scanned || (!n && ++wait > 30))) { net_command(NC_SCAN, 700, 0); busy = true; joining = false; wait = 0; }
    else if (busy && r != NET_RUNNING) {
        busy = false;
        if (joining) {
            if (r == NET_OK) { chime(392, 494, 587); page = LOBBY; peers_were = net_peers(); }
            else { error = r; scanned = false; }
        } else scanned = true;
    }
    n = scanned ? net_lobby_count() : 0;
    if (pick >= n) pick = 0;
    if (n && b.d_down) { pick = (pick + 1) % n; blip(520); }
    if (n && b.d_up) { pick = (pick + n - 1) % n; blip(520); }
    if (!busy && b.b) { blip(330); leave_to(MENU); }
    if (!busy && b.z) scanned = false;
    if (!busy && n && b.a) { blip(660); error = 0; net_command(NC_JOIN, pick, 0); busy = joining = true; }

    begin_picture(d); title();
    say(TEXT, GREY, ALIGN_CENTER, 160, 62, joining && busy ? "JOINING..." : n ? "GAMES NEARBY" : "SEARCHING...");
    for (int i = 0; i < n && i < 5; i++) {
        net_lobby_t l;
        if (!net_lobby(i, &l)) continue;
        say(TEXT, i == pick ? YELLOW : WHITE, ALIGN_LEFT, 40, 96 + i * 20, "%c %s", i == pick ? '>' : ' ', l.name);
        say(TEXT, l.in_game ? GREY : GREEN, ALIGN_RIGHT, 280, 96 + i * 20, l.in_game ? "PLAYING" : "%d/%d", l.players, l.max_players);
    }
    if (error) say(TEXT, YELLOW, ALIGN_CENTER, 160, 196, "%s", net_error_text(error));
    say(TEXT, GREY, ALIGN_CENTER, 160, 222, "A JOIN   Z SEARCH AGAIN   B BACK");
}

static void start_play(void)
{
    seat = net_node(); if (seat < 0) seat = 0;
    for (int i = 0; i < 4; i++) { if (net_peers() >> i & 1) put_thing(i); else things[i].here = false; }
    peers_were = net_peers(); got = got_now = 0; page = PLAY; chime(523, 659, 784);
}

static void lobby(joypad_buttons_t b, surface_t *d)
{
    unsigned peers = net_peers(), ready = net_ready_mask();
    bool host = net_is_host(), all = peers != 1 && (peers & ~ready) == 0;
    int me = net_node();
    if (peers & ~peers_were) chime(659, 880, 0);
    if (peers_were & ~peers) chime(440, 330, 0);
    peers_were = peers;
    if (b.b) { net_command(NC_LEAVE, 0, 0); blip(330); leave_to(MENU); }
    else if (b.start || b.a) {
        if (host) { if (all) net_command(NC_START, 0, 0); else blip(200); }
        else if (me >= 0) { blip(660); net_command(NC_READY, !(ready >> me & 1), 0); }
    }
    int s = net_state();
    if (s == NS_GAME) start_play();
    if (s == NS_ERROR) { error = net_error(); page = LOST; }

    begin_picture(d); shade_mode();
    look(0, 34, 150, 0, 4, 0);
    for (int i = 0; i < 4; i++) if (peers >> i & 1) {
        float p[3] = { (i - 1.5f) * 44, 6 + (ready >> i & 1 ? 3 * fabsf(sinf(t60 * 4 + i)) : 0), 0 };
        int k = look_of(i); draw_solid(p, SIZE + 2, t60 * 1.1f + i, .35f, k, k);
    }
    say(TITLE, WHITE, ALIGN_CENTER, 160, 38, "LOBBY");
    say(TEXT, GREY, ALIGN_CENTER, 160, 56, host ? "YOU ARE THE HOST" : "CONNECTED THROUGH NETCART");
    for (int i = 0; i < 4; i++) {
        net_player_t p; float x = 160 + (i - 1.5f) * 76;
        if (!net_player(i, &p)) { say(TEXT, GREY, ALIGN_CENTER, x, 124, "OPEN"); continue; }
        say(TEXT, P1 + look_of(i), ALIGN_CENTER, x, 162, "%.9s", p.name);
        say(TEXT, i == me ? WHITE : GREY, ALIGN_CENTER, x, 178, i == me ? "YOU" : i == 0 ? "HOST" : "");
        if (i) say(TEXT, p.ready ? GREEN : GREY, ALIGN_CENTER, x, 194, p.ready ? "READY" : "...");
    }
    if (host) say(TEXT, all ? YELLOW : GREY, ALIGN_CENTER, 160, 222, all ? "PRESS START" : peers == 1 ? "WAITING FOR PLAYERS" : "WAITING UNTIL ALL ARE READY");
    else say(TEXT, me >= 0 && ready >> me & 1 ? GREY : YELLOW, ALIGN_CENTER, 160, 222, me >= 0 && ready >> me & 1 ? "WAITING FOR THE HOST" : "PRESS A WHEN READY");
}

static void receive(void)
{
    packet_t p; int from;
    while (net_recv(&p, sizeof p, &from) == sizeof p) {
        got++;
        if (p.kind != 1 || from < 0 || from > 3 || from == seat) continue;
        thing_t *t = &things[from];
        if (!t->here) put_thing(from);
        if (t->seq && (int16_t)(p.seq - t->seq) <= 0) continue;           /* late */
        t->seq = p.seq; t->tx = p.x / 64.0f; t->ty = p.y / 64.0f; t->tz = p.z / 64.0f; t->vx = p.vx / 256.0f; t->vz = p.vz / 256.0f;
        if (t->hops != p.hops) { t->hops = p.hops; t->ring = 0; blip(300 + 60 * from); }
        t->shape = p.shape & 3; t->color = p.color & 7; t->age = 0;
    }
}

static void play(joypad_buttons_t b, joypad_inputs_t in, surface_t *d, bool cart)
{
    thing_t *me = &things[seat];
    float angle = seat * 1.5708f, ca = cosf(angle), sa = sinf(angle);
    float sx = in.stick_x / 80.0f, sy = in.stick_y / 80.0f, l = sqrtf(sx * sx + sy * sy);
    if (l < .12f) sx = sy = 0; else if (l > 1) { sx /= l; sy /= l; }
    float ax = sx * ca - sy * sa, az = -sx * sa - sy * ca;     /* as this console's camera sees it */
    me->vx += (ax * 1.7f - me->vx) * .09f; me->vz += (az * 1.7f - me->vz) * .09f;
    me->x += me->vx; me->z += me->vz;
    if (me->y <= 0 && b.a) { me->vy = 2.3f; me->hops++; me->ring = 0; blip(300 + 60 * seat); }
    me->y += me->vy; me->vy -= .11f; if (me->y <= 0) { me->y = 0; me->vy = 0; }
    if (b.b) { me->shape = (me->shape + 1) & 3; blip(700); }
    if (b.z) { me->color = (me->color + 1) & 7; blip(900); }
    if (cart) receive();
    unsigned peers = cart ? net_peers() : 1;
    if (peers_were & ~peers) chime(440, 330, 0);
    peers_were = peers;
    for (int i = 0; i < 4; i++) if (i != seat && things[i].here) {
        thing_t *t = &things[i];
        if (!(peers >> i & 1)) { t->here = false; continue; }
        if (t->age++ < 20) { t->tx += t->vx; t->tz += t->vz; }         /* it goes on until the next packet */
        t->x += (t->tx - t->x) * .35f; t->z += (t->tz - t->z) * .35f; t->y += (t->ty - t->y) * .45f;
        float dx = me->x - t->x, dz = me->z - t->z, q = dx * dx + dz * dz, near = SIZE * 1.7f;
        if (q < near * near && q > .01f && fabsf(me->y - t->y) < SIZE * 1.4f) {      /* each console moves only its own away */
            q = sqrtf(q); float k = (near - q) / q; me->x += dx * k * .5f; me->z += dz * k * .5f; me->vx += dx / q * .5f; me->vz += dz / q * .5f;
        }
    }
    if (me->x > ARENA) { me->x = ARENA; me->vx *= -.6f; } if (me->x < -ARENA) { me->x = -ARENA; me->vx *= -.6f; }
    if (me->z > ARENA) { me->z = ARENA; me->vz *= -.6f; } if (me->z < -ARENA) { me->z = -ARENA; me->vz *= -.6f; }
    if (cart && (frame & 1) == (seat & 1)) {
        if (!++sent_seq) sent_seq = 1;
        packet_t p = { 1, seat, me->shape, me->color, sent_seq, me->hops, me->x * 64, me->y * 64, me->z * 64, me->vx * 256, me->vz * 256 };
        net_send(NET_BROADCAST, &p, sizeof p);
    }
    if (cart) {
        if (net_is_host() && b.start) net_command(NC_END_GAME, 0, 0);
        if (b.l) { net_command(NC_LEAVE, 0, 0); leave_to(MENU); }
        int s = net_state();
        if (s == NS_HOSTING || s == NS_LOBBY) { page = LOBBY; chime(587, 494, 392); }
        if (s == NS_ERROR) { error = net_error(); page = LOST; }
    }

    static float cx, cz; cx += (me->x * .3f - cx) * .08f; cz += (me->z * .3f - cz) * .08f;
    look(cx + 200 * sa, 140, cz + 200 * ca, cx + 8 * sa, 0, cz + 8 * ca);
    begin_picture(d); draw_floor(); flat_mode();
    int order[4], n = 0; float far[4];
    for (int i = 0; i < 4; i++) if (things[i].here) {
        thing_t *t = &things[i];
        float p[3] = { t->x, 0, t->z }, o[2], z = project(p, o);
        draw_disc(t->x, t->z, 0, SIZE * (1 - t->y / 60), RGBA32(0, 0, 0, 110));
        if (t->ring < 1) {
            color_t c = COLORS[t->color]; c.a = 200 * (1 - t->ring);
            draw_disc(t->x, t->z, 8 + 34 * t->ring, 12 + 36 * t->ring, c); t->ring += .03f;
        }
        t->yaw += .03f + .02f * sqrtf(t->vx * t->vx + t->vz * t->vz);
        int k = n++; while (k && far[k - 1] < z) { far[k] = far[k - 1]; order[k] = order[k - 1]; k--; }
        far[k] = z; order[k] = i;
    }
    shade_mode();
    for (int k = 0; k < n; k++) {
        thing_t *t = &things[order[k]]; float p[3] = { t->x, t->y + SIZE + 1, t->z };
        draw_solid(p, SIZE, t->yaw, .2f, t->shape, t->color);
    }
    for (int k = 0; k < n; k++) {
        int i = order[k]; net_player_t who; float p[3] = { things[i].x, things[i].y + SIZE * 2.5f, things[i].z }, o[2];
        project(p, o); if (o[1] < 26) o[1] = 26;
        if (i == seat) say(TEXT, WHITE, ALIGN_CENTER, o[0], o[1], "YOU");
        else if (net_player(i, &who)) say(TEXT, P1 + look_of(i), ALIGN_CENTER, o[0], o[1], "%.12s", who.name);
    }
    static int pps, mark; if (frame - mark >= 60) { pps = got - got_now; got_now = got; mark = frame; }
    int count = __builtin_popcount(peers);
    if (cart) {
        say(TEXT, P1 + look_of(seat), ALIGN_LEFT, 14, 20, "P%d%s", look_of(seat) + 1, net_is_host() ? " HOST" : "");
        say(TEXT, GREY, ALIGN_RIGHT, 306, 20, "%d ONLINE  %d MS  %d PKT/S", count, net_rtt_ms(), pps);
    }
    say(TEXT, GREY, ALIGN_CENTER, 160, 230, "A HOP  B %s  Z COLOR%s", SHAPE[me->shape], net_is_host() ? "  START LOBBY" : "");
}

static void lost(joypad_buttons_t b, surface_t *d, bool cart)
{
    if (b.a || b.start) { if (cart) { net_clear_error(); error = 0; leave_to(MENU); } else { seat = 0; put_thing(0); page = PLAY; } }
    begin_picture(d); title();
    say(TEXT, YELLOW, ALIGN_CENTER, 160, 112, cart ? "%s" : "NO NETCART PLUGGED IN", net_error_text(error));
    say(TEXT, WHITE, ALIGN_CENTER, 160, 150, cart ? "PRESS A" : "PRESS A TO PLAY ALONE");
}

int main(void)
{
    /* with the kernel, waiting for the next picture costs the emulator next to nothing; the short sleep keeps ares from
     * a crash while the kernel starts */
    timer_init(); kernel_init(); kthread_sleep(TICKS_FROM_MS(1));
    display_init(RESOLUTION_320x240, DEPTH_16_BPP, 3, GAMMA_NONE, FILTERS_DISABLED);
    dfs_init(DFS_DEFAULT_LOCATION); joypad_init(); rdpq_init(); audio_init(RATE, 4);
    for (int i = TITLE; i <= TEXT; i++) {
        rdpq_font_t *f = rdpq_font_load(i == TITLE ? "rom:/title.font64" : "rom:/text.font64");
        static const color_t c[4] = { { 235, 240, 250, 255 }, { 139, 154, 179, 255 }, { 60, 207, 142, 255 }, { 255, 206, 84, 255 } };
        for (int k = 0; k < 8; k++) rdpq_font_style(f, k, &(rdpq_fontstyle_t){ .color = k < 4 ? c[k] : COLORS[k - 4] });
        rdpq_text_register_font(i, f);
    }
    make_solids();
    net_set_game(GAME_ID, GAME_VER);
    bool cart = net_present();
    if (!cart) page = NOCART;
    for (;;) {
        surface_t *d = display_get();
        joypad_poll();
        joypad_buttons_t b = joypad_get_buttons_pressed(JOYPAD_PORT_1);
        joypad_inputs_t in = joypad_get_inputs(JOYPAD_PORT_1);
        frame++; t60 = frame / 60.0f;
        switch (page) {
        case MENU: menu(b, d); break;
        case SEARCH: search(b, d); break;
        case LOBBY: lobby(b, d); break;
        case PLAY: play(b, in, d, cart); break;
        default: lost(b, d, cart); break;
        }
        rdpq_detach_show();
        sound();
    }
}
