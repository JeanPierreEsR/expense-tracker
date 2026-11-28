// The "What's new" window (docs/whats-new.js, owner 2026-11-28): every note has its title and sentence in both languages,
// a unique id, a known line icon and a "Show me" place that exists.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const DOCS = path.join(__dirname, "..", "..", "docs");
const STRINGS = require(path.join(DOCS, "strings.js"));
require(path.join(DOCS, "whats-new.js"));
const NOTES = globalThis.WHATS_NEW;
const APP = fs.readFileSync(path.join(DOCS, "app.js"), "utf8");
const HTML = fs.readFileSync(path.join(DOCS, "index.html"), "utf8");

test("every What's new note is complete", () => {
  assert.ok(Array.isArray(NOTES));
  const start = APP.indexOf("const LINE_ICONS_ = {"), more = APP.indexOf("Object.assign(LINE_ICONS_, {");
  const icons = APP.slice(start, APP.indexOf("\n};", start)) + APP.slice(more, APP.indexOf("\n});", more));   // the icons and the ones added later
  const ids = new Set();
  for (const n of NOTES) {
    assert.match(n.id, /^[a-z0-9-]+$/, `id ${n.id}`);
    assert.ok(!ids.has(n.id), `id ${n.id} used twice`); ids.add(n.id);
    assert.ok(Number.isInteger(n.rank) && n.rank > 0, `${n.id}: rank`);
    assert.match(n.added, /^\d{4}-\d{2}-\d{2}$/, `${n.id}: added`);
    assert.equal(typeof n.ok, "boolean", `${n.id}: ok must be true (approved) or false (draft)`);
    for (const part of ["title", "body"]) {
      const s = STRINGS[`whatsNew.${n.id}.${part}`];
      assert.ok(s && s.en && s.es, `${n.id}: whatsNew.${n.id}.${part} in both languages`);
    }
    if (n.icon) assert.ok(new RegExp(`\\b${n.icon}:`).test(icons), `${n.id}: unknown icon ${n.icon}`);
    if (n.go && n.go !== "new-entry") {
      if (n.go.startsWith("#")) assert.ok(HTML.includes(`id="${n.go.slice(1)}"`), `${n.id}: no ${n.go} in index.html`);
      else assert.ok(HTML.includes(`id="screen-${n.go}"`), `${n.id}: no screen ${n.go}`);
    }
  }
});
