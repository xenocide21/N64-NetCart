// The save and the settings, kept by the browser. Used by the page and by the
// emulator's worker. A page inside another site's page may not be allowed to
// keep anything, so every call can fail, and the page says so to the player.
"use strict";
/* exported Store */

const Store = {
  db: null,
  open() {
    if (!this.db) this.db = new Promise((ok, no) => {
      const r = indexedDB.open("netcart-web", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("saves");
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error("blocked"));
    });
    return this.db;
  },
  async run(mode, what) {
    const t = (await this.open()).transaction("saves", mode), r = what(t.objectStore("saves"));
    return new Promise((ok, no) => { t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => no(t.error); });
  },
  // name -> Uint8Array, or undefined
  readSave(name) { return this.run("readonly", (s) => s.get(name)); },
  writeSave(name, bytes) { return this.run("readwrite", (s) => s.put(bytes, name)); },
};
