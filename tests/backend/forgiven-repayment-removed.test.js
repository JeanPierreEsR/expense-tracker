// A repayment of a loan closed by forgiving the rest is deleted, converted, lowered or moved: what it paid is owed again
// (owner, 2026-12-30). Cents forgiven WITH the repayment go away with it; an amount forgiven by hand stays. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function setup() {
  const { rt, data } = freshApp();
  const pm = data.pms[3].id;
  const friend = rt.api("addFriend", { name: "Undo Friend " + Math.random().toString(36).slice(2, 6) });
  const cat = (type) => data.cats.find((c) => c.type === type).id;
  const lend = (amount, date = "2026-01-01", direction = "they_owe_me") => rt.api("addLoan", { friend_id: friend.id, direction, amount, currency: "PEN", date, payment_method_id: pm });
  const pay = (amount, loans, extra = {}) => rt.api("recordRepayment", { friend_id: friend.id, direction: "they_owe_me", amount, currency: "PEN", date: today(), payment_method_id: pm,
    limit: true, overpay_pending_ok: true, allocations: loans.map(([l, a]) => ({ loan_id: l.id, amount: a })), ...extra });
  const forgive = (loan, amount, extra = {}) => rt.api("forgiveLoan", { id: loan.id, amount, category_id: cat("expense"), date: today(), ...extra });
  const row = (loan) => rt.rows("Loans").find((l) => l.id === loan.id);
  const settle = (loan) => rt.rows("Settlements").find((s) => s.loan_id === loan.id && s.transfer_entry_id);
  const owes = (loan) => {
    const l = rt.api("getFriendLoanDetail", { friendId: friend.id }).find((x) => x.id === loan.id);
    return l.status === "forgiven" ? 0 : Math.round(l.remaining * 100) / 100;
  };
  const entry = (id) => rt.rows("Entries").find((e) => e.id === id);
  const history = () => rt.api("getFriendRepaymentHistory", { friendId: friend.id });
  return { rt, data, pm, friend, cat, lend, pay, forgive, row, settle, owes, entry, history };
}
const cents = () => {   // 100.60, paid 100, the 0.60 forgiven with it
  const s = setup();
  const loan = s.lend(100.6);
  const out = s.pay(100, [[loan, 100]], { forgive_rest: true });
  assert.equal(s.row(loan).status, "forgiven");
  return { ...s, loan, forgivenId: out.forgiven[0].entry_id };
};
const byHand = () => {   // 100, paid 60, 40 forgiven by hand
  const s = setup();
  const loan = s.lend(100);
  s.pay(60, [[loan, 60]]);
  const f = s.forgive(loan, 40);
  assert.equal(s.row(loan).status, "forgiven");
  return { ...s, loan, forgivenId: f.entry.id };
};
const state = (rt) => JSON.stringify([
  rt.rows("Loans").map((l) => [l.id, l.status, l.forgiveness_entry_id || "", l.forgiven_parts || "", l.forgiven_with || ""]).sort(),
  rt.rows("Settlements").map((x) => [x.id, x.amount]).sort(), rt.rows("Entries").map((e) => [e.id, e.amount]).sort()]);

test("cents forgiven with the repayment go away with it: the whole debt is owed", () => {
  const s = cents();
  s.rt.api("deleteRepayment", { id: s.settle(s.loan).id });
  assert.equal(s.owes(s.loan), 100.6);
  assert.equal(s.row(s.loan).status, "outstanding");
  assert.equal(s.entry(s.forgivenId), undefined, "the 0.60 expense is gone too");
});

test("cents forgiven before the app remembered it (no mark): recognised by loan, day and size", () => {
  const s = cents();
  s.rt.run(`updateRowFields_('Loans', ${JSON.stringify(s.loan.id)}, { forgiven_with: '' })`);
  s.rt.api("deleteRepayment", { id: s.settle(s.loan).id });
  assert.equal(s.owes(s.loan), 100.6);
  assert.equal(s.entry(s.forgivenId), undefined);
});

test("an amount forgiven by hand stays forgiven: only what was paid is owed", () => {
  const s = byHand();
  s.rt.api("deleteRepayment", { id: s.settle(s.loan).id });
  assert.equal(s.owes(s.loan), 60);
  assert.ok(s.entry(s.forgivenId));
  assert.equal(JSON.parse(s.row(s.loan).forgiven_parts)[0].amount, 40);
  s.rt.api("discardEntry", { id: s.forgivenId });
  assert.equal(s.owes(s.loan), 100, "deleting the Forgave entry then undoes that too");
});

test("its money entry removed (the bots, a conversion), or turned into an income: the same", () => {
  for (const make of [cents, byHand]) {
    const want = make === cents ? 100.6 : 60;
    const a = make();
    a.rt.run(`discardEntryWithRepayments_(${JSON.stringify(a.settle(a.loan).transfer_entry_id)})`);
    assert.equal(a.owes(a.loan), want);
    const b = make();
    b.rt.api("convertRepaymentToEntry", { entry_id: b.settle(b.loan).transfer_entry_id, type: "income", amount: 60, currency: "PEN", date: today(), category_id: b.cat("income"), payment_method_id: b.pm });
    assert.equal(b.owes(b.loan), want);
  }
});

test("lowering the repayment brings back the difference; raising it over what was left is refused", () => {
  const s = byHand();
  const edit = (amount) => s.rt.api("updateSettlement", { id: s.settle(s.loan).id, amount, date: today(), payment_method_id: s.pm });
  assert.throws(() => edit(70), /60\.00/);
  assert.equal(s.row(s.loan).status, "forgiven");
  edit(50);
  assert.equal(s.owes(s.loan), 10);
  edit(60);
  assert.equal(s.owes(s.loan), 0);
  assert.throws(() => edit(70), /60\.00/, "also once the forgiven amount is a part");
});

test("cents: lowered first and deleted later, still nothing stays forgiven", () => {
  const s = cents();
  s.rt.api("updateSettlement", { id: s.settle(s.loan).id, amount: 90, date: today(), payment_method_id: s.pm });
  assert.equal(s.owes(s.loan), 10);
  s.rt.api("deleteRepayment", { id: s.settle(s.loan).id });
  assert.equal(s.owes(s.loan), 100.6);
  assert.equal(s.entry(s.forgivenId), undefined);
});

test("moved to another loan: the first one is owed again", () => {
  const s = byHand();
  const other = s.lend(200, "2026-02-01");
  s.rt.api("updateSettlement", { id: s.settle(s.loan).id, amount: 60, date: today(), payment_method_id: s.pm, loan_id: other.id });
  assert.equal(s.owes(s.loan), 60);
  assert.equal(s.owes(other), 140);
});

test("the repayment screen can change its date without taking the money off a forgiven loan", () => {
  const s = byHand();
  s.rt.api("reassignRepayment", { id: s.settle(s.loan).id, loan_ids: [s.loan.id], amount: 60, date: "2026-02-02", payment_method_id: s.pm });
  assert.equal(s.row(s.loan).status, "forgiven");
  assert.equal(Number(s.settle(s.loan).amount), 60);
  s.rt.api("reassignRepayment", { id: s.settle(s.loan).id, loan_ids: [s.loan.id], amount: 50, date: "2026-02-02", payment_method_id: s.pm });
  assert.equal(s.owes(s.loan), 10);
});

test("a repayment over two loans, one with cents forgiven: both come back whole", () => {
  const s = setup();
  const a = s.lend(30), b = s.lend(70.4, "2026-01-02");
  s.pay(100, [[a, 30], [b, 70]], { forgive_rest: true });
  assert.equal(s.row(b).status, "forgiven");
  s.rt.api("deleteRepayment", { id: s.settle(a).id });
  assert.equal(s.owes(a), 30);
  assert.equal(s.owes(b), 70.4);
});

test("two repayments: deleting the one that did not forgive keeps the cents forgiven", () => {
  const s = setup();
  const loan = s.lend(100.6);
  s.pay(40, [[loan, 40]], { date: "2026-02-01" });
  const first = s.settle(loan).id;
  s.pay(60, [[loan, 60]], { forgive_rest: true });
  s.rt.api("deleteRepayment", { id: first });
  assert.equal(s.owes(loan), 40);
  const second = s.settle(loan).id;
  s.rt.api("deleteRepayment", { id: second });
  assert.equal(s.owes(loan), 100.6);
});

test("paid again after the delete, the loan closes and can be reopened again", () => {
  const s = byHand();
  s.rt.api("deleteRepayment", { id: s.settle(s.loan).id });
  s.pay(60, [[s.loan, 60]]);
  assert.equal(s.row(s.loan).status, "repaid");
  s.rt.api("deleteRepayment", { id: s.settle(s.loan).id });
  assert.equal(s.owes(s.loan), 60);
});

test("a failure halfway puts back the repayment and the forgiveness exactly", () => {
  for (const make of [cents, byHand]) {
    const s = make();
    const st = s.settle(s.loan);
    s.rt.run("ensureLoansForgivenPartsColumn_()");
    const before = state(s.rt);
    const boom = (call) => {
      s.rt.run(`globalThis.__o = deleteEntry_; deleteEntry_ = function (id) { if (id === ${JSON.stringify(st.transfer_entry_id)}) throw new Error('boom'); return globalThis.__o(id); };`);
      try { assert.throws(call, /Nothing was changed/i); } finally { s.rt.run("deleteEntry_ = globalThis.__o;"); }
      assert.equal(state(s.rt), before);
    };
    boom(() => s.rt.api("deleteRepayment", { id: st.id }));
    boom(() => s.rt.api("convertRepaymentToEntry", { entry_id: st.transfer_entry_id, type: "income", amount: 60, currency: "PEN", date: today(), category_id: s.cat("income"), payment_method_id: s.pm }));
    boom(() => s.rt.api("convertRepaymentToRepayment", { entry_id: st.transfer_entry_id, friend_id: s.friend.id, direction: "they_owe_me", amount: 50, currency: "PEN", date: today(), payment_method_id: s.pm, overpay_pending_ok: true }));
  }
});

test("the delete question's figures: what goes with the repayment and what stays", () => {
  const a = cents(), b = byHand();
  const fig = (s) => [s.history().repayments[0].forgiven, s.rt.api("getEntryRepaymentLinks", { id: s.settle(s.loan).transfer_entry_id }).repayment.forgiven,
    s.rt.api("listSettlementsForFriendCurrency", { friendId: s.friend.id, currency: "PEN" })[0].forgiven];
  fig(a).forEach((f) => assert.deepEqual({ ...f }, { currency: "PEN", goes: 0.6, stays: 0 }));
  fig(b).forEach((f) => assert.deepEqual({ ...f }, { currency: "PEN", goes: 0, stays: 40 }));
  const plain = setup();
  const loan = plain.lend(50);
  plain.pay(20, [[loan, 20]]);
  fig({ ...plain, loan }).forEach((f) => assert.equal(f, null));
});
