// Testers 2026-11-28 (#17, #18): the server refuses what the app's forms refuse, and saves NOTHING on a refusal; a split purchase
// or a split typed by hand in the Sheet still reads and saves. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const uuid = () => "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

function setup() {
  const { rt, data } = freshApp({ small: true });
  const friend = rt.api("addFriend", { name: "Refusal Friend " + Math.random().toString(36).slice(2, 7) });
  const meta = rt.api("getMeta");
  const pm = data.pms[3];
  const incomeCat = meta.categories.find((c) => c.type === "income" && c.name !== "Refunds");
  const income = (extra = {}, splits) => rt.api("saveEntryAll", Object.assign({
    kind: "create",
    fields: Object.assign({ type: "income", date: today(), amount: 100, currency: "PEN", category_id: incomeCat.id, description: "Rent test", paid_by: "me", payment_method_id: pm.id }, extra),
    splits: splits || [{ friend_id: friend.id, amount: 40 }]
  }));
  return { rt, data, meta, friend, pm, incomeCat, income };
}

test("#17 a split income is refused, with nothing saved, for Refunds, an unknown friend, a negative part or one larger than the income", () => {
  const { rt, friend, income } = setup();
  const refunds = rt.run("refundsCategory_()");
  const n = rt.rows("Entries").length, loans = rt.rows("Loans").length;
  assert.throws(() => income({ category_id: refunds.id }), /refund/i);
  assert.throws(() => income({}, [{ friend_id: "made-up-friend", amount: 40 }]), /Friend not found/);
  assert.throws(() => income({}, [{ friend_id: friend.id, amount: -40 }]), /valid amount/);
  assert.throws(() => income({}, [{ friend_id: friend.id, amount: 100.01 }]), /larger than the income \(100\.00\)/);
  assert.equal(rt.rows("Entries").length, n, "no entry was saved");
  assert.equal(rt.rows("Loans").length, loans, "no debt was saved");
  assert.ok(income().id, "a normal split income still saves");
});

test("#17 an expense split larger than the expense saves nothing either, and still says expense", () => {
  const { rt, friend, data, pm } = setup();
  const cat = data.cats.find((c) => c.type === "expense");
  const n = rt.rows("Entries").length;
  assert.throws(() => rt.api("saveEntryAll", { kind: "create",
    fields: { type: "expense", date: today(), amount: 50, currency: "PEN", category_id: cat.id, paid_by: "me", payment_method_id: pm.id },
    splits: [{ friend_id: friend.id, amount: 60 }] }), /larger than the expense/);
  assert.equal(rt.rows("Entries").length, n);
});

test("#17 tags, payers and Programmed items have the same length and amount limits as money saves", () => {
  const { rt, data } = setup();
  const cat = data.cats.find((c) => c.type === "expense");
  const long = "x".repeat(3000);
  assert.throws(() => rt.api("addTag", { name: long }), /too long/);
  assert.throws(() => rt.api("addPayor", { name: long }), /too long/);
  const prog = { category_id: cat.id, description: "Gym test", amount: 50, currency: "PEN", frequency: "monthly", day: 5 };
  assert.throws(() => rt.api("addRecurringExpense", { ...prog, description: long }), /too long/);
  assert.throws(() => rt.api("addRecurringExpense", { ...prog, amount: 0 }), /greater than zero/);
  assert.throws(() => rt.api("addRecurringExpense", { ...prog, amount: -5 }), /greater than zero/);
  assert.throws(() => rt.api("addRecurringExpense", { ...prog, amount: 1e308 }), /valid amount/);
  const made = rt.api("addRecurringExpense", prog);
  assert.ok(made.id);
  assert.throws(() => rt.api("updateRecurringExpense", { id: made.id, amount: -1 }), /greater than zero/);
  assert.throws(() => rt.api("updateRecurringExpense", { id: made.id, description: long }), /too long/);
  rt.api("updateRecurringExpense", { id: made.id, active: false });   // no amount sent: fine
  assert.ok(rt.api("addTag", { name: "Short tag" }).id);
});

test("#17 recordRepayment with allocations that are not a list is refused, never paid oldest first", () => {
  const { rt, friend, pm, income } = setup();
  income();   // the person owes the friend 40
  const before = rt.rows("Settlements").length, entries = rt.rows("Entries").length;
  const pay = { friend_id: friend.id, direction: "i_owe_them", amount: 40, currency: "PEN", date: today(), payment_method_id: pm.id };
  assert.throws(() => rt.api("recordRepayment", { ...pay, allocations: "abc" }), /could not be read/);
  assert.throws(() => rt.api("recordRepayment", { ...pay, allocations: { loan_id: "x", amount: 40 } }), /could not be read/);
  assert.throws(() => rt.api("recordRepayment", { ...pay, allocations: ["abc"] }), /could not be read/);
  assert.equal(rt.rows("Settlements").length, before);
  assert.equal(rt.rows("Entries").length, entries);
  rt.api("recordRepayment", pay);   // none chosen: oldest first, as before
  assert.equal(rt.rows("Settlements").length, before + 1);
});

test("#18 a split purchase whose first part was deleted by hand: the next part leads, and editing it saves", () => {
  const { rt, data, pm, meta } = setup();
  const cats = meta.categories.filter((c) => c.type === "expense");
  const mainId = uuid(), p2 = uuid(), p3 = uuid();
  rt.api("saveEntryAll", { kind: "create",
    fields: { type: "expense", date: today(), amount: 60, currency: "PEN", category_id: cats[0].id, description: "Hand cut", paid_by: "me", payment_method_id: pm.id, client_id: mainId, tag_ids: [] },
    splits: [], parts: [{ id: p2, category_id: cats[1].id, amount: 30, splits: [] }, { id: p3, category_id: cats[2].id, amount: 10, splits: [] }] });
  rt.run(`deleteRowsWhere_('Entries', function (r) { return r.id === ${JSON.stringify(mainId)}; })`);
  const listed = rt.api("listEntries", {}).filter((e) => e.id === p2 || e.id === p3);
  assert.equal(listed.length, 2);
  listed.forEach((e) => { assert.equal(e.purchase_id, p2, "the first part left leads"); assert.equal(Number(e.purchase_total), 40); });
  const parts = rt.api("getPurchaseParts", { id: p3 });
  assert.equal(parts.purchase_id, p2);
  assert.deepEqual(parts.parts.map((p) => p.id), [p2, p3]);
  // The form edits the lead part with the other part, as the phone sends it.
  rt.api("saveEntryAll", { kind: "update", id: p2, fields: { amount: 35, description: "Hand cut 2" }, splits: [], tag_ids: [], parts: [{ id: p3, category_id: cats[2].id, amount: 12, splits: [] }] });
  const rows = rt.rows("Entries").filter((e) => e.id === p2 || e.id === p3);
  rows.forEach((e) => { assert.equal(e.purchase_id, p2); assert.equal(e.description, "Hand cut 2"); });
  assert.equal(Number(rows.find((e) => e.id === p3).amount), 12);
  assert.equal(rt.rows("Entries").filter((e) => e.purchase_id === mainId).length, 0, "nothing points to the deleted part any more");
});

test("#18 one part left after a hand deletion reads as a plain entry", () => {
  const { rt, pm, meta } = setup();
  const cats = meta.categories.filter((c) => c.type === "expense");
  const mainId = uuid(), p2 = uuid();
  rt.api("saveEntryAll", { kind: "create",
    fields: { type: "expense", date: today(), amount: 60, currency: "PEN", category_id: cats[0].id, paid_by: "me", payment_method_id: pm.id, client_id: mainId, tag_ids: [] },
    splits: [], parts: [{ id: p2, category_id: cats[1].id, amount: 30, splits: [] }] });
  rt.run(`deleteRowsWhere_('Entries', function (r) { return r.id === ${JSON.stringify(mainId)}; })`);
  const e = rt.api("listEntries", {}).find((x) => x.id === p2);
  assert.equal(e.purchase_id, "");
});

test("#18 a split typed by hand larger than its entry counts as the whole entry: own share never below zero", () => {
  const { rt, friend, data, pm } = setup();
  const cat = data.cats.find((c) => c.type === "expense");
  const month = { startDate: today().substring(0, 8) + "01", endDate: today() };
  const before = rt.api("getPeriodSummary", month).totals.expense;
  const out = rt.api("saveEntryAll", { kind: "create",
    fields: { type: "expense", date: today(), amount: 50, currency: "PEN", category_id: cat.id, paid_by: "me", payment_method_id: pm.id },
    splits: [{ friend_id: friend.id, amount: 20 }] });
  const split = rt.rows("Entry Splits").find((s) => s.entry_id === out.id);
  rt.run(`updateRowFields_('Entry Splits', ${JSON.stringify(split.id)}, { amount: 80 })`);
  const listed = rt.api("listEntries", {}).find((e) => e.id === out.id);
  assert.equal(Number(listed.own_share), 0);
  const after = rt.api("getPeriodSummary", month).totals.expense;
  assert.ok(Math.abs(after - before) < 0.01, "Overview: the expense adds 0, never a negative amount");
  const search = rt.api("listEntrySearchIndex", {}).find((e) => e.id === out.id);
  assert.equal(Number(search.own_share), 0);
});
