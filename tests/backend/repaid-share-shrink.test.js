// A shared purchase whose friend's share gets SMALLER after the friend repaid it (a bank statement taking the card's lower amount,
// an edit): the repayments never end up above the debt. The part above the new share leaves the repayment's money entry and goes
// into its extra ("Overpayment from …"), pending in Needs review; a share that grows back (an Undo) takes it back (owner, 2026-12-15).
// Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

function setup() {
  const { rt, data } = freshApp({ entries: 20 });
  const pm = data.pms[3].id;
  const cat = data.cats.find((c) => c.type === "expense");
  const buy = rt.api("createEntry", { type: "expense", date: "2026-11-08", amount: 30.18, currency: "PEN", category_id: cat.id, description: "Shop test", paid_by: "me", payment_method_id: pm });
  const ana = rt.api("addFriend", { name: "Shrink Ana" });
  rt.api("saveEntrySplits", { entryId: buy.id, splits: [{ friend_id: ana.id, amount: 10.06 }] });
  const loan = rt.rows("Loans").find((l) => l.entry_id === buy.id);
  return { rt, pm, buy, ana, loan };
}
const settlementsOf = (rt, loanId) => rt.rows("Settlements").filter((s) => s.loan_id === loanId);
const sum = (rows) => Math.round(rows.reduce((n, s) => n + Number(s.amount), 0) * 100) / 100;
const entry = (rt, id) => rt.rows("Entries").find((e) => e.id === id);
const overs = (rt) => rt.api("listLoanBalances", { withUnreadable: true }).sheet_check.over;

test("a repaid share that shrinks: the extra goes to Needs review, the debt stays repaid, the money stays the same", () => {
  const { rt, pm, buy, ana, loan } = setup();
  rt.api("recordRepayment", { friend_id: ana.id, direction: "they_owe_me", amount: 10.06, currency: "PEN", date: "2026-11-26", payment_method_id: pm });
  const te = settlementsOf(rt, loan.id)[0].transfer_entry_id;

  rt.api("saveEntrySplits", { entryId: buy.id, splits: [{ friend_id: ana.id, amount: 9.92 }] });
  const l = rt.rows("Loans").find((x) => x.id === loan.id);
  assert.equal(Number(l.amount), 9.92);
  assert.equal(l.status, "repaid");
  assert.equal(sum(settlementsOf(rt, loan.id)), 9.92, "the repayment now pays exactly the new share");
  assert.equal(Number(entry(rt, te).amount), 9.92, "the repayment's money entry holds what is on the debt");
  const gapId = settlementsOf(rt, loan.id)[0].gap_entry_id;
  const gap = entry(rt, gapId);
  assert.equal(Number(gap.amount), 0.14);
  assert.equal(gap.type, "income");
  assert.equal(gap.status, "pending", "waits in Needs review");
  assert.equal(gap.date, "2026-11-26", "the day the money arrived");
  assert.equal(gap.payment_method_id, pm);
  assert.equal(overs(rt).length, 0, "no 'more than was owed' warning");

  // grows back (an Undo of the statement): the extra returns to the debt and its entry goes away
  rt.api("saveEntrySplits", { entryId: buy.id, splits: [{ friend_id: ana.id, amount: 10.06 }] });
  assert.equal(sum(settlementsOf(rt, loan.id)), 10.06);
  assert.equal(Number(entry(rt, te).amount), 10.06);
  assert.equal(entry(rt, gapId), undefined, "the extra entry is gone");
  assert.equal(String(settlementsOf(rt, loan.id)[0].gap_entry_id || ""), "");
  assert.equal(rt.rows("Loans").find((x) => x.id === loan.id).status, "repaid");
});

test("a repayment that already had an extra: the new part is added to it and it goes back to Needs review", () => {
  const { rt, pm, buy, ana, loan } = setup();
  const res = rt.api("recordRepayment", { friend_id: ana.id, direction: "they_owe_me", amount: 10.39, currency: "PEN", date: "2026-11-26", payment_method_id: pm });
  const gapId = res.overpayment_entry.id;
  const cat = rt.rows("Categories").find((c) => c.type === "income");
  rt.api("updateEntry", { id: gapId, fields: { category_id: cat.id, status: "confirmed" } });

  rt.api("saveEntrySplits", { entryId: buy.id, splits: [{ friend_id: ana.id, amount: 9.92 }] });
  const gap = entry(rt, gapId);
  assert.equal(Number(gap.amount), 0.47);
  assert.equal(gap.status, "pending");
  assert.equal(rt.rows("Entries").filter((e) => /Shrink Ana/.test(String(e.description)) && e.type === "income").length, 1, "one extra per repayment");
  assert.equal(overs(rt).length, 0);
});

test("a share that shrinks while nothing is repaid changes only the debt", () => {
  const { rt, buy, ana, loan } = setup();
  const before = rt.rows("Entries").length;
  rt.api("saveEntrySplits", { entryId: buy.id, splits: [{ friend_id: ana.id, amount: 9.92 }] });
  assert.equal(rt.rows("Entries").length, before);
  assert.equal(settlementsOf(rt, loan.id).length, 0);
});

test("the one-time repair: a debt already left below its repayment (the old code) is fitted, once", () => {
  const { rt, pm, ana, loan } = setup();
  rt.api("recordRepayment", { friend_id: ana.id, direction: "they_owe_me", amount: 10.06, currency: "PEN", date: "2026-11-26", payment_method_id: pm });
  rt.run(`updateRowFields_('Loans', ${JSON.stringify(loan.id)}, { amount: 9.92 });`);   // what the old code did to a repaid debt
  assert.equal(overs(rt).length, 1, "the warning, as on the owner's phone");
  assert.equal(Number(overs(rt)[0].extra), 0.14);

  rt.run("healFitRepaidShares_()");
  assert.equal(overs(rt).length, 0, "the warning is gone");
  assert.equal(sum(settlementsOf(rt, loan.id)), 9.92);
  const gap = entry(rt, settlementsOf(rt, loan.id)[0].gap_entry_id);
  assert.equal(Number(gap.amount), 0.14);
  assert.equal(gap.status, "pending");
  const n = rt.rows("Entries").length;
  rt.run("healFitRepaidShares_()");   // twice changes nothing
  assert.equal(rt.rows("Entries").length, n);
  assert.equal(Number(entry(rt, gap.id).amount), 0.14);
});

test("the one-time repair leaves a repayment typed in the Sheet by hand alone", () => {
  const { rt, ana, loan } = setup();
  rt.run(`appendRowObject('Settlements', { id: 'hand-1', loan_id: ${JSON.stringify(loan.id)}, date: '2026-11-26', amount: 12, payment_method_id: '', offset_loan_id: '', transfer_entry_id: '' });`);
  rt.run("healFitRepaidShares_()");
  assert.equal(sum(settlementsOf(rt, loan.id)), 12);
  assert.equal(overs(rt).length, 1, "still flagged for the person to check");
  assert.ok(ana);
});
