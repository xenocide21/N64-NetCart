// A picture for the video encoder: from RGBX to NV12 (brightness for every
// pixel, color for every four), with a video's usual levels, BT.709. In one
// pass over the memory, 16 pixels of a row at a time, because it runs beside
// the emulator, which needs the memory's speed itself.
//
//   node scripts/yuv.js        builds it into renderer/yuv.js
#include <wasm_simd128.h>
typedef unsigned char u8; typedef unsigned u32;

// the sum of c.r * R + c.g * G + c.b * B for each of 4 pixels
static inline v128_t mix(v128_t p, int r, int g, int b) {
  const v128_t low = wasm_i16x8_splat(255);
  v128_t rb = wasm_v128_and(p, low), ga = wasm_u16x8_shr(p, 8);
  return wasm_i32x4_add(wasm_i32x4_dot_i16x8(rb, wasm_i16x8_make(r, b, r, b, r, b, r, b)),
                        wasm_i32x4_dot_i16x8(ga, wasm_i16x8_make(g, 0, g, 0, g, 0, g, 0)));
}
static inline v128_t bright(v128_t p) { return wasm_u32x4_shr(wasm_i32x4_add(mix(p, 47, 157, 16), wasm_i32x4_splat(16 * 256 + 128)), 8); }
static inline v128_t pairs(v128_t a, v128_t b) { return wasm_i32x4_add(wasm_i32x4_shuffle(a, b, 0, 2, 4, 6), wasm_i32x4_shuffle(a, b, 1, 3, 5, 7)); }
static inline v128_t color(v128_t a, v128_t b, int r, int g, int bl) {
  return wasm_i32x4_shr(wasm_i32x4_add(pairs(mix(a, r, g, bl), mix(b, r, g, bl)), wasm_i32x4_splat(128 * 512 + 256)), 9);
}

// Two rows of w pixels (a multiple of 16; a row's memory goes on that far).
static void rows(const u8 *a, const u8 *b, int w, u8 *ya, u8 *yb, u8 *uv) {
  for (int x = 0; x < w; x += 16, a += 64, b += 64, ya += 16, yb += 16, uv += 16) {
    v128_t p[4], q[4], m[4];
    for (int i = 0; i < 4; i++) { p[i] = wasm_v128_load(a + 16 * i); q[i] = wasm_v128_load(b + 16 * i); m[i] = wasm_u8x16_avgr(p[i], q[i]); }
    wasm_v128_store(ya, wasm_u8x16_narrow_i16x8(wasm_i16x8_narrow_i32x4(bright(p[0]), bright(p[1])), wasm_i16x8_narrow_i32x4(bright(p[2]), bright(p[3]))));
    wasm_v128_store(yb, wasm_u8x16_narrow_i16x8(wasm_i16x8_narrow_i32x4(bright(q[0]), bright(q[1])), wasm_i16x8_narrow_i32x4(bright(q[2]), bright(q[3]))));
    v128_t u = wasm_i16x8_narrow_i32x4(color(m[0], m[1], -26, -86, 112), color(m[2], m[3], -26, -86, 112));
    v128_t v = wasm_i16x8_narrow_i32x4(color(m[0], m[1], 112, -102, -10), color(m[2], m[3], 112, -102, -10));
    wasm_v128_store(uv, wasm_u8x16_narrow_i16x8(wasm_i16x8_shuffle(u, v, 0, 8, 1, 9, 2, 10, 3, 11), wasm_i16x8_shuffle(u, v, 4, 12, 5, 13, 6, 14, 7, 15)));
  }
}

// n rows (even) of w pixels at src; stride is the width of what comes out.
__attribute__((export_name("same"))) void same(const u8 *src, int w, int n, int stride, u8 *y, u8 *uv) {
  for (int i = 0; i < n; i += 2, src += 8 * w, y += 2 * stride, uv += stride) rows(src, src + 4 * w, stride, y, y + stride, uv);
}
// Every pixel twice across and down, so that a small picture keeps the color
// of each. row has room for one row of what comes out.
__attribute__((export_name("twice"))) void twice(const u32 *src, int w, int n, int stride, u8 *y, u8 *uv, u32 *row) {
  for (int i = 0; i < n; i++, src += w, y += 2 * stride, uv += stride) {
    for (int x = 0; x < w; x++) row[2 * x] = row[2 * x + 1] = src[x];
    rows((u8 *)row, (u8 *)row, stride, y, y + stride, uv);
  }
}
