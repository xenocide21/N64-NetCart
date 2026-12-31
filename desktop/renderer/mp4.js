// Writes an MP4 file: H.264 pictures and AAC or Opus sound, already encoded.
//
// While it records, the file is a fragmented MP4: what is on the disk can be
// played even if the program ends in the middle. finish() turns it into an
// ordinary one, which every video editor takes: it adds the full index at the
// end and hides the fragments' own headers inside one big "mdat" box.
//
// write(bytes) appends to the file; patch(bytes, at) overwrites a part of it.
"use strict";

const VIDEO_SCALE = 90000;
const NOTE_ID = "NetCartRecording", NOTE = 1024;     // whose "uuid" box this is (16 letters), and its length

const u16 = (...a) => a.flatMap((n) => [n >>> 8 & 255, n & 255]);
const u32 = (...a) => a.flatMap((n) => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255]);
const u64 = (n) => u32(Math.floor(n / 2 ** 32), n >>> 0);
const text = (s) => [...s].map((c) => c.charCodeAt(0));
function join(parts) {
  const all = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}
const box = (type, ...parts) => { const body = join(parts); return join([u32(body.length + 8), text(type), body]); };
const full = (type, version, flags, ...parts) => box(type, u32(version * 2 ** 24 + flags), ...parts);
// a table of 32 bit numbers: long recordings have many
function table(numbers) {
  const out = new Uint8Array(numbers.length * 4), v = new DataView(out.buffer);
  numbers.forEach((n, i) => v.setUint32(i * 4, n));
  return out;
}
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

// how the colors are meant, from the encoder's own description
const PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6 }, TRANSFER = { bt709: 1, smpte170m: 6, "iec61966-2-1": 13 }, COLORS = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 };
function colr(c) {
  if (!c || !(c.primaries in PRIMARIES) || !(c.transfer in TRANSFER) || !(c.matrix in COLORS)) return [];
  return box("colr", text("nclx"), u16(PRIMARIES[c.primaries], TRANSFER[c.transfer], COLORS[c.matrix]), [c.fullRange ? 0x80 : 0]);
}

// H.264's own description (avcC) with "video_full_range_flag" set to what is
// true: some encoders' headers contradict their pictures, and players believe
// the header. Unchanged when it does not have that flag.
function setRange(avcC, fullRange) {
  const n = avcC[6] << 8 | avcC[7], sps = [];
  for (let i = 8, zeros = 0; i < 8 + n; i++) {          // without the bytes that only keep start codes out
    if (zeros >= 2 && avcC[i] === 3) { zeros = 0; continue; }
    zeros = avcC[i] ? 0 : zeros + 1; sps.push(avcC[i]);
  }
  let at = 8;
  const bit = () => { if (at >= sps.length * 8) throw new Error("the header ends early"); const b = sps[at >> 3] >> (7 - (at & 7)) & 1; at++; return b; };
  const bits = (k) => { let v = 0; while (k--) v = v * 2 + bit(); return v; };
  const ue = () => { let k = 0; while (!bit()) k++; return 2 ** k - 1 + bits(k); };
  try {
    const profile = bits(8); bits(16); ue();
    if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
      if (ue() === 3) bit();
      ue(); ue(); bit();
      if (bit()) return avcC;                           // scaling lists: no encoder here writes them
    }
    ue();
    const order = ue();
    if (order === 0) ue(); else if (order === 1) { bit(); ue(); ue(); for (let k = ue(); k > 0; k--) ue(); }
    ue(); bit(); ue(); ue();
    if (!bit()) bit();
    bit();
    if (bit()) { ue(); ue(); ue(); ue(); }
    if (!bit()) return avcC;                            // no VUI
    if (bit() && bits(8) === 255) bits(32);
    if (bit()) bit();
    if (!bit()) return avcC;
    bits(3);
  } catch (e) { return avcC; }
  const mask = 0x80 >> (at & 7);
  if (!!(sps[at >> 3] & mask) === !!fullRange) return avcC;
  sps[at >> 3] ^= mask;
  const out = [];
  for (let i = 0, zeros = 0; i < sps.length; i++) {
    if (zeros >= 2 && sps[i] <= 3) { out.push(3); zeros = 0; }
    zeros = sps[i] ? 0 : zeros + 1; out.push(sps[i]);
  }
  return join([avcC.subarray(0, 6), u16(out.length), out, avcC.subarray(8 + n)]);
}

class Mp4Writer {
  // video: { width, height, description (avcC), colorSpace }
  // audio: { codec: "aac" or "opus", sampleRate, channels, description, bitrate }, or null
  // note: what the file says about itself, for ../recordings.js; finish() adds the seconds
  constructor({ write, patch, video, audio, note }) {
    this.note = note || {};
    this.write = write; this.patch = patch; this.video = video; this.audio = audio;
    this.at = 0; this.fragments = 0;
    const track = (scale) => ({ scale, sizes: [], durations: [], keys: [], chunks: [], time: 0 });
    this.v = track(VIDEO_SCALE);
    this.a = audio ? track(audio.codec === "opus" ? 48000 : audio.sampleRate) : null;
    this.out(box("ftyp", text("isom"), u32(0x200), text("isomiso2avc1mp41iso6")));
    this.noteAt = this.at;
    this.out(this.noted());
    this.hole = this.at;                    // becomes the header of the one big mdat
    this.out(box("free", u32(0, 0)));
    this.out(this.moov(true));
  }
  noted() {
    const b = new Uint8Array(NOTE).fill(32);           // spaces after it do not matter to JSON
    b.set(new TextEncoder().encode(JSON.stringify(this.note)).subarray(0, NOTE));
    return box("uuid", text(NOTE_ID), b);
  }
  out(bytes) { this.write(bytes); this.at += bytes.length; }

  // One fragment. pictures: [{ data, key, duration (s) }], the first one a key
  // picture; sound: [{ data, duration (s) }]. Each follows on from the last call's.
  add(pictures, sound) {
    const parts = [[this.v, 1, pictures], ...(this.a ? [[this.a, 2, sound]] : [])].filter(([, , list]) => list.length);
    if (!parts.length) return;
    const units = parts.map(([t, , list]) => {
      // rounded so that nothing adds up over a long recording
      t.exact = t.exact || 0;
      let end = t.time;
      return list.map((s) => { t.exact += s.duration * t.scale; const d = Math.max(1, Math.round(t.exact) - end); end += d; return d; });
    });
    const head = (first) => {
      let at = first;
      return box("moof", full("mfhd", 0, 0, u32(this.fragments + 1)), ...parts.map(([t, id, list], k) => {
        const rows = table(list.flatMap((s, i) => [units[k][i], s.data.length, id === 2 || s.key ? 0x02000000 : 0x01010000]));
        const traf = box("traf", full("tfhd", 0, 0x20000, u32(id)), full("tfdt", 1, 0, u64(t.time)), full("trun", 0, 0x701, u32(list.length, at), rows));
        at += list.reduce((n, s) => n + s.data.length, 0);
        return traf;
      }));
    };
    const size = head(0).length, moof = head(size + 8);
    const body = parts.reduce((n, [, , list]) => n + list.reduce((m, s) => m + s.data.length, 0), 0);
    let at = this.at + size + 8;
    this.out(join([moof, u32(body + 8), text("mdat"), ...parts.flatMap(([, , list]) => list.map((s) => s.data))]));
    parts.forEach(([t, id, list], k) => {
      t.chunks.push({ at, count: list.length });
      list.forEach((s, i) => { if (id === 1 && s.key) t.keys.push(t.sizes.length + 1); t.sizes.push(s.data.length); t.durations.push(units[k][i]); t.time += units[k][i]; at += s.data.length; });
    });
    this.fragments++;
  }

  finish() {
    const end = this.at;
    this.out(this.moov(false));
    this.patch(join([u32(1), text("mdat"), u64(end - this.hole)]), this.hole);
    this.note.seconds = Math.round(this.seconds * 100) / 100;
    this.patch(this.noted(), this.noteAt);
  }
  get seconds() { return this.v.time / this.v.scale; }

  moov(empty) {
    const ms = (t) => (empty ? 0 : Math.round(t.time / t.scale * 1000)), tracks = [this.v, ...(this.a ? [this.a] : [])];
    return box("moov",
      full("mvhd", 0, 0, u32(0, 0, 1000, Math.max(...tracks.map(ms)), 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, u32(0, 0, 0, 0, 0, 0, 3)),
      ...tracks.map((t, i) => this.trak(t, i + 1, ms(t), empty)),
      ...(empty ? [box("mvex", ...tracks.map((t, i) => full("trex", 0, 0, u32(i + 1, 1, 0, 0, 0))))] : []));
  }
  trak(t, id, ms, empty) {
    const video = id === 1, { width, height } = this.video;
    const times = [], groups = [];
    if (!empty) {
      for (const d of t.durations) { const n = times.length; if (n && times[n - 1] === d) times[n - 2]++; else times.push(1, d); }
      t.chunks.forEach((c, i) => { if (!groups.length || groups[groups.length - 2] !== c.count) groups.push(i + 1, c.count, 1); });
    }
    const places = empty ? [] : t.chunks.map((c) => c.at);
    return box("trak",
      full("tkhd", 0, 3, u32(0, 0, id, 0, ms, 0, 0), u16(0, 0, video ? 0 : 0x100, 0), MATRIX, u32(video ? width * 65536 : 0, video ? height * 65536 : 0)),
      box("mdia",
        // version 1: a 32 bit length would end after 13 hours
        full("mdhd", 1, 0, u64(0), u64(0), u32(t.scale), u64(empty ? 0 : t.time), u16(0x55c4, 0)),
        full("hdlr", 0, 0, u32(0), text(video ? "vide" : "soun"), u32(0, 0, 0), text(video ? "Video\0" : "Sound\0")),
        box("minf", video ? full("vmhd", 0, 1, u32(0, 0)) : full("smhd", 0, 0, u32(0)),
          box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1))),
          box("stbl", full("stsd", 0, 0, u32(1), video ? this.avc1() : this.sound()),
            full("stts", 0, 0, u32(times.length / 2), table(times)),
            ...(video ? [full("stss", 0, 0, u32(empty ? 0 : t.keys.length), table(empty ? [] : t.keys))] : []),
            full("stsc", 0, 0, u32(groups.length / 3), table(groups)),
            full("stsz", 0, 0, u32(0, empty ? 0 : t.sizes.length), table(empty ? [] : t.sizes)),
            full("co64", 0, 0, u32(places.length), table(places.flatMap((p) => [Math.floor(p / 2 ** 32), p >>> 0])))))));
  }
  avc1() {
    const { width, height, description, colorSpace } = this.video;
    return box("avc1", u32(0), u16(0, 1), u32(0, 0, 0, 0), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff),
      box("avcC", description), colr(colorSpace));
  }
  sound() {
    const { codec, sampleRate, channels, description, bitrate } = this.audio, opus = codec === "opus";
    const entry = [u32(0), u16(0, 1), u32(0, 0), u16(channels, 16, 0, 0), u32((opus ? 48000 : sampleRate) * 65536)];
    if (opus) {
      // the encoder describes itself with an Ogg header, little-endian; the box wants big-endian
      const d = new DataView(description.buffer, description.byteOffset, description.length);
      return box("Opus", ...entry, box("dOps", [0, channels], u16(d.getUint16(10, true)), u32(d.getUint32(12, true)), u16(d.getUint16(16, true)), [0]));
    }
    const tag = (id, ...parts) => { const b = join(parts); return join([[id, b.length], b]); };
    return box("mp4a", ...entry, full("esds", 0, 0, tag(3, u16(2), [0],
      tag(4, [0x40, 0x15, 0, 0, 0], u32(bitrate, bitrate), tag(5, description)), tag(6, [2]))));
  }
}

if (typeof module !== "undefined") module.exports = { Mp4Writer, setRange, NOTE_ID };
