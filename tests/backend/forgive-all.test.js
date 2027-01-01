// "Forgive everything" one person owes, in one save (forgiveLoans). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { freshApp, today } = require("./helpers");

function setup() {
  const { rt, data } = freshApp();
  const pm = data.pms[3].id;
  const friend = rt.api("addFriend", { name: "All Friend " + Math.random().toString(36).slice(2, 6) });
  const add = (amount, currency = "PEN", direction = "they_owe_me") =>
    rt.api("addLoan", { friend_id: friend.id, direction, amount, currency, date: "2026-01-01", payment_method_id: pm });
  const cat = (type) => data.cats.find((c) => c.type === type);
  const detail = (id) => rt.api("getFriendLoanDetail", { friendId: friend.id }).find((l) => l.id === id);
  const items = (loans) => loans.map((l) => ({ id: l.id, remaining: detail(l.id).remaining, client_id: randomUUID() }));
  const all = (its, extra = {}) => rt.api("forgiveLoans", { direction: "they_owe_me", category_id: cat("expense").id, date: today(), items: its, ...extra });
  const forgiveEntries = () => rt.rows("Entries").filter((e) => /forgave/i.test(e.description || ""));
  return { rt, pm, friend, add, cat, detail, items, all, forgiveEntries };
}

test("two currencies and a partly repaid debt: one entry per debt, each its own amount", () => {
  const { rt, pm, friend, add, items, all, detail, forgiveEntries } = setup();
  const a = add(100), b = add(60, "USD"), c = add(40);
  rt.api("recordRepayment", { friend_id: friend.id, direction: "they_owe_me", amount: 15, currency: "PEN", date: today(), payment_method_id: pm, loan_ids: [c.id] });
  const its = items([a, b, c]);
  const res = all(its);
  assert.equal(res.forgiven.length, 3);
  const es = forgiveEntries();
  assert.equal(es.length, 3);
  const want = its.map((i) => [detail(i.id).currency, i.remaining]).sort();
  assert.deepEqual(es.map((e) => [e.currency, Number(e.amount)]).sort(), want);
  assert.equal(want.reduce((n, w) => n + w[1], 0) - 60, 140 - 15 + 0, "PEN 140 owed less the 15 repaid, plus USD 60");
  [a, b, c].forEach((l) => assert.equal(rt.rows("Loans").find((r) => r.id === l.id).status, "forgiven"));
});

test("one debt changed meanwhile: the whole save is refused and nothing is booked", () => {
  const { rt, pm, friend, add, items, all, forgiveEntries } = setup();
  const a = add(100), b = add(50);
  const its = items([a, b]);
  rt.api("recordRepayment", { friend_id: friend.id, direction: "they_owe_me", amount: 10, currency: "PEN", date: today(), payment_method_id: pm, loan_ids: [b.id] });
  assert.throws(() => all(its), /changed/i);
  assert.equal(forgiveEntries().length, 0);
  assert.equal(rt.rows("Loans").filter((l) => l.status === "forgiven").length, 0);
});

test("a debt already forgiven meanwhile refuses the whole save", () => {
  const { rt, add, items, all, forgiveEntries, cat } = setup();
  const a = add(100), b = add(50);
  const its = items([a, b]);
  rt.api("forgiveLoan", { id: b.id, category_id: cat("expense").id, date: today() });
  assert.throws(() => all(its), /changed/i);
  assert.equal(forgiveEntries().length, 1, "only the one forgiven alone");
});

test("a repeat of the same request books nothing twice, also through the request id", () => {
  const { rt, add, items, all, forgiveEntries } = setup();
  const a = add(100), b = add(50, "USD");
  const its = items([a, b]);
  all(its);
  const again = all(its);
  assert.equal(again.repeat, true);
  assert.equal(forgiveEntries().length, 2);
  // Only the first of two done (a cut-off try): the repeat finishes the other one.
  const c = add(30), d = add(20);
  const its2 = items([c, d]);
  rt.api("forgiveLoan", { id: c.id, amount: 30, category_id: rt.rows("Categories").find((x) => x.type === "expense").id, date: today(), client_id: its2[0].client_id });
  const fin = all(its2);
  assert.equal(fin.forgiven.length, 1);
  assert.equal(forgiveEntries().length, 4);
});

test("a wrong direction, a missing category and an unknown id are refused", () => {
  const { rt, add, items, all, forgiveEntries } = setup();
  const a = add(100), b = add(50, "PEN", "i_owe_them");
  assert.throws(() => all(items([a, b])), /changed/i, "a debt the other way is not in this button");
  assert.throws(() => all(items([a]), { category_id: "" }), /categor/i);
  assert.throws(() => all([{ id: "nope", remaining: 1, client_id: randomUUID() }]), /changed/i);
  assert.throws(() => all([]), /no debts/i);
  assert.equal(forgiveEntries().length, 0);
  assert.equal(rt.rows("Loans").filter((l) => l.status === "forgiven").length, 0);
});

test("the other direction books income", () => {
  const { rt, add, items, cat, forgiveEntries } = setup();
  const a = add(100, "PEN", "i_owe_them"), b = add(20, "PEN", "i_owe_them");
  const its = items([a, b]);
  rt.api("forgiveLoans", { direction: "i_owe_them", category_id: cat("income").id, date: today(), items: its });
  assert.deepEqual(forgiveEntries().map((e) => e.type), ["income", "income"]);
});

test("undoing one of them afterwards owes only that one again; the rest stays forgiven", () => {
  const { rt, add, items, all, detail, forgiveEntries } = setup();
  const a = add(100), b = add(50);
  all(items([a, b]));
  const first = forgiveEntries().find((e) => Number(e.amount) === 100);
  rt.api("discardEntry", { id: first.id });
  assert.equal(detail(a.id).status === "forgiven", false);
  assert.equal(detail(a.id).remaining, 100);
  assert.equal(rt.rows("Loans").find((l) => l.id === b.id).status, "forgiven");
  assert.equal(forgiveEntries().length, 1);
});

test("a bank loan with a schedule is never forgiven this way", () => {
  const { rt, cat } = setup();
  const bank = rt.api("saveBankLoan", { friend_name: "Made Up Bank", amount: 200, currency: "PEN", date: "2030-06-05", opening: true, first_number: 1,
    installments: [1, 2].map((m) => ({ due_date: `2031-0${m}-05`, principal: 100, interest: 5, fees: 1 })) });
  const its = [bank.loan.id].map((id) => ({ id, remaining: Number(rt.rows("Loans").find((l) => l.id === id).amount), client_id: randomUUID() }));
  assert.throws(() => rt.api("forgiveLoans", { direction: "i_owe_them", category_id: cat("income").id, date: today(), items: its }), /changed/i);
  assert.equal(rt.rows("Loans").filter((l) => l.status === "forgiven").length, 0);
});
