// "Saving… slower than usual, still going" (docs/app.js, ideas from the speed logs, idea 1). The phone's own record of how long each
// kind of save usually takes, and the wait after which "Saving…" says it is slower than usual. Pulled out of app.js and run here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "app.js"), "utf8");
const block = /const SAVE_USUAL_KEY_[\s\S]*?\nfunction saveSlowStart_/.exec(src)[0].replace(/\nfunction saveSlowStart_$/, "\n");
const consts = /const API_READ_RE_ = .*\n/.exec(src)[0] + /const API_NEUTRAL_ = .*\n/.exec(src)[0];

function load() {
  const store = {};
  const localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const fns = new Function("localStorage", consts + block +
    "; return { isSaveAction_, saveUsualRecord_, saveSlowAfterMs_, saveUsualRead_ };")(localStorage);
  return { ...fns, store };
}

test("only saves are timed: reads, neutral calls and bundles are not", () => {
  const { isSaveAction_ } = load();
  assert.equal(isSaveAction_("saveEntryAll"), true);
  assert.equal(isSaveAction_("addTag"), true);
  assert.equal(isSaveAction_("getEntries"), false);
  assert.equal(isSaveAction_("listTrips"), false);
  assert.equal(isSaveAction_("getMany"), false);
  assert.equal(isSaveAction_("checkAlertsNow"), false);
  assert.equal(isSaveAction_("reportPerf"), false);
});

test("15 s until 5 waits are known, then 3 times the middle wait, never under 8 s", () => {
  const { saveUsualRecord_, saveSlowAfterMs_ } = load();
  assert.equal(saveSlowAfterMs_("saveEntryAll"), 15000);
  [1000, 1200, 900, 1100].forEach((ms) => saveUsualRecord_("saveEntryAll", ms));
  assert.equal(saveSlowAfterMs_("saveEntryAll"), 15000, "4 known waits are not enough");
  saveUsualRecord_("saveEntryAll", 30000);   // one stuck save does not move the middle
  assert.equal(saveSlowAfterMs_("saveEntryAll"), 8000, "3 x 1.1 s is under the 8 s floor");
  ["a", "b", "c", "d", "e"].forEach(() => saveUsualRecord_("recordRepayment", 4000));
  assert.equal(saveSlowAfterMs_("recordRepayment"), 12000);
});

test("keeps the last 20 waits of each kind; reads are never recorded", () => {
  const { saveUsualRecord_, saveUsualRead_ } = load();
  for (let i = 1; i <= 25; i++) saveUsualRecord_("addTag", i * 100);
  saveUsualRecord_("getEntries", 5000);
  const all = saveUsualRead_();
  assert.equal(all.addTag.length, 20);
  assert.equal(all.addTag[0], 600);
  assert.ok(!all.getEntries);
});

test("a damaged record is ignored, never breaks a save", () => {
  const { store, saveUsualRecord_, saveSlowAfterMs_ } = load();
  store.saveUsual = "{not json";
  assert.equal(saveSlowAfterMs_("addTag"), 15000);
  saveUsualRecord_("addTag", 1000);
  assert.deepEqual(JSON.parse(store.saveUsual), { addTag: [1000] });
});

test("the words exist in both languages", () => {
  const strings = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "strings.js"), "utf8");
  assert.match(strings, /"common\.savingSlow": \{ en: "💾 Saving… slower than usual, still going", es: "💾 Guardando… más lento que de costumbre, sigue en curso" \}/);
});
