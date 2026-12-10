#!/usr/bin/env python3
"""Mark a ROM as a NetCart game: append "ORION-NETCART:<spec>:<title>" to it.

A frontend (such as the Orion player page) can search a ROM for
"ORION-NETCART:" to know, without running it, that the game supports online
play through NetCart and should get an invite button. The tag goes at the end
of the file, outside anything the game loads. Running this twice is harmless.

    netcart_tag.py <rom.z64> <title>
"""
import sys

SPEC = 4   # NetCart interface the game was written for (4: hardware spec rev 0 registers)

rom, title = sys.argv[1], sys.argv[2]
data = open(rom, 'rb').read()
if b'ORION-NETCART:' in data:
    sys.exit(0)
tag = ('ORION-NETCART:%d:%s' % (SPEC, title.upper())).encode('ascii')
block = tag + b'\0' * (64 - len(tag) % 64)                  # 64-byte block, zero padded
pad = b'\xff' * ((-len(data)) % 64)                          # align the block
open(rom, 'ab').write(pad + block)
print('%s: tagged as a NetCart game (%s)' % (rom, tag.decode()))
