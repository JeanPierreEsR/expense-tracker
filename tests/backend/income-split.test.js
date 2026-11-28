// Split income (owner, 2026-11-28): money received in full, part of it a friend's. Only the person's own share is income;
// each friend's part is a debt the person owes them. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function setup() {
  const { rt, data } = freshApp({ small: true });
  const friend = rt.api("addFriend", { name: "Income Friend " + Math.random().toString(36).slice(2, 7) });
  const cat = data.cats.find((c) => c.type === "income");
  const pm = data.pms[3];
  const income = (extra = {}) => rt.api("saveEntryAll", Object.assign({
    kind: "create",
    fields: { type: "income", date: today(), amount: 1000, currency: "PEN", category_id: cat.id, description: "Flat rent test", paid_by: "me", payment_method_id: pm.id },
    splits: [{ friend_id: friend.id, amount: 400 }]
  }, extra));
  return { rt, data, friend, cat, pm, income };
}
const loansOf = (rt, id) => rt.rows("Loans").filter((l) => l.entry_id === id && l.origin === "entry");
const month = () => ({ startDate: today().substring(0, 8) + "01", endDate: today() });

test("each friend's part becomes a debt the person owes them, named after the income", () => {
  const { rt, friend, income } = setup();
  const out = income();
  const loans = loansOf(rt, out.id);
  assert.equal(loans.length, 1);
  assert.equal(loans[0].friend_id, friend.id);
  assert.equal(loans[0].direction, "i_owe_them");
  assert.equal(Number(loans[0].amount), 400);
  assert.equal(loans[0].description, "Flat rent test");
  const listed = rt.api("listEntries", {}).find((e) => e.id === out.id);
  assert.equal(Number(listed.own_share), 600);
  assert.equal(listed.splits.length, 1);
});

test("only the person's share counts as income; What's left still sees the whole amount that arrived", () => {
  const { rt, income } = setup();
  const before = rt.api("getPeriodSummary", month()).totals;
  income();
  const after = rt.api("getPeriodSummary", month()).totals;
  assert.ok(Math.abs(after.income - before.income - 600) < 0.01, "income +600");
  assert.ok(Math.abs(after.net - before.net - 1000) < 0.01, "what's left +1000 (600 income + 400 owed)");
});

test("turning the split off on an edit removes the debt; an empty description gets a plain name", () => {
  const { rt, income } = setup();
  const out = income();
  rt.api("saveEntrySplits", { entryId: out.id, splits: [] });
  assert.equal(loansOf(rt, out.id).length, 0);
  rt.api("updateEntry", { id: out.id, fields: { description: "" } });
  const friend = rt.rows("Friends")[rt.rows("Friends").length - 1];
  rt.api("saveEntrySplits", { entryId: out.id, splits: [{ friend_id: friend.id, amount: 100 }] });
  assert.equal(loansOf(rt, out.id)[0].description, "Shared income");
});

test("refused with not received yet, and for a company or project, before anything is written", () => {
  const { rt, income } = setup();
  const n = rt.rows("Entries").length;
  assert.throws(() => income({ fields: { type: "income", date: today(), amount: 50, currency: "PEN", category_id: "", paid_by: "me", income_waiting: true } }));
  assert.throws(() => income({ fields: { type: "income", date: today(), amount: 50, currency: "PEN", category_id: "", paid_by: "me", project_id: "p-x" } }));
  assert.equal(rt.rows("Entries").length, n);
});

test("deleting the income removes its unpaid debts", () => {
  const { rt, income } = setup();
  const out = income();
  rt.api("discardEntry", { id: out.id });
  assert.equal(loansOf(rt, out.id).length, 0);
});

test("a type change away from a split income with a repaid part asks first", () => {
  const { rt, friend, pm, income } = setup();
  const out = income();
  rt.api("recordRepayment", { friend_id: friend.id, direction: "i_owe_them", amount: 400, currency: "PEN", date: today(), payment_method_id: pm.id });
  const check = rt.api("checkEntryTypeChange", { id: out.id, type: "expense" });
  assert.equal(check.needsRelease, true);
});

test("a split income turned into not received yet drops its friends' parts; refused once one was paid", () => {
  const { rt, friend, pm, income } = setup();
  const out = income();
  rt.api("updateEntry", { id: out.id, fields: { paid_by: friend.id, income_waiting: true } });
  const loans = loansOf(rt, out.id);
  assert.equal(loans.length, 1);
  assert.equal(loans[0].pending_income, "1");
  assert.equal(rt.rows("Entry Splits").filter((s) => s.entry_id === out.id).length, 0);
  const paid = income();
  rt.api("recordRepayment", { friend_id: friend.id, direction: "i_owe_them", amount: 400, currency: "PEN", date: today(), payment_method_id: pm.id });
  assert.throws(() => rt.api("updateEntry", { id: paid.id, fields: { paid_by: friend.id, income_waiting: true } }));
});

test("an income waiting in Needs review can be split as it is confirmed", () => {
  const { rt, friend, cat, pm } = setup();
  const id = "pending-income-split-test";
  rt.run(`appendRowObject('Entries', { id: ${JSON.stringify(id)}, type: 'income', status: 'pending', date: ${JSON.stringify(today())}, amount: 300, currency: 'PEN', category_id: '', description: 'Bank transfer test', paid_by: 'me', payment_method_id: ${JSON.stringify(pm.id)} });`);
  rt.api("saveEntryAll", { kind: "confirm", id, fields: { category_id: cat.id }, splits: [{ friend_id: friend.id, amount: 100 }] });
  assert.equal(rt.rows("Entries").find((e) => e.id === id).status, "confirmed");
  const loans = loansOf(rt, id);
  assert.equal(loans.length, 1);
  assert.equal(loans[0].direction, "i_owe_them");
  assert.equal(Number(loans[0].amount), 100);
});
