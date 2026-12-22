// A loan to the company that pays interest only, its capital with no return date (LoanInterest.gs, owner 2026-12-22). Made-up data.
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
  return rt;
}
const pm = (rt) => rt.rows("Payment Methods")[0].id;
const cat = (rt) => rt.rows("Categories").find((c) => c.key === "loan_interest").id;
const plus = (rt, iso, k) => rt.run(`interestAddMonths_(${JSON.stringify(iso)}, ${k})`);
const shift = (iso, days) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
// A first payment about 50 days ago: two are overdue and the third is ~10 days away, on any day of the month this runs.
const lateFirst = (rt) => shift(plus(rt, today(), -2), 10);
const monthly = (first, extra) => Object.assign({ mode: "rate", value: 1, rate_per: "month", freq: "monthly", first_due: first, end_date: "" }, extra);
function partnerLoan(rt, date, interest, extra = {}) {
  return rt.api("addPartnerMoney", Object.assign({ direction: "in", kind: "loan", amount: 100000, currency: "USD", date, payment_method_id: pm(rt),
    partner_name: "Socia Prueba", interest }, extra)).loan;
}
const sched = (rt, loan) => rt.api("getLoanSchedule", { loan_id: loan.id });
const open = (s) => s.installments.filter((r) => !r.paid);

test("100,000 with no return date at 1% a month: 1,000 every month, whatever its days, and no capital to come", () => {
  const rt = companyCopy();
  const t = today(), loan = partnerLoan(rt, t, monthly(plus(rt, t, 1)));
  assert.equal(loan.due_date || "", "", "no automatic return date");
  const s = sched(rt, loan);
  assert.equal(s.installments.length, 12);
  assert.ok(s.installments.every((r) => r.interest === 1000 && r.principal === 0 && r.status === "due"));
  assert.equal(s.remaining_principal, 100000);
  assert.equal(s.interest.overdue, 0);
  assert.equal(rt.rows("Loan Installments").length, 0, "nothing is stored until it is paid");
  assert.equal(rt.rows("Friends").find((f) => f.id === loan.friend_id).role, "partner");
});

test("a yearly rate and a fixed amount, every 3 months; the last day of the month never drifts", () => {
  const rt = companyCopy();
  const loan = partnerLoan(rt, today(), monthly(plus(rt, today(), 3), { value: 12, rate_per: "year", freq: "quarterly" }));
  assert.equal(sched(rt, loan).installments[0].interest, 3000);
  const fixed = partnerLoan(rt, today(), monthly(plus(rt, today(), 3), { mode: "fixed", value: 2500, freq: "quarterly" }));
  assert.equal(sched(rt, fixed).installments[1].interest, 2500);
  assert.deepEqual([1, 2, 3].map((k) => plus(rt, "2027-01-31", k)), ["2027-02-28", "2027-03-31", "2027-04-30"]);
});

test("paying one month: an expense of the company with its withholding; the debt stays; twice is refused; deleting it makes it due again", () => {
  const rt = companyCopy();
  const first = lateFirst(rt), loan = partnerLoan(rt, plus(rt, first, -1), monthly(first));
  const s = sched(rt, loan), late = open(s).filter((r) => r.status === "overdue");
  assert.equal(late.length, 2);
  assert.equal(s.interest.overdue, 2000, "overdue interest is apart, with no interest on it");
  assert.equal(s.remaining_principal, 100000);
  const res = rt.api("recordInstallment", { id: late[0].id, date: today(), payment_method_id: pm(rt), withholding: 50, category_id: cat(rt) });
  const e = rt.rows("Entries").find((x) => x.id === res.extra_entry_id);
  assert.equal(e.type, "expense");
  assert.equal(Number(e.amount), 1000);
  assert.equal(e.company_id, rt.rows("Companies")[0].id);
  assert.equal(res.transfer_entry_id, "");
  assert.equal(Number(rt.rows("Loans").find((l) => l.id === res.withholding_loan_id).amount), 50);
  const after = sched(rt, loan);
  assert.equal(after.remaining_principal, 100000);
  assert.equal(after.interest.overdue, 1000);
  assert.equal(after.installments.filter((r) => r.paid).length, 1);
  assert.throws(() => rt.api("recordInstallment", { id: late[0].id, date: today(), payment_method_id: pm(rt) }));
  rt.api("discardEntry", { id: res.extra_entry_id });
  assert.equal(sched(rt, loan).interest.overdue, 2000);
  rt.api("recordInstallment", { id: late[0].id, date: today(), payment_method_id: pm(rt), category_id: cat(rt) });
  assert.equal(rt.rows("Loan Installments").length, 1, "the same row is used again");
});

test("part of the capital given back: a rate follows from the next full period; a fixed amount asks", () => {
  const rt = companyCopy();
  // the return falls on the day the next payment's period begins
  const first = shift(today(), 10), t = plus(rt, first, -1), start = plus(rt, first, -2), loan = partnerLoan(rt, start, monthly(first));
  rt.api("recordEarlyPayment", { loan_id: loan.id, date: t, payment_method_id: pm(rt), principal: 40000 });
  assert.deepEqual(open(sched(rt, loan)).slice(0, 2).map((r) => r.interest), [600, 600]);
  const fixed = partnerLoan(rt, start, monthly(first, { mode: "fixed", value: 1000 }));
  rt.api("recordEarlyPayment", { loan_id: fixed.id, date: t, payment_method_id: pm(rt), principal: 50000 });
  let s = sched(rt, fixed);
  assert.equal(open(s)[0].interest, 1000);
  assert.equal(s.interest.ask_fixed, true);
  rt.api("recordEarlyPayment", { loan_id: fixed.id, date: t, payment_method_id: pm(rt), principal: 10000, new_interest: 400 });
  s = sched(rt, fixed);
  assert.equal(open(s)[0].interest, 400);
  assert.equal(s.interest.ask_fixed, false);
  rt.api("recordEarlyPayment", { loan_id: fixed.id, date: t, payment_method_id: pm(rt), principal: 40000 });
  assert.equal(open(sched(rt, fixed)).length, 0, "all the capital is back: nothing more to pay");
});

test("paying less leaves the rest due on the same date; the payments are undone one by one; or it is settled for less", () => {
  const rt = companyCopy();
  const first = lateFirst(rt), loan = partnerLoan(rt, plus(rt, first, -1), monthly(first));
  const id = sched(rt, loan).installments[0].id;
  const pay = (interest, extra) => rt.api("recordInstallment", Object.assign({ id, date: today(), payment_method_id: pm(rt), category_id: cat(rt), interest }, extra));
  const rest = () => open(sched(rt, loan)).filter((r) => r.due_date === first).map((r) => [r.interest, r.interest_due, r.status]);
  const one = pay(600);
  assert.deepEqual(rest(), [[400, 1000, "overdue"]]);
  assert.equal(sched(rt, loan).interest.overdue, 1400);
  const two = pay(400);
  assert.deepEqual(rest(), []);
  assert.equal(sched(rt, loan).interest.overdue, 1000);
  assert.throws(() => pay(100), "nothing left on that date");
  rt.api("discardEntry", { id: one.extra_entry_id });
  assert.deepEqual(rest(), [[600, 1000, "overdue"]], "the first payment undone: its part is due again");
  rt.api("discardEntry", { id: two.extra_entry_id });
  assert.deepEqual(rest(), [[1000, 0, "overdue"]]);
  pay(600);
  pay(300, { settled: true });
  assert.deepEqual(rest(), [], "settled for less");
  assert.equal(sched(rt, loan).remaining_principal, 100000);
  // the first terms' leftovers stay when the rate changes later
  const s = sched(rt, loan), second = open(s)[0];
  rt.api("recordInstallment", { id: second.id, date: today(), payment_method_id: pm(rt), category_id: cat(rt), interest: 250 });
  rt.api("saveLoanInterest", Object.assign({ loan_id: loan.id }, monthly(open(sched(rt, loan))[1].due_date, { value: 2 })));
  assert.deepEqual(open(sched(rt, loan)).slice(0, 2).map((r) => r.interest), [750, 2000]);
});

test("a payment made ahead is not touched when capital comes back with a new fixed amount", () => {
  const rt = companyCopy();
  const first = plus(rt, today(), 1), loan = partnerLoan(rt, today(), monthly(first, { mode: "fixed", value: 1000 }));
  rt.api("recordInstallment", { id: sched(rt, loan).installments[0].id, date: today(), payment_method_id: pm(rt), category_id: cat(rt) });
  rt.api("recordEarlyPayment", { loan_id: loan.id, date: today(), payment_method_id: pm(rt), principal: 50000, new_interest: 500 });
  assert.deepEqual(sched(rt, loan).installments.slice(0, 3).map((r) => [r.paid, r.interest]), [[true, 1000], [false, 500], [false, 500]]);
  assert.ok(!rt.rows("Loan Interest").some((t) => t.first_due === first && Number(t.value) === 500));
});

test("a new rate counts from its date and never touches what was paid", () => {
  const rt = companyCopy();
  const start = plus(rt, today(), -2), loan = partnerLoan(rt, start, monthly(plus(rt, start, 1)));
  const s = sched(rt, loan);
  rt.api("recordInstallment", { id: s.installments[0].id, date: today(), payment_method_id: pm(rt), category_id: cat(rt) });
  assert.throws(() => rt.api("saveLoanInterest", Object.assign({ loan_id: loan.id }, monthly(s.installments[0].due_date, { value: 2 }))));
  const from = s.installments[3].due_date;
  rt.api("saveLoanInterest", Object.assign({ loan_id: loan.id }, monthly(from, { value: 2 })));
  assert.deepEqual(sched(rt, loan).installments.slice(0, 5).map((r) => r.interest), [1000, 1000, 1000, 2000, 2000]);
});

test("an agreed end: the payments stop there and the capital is due that day; recording it repays the loan", () => {
  const rt = companyCopy();
  const t = today(), end = plus(rt, plus(rt, t, 1), 2), loan = partnerLoan(rt, t, monthly(plus(rt, t, 1), { end_date: end }));
  const s = sched(rt, loan);
  assert.deepEqual(s.installments.map((r) => [r.interest, r.principal]), [[1000, 0], [1000, 0], [1000, 100000]]);
  const res = rt.api("recordInstallment", { id: s.installments[2].id, date: t, payment_method_id: pm(rt), category_id: cat(rt) });
  assert.ok(res.transfer_entry_id && res.extra_entry_id);
  assert.equal(sched(rt, loan).remaining_principal, 0);
});

test("interest added to a loan already recorded, stopped, and gone with the loan; a loan with installments is refused", () => {
  const rt = companyCopy();
  const loan = partnerLoan(rt, today());
  assert.equal(sched(rt, loan).interest, null);
  rt.api("saveLoanInterest", Object.assign({ loan_id: loan.id }, monthly(plus(rt, today(), 1))));
  const mine = () => rt.api("getFriendLoanDetail", { friendId: loan.friend_id }).find((l) => l.id === loan.id);
  assert.equal(mine().schedule.interest, true);
  assert.equal(mine().schedule.next_total, 1000);
  rt.api("stopLoanInterest", { loan_id: loan.id });
  assert.equal(mine().schedule, null);
  rt.api("saveLoanInterest", Object.assign({ loan_id: loan.id }, monthly(plus(rt, today(), 1))));
  rt.api("deleteLoan", { id: loan.id });
  assert.equal(rt.rows("Loan Interest").length, 0);
  const bank = rt.api("saveBankLoan", { friend_name: "Prestamista Prueba", amount: 1000, currency: "PEN", date: today(), payment_method_id: pm(rt), lender: true,
    installments: [{ due_date: plus(rt, today(), 1), principal: 1000, interest: 10, fees: 0 }] });
  assert.throws(() => rt.api("saveLoanInterest", Object.assign({ loan_id: bank.loan.id }, monthly(plus(rt, today(), 1)))));
});

test("a lender's loan from the lender's form, and money in Needs review or to be decided, can pay interest too", () => {
  const rt = companyCopy();
  const first = plus(rt, today(), 1);
  const lender = rt.api("saveBankLoan", { friend_name: "Prestamista Prueba", amount: 5000, currency: "PEN", date: today(), payment_method_id: pm(rt), lender: true, interest: monthly(first) });
  assert.equal(lender.installments[0].interest, 50);
  assert.equal(rt.rows("Friends").find((f) => f.id === lender.loan.friend_id).role, "lender");
  const pending = rt.api("addPartnerMoney", { direction: "in", kind: "pending", amount: 2000, currency: "PEN", date: today(), payment_method_id: pm(rt), partner_name: "Socia Prueba" });
  const turned = rt.api("changePartnerMoney", { id: pending.contribution.id, kind: "loan", interest: monthly(first) });
  assert.equal(sched(rt, turned.loan).installments[0].interest, 20);
  const entry = rt.api("createEntry", { type: "income", amount: 3000, currency: "PEN", date: today(), payment_method_id: pm(rt), description: "Abono", category_id: rt.rows("Categories").find((c) => c.type === "income").id });
  const conv = rt.api("convertEntryToPartnerMoney", { entry_id: entry.id, kind: "loan", partner_name: "Socia Prueba", interest: monthly(first) });
  assert.equal(sched(rt, conv.loan).installments[0].interest, 30);
});

test("wrong terms are refused before anything is written, and a personal copy never has them", () => {
  const rt = companyCopy();
  const loans = rt.rows("Loans").length, entries = rt.rows("Entries").length, first = plus(rt, today(), 1);
  [{ value: 0 }, { value: 101 }, { value: "x" }, { mode: "other" }, { freq: "daily" }, { first_due: today() }, { first_due: "2027-02-31" }, { end_date: today() }]
    .forEach((bad) => assert.throws(() => partnerLoan(rt, today(), monthly(first, bad)), JSON.stringify(bad)));
  assert.equal(rt.rows("Loans").length, loans);
  assert.equal(rt.rows("Entries").length, entries);
  const { rt: own } = freshApp({ small: true });
  assert.throws(() => own.api("saveBankLoan", { friend_name: "Banco Prueba", amount: 100, currency: "PEN", date: today(), interest: monthly(first) }));
});

test("Projections: the interest to come is an expense, the capital is not; the Overview lists the overdue interest", () => {
  const rt = companyCopy();
  const first = lateFirst(rt), loan = partnerLoan(rt, plus(rt, first, -1), monthly(first));
  const far = plus(rt, today(), 20);
  const due = JSON.parse(rt.run(`JSON.stringify(bankInstallmentsDue_(${JSON.stringify(plus(rt, far, -1))}, ${JSON.stringify(far)}))`));
  assert.ok(due.expenses.length >= 1);
  assert.ok(due.expenses.every((x) => x.amount === 1000 && x.category_id === cat(rt) && x.loan_id === loan.id));
  assert.equal(due.principal.length, 0);
  const late = JSON.parse(rt.run("JSON.stringify(companyInterestOverdue_())"));
  assert.deepEqual(late.map((x) => [x.name, x.currency, x.amount, x.count]), [["Socia Prueba", "USD", 2000, 2]]);
});

test("the yearly statement counts the interest paid", () => {
  const rt = companyCopy();
  const start = plus(rt, today(), -2), loan = partnerLoan(rt, start, monthly(plus(rt, start, 1)));
  rt.api("recordInstallment", { id: sched(rt, loan).installments[0].id, date: today(), payment_method_id: pm(rt), withholding: 50, category_id: cat(rt) });
  const st = JSON.stringify(rt.api("getYearStatement", { friend_id: loan.friend_id, year: Number(today().slice(0, 4)) }));
  assert.match(st, /950/);
});
