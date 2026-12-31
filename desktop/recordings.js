// The recordings on the disk, for the Recordings screen: which there are, and
// renaming and deleting them. Runs in the main process.
//
// Each video says itself which game it is of, whether it is a clip, when it was
// made and how long it is, in a box near its beginning (renderer/mp4.js). So
// it can be renamed or moved, and the screen still knows.
"use strict";
const fs = require("fs"), path = require("path"), { pathToFileURL } = require("url");
const { NOTE_ID } = require("./renderer/mp4.js");

const HEAD = 4096;
async function note(file) {
  const fh = await fs.promises.open(file, "r");
  try {
    const b = Buffer.alloc(HEAD), { bytesRead } = await fh.read(b, 0, HEAD, 0);
    for (let at = 0; at + 24 <= bytesRead;) {
      const size = b.readUInt32BE(at);
      if (b.toString("latin1", at + 4, at + 8) === "uuid" && b.toString("latin1", at + 8, at + 24) === NOTE_ID) return JSON.parse(b.toString("utf8", at + 24, Math.min(at + size, bytesRead)));
      if (size < 8) break;
      at += size;
    }
  } catch (e) {} finally { await fh.close(); }
  return null;
}

async function list(dir) {
  let names = [];
  try { names = (await fs.promises.readdir(dir)).filter((n) => /\.mp4$/i.test(n)); } catch (e) {}
  const videos = [];
  for (const n of names) {
    const file = path.join(dir, n);
    try {
      const s = await fs.promises.stat(file);
      if (!s.isFile()) continue;
      const m = await note(file) || {};
      videos.push({ file, url: pathToFileURL(file).href, name: n.replace(/\.mp4$/i, ""), size: s.size, game: typeof m.game === "string" ? m.game : null, clip: !!m.clip,
                    made: Number.isFinite(m.made) ? m.made : s.mtimeMs, seconds: Number.isFinite(m.seconds) ? m.seconds : null });
    } catch (e) {}
  }
  let free = null;
  try { const d = await fs.promises.statfs(dir); free = d.bavail * d.bsize; } catch (e) {}
  return { videos, free };
}

// only a video directly in the recordings folder
function own(dir, file) {
  if (path.dirname(path.resolve(file)) !== path.resolve(dir) || !/\.mp4$/i.test(file)) throw new Error("This is not one of the recordings.");
  return path.resolve(file);
}
// why a file cannot have this name, or null
function wrong(name) {
  if (!name) return "A name needs at least one letter or number.";
  if (/[<>:"/\\|?*\x00-\x1f]/.test(name)) return 'A name cannot have < > : " / \\ | ? or * in it.';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(name)) return "Windows keeps this name for itself.";
  return null;
}
// the player may take a moment to let go of the file
async function patiently(f) {
  for (let n = 0; ; n++) {
    try { return await f(); }
    catch (e) { if (n >= 15 || !["EBUSY", "EPERM", "EACCES"].includes(e.code)) throw e; await new Promise((ok) => setTimeout(ok, 100)); }
  }
}
// -> { file } or { error }
async function rename(dir, file, wanted) {
  const from = own(dir, file), name = wanted.trim().replace(/\.mp4$/i, "").replace(/[. ]+$/, "").trim(), error = wrong(name);
  if (error) return { error };
  const to = path.join(path.dirname(from), `${name}.mp4`);
  if (to === from) return { file: from };
  // the same name in other letters is the same file on Windows
  if (to.toLowerCase() !== from.toLowerCase() && fs.existsSync(to)) return { error: "Another recording has this name." };
  try { await patiently(() => fs.promises.rename(from, to)); return { file: to }; }
  catch (e) { return { error: `It could not be renamed (${e.code || e.message}).` }; }
}
// remove: puts a file in the recycle bin
async function trash(dir, file, remove) {
  const f = own(dir, file);
  try { await patiently(() => remove(f)); return {}; }
  catch (e) { return { error: `It could not be deleted (${e.code || e.message}).` }; }
}

module.exports = { list, rename, trash, own };
