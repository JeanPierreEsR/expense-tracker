// Speed audit Batch 4 (2026-12-17): one call per save. Several looking reads in one call (getMany, and a save's _then) share one
// memory: each sheet is read once for all of them. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const HOME = [["getHomeGlance", {}], ["listEntries", { limit: 51 }], ["listExpectedRecurringItems", {}]];

test("getMany answers each read as its own call would, in order, and reads each sheet once for all", () => {
  const { rt } = freshApp();
  rt.api("getMeta");
  const alone = HOME.map(([a, p]) => rt.api(a, p));
  rt.resetStats();
  const many = rt.api("getMany", { reads: HOME });
  assert.equal(many.length, 3);
  many.forEach((r, i) => assert.deepEqual(r, { ok: true, data: alone[i] }));
  assert.ok(rt.stats.reads <= 16, "reads: " + rt.stats.reads);
  assert.equal(rt.api("getMeta").capabilities.getMany, true);
});

test("getMany refuses what is not a looking read, and more than six, one by one", () => {
  const { rt } = freshApp({ entries: 20 });
  const out = rt.api("getMany", { reads: [["deleteEntries", { ids: ["x"] }], ["getMany", { reads: [] }], ["listTrips", {}], ["nope"]] });
  assert.deepEqual(out.map((r) => r.ok), [false, false, true, false]);
  assert.equal(rt.api("getMany", { reads: Array(9).fill(["listTrips", {}]) }).length, 6);
});

test("a save's _then reads share one memory and still answer after the save", () => {
  const { rt } = freshApp();
  rt.api("getMeta");
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const pm = rt.rows("Payment Methods")[0];
  const res = rt.rawPost(JSON.stringify({ accessCode: rt.ACCESS_CODE, action: "saveEntryAll", payload: { kind: "create", fields: { type: "expense", date: today(), amount: 12, currency: "PEN",
    category_id: cat.id, description: "Then test", payment_method_id: pm.id, paid_by: "me" }, _then: HOME } }));
  assert.equal(res.ok, true);
  assert.equal(res.then.length, 3);
  assert.ok(res.then.every((r) => r.ok));
  assert.ok(res.then[1].data.some((e) => e.description === "Then test"), "the list already has the new entry");
});
