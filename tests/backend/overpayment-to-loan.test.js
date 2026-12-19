// A repayment's extra (the part paid beyond what was owed) turned into a LOAN (owner, 2026-12-19): the extra goes, the repayment
// keeps what its loans took, a loan of the extra's whole amount appears, balances stay the same and the bank's one line still
// matches. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

// The owner owed a friend 100 and paid 130: 100 on the loan, 30 extra (an expense).
const setup = ({ category = true } = {}) => {
  const { rt, data } = freshApp();
  const pm = data.pms[3].id;
  const friend = rt.api("addFriend", { name: "Test Friend " + Math.random().toString(36).slice(2, 7) });
  rt.api("addLoan", { friend_id: friend.id, direction: "i_owe_them", amount: 100, currency: "PEN", date: "2026-01-01", payment_method_id: pm, description: "Made-up loan" });
  const cat = rt.rows("Categories").find((c) => c.type === "expense").id;
  rt.api("recordRepayment", { friend_id: friend.id, direction: "i_owe_them", amount: 130, date: "2026-03-01", currency: "PEN", payment_method_id: pm,
    ...(category ? { overpay_category_id: cat } : {}) });
  const line = () => rt.api("getFriendRepaymentHistory", { friendId: friend.id }).repayments[0];
  const gapId = line().gap.entry_id;
  const toLoan = (over = {}) => rt.api("convertEntryToLoan", { entry_id: gapId, friend_id: friend.id, direction: "they_owe_me", amount: 30, currency: "PEN",
    date: "2026-03-01", payment_method_id: pm, description: "Made-up extra", ...over });
  const bal = () => (rt.api("listPaymentMethodBalances", {}).find((r) => r.id === pm) || { balances: [] }).balances.find((x) => x.currency === "PEN").amount;
  rt.api("setPaymentMethodOpeningBalance", { id: pm, balances: [{ currency: "PEN", amount: 1000, date: "2025-12-01" }] });
  return { rt, pm, friend, line, gapId, toLoan, bal };
};

test("the extra becomes a loan: extra gone, repayment unchanged on its loans, a loan of 30 they owe me, same balance", () => {
  const { rt, friend, line, gapId, toLoan, bal } = setup();
  const before = bal();
  const tid = line().transfer_entry_id;
  const res = toLoan();
  assert.equal(res.from_extra, true);
  assert.ok(!rt.rows("Entries").some((e) => e.id === gapId), "the extra entry is gone");
  const ln = line();
  assert.equal(ln.amount, 100, "the repayment keeps what its loans took");
  assert.ok(!ln.gap, "no extra any more");
  assert.equal(ln.transfer_entry_id, tid);
  const loan = rt.rows("Loans").find((l) => l.id === res.loan.id);
  assert.equal(loan.friend_id, friend.id);
  assert.equal(loan.direction, "they_owe_me");
  assert.equal(Number(loan.amount), 30);
  assert.equal(Math.round(bal() * 100) / 100, Math.round(before * 100) / 100, "the loan's money replaces the extra's");
  const rows = rt.rows("Settlements").filter((s) => s.transfer_entry_id === tid);
  assert.ok(rows.length && rows.every((s) => s.gap_loan_id === res.loan.id && !s.gap_entry_id));
});

test("a waiting extra (Needs review) can become a loan too", () => {
  const { rt, gapId, toLoan, line } = setup({ category: false });
  assert.equal(rt.rows("Entries").find((e) => e.id === gapId).status, "pending");
  toLoan();
  assert.ok(!rt.rows("Entries").some((e) => e.id === gapId));
  assert.equal(line().amount, 100);
});

test("refused, nothing changed: another amount, another currency, the wrong direction, or a repayment instead", () => {
  const { rt, gapId, toLoan, line, friend, pm } = setup();
  const count = () => [rt.rows("Entries").length, rt.rows("Loans").length, rt.rows("Settlements").length].join("/");
  const was = count();
  assert.throws(() => toLoan({ amount: 20 }), /whole amount/);
  assert.throws(() => toLoan({ currency: "USD" }), /whole amount/);
  assert.throws(() => toLoan({ direction: "i_owe_them" }), /loan you gave/);
  assert.throws(() => rt.api("convertEntryToRepayment", { entry_id: gapId, friend_id: friend.id, direction: "i_owe_them", amount: 30, currency: "PEN",
    date: "2026-03-01", payment_method_id: pm, overpay_pending_ok: true }), /extra part of a repayment/);
  assert.equal(count(), was);
  assert.equal(line().gap.amount, 30);
});

test("bank statement: the one line of 130 still matches the repayment, and the loan's money is explained by it", () => {
  const { rt, pm, line, toLoan } = setup();
  const res = toLoan();
  const ln = line();
  const loan = rt.rows("Loans").find((l) => l.id === res.loan.id);
  const totals = JSON.parse(rt.run("JSON.stringify(buildRepaymentTotalsForMatching_())"));
  assert.deepEqual(totals[ln.transfer_entry_id], { gapEntryId: loan.transfer_entry_id, total: 130 });
  const entries = JSON.stringify(rt.rows("Entries").filter((e) => e.id === ln.transfer_entry_id || e.id === loan.transfer_entry_id));
  const lines = JSON.stringify([
    { date: "2026-03-01", description: "TRANSF ENVIADA", amount: -130, currency: "PEN" },
    { date: "2026-03-01", description: "OTRO", amount: -30, currency: "PEN" }
  ]);
  const result = JSON.parse(rt.run(`JSON.stringify(matchStatements_([{ key: 's', pmId: ${JSON.stringify(pm)}, kind: 'csv', lines: ${lines} }], ${entries}, { repaymentTotals: ${JSON.stringify(totals)} }))`));
  assert.equal(result.perLine.s[0].status, "matched");
  assert.equal(result.perLine.s[0].entryId, ln.transfer_entry_id);
  assert.equal(result.perLine.s[0].viaRepayment, true);
  assert.equal(result.perLine.s[1].status, "unregistered", "the loan's 30 already belongs to the 130 line");
});

test("editing the repayment afterwards keeps the loan remembered; the loan on another account is not summed", () => {
  const { rt, line, toLoan } = setup();
  const res = toLoan();
  const ln = line();
  rt.api("reassignRepayment", { id: ln.id, loan_ids: ln.parts.map((p) => p.loan_id), date: "2026-03-02" });
  const rows = rt.rows("Settlements").filter((s) => s.transfer_entry_id === ln.transfer_entry_id);
  assert.ok(rows.length && rows.every((s) => s.gap_loan_id === res.loan.id));
  assert.ok(JSON.parse(rt.run("JSON.stringify(buildRepaymentTotalsForMatching_())"))[ln.transfer_entry_id]);
  // the loan's money moved to another account: the bank's line can no longer be both
  const loan = rt.rows("Loans").find((l) => l.id === res.loan.id);
  const other = rt.rows("Payment Methods").find((p) => p.id !== ln.payment_method_id && p.type !== "investment").id;
  rt.run(`setEntryField_(${JSON.stringify(loan.transfer_entry_id)}, 'payment_method_id', ${JSON.stringify(other)})`);
  assert.ok(!JSON.parse(rt.run("JSON.stringify(buildRepaymentTotalsForMatching_())"))[ln.transfer_entry_id]);
});
