// The "What's new" window (docs/whats-new.js, owner 2026-11-28): every note has its title and sentence in both languages,
// a unique id, its animation (the most prominent part, owner), few words (a title of at most 5, one sentence of at most 12) and a
// "Show me" that knows its way to the button.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const DOCS = path.join(__dirname, "..", "..", "docs");
const STRINGS = require(path.join(DOCS, "strings.js"));
require(path.join(DOCS, "whats-new.js"));
const NOTES = globalThis.WHATS_NEW;
const SCENES = require(path.join(DOCS, "tour-scenes.js")).TourScenes || globalThis.TourScenes;
const MAX_TITLE_WORDS = 5, MAX_BODY_WORDS = 12;
const words = (t) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;   // "+" or "·" alone is not a word
const APP = fs.readFileSync(path.join(DOCS, "app.js"), "utf8");
const GO = APP.slice(APP.indexOf("const WHATS_NEW_GO_ = {"), APP.indexOf("\n};", APP.indexOf("const WHATS_NEW_GO_ = {")));

test("every What's new note is complete", () => {
  assert.ok(Array.isArray(NOTES));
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
      const max = part === "title" ? MAX_TITLE_WORDS : MAX_BODY_WORDS;
      for (const lang of ["en", "es"]) assert.ok(words(s[lang]) <= max, `${n.id}: ${lang} ${part} has ${words(s[lang])} words, at most ${max}: "${s[lang]}"`);
      if (part === "body") for (const lang of ["en", "es"]) assert.ok(!/[.!?]\s+\S/.test(s[lang]), `${n.id}: ${lang} body must be ONE sentence`);
    }
    assert.ok(SCENES && SCENES.has("new." + n.id), `${n.id}: no animation "new.${n.id}" in tour-scenes.js`);
    if (n.go) {   // "Show me": a known way to the button, and the bubble's words in both languages
      assert.ok(new RegExp(`\\n  "?${n.go.replace(/-/g, "\\-")}"?: \\{`).test(GO), `${n.id}: no "${n.go}" in WHATS_NEW_GO_ (app.js)`);
      const here = STRINGS[`whatsNew.${n.id}.here`];
      assert.ok(here && here.en && here.es, `${n.id}: whatsNew.${n.id}.here in both languages`);
    }
  }
});
