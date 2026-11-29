// The phone's search copy carries what Home's rows carry (testers 2.89.1): who an entry was shared with, a refund's purchase and
// what came back on a purchase, and the Programmed item a payment is linked to, so a search result draws, counts and opens like
// Home's row. A changed refund also sends its purchase again in the next delta. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

function setup() {
  const { rt } = freshApp({ small: true });
  const meta = rt.api("getMeta");
  const pm = meta.paymentMethods.filter((p) => p.type !== "investment")[0].id;
  const cat = meta.categories.find((c) => c.type === "expense").id;
  const friend = rt.api("addFriend", { name: "Index Friend " + Math.random().toString(36).slice(2, 6) });
  const indexRow = (id) => Array.from(rt.api("listEntrySearchIndex", {})).find((e) => e.id === id);
  return { rt, pm, cat, friend, indexRow };
}

test("a shared expense and a split income carry their friends' parts and due date, as listEntries does", () => {
  const t = setup();
  const exp = t.rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: "2031-03-05", amount: 90, currency: "PEN", category_id: t.cat,
    description: "Dinner", paid_by: "me", payment_method_id: t.pm }, splits: [{ friend_id: t.friend.id, amount: 30 }] });
  const row = t.indexRow(exp.id);
  assert.deepEqual(row.splits, [{ friend_id: t.friend.id, amount: 30 }]);
  assert.equal(row.own_share, 60);
  assert.equal(typeof row.split_due_date, "string");
  const listed = t.rt.api("listEntries", { entryIds: [exp.id] })[0];
  assert.equal(row.split_due_date, listed.split_due_date);
  const inc = t.rt.api("saveEntryAll", { kind: "create", fields: { type: "income", date: "2031-03-06", amount: 1000, currency: "PEN",
    description: "Flat rent", payment_method_id: t.pm }, splits: [{ friend_id: t.friend.id, amount: 400 }] });
  assert.deepEqual(t.indexRow(inc.id).splits, [{ friend_id: t.friend.id, amount: 400 }]);
  const plain = t.rt.api("createEntry", { type: "expense", date: "2031-03-07", category_id: t.cat, status: "confirmed", paid_by: "me", amount: 5, currency: "PEN", payment_method_id: t.pm });
  assert.deepEqual(t.indexRow(plain.id).splits, [], "an unshared expense says so (the form needs no extra call)");
});

test("a refund names its purchase; the purchase says what came back; a delta sends the purchase again", () => {
  const t = setup();
  const p = t.rt.api("createEntry", { type: "expense", date: "2031-03-05", category_id: t.cat, status: "confirmed", paid_by: "me", amount: 300, currency: "PEN",
    description: "Jacket", payment_method_id: t.pm });
  const first = t.rt.api("syncEntrySearchIndex", {});
  const out = t.rt.api("recordRefund", { entry_id: p.id, amount: 120, date: "2031-03-20", payment_method_id: t.pm });
  const delta = t.rt.api("syncEntrySearchIndex", { since: first.syncedAt, structureVersion: first.structureVersion, entriesVersion: first.entriesVersion });
  assert.equal(delta.mode, "delta");
  const refundRow = delta.changed.find((r) => r.id === out.entry.id);
  assert.equal(refundRow.refund_of, p.id);
  const purchaseRow = delta.changed.find((r) => r.id === p.id);
  assert.ok(purchaseRow, "the purchase comes again, with what came back");
  assert.equal(purchaseRow.refunded, 120);
  assert.deepEqual(purchaseRow.refund_parts, { me: 120 });
  assert.equal(t.indexRow(p.id).refunded, 120);
  // A refund on its way: its note and date.
  const q = t.rt.api("createEntry", { type: "expense", date: "2031-03-05", category_id: t.cat, status: "confirmed", paid_by: "me", amount: 50, currency: "PEN", payment_method_id: t.pm });
  t.rt.api("recordRefund", { entry_id: q.id, amount: 50, waiting: true, expected_by: "2031-04-10" });
  const qr = t.indexRow(q.id);
  assert.equal(Number(qr.refund_expected), 50);
  assert.equal(String(qr.refund_expected_by).slice(0, 10), "2031-04-10");
});

test("a payment linked to a Programmed item carries the link (the form's Remove link)", () => {
  const t = setup();
  const it = t.rt.api("addRecurringExpense", { type: "expense", description: "Gym", amount: 120, currency: "PEN", category_id: t.cat, frequency: "monthly", day: 5,
    start_date: "2031-01-01", paid_by: "me" });
  const rec = t.rt.api("saveEntryAll", { kind: "create", link_recurring_id: it.id, fields: { type: "expense", date: "2031-03-05", amount: 120, currency: "PEN",
    category_id: t.cat, description: "Gym", paid_by: "me", payment_method_id: t.pm } });
  const row = t.indexRow(rec.id);
  const listed = t.rt.api("listEntries", { entryIds: [rec.id] })[0];
  assert.equal(row.recurring_expense_id, it.id);
  assert.equal(row.recurring_expense_id, listed.recurring_expense_id);
  assert.equal(String(row.recurring_month || ""), String(listed.recurring_month || ""));
});
