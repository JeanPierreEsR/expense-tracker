// "Edit in full form" on a Needs review item (2026-12-04): getEntry with `details` brings the entry's splits and tags in the same
// answer, so the form opens after one trip to the server; without it the answer is the plain entry, as before.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

test("getEntry with details carries splits and tags; without, it does not", () => {
  const { rt } = freshApp({ entries: 20 });
  const e = { id: "pend-1", type: "expense", date: "2026-12-01", amount: 100, currency: "PEN", category_id: "", description: "Lunch", paid_by: "me", status: "pending", source: "email" };
  rt.run(`appendRowObject('Entries', ${JSON.stringify(e)});`);
  rt.run(`appendRowObject('Entry Splits', { entry_id: 'pend-1', friend_id: 'fr-x', amount: 40 });`);
  rt.run(`appendRowObject('Entry Tags', { entry_id: 'pend-1', tag_id: 'tag-x' });`);
  const plain = rt.api("getEntry", { id: "pend-1" });
  assert.equal(plain.splits, undefined);
  assert.equal(plain.tagIds, undefined);
  const full = rt.api("getEntry", { id: "pend-1", details: true });
  assert.deepEqual(full.splits, [{ friend_id: "fr-x", amount: 40 }]);
  assert.deepEqual(full.tagIds, ["tag-x"]);
  assert.equal(full.status, "pending");
  assert.equal(rt.api("getEntry", { id: "pend-1" }).splits, undefined, "the remembered row was not changed");
  assert.ok(!rt.api("getEntry", { id: "missing", details: true }));
});
