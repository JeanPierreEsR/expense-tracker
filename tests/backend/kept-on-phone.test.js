// Nothing is lost when the app closes (owner, 2027-01-02): the phone's side. The real thing was clicked through in a browser, closing the
// app before, during and after each save; this runs the pure parts and guards the wiring. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const docs = path.join(__dirname, "..", "..", "docs");
const app = fs.readFileSync(path.join(docs, "app.js"), "utf8");
const html = fs.readFileSync(path.join(docs, "index.html"), "utf8");
const fn = (name) => {
  const m = new RegExp(`\\n(?:async )?function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(app);
  assert.ok(m, name + " not found");
  return m[0];
};

test("something added inside a form: a save that names it gets the real one's id, waits while it is being made, and is refused if it never was", () => {
  let list = [], pending = false;
  const fill = new Function("getStandIns_", "standInPending_", "tr", `${fn("standInFill_")}; return standInFill_;`)(() => list, () => pending, (k, v) => k + (v ? ":" + v.name : ""));
  const p = { splits: [{ friend_id: "tmp-add-1" }], tag_ids: ["t9", "tmp-add-2"] };
  assert.equal(fill(p), p, "nothing added: sent as it is");
  list = [{ tmp: "tmp-add-1", real: "f7", item: { name: "Ana" } }, { tmp: "tmp-add-2", item: { name: "Beach" } }];
  pending = true;
  assert.throws(() => fill(p), /error\.unreachable/);   // = the save waits
  pending = false;
  assert.throws(() => fill(p), /add\.notMade:Beach/);
  list[1].real = "t3";
  assert.deepEqual(fill(p), { splits: [{ friend_id: "f7" }], tag_ids: ["t9", "t3"] });
  assert.match(fn("callApiOnce_"), /standInFill_\(/);
});

test("a save with no connection is kept and answered as waiting; a refusal is not kept", () => {
  const src = fn("sendKept_");
  assert.match(src, /if \(!saveMayWait_\(err\)\) \{ keptForget_\(job\); throw err; \}/);
  assert.match(src, /screenJobsWaiting_\.push\(job\);[\s\S]*return \{ waiting: true \};/);
});

test("half-typed forms: each has its window and its opener, and they go at sign-out", () => {
  const block = app.slice(app.indexOf("const FORM_DRAFTS_ = {"), app.indexOf("const formDraftNow_ = {}"));
  const openers = app.slice(app.indexOf("const FORM_OPENERS_ = {"), app.indexOf("const formOpenedWith_ = {}"));
  const forms = [...block.matchAll(/^ {2}"([a-z-]+-backdrop)": \{/gm)].map((m) => m[1]);
  for (const f of ["recurring", "trip", "budget", "loan", "settlement", "cat", "person"]) assert.ok(forms.includes(f + "-modal-backdrop"), f);
  for (const f of forms) {
    assert.ok(html.includes(`id="${f}"`), f);
    const open = new RegExp(`"${f}": "(\\w+)"`).exec(openers);
    assert.ok(open, f + " has no opener");
    assert.match(app, new RegExp(`\\n(?:async )?function ${open[1]}\\(`));
  }
  assert.match(fn("clearLocalSignIn_"), /removeItem\(FORM_DRAFTS_KEY_\)/);
});

test("the phone's drafts: older than a day go, and the store is removed when empty", () => {
  const store = new Map();
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
  const get = /\nfunction getFormDrafts_\(\).*\n/.exec(app)[0];
  const set = new Function("localStorage", `const FORM_DRAFTS_KEY_ = "formDrafts", ENTRY_DRAFT_MAX_AGE_MS = 86400000; ${get}${fn("setFormDraft_")}; return setFormDraft_;`)(ls);
  store.set("formDrafts", JSON.stringify({ old: { at: Date.now() - 2 * 86400000 } }));
  set("trip|new", { at: Date.now() });
  assert.deepEqual(Object.keys(JSON.parse(store.get("formDrafts"))), ["trip|new"]);
  set("trip|new", null);
  assert.equal(store.has("formDrafts"), false);
});
