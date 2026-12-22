// One payment to a partner or lender from the "+" or a waiting bank movement (LoanPayments.gs, owner 2026-12-22). Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function companyCopy() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  rt.run("ROWS_MEMO_ = null; seedCategories();");
  rt.run("setSetting_('company_copy', 'yes')");
  rt.api("saveCompanySetup", { sector: "construction", name: "Constructora Andina", projects: ["Obra Norte"] });
  rt.run("getAllRows('Entries').forEach(function (e) { if (e.status === 'pending') deleteEntry_(e.id); })");
  return rt;
}
const pm = (rt) => rt.rows("Payment Methods")[0].id;
const cat = (rt) => rt.rows("Categories").find((c) => c.key === "loan_interest").id;
const plus = (rt, iso, k) => rt.run(`interestAddMonths_(${JSON.stringify(iso)}, ${k})`);
const shift = (iso, days) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
// Two months overdue (about 50 and 20 days ago), the third about 10 days away.
function loanOf(rt, name = "Ana Loayza Prueba", extra = {}) {
  const first = shift(plus(rt, today(), -2), 10);
  return rt.api("addPartnerMoney", Object.assign({ direction: "in", kind: "loan", amount: 100000, currency: "USD", date: plus(rt, first, -1), payment_method_id: pm(rt), partner_name: name,
    interest: { mode: "rate", value: 1, rate_per: "month", freq: "monthly", first_due: first, end_date: "" } }, extra)).loan;
}
const sched = (rt, loan) => rt.api("getLoanSchedule", { loan_id: loan.id });
const pay = (rt, loan, amount, extra) => rt.api("payLoan", Object.assign({ loan_id: loan.id, amount, date: today(), payment_method_id: pm(rt), category_id: cat(rt) }, extra));
function waiting(rt, description, amount, extra = {}) {
  const e = Object.assign({ id: "w-" + Math.random().toString(36).slice(2), type: "expense", date: today(), amount, currency: "USD", category_id: "", description, payment_method_id: pm(rt), paid_by: "me",
    status: "pending", source: "email", external_id: "" }, extra);
  rt.run(`appendRowObject('Entries', ${JSON.stringify(e)})`);
  return e;
}
const match = (rt, id) => (rt.api("listPendingEntries", {}).find((e) => e.id === id) || {}).loan_pay_match;

test("one payment covers the overdue months, oldest first, with its withholding shared between them", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  pay(rt, loan, 1900, { withholding: 100 });
  const paid = sched(rt, loan).installments.filter((r) => r.paid);
  assert.deepEqual(paid.map((r) => [r.interest, r.withholding]), [[1000, 50], [1000, 50]]);
  assert.equal(sched(rt, loan).interest.overdue, 0);
  assert.equal(sched(rt, loan).withholding_rate, 0.05, "remembered for the next payment");
  assert.equal(rt.api("getLoansToPay", {})[0].withholding_rate, 0.05);
});

test("less leaves the rest due; more must say what it is: capital or the next months", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  assert.equal(pay(rt, loan, 600).short, 400);
  assert.equal(sched(rt, loan).interest.overdue, 1400);
  const before = rt.rows("Entries").length;
  assert.throws(() => pay(rt, loan, 6400));
  assert.equal(rt.rows("Entries").length, before, "refused before anything is written");
  assert.equal(pay(rt, loan, 6400, { extra: "capital" }).capital, 5000);
  assert.equal(sched(rt, loan).remaining_principal, 95000);
  assert.equal(sched(rt, loan).interest.overdue, 0);
  const open = sched(rt, loan).installments.filter((r) => !r.paid);
  pay(rt, loan, open[0].total + open[1].total, { extra: "ahead" });
  assert.equal(sched(rt, loan).installments.filter((r) => !r.paid)[0].due_date, open[2].due_date);
});

test("a waiting bank movement becomes the payment: counted once, gone from Needs review; a refusal leaves it as it was", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  const e = waiting(rt, "Transferencia a ANA LOAYZA P", 950);
  assert.equal(match(rt, e.id).loan_id, loan.id);
  assert.throws(() => pay(rt, loan, 950, { entry_id: e.id, withholding: 5000 }));
  assert.ok(rt.rows("Entries").some((x) => x.id === e.id && x.status === "pending"));
  const spent = () => rt.rows("Entries").filter((x) => x.type === "expense" && x.currency === "USD").reduce((n, x) => n + Number(x.amount), 0);
  const before = spent() - 950;
  pay(rt, loan, 950, { entry_id: e.id, withholding: 50 });
  assert.ok(!rt.rows("Entries").some((x) => x.id === e.id));
  assert.equal(spent() - before, 1000);
  assert.throws(() => pay(rt, loan, 950, { entry_id: e.id, withholding: 50 }), "the same movement never pays twice");
});

test("confirming many leaves such a movement for its own card, in the app and in the bots", () => {
  const rt = companyCopy();
  loanOf(rt);
  const e = waiting(rt, "Transferencia a Ana Loayza", 1000, { category_id: cat(rt) }), other = waiting(rt, "Ferreteria", 80, { category_id: cat(rt) });
  assert.equal(JSON.parse(rt.run("JSON.stringify(botReadyPending_().kept)")).loanPay, 1);
  const out = rt.api("confirmEntries", { items: [{ id: e.id }, { id: other.id }] });
  assert.deepEqual(Array.from(out.confirmed), [other.id]);
  assert.equal(out.kept[0].reason, "loanPay");
});

test("the suggestion: a cut name, an exact amount without a name; never another currency, an unknown amount with no name, or a far date", () => {
  const rt = companyCopy();
  loanOf(rt);
  assert.ok(match(rt, waiting(rt, "Plin a Ana Lo*", 300).id));
  assert.equal(match(rt, waiting(rt, "Ana Torres", 300).id), undefined, "another Ana");
  assert.equal(match(rt, waiting(rt, "Ana Loayza", 1000, { currency: "PEN" }).id), undefined);
  assert.equal(match(rt, waiting(rt, "Ferreteria", 1000).id), undefined, "the oldest payment is far from that day");
  assert.equal(match(rt, waiting(rt, "Ana Loayza", 1000, { type: "income" }).id), undefined);
  const other = companyCopy();
  other.api("addPartnerMoney", { direction: "in", kind: "loan", amount: 100000, currency: "USD", date: plus(other, today(), -1), payment_method_id: pm(other), partner_name: "Socio Prueba",
    interest: { mode: "fixed", value: 1234.5, rate_per: "", freq: "monthly", first_due: today(), end_date: "" } });
  assert.ok(match(other, waiting(other, "Transferencia interbancaria", 1234.5).id));
  assert.equal(match(other, waiting(other, "Transferencia interbancaria", 1200).id), undefined);
});

test("a loan with installments: the whole installment, capital as an early payment, never a part of one", () => {
  const rt = companyCopy();
  const rows = [0, 1, 2].map((n) => ({ due_date: plus(rt, today(), n), principal: 1000, interest: 30, fees: 0 }));
  const loan = rt.api("saveBankLoan", { friend_name: "Prestamista Prueba", amount: 3000, currency: "USD", date: plus(rt, today(), -1), payment_method_id: pm(rt), lender: true, installments: rows }).loan;
  assert.throws(() => pay(rt, loan, 900));
  pay(rt, loan, 1530, { extra: "capital" });
  assert.equal(sched(rt, loan).remaining_principal, 1500);
  assert.throws(() => pay(rt, loan, 9000, { extra: "capital" }), "more capital than is owed");
});

const paidMatch = (rt, id) => (rt.api("listPendingEntries", {}).find((e) => e.id === id) || {}).loan_paid_match;
// The matcher on one line of this account, as analyzeStatements calls it.
function lineOf(rt, amount, date = today()) {
  const lines = JSON.stringify([{ date, description: "TRANSFERENCIA", amount, currency: "USD" }]);
  return JSON.parse(rt.run(`(function () { var es = getAllRows('Entries'); return JSON.stringify(matchStatements_([{ key: 's', pmId: ${JSON.stringify(pm(rt))}, kind: 'csv', lines: ${lines} }], es,
    { payTotals: loanPayTotalsForMatching_(es), repaymentTotals: buildRepaymentTotalsForMatching_() })); })()`)).perLine.s[0];
}

test("a bank e-mail after the payment was typed by hand: already recorded, asked once, never offered as a new payment", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  pay(rt, loan, 950, { withholding: 50 });
  const e = waiting(rt, "Transferencia a Ana Loayza", 950, { category_id: cat(rt) });
  const got = rt.api("listPendingEntries", {}).find((x) => x.id === e.id);
  assert.deepEqual([got.loan_paid_match.name, got.loan_paid_match.amount], ["Ana Loayza Prueba", 950]);
  assert.equal(got.loan_pay_match, undefined);
  assert.equal(got.twins.length, 0, "one question, not two");
  assert.equal(rt.api("confirmEntries", { items: [{ id: e.id }] }).kept[0].reason, "loanPay");
  assert.ok(paidMatch(rt, waiting(rt, "Transferencia a Ana Loayza", 950, { date: shift(today(), -4) }).id));
  assert.equal(paidMatch(rt, waiting(rt, "Transferencia a Ana Loayza", 950, { date: shift(today(), -9) }).id), undefined, "too far");
  assert.equal(paidMatch(rt, waiting(rt, "Ferreteria", 950, { date: shift(today(), -4) }).id), undefined, "no name: a day at most");
  assert.equal(paidMatch(rt, waiting(rt, "Transferencia a Ana Loayza", 940).id), undefined, "another amount");
});

test("a payment recorded FROM a bank movement expects no other e-mail; its own interest waiting for a category is never asked about", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  const e = waiting(rt, "Transferencia a Ana Loayza", 1000);
  pay(rt, loan, 1000, { entry_id: e.id, category_id: "" });
  const own = rt.api("listPendingEntries", {}).find((x) => x.loan_pay_id);
  assert.ok(own, "the interest waits for its category");
  assert.equal(own.loan_pay_match, undefined);
  assert.equal(own.loan_paid_match, undefined);
  assert.throws(() => pay(rt, loan, 1000, { entry_id: own.id }));
  assert.equal(paidMatch(rt, waiting(rt, "Transferencia a Ana Loayza", 1000).id), undefined);
});

test("a statement line is matched to the whole payment: withheld, several months, capital; never to a part", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  pay(rt, loan, 1900 + 5000, { withholding: 100, extra: "capital" });
  const r = lineOf(rt, -6900);
  assert.equal(r.status, "matched");
  assert.equal(r.payTotal, 6900);
  assert.equal(lineOf(rt, -6800).status, "unregistered");
  const id = r.entryId, groups = JSON.parse(rt.run("JSON.stringify(loanPaymentGroups_(getAllRows('Entries')))"));
  assert.equal(Object.keys(groups).length, 1);
  assert.equal(Object.values(groups)[0].ids.length, 5, "two interests, two withholdings, the capital");
  const spread = JSON.parse(rt.run(`JSON.stringify(stmtSpreadPurchaseParts_({ ${JSON.stringify(id)}: true }, getAllRows('Entries')))`));
  assert.equal(Object.keys(spread).length, 5, "the line explains every part");
});

test("the real statement check says it is already recorded, with what left the account", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  pay(rt, loan, 950, { withholding: 50 });
  const out = rt.api("analyzeStatements", { statements: [{ key: rt.run("STMT_ACCT_KEY_PREFIX_") + pm(rt), kind: "csv", period: { start: shift(today(), -10), end: today() },
    lines: [{ date: today(), description: "TRANSFERENCIA", amount: -950, currency: "USD" }] }] });
  const line = (out.statements || out)[0].lines[0];
  assert.equal(line.status, "matched");
  assert.equal(line.entry.amount, 950);
});

test("payments recorded before the mark get it once, whole", () => {
  const rt = companyCopy(), loan = loanOf(rt);
  pay(rt, loan, 950, { withholding: 50 });
  rt.run("getAllRows('Entries').forEach(function (e) { if (e.loan_pay_id) setEntryField_(e.id, 'loan_pay_id', ''); })");
  assert.equal(lineOf(rt, -950).status, "unregistered");
  rt.run("markOldLoanPayments_()");
  assert.equal(lineOf(rt, -950).status, "matched");
});

test("company copies only", () => {
  const { rt } = freshApp({ small: true });
  assert.throws(() => rt.api("getLoansToPay", {}));
  assert.throws(() => rt.api("payLoan", { loan_id: "x", amount: 1, date: today() }));
});
