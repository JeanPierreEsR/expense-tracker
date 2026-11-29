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

// A friend's screens can be newer than their server until they tap "Update my app" (testers, 2.89.1): a note names the server
// capability it needs, and a note whose capability is missing is neither shown nor marked seen, so it shows after the update.
const FEATURES = fs.readFileSync(path.join(__dirname, "..", "..", "backend", "Features.gs"), "utf8");
test("every What's new note names a capability the server really has", () => {
  for (const n of NOTES) {
    assert.equal(typeof n.needs, "string", `${n.id}: needs (the server capability the feature needs)`);
    // true, or decided per copy (applePay: off on company copies)
    assert.ok(new RegExp(`\\n    ${n.needs}: (true|[A-Za-z_]+\\(\\)),`).test(FEATURES), `${n.id}: "${n.needs}" is not a capability in backend/Features.gs`);
  }
});

// Runs the app's own whatsNewMaybe_ (cut out of app.js) on a fake phone: caps = the server's capabilities, store = localStorage.
function whatsNewRun_(caps, store, today, firstUse) {
  const vm = require("vm");
  const code = APP.slice(APP.indexOf("const WHATS_NEW_SEEN_KEY_"), APP.indexOf("// One feature at a time, as slides"))
    + "\n" + APP.slice(APP.indexOf("function whatsNewServerHas_"), APP.indexOf("async function whatsNewGo_"));
  const shown = [];
  const sb = {
    window: { WHATS_NEW: NOTES }, meta: { capabilities: caps },
    popGet_: (k, d) => (k in store ? JSON.parse(store[k]) : d), popSet_: (k, v) => { store[k] = JSON.stringify(v); },
    popFirstUse_: () => firstUse, todayLocalISO: () => today, perfIsOwnerCopy_: () => false,
    document: { getElementById: (id) => ({ hidden: id !== "screen-entries" }), querySelector: () => null, hidden: false },
    Spotlight: { isRunning: () => false }, editModeOn_: () => false,
    showWhatsNew_: (list) => shown.push(list.map((n) => n.id)), teachVisit_: 0, teachSpotVisit_: 0,
    setTimeout: () => 0, clearTimeout: () => {}
  };
  vm.createContext(sb);
  vm.runInContext(code, sb);
  sb.whatsNewMaybe_(0);
  return shown;
}
test("What's new: a note whose capability is missing waits for the server update", () => {
  const all = Object.fromEntries(NOTES.map((n) => [n.needs, true]));
  const old = Object.assign({}, all); delete old[NOTES[0].needs];
  const store = { whatsNewSeen: "[]" };
  let shown = whatsNewRun_(old, store, "2026-11-29", "2026-10-01");
  assert.equal(shown.length, 1);
  assert.ok(!shown[0].includes(NOTES[0].id), "shown before the server has it");
  assert.ok(!JSON.parse(store.whatsNewSeen).includes(NOTES[0].id), "marked seen before the server has it");
  shown = whatsNewRun_(all, store, "2026-11-30", "2026-10-01");   // after "Update my app"
  assert.deepEqual(shown, [[NOTES[0].id]]);
  assert.deepEqual(whatsNewRun_(all, store, "2026-12-01", "2026-10-01"), [], "shown once");
  // A phone's first day marks seen only what its server has
  const fresh = {};
  assert.deepEqual(whatsNewRun_(old, fresh, "2026-11-29", "2026-11-29"), []);
  assert.ok(!JSON.parse(fresh.whatsNewSeen).includes(NOTES[0].id));
  assert.equal(JSON.parse(fresh.whatsNewSeen).length, NOTES.length - 1);
  assert.deepEqual(whatsNewRun_(all, fresh, "2026-11-30", "2026-11-29"), [[NOTES[0].id]]);
});
