// A debt in one currency repaid in another at the rate agreed (owner, 2026-12-28; backend/RepayOtherCurrency.gs).
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const usd = (amount, rate = 3.7) => ({ currency: "USD", amount, rate, rate_base: "USD" });

function setup(loans = [370], dir = "they_owe_me", cur = "PEN") {
  const { rt, data } = freshApp();
  const f = rt.api("addFriend", { name: "Rate Friend " + Math.random().toString(36).slice(2, 6) });
  const pm = data.pms[3].id;
  const ids = loans.map((amount, i) => rt.api("addLoan", { friend_id: f.id, direction: dir, amount, currency: cur, date: `2026-01-0${i + 1}`, opening: true }).id);
  const repay = (paid_with, extra = {}) => rt.api("recordRepayment", { friend_id: f.id, direction: dir, currency: cur, amount: 1, date: today(), payment_method_id: pm, paid_with, ...extra });
  const net = () => { const b = rt.api("listLoanBalances", {}).find((x) => x.friend_id === f.id); return b ? Object.fromEntries(b.balances.map((x) => [x.currency, Math.round(x.net * 100) / 100])) : {}; };
  const rows = () => rt.rows("Settlements").filter((s) => ids.includes(s.loan_id));
  const entry = () => rt.rows("Entries").find((e) => e.id === rows()[0].transfer_entry_id);
  const extra = () => rt.rows("Entries").find((e) => e.id === rows()[0].gap_entry_id);
  const line = () => rt.api("getFriendRepaymentHistory", { friendId: f.id }).repayments[0];
  return { rt, f, pm, ids, repay, net, rows, entry, extra, line };
}

test("USD pays a PEN debt whole: the debt drops in PEN, the account gets USD, both amounts and the rate are kept", () => {
  const s = setup();
  const res = s.repay(usd(100));
  assert.equal(res.overpaid, 0);
  assert.deepEqual(s.net(), {});
  assert.equal(s.entry().type, "transfer");
  assert.equal(s.entry().currency, "USD");
  assert.equal(Number(s.entry().amount), 100);
  const [row] = s.rows();
  assert.deepEqual([Number(row.amount), row.paid_currency, Number(row.paid_amount), Number(row.paid_rate), row.paid_rate_base], [370, "USD", 100, 3.7, "USD"]);
  const l = s.line();
  assert.deepEqual([l.amount, l.currency, l.paid_in.amount, l.paid_in.currency, l.unapplied], [370, "PEN", 100, "USD", 0]);
});

test("a part: the rest stays owed in PEN", () => {
  const s = setup([500]);
  s.repay(usd(100));
  assert.deepEqual(s.net(), { PEN: 130 });
});

test("the other currency's cents never leave a cent owed or an extra", () => {
  for (const owed of [373.5, 100.01, 99.99, 1234.56]) {
    const s = setup([owed]);
    const res = s.repay(usd(Math.round(owed / 3.7 * 100) / 100));
    assert.equal(res.overpaid, 0, String(owed));
    assert.deepEqual(s.net(), {}, String(owed));
  }
});

test("soles pay a dollar debt: the rate still reads USD 1 = PEN 3.70", () => {
  const s = setup([100], "i_owe_them", "USD");
  const res = s.repay({ currency: "PEN", amount: 370, rate: 3.7, rate_base: "USD" });
  assert.equal(res.overpaid, 0);
  assert.deepEqual(s.net(), {});
  assert.deepEqual([s.entry().currency, Number(s.entry().amount)], ["PEN", 370]);
});

test("several loans: the rows' shares add up to exactly what was paid", () => {
  const s = setup([33.33, 33.33, 33.34, 270]);
  s.repay(usd(100));
  const sum = s.rows().reduce((n, r) => n + Number(r.paid_amount), 0);
  assert.equal(Math.round(sum * 100) / 100, 100);
  assert.deepEqual(s.net(), {});
});

test("more than owed: the extra is income in the currency that arrived, waiting in Needs review", () => {
  const s = setup();
  const res = s.repay(usd(120));
  assert.deepEqual([res.overpaid, res.currency, res.debt_currency], [20, "USD", "PEN"]);
  assert.deepEqual([s.extra().type, s.extra().currency, Number(s.extra().amount), s.extra().status], ["income", "USD", 20, "pending"]);
  assert.equal(Number(s.entry().amount), 100);
  assert.equal(s.line().paid_in.amount, 120);
  assert.equal(s.line().amount, 370);
  // the clean-up of links between currencies leaves this one alone
  s.rt.run("unlinkCrossCurrencyGapEntries_()");
  assert.ok(s.extra());
});

test("only the loans chosen, and a small rest forgiven", () => {
  const s = setup([370, 50]);
  s.repay(usd(99.8), { allocations: [{ loan_id: s.ids[0], amount: 369.26 }], limit: true, forgive_rest: true });
  assert.deepEqual(s.net(), { PEN: 50 });
});

test("a bad rate is refused and nothing is written", () => {
  const s = setup();
  const before = s.rt.rows("Entries").length;
  for (const bad of [{ rate: 0 }, { rate: "x" }, { rate: -3 }, { rate_base: "EUR" }, { amount: 0 }]) assert.throws(() => s.repay({ ...usd(100), ...bad }));
  assert.equal(s.rt.rows("Entries").length, before);
  assert.deepEqual(s.net(), { PEN: 370 });
});

test("sent twice, recorded once", () => {
  const s = setup([500]);
  const client_id = "0f0f0f0f-1111-4222-8333-444444444444";
  s.repay(usd(100), { client_id });
  assert.equal(s.repay(usd(100), { client_id }).repeat, true);
  assert.deepEqual(s.net(), { PEN: 130 });
});

test("the editor: another amount and another rate, in the money that moved", () => {
  const s = setup([500]);
  s.repay(usd(100));
  s.rt.api("reassignRepayment", { id: s.rows()[0].id, loan_ids: s.ids, amount: 110, limit: true });
  assert.deepEqual(s.net(), { PEN: 93 });
  assert.equal(Number(s.entry().amount), 110);
  s.rt.api("reassignRepayment", { id: s.rows()[0].id, loan_ids: s.ids, amount: 110, limit: true, rate: 3.8 });
  assert.deepEqual(s.net(), { PEN: 82 });
  s.rt.api("reassignRepayment", { id: s.rows()[0].id, loan_ids: s.ids, amount: 150, limit: true, rate: 4 });
  assert.deepEqual(s.net(), {});
  assert.deepEqual([Number(s.entry().amount), s.extra().currency, Number(s.extra().amount)], [125, "USD", 25]);
});

test("editing one row, then deleting the repayment", () => {
  const s = setup();
  s.repay(usd(100));
  s.rt.api("updateSettlement", { id: s.rows()[0].id, amount: 185, date: today(), payment_method_id: s.pm });
  assert.deepEqual([Number(s.entry().amount), s.entry().currency], [50, "USD"]);
  s.rt.api("deleteRepayment", { id: s.rows()[0].id });
  assert.deepEqual(s.net(), { PEN: 370 });
  assert.equal(s.rows().length, 0);
});

test("the loan deleted and the payment kept, then applied to another loan: the dollars and the rate come back with it", () => {
  const s = setup([370]);
  s.repay(usd(100));
  s.rt.api("deleteLoan", { id: s.ids[0], repayments: "keep" });
  assert.deepEqual(s.net(), { PEN: -370 });
  const other = s.rt.api("addLoan", { friend_id: s.f.id, direction: "they_owe_me", amount: 370, currency: "PEN", date: "2026-02-01", opening: true });
  const kept = s.rt.rows("Loans").find((l) => l.friend_id === s.f.id && l.unapplied_sources);
  s.rt.api("applyUnappliedPayment", { id: kept.id, loan_ids: [other.id] });
  assert.deepEqual(s.net(), {});
  const row = s.rt.rows("Settlements").find((r) => r.loan_id === other.id);
  assert.deepEqual([Number(row.amount), row.paid_currency, Number(row.paid_amount), Number(row.paid_rate)], [370, "USD", 100, 3.7]);
  assert.equal(s.line().unapplied, 0);
});

test("a shared expense that gets smaller after it was repaid in dollars: the difference becomes extra dollars", () => {
  const { rt, data } = freshApp();
  const f = rt.api("addFriend", { name: "Share Friend" });
  const cat = data.cats ? data.cats.find((c) => c.type === "expense").id : rt.rows("Categories").find((c) => c.type === "expense").id;
  const pm = data.pms[3].id;
  const e = rt.api("createEntry", { type: "expense", date: "2026-01-05", amount: 740, currency: "PEN", category_id: cat, description: "Dinner", paid_by: "me", payment_method_id: pm });
  rt.api("saveEntrySplits", { entryId: e.id, splits: [{ friend_id: f.id, amount: 370 }] });
  const loan = rt.rows("Loans").find((l) => l.friend_id === f.id);
  rt.api("recordRepayment", { friend_id: f.id, direction: "they_owe_me", currency: "PEN", amount: 370, date: today(), payment_method_id: pm, paid_with: usd(100) });
  rt.api("saveEntrySplits", { entryId: loan.entry_id, splits: [{ friend_id: f.id, amount: 185 }] });
  const row = rt.rows("Settlements").find((r) => r.loan_id === loan.id);
  assert.deepEqual([Number(row.amount), Number(row.paid_amount)], [185, 50]);
  const te = rt.rows("Entries").find((x) => x.id === row.transfer_entry_id), gap = rt.rows("Entries").find((x) => x.id === row.gap_entry_id);
  assert.deepEqual([Number(te.amount), te.currency, Number(gap.amount), gap.currency], [50, "USD", 50, "USD"]);
});

test("an income in dollars turned into the repayment of a PEN debt", () => {
  const s = setup();
  const cat = s.rt.rows("Categories").find((c) => c.type === "income").id;
  const made = s.rt.api("createEntry", { type: "income", date: today(), amount: 100, currency: "USD", category_id: cat, description: "Transfer in", payment_method_id: s.pm });
  s.rt.api("convertEntryToRepayment", { entry_id: made.id, friend_id: s.f.id, direction: "they_owe_me", amount: 370, currency: "PEN", date: today(), payment_method_id: s.pm, overpay_pending_ok: true, require_owed: true, paid_with: usd(100) });
  assert.deepEqual(s.net(), {});
  assert.deepEqual([s.entry().type, s.entry().currency, Number(s.entry().amount)], ["transfer", "USD", 100]);
});

test("the question's facts: one currency owed, the loans and the month's rate", () => {
  const s = setup();
  s.rt.api("setExchangeRate", { currency: "USD", month: today().slice(0, 7), rate: 3.75 });
  const q = { friend_id: s.f.id, direction: "they_owe_me", currency: "USD", date: today() };
  const res = s.rt.api("getRepayOtherCurrency", q);
  assert.equal(res.currency, "PEN");
  assert.ok(Math.abs(res.per - 3.75) < 1e-9);
  assert.equal(res.loans.length, 1);
  assert.equal(s.rt.api("getRepayOtherCurrency", { ...q, direction: "i_owe_them" }).currency, "");
  s.rt.api("addLoan", { friend_id: s.f.id, direction: "they_owe_me", amount: 10, currency: "EUR", date: "2026-01-02", opening: true });
  assert.equal(s.rt.api("getRepayOtherCurrency", q).currency, "", "two currencies owed: not asked");
});

test("the entry's links speak the entry's own currency", () => {
  const s = setup();
  s.repay(usd(100));
  const r = s.rt.api("getEntryRepaymentLinks", { id: s.entry().id }).repayment;
  assert.deepEqual([r.currency, r.total], ["USD", 100]);
});

test("a hand-typed rate or money: clear text is read, an unreadable cell is worked out from the others and named on Home", () => {
  const cases = [
    [{ paid_rate: "3,70" }, 100, 3.7, []],
    [{ paid_rate: "3,7125" }, 100, 3.7125, []],
    [{ paid_currency: " usd " }, 100, 3.7, []],
    [{ paid_rate: "about 3.7" }, 100, 3.7, ["paid_rate"]],
    [{ paid_rate: "" }, 100, 3.7, ["paid_rate"]],
    [{ paid_rate: 0 }, 100, 3.7, ["paid_rate"]],
    [{ paid_amount: "a hundred" }, 100, 3.7, ["paid_amount"]],
    [{ paid_amount: "?", paid_rate: "?" }, 370, 1, ["paid_amount", "paid_rate"]]
  ];
  for (const [typed, money, rate, named] of cases) {
    const s = setup();
    s.repay(usd(100));
    s.rt.run(`updateRowFields_('Settlements', ${JSON.stringify(s.rows()[0].id)}, ${JSON.stringify(typed)})`);
    const l = s.line(), label = JSON.stringify(typed);
    assert.deepEqual([l.paid_in.currency, l.paid_in.amount, Math.round(l.paid_in.per * 1e4) / 1e4], ["USD", money, rate], label);
    assert.deepEqual(s.net(), {}, label);
    const u = s.rt.api("getHomeGlance", { fresh: true }).unreadable;
    assert.deepEqual(((u && u.rows) || []).map((r) => r.field), named, label);
    assert.ok(!/NaN|Infinity/.test(JSON.stringify(l)), label);
  }
});

test("a rate whose base cell was wiped reads the way that gives the debt paid", () => {
  const s = setup([100], "i_owe_them", "USD");
  s.repay({ currency: "PEN", amount: 370, rate: 3.7, rate_base: "USD" });
  s.rt.run(`updateRowFields_('Settlements', ${JSON.stringify(s.rows()[0].id)}, { paid_rate_base: '' })`);
  assert.equal(Math.round(s.line().paid_in.per * 370), 100);
});
