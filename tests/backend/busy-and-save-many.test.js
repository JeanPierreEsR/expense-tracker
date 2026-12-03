// "Busy" in plain words, and several Needs review confirms in one trip (owner, 2026-12-03: ten quick Confirms reached the server
// together, the last ones gave up and Google's own "lock timeout" showed, in French, the phone's language). All values are made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const busyLock = (rt) => rt.run(`var __realLock = LockService.getScriptLock; var __busy = true;
  LockService.getScriptLock = function () { return __busy
    ? { tryLock: function () { return false; }, waitLock: function () { throw new Error('Lock timeout'); }, releaseLock: function () {}, hasLock: function () { return false; } }
    : __realLock(); };`);

const post = (rt, action, payload, lang) => rt.rawPost(JSON.stringify({ accessCode: rt.ACCESS_CODE, action, payload, lang }));

// A waiting expense, as a bank e-mail leaves it.
const pending = (rt, description, amount, withCategory = true) => {
  const cat = rt.rows("Categories").find((c) => c.type === "expense" && !c.hidden);
  const e = rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: today(), amount, currency: "PEN", description, paid_by: "me", category_id: withCategory ? cat.id : "" } });
  rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'status', 'pending')`);
  return { id: e.id, cat: cat.id };
};
const status = (rt, id) => rt.rows("Entries").find((e) => e.id === id).status;

test("a save that waited its turn too long answers 'busy' in the app's language, never Google's lock error, and saves nothing", () => {
  const { rt } = freshApp({ small: true });
  const p = pending(rt, "Corner Cafe", 12.5);
  busyLock(rt);
  const en = post(rt, "saveEntryAll", { kind: "confirm", id: p.id, fields: { category_id: p.cat }, _requestId: "req-busy-1" }, "en");
  assert.equal(en.ok, false);
  assert.equal(en.code, "busy");
  assert.match(en.error, /The app was busy with another change/);
  assert.doesNotMatch(JSON.stringify(en), /Lock timeout/);
  const es = post(rt, "saveEntryAll", { kind: "confirm", id: p.id, fields: { category_id: p.cat }, _requestId: "req-busy-2" }, "es");
  assert.equal(es.code, "busy");
  assert.match(es.error, /La app estaba ocupada/);
  assert.equal(status(rt, p.id), "pending", "nothing was saved");
  // The same request sent again once the app is free goes through (the phone sends it again by itself).
  rt.run("__busy = false;");
  const again = post(rt, "saveEntryAll", { kind: "confirm", id: p.id, fields: { category_id: p.cat }, _requestId: "req-busy-1" }, "en");
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(status(rt, p.id), "confirmed");
});

test("a message typed to a bot while the app is busy gets the plain 'busy' reply", () => {
  const { rt } = freshApp({ small: true });
  busyLock(rt);
  rt.ctx.__p = { id: "wa-busy-1", text: "18 taxi", timestamp: Math.floor(Date.now() / 1000) };
  const r = rt.run("saveTypedEntry_({ id: __p.id, text: __p.text, timestamp: __p.timestamp }, 'whatsapp')");
  assert.equal(r.saved, false);
  assert.match(r.reply, /The app was busy with another change/);
});

test("several Needs review confirms in one trip: each saved on its own, a refused one says why and leaves the others saved", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(rt.api("getMeta", {}).capabilities.saveMany, true);
  const a = pending(rt, "Taxi one", 18);
  const b = pending(rt, "Taxi two", 19);
  const c = pending(rt, "No category", 25, false);
  const res = rt.api("saveEntryAllMany", { _requestId: "req-many-1", items: [
    { id: a.id, fields: { description: "Taxi one", amount: 18, category_id: a.cat } },
    { id: c.id, fields: { description: "No category", amount: 25 } },
    { id: b.id, fields: { description: "Taxi two (edited)", amount: 19.5, category_id: b.cat } }
  ] });
  assert.deepEqual(res.results.map((r) => [r.id, r.ok]), [[a.id, true], [c.id, false], [b.id, true]]);
  assert.ok(res.results[1].error, "the refused one says why");
  assert.equal(status(rt, a.id), "confirmed");
  assert.equal(status(rt, b.id), "confirmed");
  assert.equal(status(rt, c.id), "pending");
  const bRow = rt.rows("Entries").find((e) => e.id === b.id);
  assert.equal(bRow.description, "Taxi two (edited)");
  assert.equal(Number(bRow.amount), 19.5);
  // A resend of the same trip (a reply lost on the way) gets the first answer and changes nothing.
  const count = rt.rows("Entries").length;
  const again = rt.api("saveEntryAllMany", { _requestId: "req-many-1", items: [{ id: a.id, fields: { category_id: a.cat } }] });
  assert.equal(again.results.length, 3);
  assert.equal(rt.rows("Entries").length, count);
  // More than the phone ever sends is refused before anything is saved.
  const many = Array.from({ length: 11 }, () => ({ id: c.id, fields: {} }));
  assert.throws(() => rt.api("saveEntryAllMany", { items: many }));
});
