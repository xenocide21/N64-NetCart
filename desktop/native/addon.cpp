// NetCart Desktop's native N64 engine: ares' Nintendo 64 core behind the same
// calls as the WebAssembly core (or_* and nc_*), so the app's JavaScript stays
// the same. native.js turns this into a "Module" object.
#include <n64/n64.hpp>
#include <mia/mia.hpp>
#include <mutex>
#include <thread>
#include <vector>
#include <nall/main.hpp>
#if defined(__APPLE__)
#include <dlfcn.h>
#endif
#include "node.hpp"
#include "netcart_dev.hpp"
#include "opx_dev.hpp"

namespace N = ares::Nintendo64;
static constexpr u32 HEAP = 48 << 20, FB = 16 << 20, AUDIO = 40 << 20, SRAM = 44 << 20;
static constexpr u32 SRAM_SIZE = 0x48800;  // laid out as mupen64plus' .srm: EEPROM, 4 paks, SRAM, flash
static u8* heap;

struct Host : ares::Platform {
  ares::Node::System root;
  std::shared_ptr<mia::Pak> game, system;
  ares::Node::Audio::Stream stream;
  std::mutex lock;
  std::vector<u32> shown; u32 w = 0, h = 0;
  u32 picture = 1;  // drawn at 1, 2 or 4 times the console's resolution
  u32 joy = 0; s16 stick[2][2] = {};
  u32 audioFrames = 0;

  auto attach(ares::Node::Object node) -> void override {
    if(auto s = node->cast<ares::Node::Audio::Stream>()) { stream = s; s->setResamplerFrequency(44100); }
  }
  auto pak(ares::Node::Object node) -> std::shared_ptr<vfs::directory> override {
    if(node->name() == "Nintendo 64") return system->pak;
    if(node->name() == "Nintendo 64 Cartridge") return game->pak;
    return {};
  }
  auto status(string_view message) -> void override { fprintf(stderr, "ares: %s\n", string{message}.data()); }
  auto video(ares::Node::Video::Screen, const u32* data, u32 pitch, u32 width, u32 height) -> void override {
    std::lock_guard<std::mutex> guard(lock);
    // The console's video output has twice the columns most games draw. At 4 times
    // that is 2560 of them: hand on the mean of each pair, half as much to copy.
    if(picture == 4) {
      width /= 2;
      shown.resize(width * height); w = width; h = height;
      for(u32 y = 0; y < height; y++) {
        const u32* in = data + y * (pitch / 4); u32* out = shown.data() + y * width;
        for(u32 x = 0; x < width; x++) {
          u32 a = in[x * 2], b = in[x * 2 + 1], c = (a & b) + ((a ^ b) >> 1 & 0x7f7f7f);
          out[x] = 0xff000000 | (c & 0xff) << 16 | (c & 0xff00) | (c >> 16 & 0xff);
        }
      }
      return;
    }
    shown.resize(width * height); w = width; h = height;
    for(u32 y = 0; y < height; y++) for(u32 x = 0; x < width; x++) {
      u32 c = data[y * pitch / 4 + x];
      shown[y * width + x] = 0xff000000 | (c & 0xff) << 16 | (c & 0xff00) | (c >> 16 & 0xff);
    }
  }
  auto audio(ares::Node::Audio::Stream s) -> void override {
    auto out = (s16*)(heap + AUDIO);
    while(s->pending()) {
      f64 v[2]; if(s->read(v) == 1) v[1] = v[0];
      if(audioFrames >= 0x80000) continue;
      for(u32 c : range(2)) out[audioFrames * 2 + c] = (s16)(max(-1.0, min(1.0, v[c])) * 32767.0);
      audioFrames++;
    }
  }
  auto input(ares::Node::Input::Input node) -> void override {
    auto name = node->name();
    if(auto axis = node->cast<ares::Node::Input::Axis>()) {
      if(name == "X-Axis") axis->setValue(stick[0][0]);
      if(name == "Y-Axis") axis->setValue(stick[0][1]);
    } else if(auto button = node->cast<ares::Node::Input::Button>()) {
      static const struct { const char* name; u32 bit; } map[] = {
        {"A", 0}, {"B", 1}, {"Start", 3}, {"Up", 4}, {"Down", 5}, {"Left", 6}, {"Right", 7},
        {"C-Down", 8}, {"C-Up", 9}, {"L", 2}, {"R", 13}, {"Z", 12}, {"C-Left", 10}, {"C-Right", 11}};
      for(auto& m : map) if(name == m.name) {
        bool on = joy >> m.bit & 1;
        if(m.bit == 8)  on |= stick[1][1] > 16384;
        if(m.bit == 9)  on |= stick[1][1] < -16384;
        if(m.bit == 10) on |= stick[1][0] < -16384;
        if(m.bit == 11) on |= stick[1][0] > 16384;
        button->setValue(on);
      }
    }
  }
} host;

static NetCartDevice netcart;
static OpxDevice opx;
static u8 sramShadow[SRAM_SIZE];

// the console's save memory <-> the .srm layout at SRAM
template<typename F> static auto eachSave(F f) -> void {
  auto& c = N::cartridge;
  if(c.eeprom) for(u32 i = 0; i < c.eeprom.size && i < 0x800; i++) f(c.eeprom, i, i);
  if(c.ram)    for(u32 i = 0; i < c.ram.size && i < 0x8000; i++) f(c.ram, i, 0x20800 + (i ^ 3));
  if(c.flash)  for(u32 i = 0; i < c.flash.size && i < 0x20000; i++) f(c.flash, i, 0x28800 + (i ^ 3));
}
static auto saveIn() -> void {     // the app changed it (loading a save)
  if(!memcmp(sramShadow, heap + SRAM, SRAM_SIZE)) return;
  eachSave([](auto& m, u32 i, u32 at) { m.template write<N::Byte>(i, heap[SRAM + at]); });
  memcpy(sramShadow, heap + SRAM, SRAM_SIZE);
}
static auto saveOut() -> void {
  eachSave([](auto& m, u32 i, u32 at) { heap[SRAM + at] = m.template read<N::Byte>(i); });
  memcpy(sramShadow, heap + SRAM, SRAM_SIZE);
}

static auto unload() -> void {
  if(!host.root) return;
  N::pi.detach(netcart);
  N::pi.detach(opx);
  host.root->unload();
  host.root.reset(); host.stream.reset(); host.game.reset(); host.system.reset();
  host.w = host.h = host.audioFrames = host.joy = 0; memset(host.stick, 0, sizeof host.stick);
  netcart.enabled = false; opx.d = {}; memset(sramShadow, 0, sizeof sramShadow);
}

// 1: running; 0: the ROM was refused; -1: no usable Vulkan
static auto load(const char* path, u32 picture, bool smooth, u32 speed) -> int {
  unload();
  host.picture = picture == 2 || picture == 4 ? picture : 1;
  ares::platform = &host;
  mia::setHomeLocation([] { return string{}; });
  mia::construct();
  host.game = mia::Medium::create("Nintendo 64");
  if(!(host.game->load(string{path}) == successful)) return 0;
  host.system = mia::System::create("Nintendo 64");
  if(!(host.system->load("") == successful)) return 0;
  N::option("Supersampling", "false");
  N::option("Enable GPU acceleration", "true");
  N::option("Disable Video Interface Processing", "false");
  N::option("Weave Deinterlacing", "true");
  N::option("Homebrew Mode", "false");
  N::option("Recompiler", "true");
  N::option("Expansion Pak", "true");
  // after the options, because each of them sets the second of these
  N::vulkan.internalUpscale = host.picture * (smooth && host.picture > 1 ? 2 : 1);   // up to 8
  N::vulkan.outputUpscale = host.picture;
  N::vulkan.overlap = (host.picture > 1 || speed > 1) && !getenv("NETCART_NO_OVERLAP");
  N::cpu.overclock = max(1u, min(4u, speed));
  // overclocked, the RSP gets a thread of its own where there are enough
  auto own = getenv("NETCART_RSP_THREAD");
  N::rsp.worker.wanted = own ? *own == '1' : speed > 1 && std::thread::hardware_concurrency() >= 6;
  if(!N::load(host.root, "[Nintendo] Nintendo 64 (NTSC)")) return 0;
  // ares starts Vulkan in the first frame; try it now, so the app can fall back
  N::vulkan.load(host.root); N::system._vulkanNeedsLoad = false;
  if(!N::vulkan.enable) { unload(); return -1; }
  if(auto port = host.root->find<ares::Node::Port>("Cartridge Slot")) { port->allocate(); port->connect(); }
  if(auto port = host.root->find<ares::Node::Port>("Controller Port 1")) { port->allocate("Gamepad"); port->connect(); }
  N::pi.attach(netcart, 2);
  N::pi.attach(opx, 3);
  host.root->power();
  netcart.power();
  opx.power();
  saveOut();
  return 1;
}

// call(name, a, b, c, d) -> number
static napi_value call(napi_env env, napi_callback_info info) {
  size_t n = 5; napi_value v[5]; napi_get_cb_info(env, info, &n, v, nullptr, nullptr);
  int32_t op = 0; int64_t a[4] = {}; napi_get_value_int32(env, v[0], &op);
  for(size_t i = 1; i < n; i++) napi_get_value_int64(env, v[i], &a[i - 1]);
  double r = 0;
  if(op != 0 && !host.root) op = -1;
  switch(op) {
  case 0: r = load((char*)heap + a[0], a[1], a[2], a[3]); break;
  case 1: {
    host.audioFrames = min(host.audioFrames, 0x70000u);
    saveIn();
    host.root->run();
    opx.time();
    break; }
  case 2: { std::lock_guard<std::mutex> guard(host.lock); u32 z = host.w * host.h * 4;
            if(z && z <= AUDIO - FB) memcpy(heap + FB, host.shown.data(), z); r = FB; break; }
  case 3: r = host.w; break;
  case 4: r = host.h; break;
  case 5: r = AUDIO; break;
  case 6: r = host.audioFrames; break;
  case 7: host.audioFrames = 0; break;
  case 8: saveIn(); saveOut(); r = SRAM; break;      // what the app has just put there goes in first
  case 9: r = SRAM_SIZE; break;
  case 10: if(!a[0]) host.joy = a[1]; break;
  case 11: if(!a[0]) host.stick[a[1] & 1][a[2] & 1] = a[3]; break;
  case 12: unload(); break;
  case 14: r = N::vulkan.waited; N::vulkan.waited = 0; break;   // microseconds since the last time
  case 15: r = N::vi.pictures; break;   // how many different pictures the game has shown
  case 13: host.root->power(true); opx.power(); break;
  case 20: netcart.enabled = a[0]; break;
  case 21: r = netcart.takeEvents(); break;
  case 22: r = netcart.get(a[0]); break;
  case 23: netcart.set(a[0], (u32)a[1]); break;
  case 24: r = netcart.txTake(heap + a[0]); break;
  case 25: r = netcart.rxPut(a[0], heap + a[1], a[2]); break;
  case 26: netcart.rxClear(); break;
  case 27: netcart.infoWrite(a[0], heap + a[1], a[2]); break;
  case 28: netcart.paramRead(heap + a[0]); break;
  case 40: opx_dev_plug(&opx.d, a[0]); break;
  case 41: opx_dev_connect(&opx.d, a[0], (opx_info_t*)(heap + a[1])); break;
  case 42: opx_dev_disconnect(&opx.d, a[0]); break;
  case 43: opx_dev_report(&opx.d, a[0], (opx_record_t*)(heap + a[1])); break;
  case 44: opx_dev_publish(&opx.d); break;
  case 45: r = opx_dev_feedback(&opx.d, a[0], (opx_feedback_t*)(heap + a[1])); break;
  }
  napi_value out; napi_create_double(env, r, &out); return out;
}

#if defined(_WIN32)
// nall's library holds a program entry point that asks for this; never called
auto nall::main(nall::Arguments) -> void {}
#endif

#undef dllexport  // nall has a macro of that name
NAPI_MODULE_INIT() {
  if(!nodeReady()) return nullptr;
#if defined(__APPLE__)
  // macOS has no Vulkan of its own: use the MoltenVK library next to this file
  Dl_info self;
  if(dladdr((void*)call, &self) && self.dli_fname) {
    std::string file = self.dli_fname;
    setenv("GRANITE_VULKAN_LIBRARY", (file.substr(0, file.rfind('/') + 1) + "libMoltenVK.dylib").c_str(), 0);
  }
#endif
  napi_value ab, f; napi_ref keep;
  napi_create_arraybuffer(env, HEAP, (void**)&heap, &ab); napi_create_reference(env, ab, 1, &keep);
  napi_create_function(env, "call", 4, call, nullptr, &f);
  napi_add_env_cleanup_hook(env, [](void* mine) { if(mine == heap) unload(); }, heap);
  napi_set_named_property(env, exports, "heap", ab);
  napi_set_named_property(env, exports, "call", f);
  return exports;
}
