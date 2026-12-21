/*
 * A minimal headless libretro frontend for testing the native NetCart core:
 * no window, no sound, buttons from a script, screenshots as PPM files.
 * Several copies run as separate processes and talk over real UDP, the way
 * RetroArch on several machines would.
 *
 *   cc -O2 -o libretro-headless libretro-headless.c -ldl
 *   ./libretro-headless <core.so> <rom> <script> <outdir> [name]
 *
 * The script is a text file, one step per line:
 *   wait N            run N frames
 *   press BUTTON      hold an N64 button for 4 frames, then release for 4
 *                     (A B Z START UP DOWN LEFT RIGHT L R)
 *   shot TAG          save <outdir>/<TAG>.ppm
 *   say TEXT          print TEXT
 *   dump TAG          save the console's RDRAM as <outdir>/<TAG>.bin
 * The run ends after the last step.
 *
 * NC_OPTS="key=value;..." overrides any core option. NC_RDP, NC_RSP,
 * NC_CPUCORE and NC_NETCART are shorthands for the main ones.
 *
 * Core options are fixed for a software renderer (Angrylion RDP, ParaLLEl
 * RSP), which needs no GPU. The core's log goes to stdout.
 */
#include <dlfcn.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <execinfo.h>
#include <signal.h>
#include <sys/mman.h>
#include <unistd.h>
#include "libretro.h"

static const char* g_name = "PLAYER";
static const char* g_dir = ".";
static unsigned g_fmt = RETRO_PIXEL_FORMAT_0RGB1555;
static const void* g_fb; static unsigned g_w, g_h; static size_t g_pitch;
static uint8_t* g_fbcopy; static size_t g_fbsize;
static uint16_t g_buttons;            /* RetroPad bits */
static unsigned long g_frame;

static void core_log(enum retro_log_level level, const char* fmt, ...)
{
    (void)level;
    va_list ap; va_start(ap, fmt);
    printf("[%6lu] ", g_frame); vprintf(fmt, ap);
    va_end(ap);
    fflush(stdout);
}

/* the core's own option defaults, from SET_CORE_OPTIONS_V2 */
static struct { const char *k, *v; } g_defaults[512]; static int g_ndefaults;

static const char* option(const char* key)
{
    const struct { const char *k, *v; } opts[] = {
        { "mupen64plus-rdp-plugin", getenv("NC_RDP") ? getenv("NC_RDP") : "angrylion" },
        { "mupen64plus-rsp-plugin", getenv("NC_RSP") ? getenv("NC_RSP") : "parallel" },
        { "mupen64plus-cpucore", getenv("NC_CPUCORE") ? getenv("NC_CPUCORE") : "cached_interpreter" },
        { "mupen64plus-netcart", getenv("NC_NETCART") ? getenv("NC_NETCART") : "enabled" },
        { "mupen64plus-netcart-port", "6464" },
                        { "mupen64plus-pak1", "none" },
    };
    /* NC_OPTS="key=value;key=value" overrides any core option */
    static char buf[4096]; const char* e = getenv("NC_OPTS");
    if (e) {
        size_t kl = strlen(key);
        for (const char* p = e; *p; ) {
            const char* end = strchr(p, ';'); if (!end) end = p + strlen(p);
            if ((size_t)(end - p) > kl && !strncmp(p, key, kl) && p[kl] == '=') {
                size_t n = (size_t)(end - p) - kl - 1; if (n >= sizeof(buf)) n = sizeof(buf) - 1;
                memcpy(buf, p + kl + 1, n); buf[n] = 0; return buf;
            }
            p = *end ? end + 1 : end;
        }
    }
    for (size_t i = 0; i < sizeof(opts) / sizeof(opts[0]); i++) if (!strcmp(opts[i].k, key)) return opts[i].v;
    for (int i = 0; i < g_ndefaults; i++) if (!strcmp(g_defaults[i].k, key)) return g_defaults[i].v;
    return NULL;
}

static retro_time_t perf_time_usec(void)
{
    struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts);
    return (retro_time_t)ts.tv_sec * 1000000 + ts.tv_nsec / 1000;
}
static uint64_t perf_cpu_features(void) { return 0; }
static retro_perf_tick_t perf_counter(void) { return (retro_perf_tick_t)perf_time_usec(); }
static void perf_noop(struct retro_perf_counter* c) { (void)c; }
static void perf_log(void) {}

static bool environment(unsigned cmd, void* data)
{
    switch (cmd) {
    case RETRO_ENVIRONMENT_GET_LOG_INTERFACE: ((struct retro_log_callback*)data)->log = core_log; return true;
    case RETRO_ENVIRONMENT_SET_PIXEL_FORMAT: g_fmt = *(const enum retro_pixel_format*)data; return true;
    case RETRO_ENVIRONMENT_GET_SYSTEM_DIRECTORY:
    case RETRO_ENVIRONMENT_GET_SAVE_DIRECTORY: *(const char**)data = g_dir; return true;
    case RETRO_ENVIRONMENT_GET_USERNAME: *(const char**)data = g_name; return true;
    case RETRO_ENVIRONMENT_GET_VARIABLE: {
        struct retro_variable* v = data;
        v->value = option(v->key);
        return v->value != NULL;
    }
    case RETRO_ENVIRONMENT_GET_CORE_OPTIONS_VERSION: *(unsigned*)data = 2; return true;
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2: {
        const struct retro_core_options_v2* o = data;
        for (const struct retro_core_option_v2_definition* d = o->definitions; d && d->key && g_ndefaults < 512; d++) {
            g_defaults[g_ndefaults].k = d->key;
            g_defaults[g_ndefaults].v = d->default_value ? d->default_value : d->values[0].value;
            g_ndefaults++;
        }
        return true;
    }
    case RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2_INTL:
        return environment(RETRO_ENVIRONMENT_SET_CORE_OPTIONS_V2, ((struct retro_core_options_v2_intl*)data)->us);
    case RETRO_ENVIRONMENT_GET_VARIABLE_UPDATE: *(bool*)data = false; return true;
    case RETRO_ENVIRONMENT_GET_INPUT_BITMASKS: return true;
    case RETRO_ENVIRONMENT_SET_MESSAGE: printf("[%6lu] message: %s\n", g_frame, ((const struct retro_message*)data)->msg); return true;
    case RETRO_ENVIRONMENT_GET_CAN_DUPE: *(bool*)data = true; return true;
    case RETRO_ENVIRONMENT_GET_PERF_INTERFACE: {
        struct retro_perf_callback* cb = data;
        memset(cb, 0, sizeof(*cb));
        cb->get_time_usec = perf_time_usec; cb->get_cpu_features = perf_cpu_features;
        cb->get_perf_counter = perf_counter; cb->perf_register = perf_noop;
        cb->perf_start = perf_noop; cb->perf_stop = perf_noop; cb->perf_log = perf_log;
        return true;
    }
    default: return false;
    }
}

static void video(const void* data, unsigned w, unsigned h, size_t pitch)
{
    if (!data) return;
    size_t need = (size_t)h * pitch;
    if (need > g_fbsize) { g_fbcopy = realloc(g_fbcopy, need); g_fbsize = need; }
    memcpy(g_fbcopy, data, need);
    g_fb = g_fbcopy; g_w = w; g_h = h; g_pitch = pitch;
}
static void audio(int16_t l, int16_t r) { (void)l; (void)r; }
static size_t audio_batch(const int16_t* d, size_t n) { (void)d; return n; }
static void input_poll(void) {}
static int16_t input_state(unsigned port, unsigned device, unsigned index, unsigned id)
{
    if (port != 0 || device != RETRO_DEVICE_JOYPAD || index) return 0;
    if (id == RETRO_DEVICE_ID_JOYPAD_MASK) return (int16_t)g_buttons;
    return (g_buttons >> id) & 1;
}

static void shot(const char* tag)
{
    if (!g_fb) return;
    char path[1024]; snprintf(path, sizeof(path), "%s/%s.ppm", g_dir, tag);
    FILE* f = fopen(path, "wb"); if (!f) return;
    fprintf(f, "P6\n%u %u\n255\n", g_w, g_h);
    for (unsigned y = 0; y < g_h; y++) for (unsigned x = 0; x < g_w; x++) {
        const uint8_t* row = (const uint8_t*)g_fb + y * g_pitch;
        uint8_t rgb[3];
        if (g_fmt == RETRO_PIXEL_FORMAT_XRGB8888) { uint32_t p = ((const uint32_t*)row)[x]; rgb[0] = p >> 16; rgb[1] = p >> 8; rgb[2] = p; }
        else if (g_fmt == RETRO_PIXEL_FORMAT_RGB565) { uint16_t p = ((const uint16_t*)row)[x]; rgb[0] = (p >> 11) << 3; rgb[1] = ((p >> 5) & 63) << 2; rgb[2] = (p & 31) << 3; }
        else { uint16_t p = ((const uint16_t*)row)[x]; rgb[0] = ((p >> 10) & 31) << 3; rgb[1] = ((p >> 5) & 31) << 3; rgb[2] = (p & 31) << 3; }
        fwrite(rgb, 1, 3, f);
    }
    fclose(f);
}

/* debugging: "protect START END" makes that RDRAM range read-only and
 * prints a backtrace of whatever writes to it */
static void segv(int sig)
{
    void* bt[64]; int n = backtrace(bt, 64);
    fprintf(stderr, "*** write to protected RDRAM (signal %d), frame %lu\n", sig, g_frame);
    backtrace_symbols_fd(bt, n, 2);
    _exit(3);
}

static unsigned button_bit(const char* b)
{
    /* RetroPad bits as Mupen64Plus-Next maps them to the N64 pad */
    if (!strcmp(b, "A")) return RETRO_DEVICE_ID_JOYPAD_B;
    if (!strcmp(b, "B")) return RETRO_DEVICE_ID_JOYPAD_Y;
    if (!strcmp(b, "Z")) return RETRO_DEVICE_ID_JOYPAD_L2;
    if (!strcmp(b, "START")) return RETRO_DEVICE_ID_JOYPAD_START;
    if (!strcmp(b, "UP")) return RETRO_DEVICE_ID_JOYPAD_UP;
    if (!strcmp(b, "DOWN")) return RETRO_DEVICE_ID_JOYPAD_DOWN;
    if (!strcmp(b, "LEFT")) return RETRO_DEVICE_ID_JOYPAD_LEFT;
    if (!strcmp(b, "RIGHT")) return RETRO_DEVICE_ID_JOYPAD_RIGHT;
    if (!strcmp(b, "L")) return RETRO_DEVICE_ID_JOYPAD_L;
    if (!strcmp(b, "R")) return RETRO_DEVICE_ID_JOYPAD_R;
    fprintf(stderr, "unknown button %s\n", b); exit(2);
}

#define SYM(name) do { *(void**)&p_##name = dlsym(h, #name); if (!p_##name) { fprintf(stderr, "core lacks %s\n", #name); return 1; } } while (0)

int main(int argc, char** argv)
{
    if (argc < 5) { fprintf(stderr, "usage: %s <core.so> <rom> <script> <outdir> [name]\n", argv[0]); return 2; }
    g_dir = argv[4]; if (argc > 5) g_name = argv[5];
    mkdir(g_dir, 0755);
    void* h = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
    if (!h) { fprintf(stderr, "%s\n", dlerror()); return 1; }
    void (*p_retro_set_environment)(retro_environment_t); void (*p_retro_set_video_refresh)(retro_video_refresh_t);
    void (*p_retro_set_audio_sample)(retro_audio_sample_t); void (*p_retro_set_audio_sample_batch)(retro_audio_sample_batch_t);
    void (*p_retro_set_input_poll)(retro_input_poll_t); void (*p_retro_set_input_state)(retro_input_state_t);
    void (*p_retro_init)(void); bool (*p_retro_load_game)(const struct retro_game_info*);
    void (*p_retro_run)(void); void (*p_retro_unload_game)(void); void (*p_retro_deinit)(void);
    void* (*p_retro_get_memory_data)(unsigned); size_t (*p_retro_get_memory_size)(unsigned);
    SYM(retro_set_environment); SYM(retro_set_video_refresh); SYM(retro_set_audio_sample); SYM(retro_set_audio_sample_batch);
    SYM(retro_set_input_poll); SYM(retro_set_input_state); SYM(retro_init); SYM(retro_load_game);
    SYM(retro_run); SYM(retro_unload_game); SYM(retro_deinit);
    SYM(retro_get_memory_data); SYM(retro_get_memory_size);

    p_retro_set_environment(environment);
    p_retro_set_video_refresh(video); p_retro_set_audio_sample(audio); p_retro_set_audio_sample_batch(audio_batch);
    p_retro_set_input_poll(input_poll); p_retro_set_input_state(input_state);
    p_retro_init();

    FILE* rf = fopen(argv[2], "rb"); if (!rf) { perror(argv[2]); return 1; }
    fseek(rf, 0, SEEK_END); long rs = ftell(rf); fseek(rf, 0, SEEK_SET);
    void* rom = malloc((size_t)rs); if (fread(rom, 1, (size_t)rs, rf) != (size_t)rs) return 1; fclose(rf);
    struct retro_game_info gi = { argv[2], rom, (size_t)rs, NULL };
    if (!p_retro_load_game(&gi)) { fprintf(stderr, "core refused the ROM\n"); return 1; }

    FILE* sf = fopen(argv[3], "r"); if (!sf) { perror(argv[3]); return 1; }
    char line[256];
    while (fgets(line, sizeof(line), sf)) {
        char cmd[32] = "", arg[200] = "";
        line[strcspn(line, "\r\n")] = 0;
        if (sscanf(line, "%31s %199[^\n]", cmd, arg) < 1 || cmd[0] == '#') continue;
        if (!strcmp(cmd, "wait")) { for (int n = atoi(arg); n > 0; n--) { p_retro_run(); g_frame++; } }
        else if (!strcmp(cmd, "press")) {
            g_buttons = (uint16_t)(1u << button_bit(arg));
            for (int n = 0; n < 4; n++) { p_retro_run(); g_frame++; }
            g_buttons = 0;
            for (int n = 0; n < 4; n++) { p_retro_run(); g_frame++; }
        }
        else if (!strcmp(cmd, "shot")) shot(arg);
        else if (!strcmp(cmd, "protect")) {
            unsigned long a = 0, b = 0; sscanf(arg, "%lx %lx", &a, &b);
            uint8_t* base = p_retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM);
            uintptr_t lo = ((uintptr_t)base + a + 4095) & ~(uintptr_t)4095, hi = ((uintptr_t)base + b) & ~(uintptr_t)4095;
            signal(SIGSEGV, segv);
            if (hi > lo && mprotect((void*)lo, hi - lo, PROT_READ)) perror("mprotect");
        }
        else if (!strcmp(cmd, "dump")) {
            char path[1024]; snprintf(path, sizeof(path), "%s/%s.bin", g_dir, arg);
            FILE* f = fopen(path, "wb");
            if (f) { fwrite(p_retro_get_memory_data(RETRO_MEMORY_SYSTEM_RAM), 1, p_retro_get_memory_size(RETRO_MEMORY_SYSTEM_RAM), f); fclose(f); }
        }
        else if (!strcmp(cmd, "say")) { printf("[%6lu] %s: %s\n", g_frame, g_name, arg); fflush(stdout); }
    }
    p_retro_unload_game();
    p_retro_deinit();
    return 0;
}
