# NetCart hardware specification, rev 0

Approved 10 Dec 2026. This file carries the parts of the specification that
games and emulators build against: the bus interface, the register map and
the multiplayer protocol. The full document, with the component research,
feasibility assessment, roadmap and sources, is kept separately.

Statements are marked **Fact** (documented N64 or component behaviour),
**Proposal** (a design choice of this specification) or **Unverified** (to be
measured on real hardware). No NetCart hardware has been built yet.

## 1. Architecture

NetCart is a cartridge pass-through adapter. It plugs into the console's
cartridge slot and the game cartridge plugs into its top.

| Part | Proposal | Job |
|---|---|---|
| Bus logic | Lattice iCE40UP5K FPGA | Latches PI addresses, decodes the NetCart window, answers reads and writes, gates the game cart's /RD and /WR, holds registers and packet slots |
| Network | ESP32-S3 module | Wi-Fi access point or station, lobby, sessions, packet routing, deep queues, firmware updates |
| Link | SPI at 40 MHz plus interrupt lines | Between the FPGA and the ESP32 |
| Boot safety | Two single-gate OR chips on /RD and /WR | The game cart sees the console's strobes untouched until the FPGA is configured and unlocked |

No PC, router, internet or server is needed to play. USB on the ESP32 is only
for updates and logs.

## 2. Cartridge bus interface

- **Fact:** the PI bus is 16 multiplexed lines, AD0 to AD15. The upper address
  half is latched on ALE_H falling, the lower half on ALE_L falling; /RD and
  /WR strobe each 16-bit word. CPU accesses are always 32 bits (two bus
  cycles). A read with nothing answering returns the low 16 address bits in
  both halves. The bus runs at 3.3 V.
- **Fact:** Domain 1 Address 3 (0x1FD0_0000 to 0x7FFF_FFFF) uses the Domain 1
  timing that IPL2 loads from the game's ROM header (official ROMs: about
  1,040 ns address-to-strobe, 304 ns strobe).
- **Proposal:** NetCart answers a 64 KiB window at **PI 0x1FE0_0000 to
  0x1FE0_FFFF** (uncached CPU address 0xBFE0_0000). It is outside cartridge ROM
  space, below the CPU's 0x2000_0000 fixed-segment limit, and clear of
  SummerCart64's registers. The old address 0x13FE_0000 is rejected: it is
  inside ROM space and on SummerCart64's ROM shadow.
- **Proposal:** while unlocked, NetCart holds the game cart's /RD and /WR high
  for addresses inside its window, so the cart cannot answer them.
- **Proposal:** data valid on AD within 120 ns of /RD falling.
- **Unverified:** EverDrive and 64drive register maps against 0x1FE0_0000;
  whether game ROMs alias into Domain 1 Address 3; pin 44 (INT1 or JTAG). Rev
  0 uses polling, not an interrupt.

## 3. Register map

All offsets are from 0x1FE0_0000. Values are big-endian. Registers are read
and written as whole 32-bit words.

### Window layout

| Offset | Size | Contents | Game access |
|---|---|---|---|
| 0x0000 | 256 B | Registers | 32-bit read/write |
| 0x1000 | 2 KiB | TX window: the next packet to send | DMA or write |
| 0x1800 | 2 KiB | RX window: the oldest received packet | DMA or read |
| 0x2000 | 2 KiB | INFO window: lobby list, roster | DMA or read |
| 0x2800 | 256 B | PARAM window: player name | Write |
| Other | | Reserved; reads return 0 while unlocked | |

### Locking

After power-up, cold reset or NMI, NetCart is **locked**: it answers no reads,
ignores writes except to KEY, and does not gate the game cart. A game unlocks
it by writing 0x4E455443 ("NETC") then 0x41525433 ("ART3") to KEY. Writing
0xFFFFFFFF locks it again. With nothing plugged in, ID reads back the open-bus
value 0x0004_0004, never "NETC".

### Registers

| Offset | Name | Access | Meaning |
|---|---|---|---|
| 0x00 | KEY | W | Unlock and lock sequence |
| 0x04 | ID | R | 0x4E455443 "NETC" |
| 0x08 | VERSION | R | [31:24] spec major (0), [23:16] spec minor, [15:0] firmware build |
| 0x0C | CAPS | R | [3:0] max nodes (4), [15:4] MTU (1400), [23:16] TX slots, [31:24] RX slots |
| 0x10 | STATUS | R | bit0 READY, bit1 LINK, bit2 HOST, bit3 RX_PENDING, bit4 TX_FULL, bit5 CMD_BUSY, bit6 ERROR, bit7 INFO_CHANGED |
| 0x14 | CONTROL | W | bit0 soft reset of the network side, bit1 clear ERROR, bit2 clear INFO_CHANGED |
| 0x18 | SESSION | R | [3:0] state, [7:4] own seat, [11:8] host seat, [15:12] seats present, [19:16] seats ready |
| 0x1C | RTT | R | Round trip to the host in microseconds; on the host, the worst guest |
| 0x20 | CMD | W | Command code; writing it starts the command |
| 0x24 | ARG0 | W | First argument |
| 0x28 | ARG1 | W | Second argument |
| 0x2C | RESULT | R | 0 while running, then 0x100 for OK or an error code |
| 0x30 | ERROR | R | Last asynchronous error, such as a lost link |
| 0x34 | GAME_ID | W | Game identifier; only lobbies with the same ID are listed |
| 0x38 | GAME_VER | W | Game network version; joins with a different value fail |
| 0x40 | TX_DEST | W | Seat 0 to 3, or 0xFF for every other seat |
| 0x44 | TX_LEN | W | Packet length, 1 to 1400 |
| 0x48 | TX_GO | W | Any write queues the packet in the TX window |
| 0x4C | TX_FREE | R | Free TX slots |
| 0x50 | RX_COUNT | R | Packets waiting |
| 0x54 | RX_SRC | R | Sender seat of the packet in the RX window |
| 0x58 | RX_LEN | R | Its length |
| 0x5C | RX_POP | W | Any write drops it and shows the next one |
| 0x60 | LOBBY_COUNT | R | Lobbies found by the last scan |
| 0x64 | STATS | R | [15:0] packets dropped, [31:16] reconnects |

### Session states (SESSION[3:0])

| Value | State |
|---|---|
| 0 | Idle |
| 1 | Hosting, lobby open |
| 2 | Scanning |
| 3 | Joining |
| 4 | In a lobby (guest) |
| 5 | In game |
| 6 | Error; CONTROL bit1 returns to idle |

### Commands

| Code | Command | Arguments | Allowed in |
|---|---|---|---|
| 0x01 | HOST | ARG0 = max players (2 to 4) | Idle |
| 0x02 | SCAN | ARG0 = scan time in ms | Idle |
| 0x03 | JOIN | ARG0 = lobby index from INFO | Idle, after a scan |
| 0x04 | READY | ARG0 = 1 ready, 0 not ready | In a lobby |
| 0x05 | START | | Hosting, all guests ready |
| 0x06 | KICK | ARG0 = seat | Hosting or in game (host) |
| 0x07 | LEAVE | | Any but idle |
| 0x08 | SET_NAME | Name in PARAM, up to 16 bytes | Any |
| 0x09 | END_GAME | | In game (host); everyone back to the lobby |

### Error codes

| Code | Name | Meaning |
|---|---|---|
| 0x100 | OK | Done |
| 0x01 | BUSY | Another command is running |
| 0x02 | BAD_CMD | Unknown command |
| 0x03 | BAD_STATE | Not allowed in this state |
| 0x04 | NOT_HOST | Host-only command |
| 0x05 | LOBBY_FULL | No free seat |
| 0x06 | VERSION_MISMATCH | GAME_ID or GAME_VER differs |
| 0x07 | NOT_FOUND | Lobby gone |
| 0x08 | TIMEOUT | No reply from the other device |
| 0x09 | LINK_LOST | Connection to the host dropped |
| 0x0A | BAD_LEN | TX_LEN out of range |
| 0x0B | TX_FULL | No free TX slot |
| 0x0C | RADIO_FAULT | The network side failed; soft reset needed |

### INFO window records

Both kinds are 32 bytes, big-endian. A lobby record is also the vendor element
the host puts in its Wi-Fi beacons, with RSSI filled in by the scanning device.

| Area | Offset | Field |
|---|---|---|
| Lobby list, INFO+0x000, up to 16 records | 0 | Lobby ID, u32 |
| | 4 | GAME_ID, u32 |
| | 8 | GAME_VER, u16 |
| | 10 | Players present, u8 |
| | 11 | Max players, u8 |
| | 12 | RSSI in dBm, s8 |
| | 13 | Flags: bit0 = in game |
| | 16 | Host name, 16 bytes, zero-padded |
| Roster, INFO+0x400, one record per seat | 0 | Present, u8 |
| | 1 | Ready, u8 |
| | 2 | Seat, u8 |
| | 4 | Player name, 16 bytes, zero-padded |

### Sending and receiving

1. **Send:** check TX_FREE > 0, DMA the packet into the TX window, write
   TX_DEST and TX_LEN, then write TX_GO.
2. **Receive:** while RX_PENDING is set, read RX_SRC and RX_LEN, DMA RX_LEN
   bytes from the RX window, then write RX_POP.

DMA needs an 8-byte-aligned RAM address, a 2-byte-aligned PI address and an
even length.

## 4. Multiplayer protocol

The host NetCart runs a Wi-Fi access point; guests join it as stations.
Messages travel as UDP (port 46400, **Proposal**) in a star with the host at
the centre. Control messages are made reliable with sequence numbers and
acknowledgements; game data is sent once.

### Discovery

- The host's network is named `NC64-` plus 8 hex digits of a random lobby ID.
- The host's beacons carry a vendor element: the 32-byte lobby record above.
  (**Unverified:** that ESP-IDF exposes vendor elements in scan results; the
  fallback is to put GAME_ID in the network name.)
- A scanning guest keeps lobbies whose GAME_ID matches and lists them in INFO.

### Header (12 bytes, big-endian)

| Bytes | Field | Meaning |
|---|---|---|
| 0-1 | MAGIC | 0x4E43 "NC" |
| 2 | VERSION | Protocol version, 1 |
| 3 | TYPE | Message type |
| 4 | SRC | Sender seat, 0xF before a seat is given |
| 5 | DST | Destination seat, 0xFF for all |
| 6-7 | SEQ | Control sequence number (0 on unreliable messages) |
| 8-9 | ACK | Highest control SEQ received in order from the destination |
| 10-11 | LEN | Payload length |

### Messages

| Type | Name | Direction | Channel | Payload |
|---|---|---|---|---|
| 0x01 | JOIN_REQ | Guest to host | Repeated until answered | Device ID (6 bytes), GAME_ID u32, GAME_VER u16, name (16) |
| 0x02 | JOIN_ACK | Host to guest | Answer to JOIN_REQ | Seat u8, then a ROSTER payload |
| 0x03 | JOIN_NAK | Host to guest | Answer to JOIN_REQ | Error code u8 (full, version, started) |
| 0x04 | ROSTER | Host to guests | Control | Session ID u32, then per seat: present u8, ready u8, 2 reserved, name (16) |
| 0x05 | READY | Guest to host | Control | 1 or 0 |
| 0x06 | START | Host to guests | Control | Session ID u32 |
| 0x07 | END_GAME | Host to guests | Control | |
| 0x08 | LEAVE | Any | Sent once | |
| 0x09 | KICK | Host to guest | Control | |
| 0x10 | PING | Any | Unreliable | Sender time in ms, u32 |
| 0x11 | PONG | Any | Unreliable | The PING's time, echoed |
| 0x12 | ACK | Any | Unreliable | None; the header's ACK field acknowledges |
| 0x20 | DATA | Any | Unreliable | Game bytes, 1 to 1400 |

### Rules

- **Reliability:** a control message is repeated every 50 ms until acknowledged,
  up to 20 times (1 s); then the link counts as lost.
- **Joining:** the guest repeats JOIN_REQ every 50 ms for up to 1 s.
- **Routing:** all traffic goes through the host. Guest-to-guest DATA is
  forwarded by the host. Broadcast DATA is sent as one unicast per guest,
  because Wi-Fi broadcasts are not acknowledged.
- **Liveness:** PING every 250 ms; no traffic for 3 s means the link is lost.
  A lost guest's seat is freed; a guest that loses the host goes to the error
  state with LINK_LOST.
- **Game boundary:** after START, NetCart only carries DATA and keeps the
  roster. Ships, maps and everything game-specific travel as DATA in the
  game's own format.
- **Security:** rev 0 uses an open network and filters joins by GAME_ID and
  GAME_VER. Per-lobby encryption is an open item.

## 5. Compatibility

Rule of the project since 25 Dec 2026: **a game released for NetCart keeps
working on every later NetCart**, be it hardware, firmware or emulator.
"NetCart" below means all three.

- **Drivers live in the games.** A released game talks to the registers with
  the driver it was built with, forever. So the registers are the contract,
  not the driver.
- **Within spec major version 0, only additions.** The offsets, meanings and
  values in section 3 stay. New registers, commands, error codes, STATUS bits
  and record fields take what is reserved now. A game must ignore bits, codes
  and fields it does not know.
- **Extras are announced.** Before using anything newer than minor version 0,
  a game reads VERSION and goes on without it when the NetCart is older.
- **The unlock key picks the interface.** Released drivers take no NetCart but
  one with major version 0. A NetCart whose registers could not stay
  compatible therefore gets a second key sequence that opens the new ones.
  After "NETC", "ART3" it goes on answering as major version 0, as described
  here, so old games see the NetCart they know.
- **On the air, too.** The header's VERSION is the protocol. A NetCart with a
  newer protocol still speaks version 1 with one that knows only that, and
  uses version 1 for games that were unlocked with the old key.
- **Checked, not hoped for.** `tools/games.json` lists the released games, and
  `desktop/test/games.js` plays each online on both cores. A change that
  breaks one is not released.

## 6. Open items

Before the address and protocol are frozen as rev 1: the flash-cart register
maps, ROM aliasing, power from the console's rails, FPGA load time at power-on,
reconnection to the same seat within 10 s (in the specification, not yet in
the reference model), and SoftAP against ESP-NOW latency.
