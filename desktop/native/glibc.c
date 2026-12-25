// Linux: keeps the addon loadable on older systems. Built against glibc 2.38
// or newer, strtol and its like become __isoc23_strtol, which only exists
// there, and the addon would not load on Ubuntu 22.04, Debian 12 and others.
// These stand in for them and call the old functions, which every glibc has.
#include <stdarg.h>
#include <stdio.h>
__asm__(".symver old_strtol,strtol@GLIBC_2.2.5");
__asm__(".symver old_strtoul,strtoul@GLIBC_2.2.5");
__asm__(".symver old_strtoll,strtoll@GLIBC_2.2.5");
__asm__(".symver old_strtoull,strtoull@GLIBC_2.2.5");
__asm__(".symver old_vsscanf,vsscanf@GLIBC_2.2.5");
long old_strtol(const char*, char**, int);
unsigned long old_strtoul(const char*, char**, int);
long long old_strtoll(const char*, char**, int);
unsigned long long old_strtoull(const char*, char**, int);
int old_vsscanf(const char*, const char*, va_list);
#define HIDDEN __attribute__((visibility("hidden")))
HIDDEN long __isoc23_strtol(const char* s, char** end, int base) { return old_strtol(s, end, base); }
HIDDEN unsigned long __isoc23_strtoul(const char* s, char** end, int base) { return old_strtoul(s, end, base); }
HIDDEN long long __isoc23_strtoll(const char* s, char** end, int base) { return old_strtoll(s, end, base); }
HIDDEN unsigned long long __isoc23_strtoull(const char* s, char** end, int base) { return old_strtoull(s, end, base); }
HIDDEN int __isoc23_sscanf(const char* s, const char* format, ...) {
  va_list args; va_start(args, format);
  int n = old_vsscanf(s, format, args);
  va_end(args);
  return n;
}
