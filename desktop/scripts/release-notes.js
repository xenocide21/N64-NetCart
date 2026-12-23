// Prints the CHANGELOG.md section of a version, for its GitHub release.
// Fails when the version is not the one in package.json, or has no section,
// so a release always matches what the app says it is.
//   node scripts/release-notes.js <version>
"use strict";
const fs = require("fs"), path = require("path");
const want = process.argv[2];
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
if (!want) { console.error("usage: release-notes.js <version>"); process.exit(2); }
if (want !== pkg.version) {
  console.error(`The tag says ${want}, but package.json says ${pkg.version}. Set the version in package.json first.`);
  process.exit(1);
}
const log = fs.readFileSync(path.join(__dirname, "..", "CHANGELOG.md"), "utf8");
const esc = want.replace(/\./g, "\\.");
const m = new RegExp(`^## ${esc}\\b[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m").exec(log);
if (!m || !m[1].trim()) { console.error(`CHANGELOG.md has no "## ${want}" section.`); process.exit(1); }
process.stdout.write(m[1].trim() + "\n");
