// The few Node-API calls the addon needs. On Windows they are looked up in the
// running program (NetCart Desktop.exe or node.exe), so nothing has to be
// linked against one particular program's name.
#pragma once
#define NAPI_VERSION 6
#if defined(_WIN32)
  #define NAPI_EXTERN
#endif
#include <node_api.h>
#if defined(_WIN32)
  #define WIN32_LEAN_AND_MEAN
  #define NOMINMAX
  #include <windows.h>
#endif

#if defined(_WIN32)
#define NODE_CALLS(X) X(napi_get_cb_info) X(napi_get_value_int32) X(napi_get_value_int64) X(napi_create_double) \
  X(napi_create_arraybuffer) X(napi_create_reference) X(napi_create_function) X(napi_set_named_property) X(napi_add_env_cleanup_hook)
#define X(name) static decltype(&::name) p_##name;
NODE_CALLS(X)
#undef X
static bool nodeReady() {
  auto exe = GetModuleHandleW(nullptr);
  bool ok = true;
  #define X(name) ok &= !!(p_##name = (decltype(p_##name))GetProcAddress((HMODULE)exe, #name));
  NODE_CALLS(X)
  #undef X
  return ok;
}
#define napi_get_cb_info p_napi_get_cb_info
#define napi_get_value_int32 p_napi_get_value_int32
#define napi_get_value_int64 p_napi_get_value_int64
#define napi_create_double p_napi_create_double
#define napi_create_arraybuffer p_napi_create_arraybuffer
#define napi_create_reference p_napi_create_reference
#define napi_create_function p_napi_create_function
#define napi_set_named_property p_napi_set_named_property
#define napi_add_env_cleanup_hook p_napi_add_env_cleanup_hook
#else
static bool nodeReady() { return true; }
#endif
