// A save the phone kept (no connection, or the app was closed) is never made twice, even days later (owner, 2027-01-02). Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const names = (rt, name) => rt.api("getMeta", {}).categories.filter((c) => c.name === name).length;
const keys = (rt) => JSON.parse(rt.run("JSON.stringify(PropertiesService.getScriptProperties().getKeys().filter(function (k) { return k.indexOf('KEPT_SAVES_') === 0; }))"));
const forgetCache = (rt) => rt.svc.cache.clear();

test("a kept save sent again after Google's 6-hour memory is gone gets the first one's id, and nothing is made twice", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(rt.api("getMeta", {}).capabilities.keptSaves, true);
  const p = { name: "Kept pets", type: "expense", _requestId: "aaaa-1" };
  const first = rt.api("saveCategory", { ...p, _kept: "first" });
  forgetCache(rt);
  const again = rt.api("saveCategory", { ...p, _kept: "again" });
  assert.deepEqual(again, { repeated: true, id: first.id || "" });
  assert.equal(names(rt, "Kept pets"), 1);
});

test("one that never arrived is made, though the phone was not sure", () => {
  const { rt } = freshApp({ small: true });
  rt.api("saveCategory", { name: "Never arrived", type: "expense", _requestId: "bbbb-1", _kept: "again" });
  assert.equal(names(rt, "Never arrived"), 1);
});

test("an action outside the once-only list is remembered too, and never sees the two extra fields; a refused one is not remembered", () => {
  const { rt } = freshApp({ small: true });
  const t = rt.api("addTag", { name: "Kept tag" });
  rt.api("renameTag", { id: t.id, name: "Kept tag 2", _requestId: "cccc-1", _kept: "first" });
  rt.api("renameTag", { id: t.id, name: "Changed since" });
  forgetCache(rt);
  assert.equal(rt.api("renameTag", { id: t.id, name: "Kept tag 2", _requestId: "cccc-1", _kept: "again" }).repeated, true);
  assert.equal(rt.api("getMeta", {}).tags.find((x) => x.id === t.id).name, "Changed since", "an old repeat never undoes a newer change");
  assert.throws(() => rt.api("renameTag", { id: t.id, name: "", _requestId: "dddd-1", _kept: "first" }));
  rt.api("renameTag", { id: t.id, name: "Good name", _requestId: "dddd-1", _kept: "again" });
  assert.equal(rt.api("getMeta", {}).tags.find((x) => x.id === t.id).name, "Good name");
});

test("the lists stay under Google's 9 KB each, and those older than 30 days go", () => {
  const { rt } = freshApp({ small: true });
  rt.run("PropertiesService.getScriptProperties().setProperty('KEPT_SAVES_20200101', 'x ')");
  rt.run("PropertiesService.getScriptProperties().setProperty('KEPT_SAVES_20200101_1', 'x ')");
  rt.run("for (var i = 0; i < 400; i++) keptSaveNote_('addTag', 'id-' + i, { id: '11111111-2222-3333-4444-555555555555' });");
  const k = keys(rt);
  assert.ok(!k.some((x) => x.includes("2020")), "old ones dropped");
  assert.ok(k.length >= 2, "a full list goes on in another");
  const sizes = JSON.parse(rt.run("JSON.stringify(Object.keys(PropertiesService.getScriptProperties().getProperties()).filter(function (k) { return k.indexOf('KEPT_SAVES_') === 0; }).map(function (k) { return PropertiesService.getScriptProperties().getProperty(k).length; }))"));
  assert.ok(sizes.every((n) => n < 9000), sizes.join());
  for (const i of [0, 399]) assert.equal(JSON.parse(rt.run(`JSON.stringify(keptSaveSeen_('addTag', 'id-${i}'))`)).id, "11111111-2222-3333-4444-555555555555");
  assert.equal(rt.run("String(keptSaveSeen_('addTag', 'id-400'))"), "null");
});
