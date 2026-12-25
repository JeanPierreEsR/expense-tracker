// The extra of a repayment and a forgiven debt follow the original money (companyOfLoans_, CompanyCopy.gs; owner, 2026-12-25): the
// company's money makes a company extra by default, a personal loan's stays personal. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const ym = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 2); return d.toISOString().slice(0, 7); })();
const day = (n) => `${ym}-${String(n).padStart(2, "0")}`;
const lastDay = (() => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); })();
const period = { startDate: day(1), endDate: lastDay };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg || ""}: ${a} vs ${b}`);

function copy(currency = "PEN", { companies = 1, companyCopy = true } = {}) {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  ["Entries", "Loans", "Settlements", "Entry Splits", "Budgets", "Recurring Expenses"].forEach((t) => { rt.sheet(t).rows.length = 1; });
  if (companyCopy) {
    rt.run("setSetting_('company_copy', 'yes')");
    rt.api("saveCompanySetup", { sector: "dental", name: "Consultorio Demo", projects: ["Sede Uno", "Sede Dos"] });
    if (companies > 1) rt.api("addCompany", { name: "Otra Empresa" });
  }
  const a = { rt, currency };
  a.pm = rt.rows("Payment Methods")[0].id;
  a.friend = rt.api("addFriend", { name: "Cliente Prueba" }).id;
  a.co = companyCopy ? rt.rows("Companies")[0].id : "";
  [a.p1, a.p2] = companyCopy ? rt.rows("Projects").map((p) => p.id) : ["", ""];
  a.cat = (type) => rt.rows("Categories").find((c) => c.type === type && c.hidden !== "yes").id;
  a.entry = (id) => rt.rows("Entries").find((e) => e.id === id);
  a.link = (id) => { const e = a.entry(id); return [e.company_id || "", e.project_id || ""]; };
  a.loanOf = (entryId) => rt.rows("Loans").find((l) => l.entry_id === entryId);
  rt.api("setPaymentMethodOpeningBalance", { id: a.pm, balances: [{ currency: "PEN", amount: 5000, date: day(1) }, { currency: "USD", amount: 5000, date: day(1) }] });
  // A purchase of 200 shared half with the client (they owe 100), or paid by them (the person owes 100).
  let n = 1;
  a.owed = (link, more = {}) => {
    const e = rt.api("saveEntryAll", { kind: "create", fields: Object.assign({ type: "expense", date: day(++n), amount: 200, currency, category_id: a.cat("expense"), description: "Compra " + n,
      payment_method_id: a.pm, paid_by: "me", company_id: "", project_id: "" }, link, more), splits: [{ friend_id: a.friend, amount: 100 }] });
    return e.id;
  };
  a.iOwe = (link) => a.owed(link, { paid_by: a.friend, payment_method_id: "" });
  a.repay = (amount, more = {}) => rt.api("recordRepayment", Object.assign({ friend_id: a.friend, direction: "they_owe_me", amount, currency, date: day(20), payment_method_id: a.pm }, more));
  a.company = { company_id: a.co, project_id: "" };
  a.inP1 = { company_id: a.co, project_id: a.p1 };
  a.inP2 = { company_id: a.co, project_id: a.p2 };
  a.balance = () => { const rows = rt.api("getAccountantPackage", { month: ym }).files.find((f) => f.kind === "balances").text; return rows; };
  return a;
}
const PERSONAL = ["", ""];

for (const cur of ["PEN", "USD"]) {
  test(`${cur}: a client pays more than owed: the extra is the company's, in Needs review or with its category at once`, () => {
    for (const pick of [false, true]) {
      const a = copy(cur);
      a.owed(a.inP1);
      const extra = a.repay(130, pick ? { overpay_category_id: a.cat("income") } : {}).overpayment_entry;
      const e = a.entry(extra.id);
      assert.equal(e.status, pick ? "confirmed" : "pending"); assert.equal(e.type, "income"); near(Number(e.amount), 30);
      assert.deepEqual(a.link(e.id), [a.co, a.p1]);
      if (!pick) a.rt.api("saveEntryAll", { kind: "confirm", id: e.id, fields: { category_id: a.cat("income") } });
      assert.deepEqual(a.link(e.id), [a.co, a.p1]);
    }
  });

  test(`${cur}: the project only when every loan paid is on it; company and personal together: Personal, to be asked about`, () => {
    let a = copy(cur);
    a.owed(a.inP1); a.owed(a.inP1);
    assert.deepEqual(a.link(a.repay(230).overpayment_entry.id), [a.co, a.p1], "same project");
    a = copy(cur);
    a.owed(a.inP1); a.owed(a.inP2);
    assert.deepEqual(a.link(a.repay(230).overpayment_entry.id), [a.co, ""], "two projects");
    a = copy(cur);
    a.owed(a.inP1); a.owed({});
    const mixed = a.repay(230).overpayment_entry.id;   // (company-extra-mixed.test.js has the rest of this rule)
    assert.deepEqual(a.link(mixed), PERSONAL, "company and personal");
    assert.equal(a.entry(mixed).status, "pending"); assert.equal(a.entry(mixed).extra_ask, "1");
    a = copy(cur);
    const mine = a.owed({}); a.owed(a.inP1);
    const only = a.repay(130, { allocations: [{ loan_id: a.loanOf(mine).id, amount: 100 }], limit: true }).overpayment_entry;
    assert.deepEqual(a.link(only.id), PERSONAL, "only the personal one was paid");
  });

  test(`${cur}: a loan with no company saved takes it from the entry that made it`, () => {
    const a = copy(cur);
    const id = a.owed(a.inP1);
    a.rt.run(`updateRowFields_('Loans', '${a.loanOf(id).id}', { company_id: '', project_id: '' })`);
    assert.deepEqual(a.link(a.repay(130).overpayment_entry.id), [a.co, a.p1]);
    // ...and a purchase moved to Personal afterwards takes its debt with it
    const b = copy(cur);
    const moved = b.owed(b.company);
    assert.equal(b.loanOf(moved).company_id, b.co);
    b.rt.api("updateEntry", { id: moved, fields: { company_id: "", project_id: "" } });
    assert.equal(b.loanOf(moved).company_id || "", "");
    assert.deepEqual(b.link(b.repay(130).overpayment_entry.id), PERSONAL);
  });

  test(`${cur}: a personal loan's extra stays personal, whatever confirms it`, () => {
    const a = copy(cur);
    a.owed({});
    const id = a.repay(130).overpayment_entry.id;
    assert.deepEqual(a.link(id), PERSONAL);
    assert.equal(a.rt.run("listPendingEntries()").find((e) => e.id === id).personal_kept, "1", "the card starts on Personal");
    a.rt.run(`setEntryField_('${id}', 'category_id', '${a.cat("income")}')`);
    a.rt.run(`confirmEntryWithLearning_('${id}')`);   // the bots' Confirm, which says nothing about the company
    assert.equal(a.entry(id).status, "confirmed");
    assert.deepEqual(a.link(id), PERSONAL);
  });

  test(`${cur}: the company pays more than it owed: a company expense`, () => {
    const a = copy(cur);
    a.iOwe(a.inP1);
    const e = a.repay(130, { direction: "i_owe_them", overpay_category_id: a.cat("expense") }).overpayment_entry;
    assert.equal(a.entry(e.id).type, "expense");
    assert.deepEqual(a.link(e.id), [a.co, a.p1]);
    const b = copy(cur);
    b.iOwe({});
    assert.deepEqual(b.link(b.repay(130, { direction: "i_owe_them" }).overpayment_entry.id), PERSONAL);
  });

  test(`${cur}: forgiving a debt, whole or in part, either way`, () => {
    const a = copy(cur);
    const give = (entryId, amount, type) => a.rt.api("forgiveLoan", { id: a.loanOf(entryId).id, amount, category_id: a.cat(type), date: day(21) }).entry.id;
    const one = a.owed(a.company);
    const part = give(one, 40, "expense");
    assert.equal(a.entry(part).type, "expense"); near(Number(a.entry(part).amount), 40);
    assert.deepEqual(a.link(part), [a.co, ""]);
    assert.deepEqual(a.link(give(one, undefined, "expense")), [a.co, ""], "the rest");
    assert.deepEqual(a.link(give(a.owed(a.inP2), undefined, "expense")), [a.co, a.p2]);
    const mine = give(a.iOwe(a.company), undefined, "income");
    assert.equal(a.entry(mine).type, "income");
    assert.deepEqual(a.link(mine), [a.co, ""]);
    assert.deepEqual(a.link(give(a.owed({}), undefined, "expense")), PERSONAL);
    // a few cents short, forgiven with the repayment
    const small = a.owed(a.inP1);
    const res = a.repay(99.5, { allocations: [{ loan_id: a.loanOf(small).id, amount: 99.5 }], limit: true, forgive_rest: true });
    assert.deepEqual(a.link(res.forgiven[0].entry_id), [a.co, a.p1]);
  });

  test(`${cur}: changed to Personal, it stays so; also when it goes back to Needs review`, () => {
    const a = copy(cur);
    const buy = a.owed(a.company);
    const id = a.repay(130).overpayment_entry.id;
    a.rt.api("saveEntryAll", { kind: "confirm", id, fields: { category_id: a.cat("income"), company_id: "", project_id: "" } });
    assert.deepEqual(a.link(id), PERSONAL);
    a.rt.api("saveEntryAll", { kind: "update", id: buy, fields: { amount: 180 }, splits: [{ friend_id: a.friend, amount: 80 }] });
    assert.equal(a.entry(id).status, "pending"); near(Number(a.entry(id).amount), 50);
    a.rt.run(`confirmEntryWithLearning_('${id}')`);
    assert.deepEqual(a.link(id), PERSONAL);
    // changed in the entry itself, then the repayment is corrected
    const b = copy(cur);
    b.owed(b.company);
    const e2 = b.repay(130, { overpay_category_id: b.cat("income") }).overpayment_entry.id;
    b.rt.api("updateEntry", { id: e2, fields: { company_id: "", project_id: "" } });
    const st = b.rt.rows("Settlements").find((s) => s.gap_entry_id === e2);
    b.rt.api("reassignRepayment", { id: st.id, loan_ids: [st.loan_id], limit: true, amount: 140 });
    near(Number(b.entry(e2).amount), 40);
    assert.deepEqual(b.link(e2), PERSONAL);
  });

  test(`${cur}: a loan's amount changed after it was repaid: the extra it makes follows the loan`, () => {
    for (const [link, want] of [["inP1", "p1"], [null, null]]) {
      const a = copy(cur);
      const buy = a.owed(link ? a[link] : {});
      a.repay(100);
      a.rt.api("saveEntryAll", { kind: "update", id: buy, fields: { amount: 160 }, splits: [{ friend_id: a.friend, amount: 60 }] });
      const gap = a.rt.rows("Settlements").find((s) => s.gap_entry_id).gap_entry_id;
      near(Number(a.entry(gap).amount), 40);
      assert.equal(a.entry(gap).status, "pending");
      assert.deepEqual(a.link(gap), want ? [a.co, a[want]] : PERSONAL);
    }
  });

  test(`${cur}: a repayment changed or moved to other loans: the extra follows them`, () => {
    const a = copy(cur);
    const c = a.loanOf(a.owed(a.inP1)).id, p = a.loanOf(a.owed({})).id;
    a.repay(130, { allocations: [{ loan_id: c, amount: 100 }], limit: true });
    const gap = () => a.rt.rows("Settlements").find((s) => s.gap_entry_id);
    assert.deepEqual(a.link(gap().gap_entry_id), [a.co, a.p1]);
    const move = (ids, amount) => a.rt.api("reassignRepayment", { id: gap() ? gap().id : a.rt.rows("Settlements")[0].id, loan_ids: ids, limit: true, amount });
    move([p]);
    assert.deepEqual(a.link(gap().gap_entry_id), PERSONAL);
    a.rt.run(`setEntryField_('${gap().gap_entry_id}', 'category_id', '${a.cat("income")}')`);
    move([c]);
    assert.deepEqual(a.link(gap().gap_entry_id), [a.co, a.p1]);
    move([c], 100);
    assert.equal(gap(), undefined, "nothing extra any more");
    move([c], 125);   // a new extra, made by the change
    assert.deepEqual(a.link(gap().gap_entry_id), [a.co, a.p1]);
  });

  test(`${cur}: the bots: a waiting income marked as a repayment`, () => {
    for (const mine of [false, true]) {
      const a = copy(cur);
      a.owed(mine ? {} : a.inP1);
      const e = a.rt.api("createEntry", { type: "income", date: day(20), amount: 130, currency: cur, category_id: a.cat("income"), description: "Yape", payment_method_id: a.pm });
      a.rt.run(`updateEntryFields('${e.id}', { status: 'pending' })`);
      a.rt.run(`applyTerminalReviewAction_('${e.id}', 'repayment Cliente Prueba', 'Cliente Prueba')`);
      const extra = a.rt.rows("Entries").filter((x) => x.type === "income");
      assert.equal(extra.length, 1); near(Number(extra[0].amount), 30);
      assert.deepEqual(a.link(extra[0].id), mine ? PERSONAL : [a.co, a.p1]);
    }
  });

  test(`${cur}: an income "Not received yet" is the company's, so its extra is too (owner, 2026-12-25)`, () => {
    const a = copy(cur);
    a.rt.api("createEntry", { type: "income", date: day(3), amount: 300, currency: cur, category_id: a.cat("income"), description: "Tratamiento", paid_by: a.friend, income_waiting: true });
    assert.deepEqual(a.link(a.repay(350).overpayment_entry.id), [a.co, ""]);
  });

  test(`${cur}: in the company's Result and in the package; What's left and the account balances do not change`, () => {
    const run = (on) => {
      const x = copy(cur);
      if (!on) x.rt.run("companyOfLoans_ = function () { return null; };");   // as it was before the rule
      x.owed(x.company);
      x.repay(130, { overpay_category_id: x.cat("income") });
      x.iOwe(x.company);
      x.rt.api("forgiveLoan", { id: x.rt.rows("Loans").pop().id, amount: 20, category_id: x.cat("income"), date: day(21) });
      return x;
    };
    const was = run(false), now = run(true);
    const s0 = was.rt.api("getPeriodSummary", period), s1 = now.rt.api("getPeriodSummary", period);
    near(s1.totals.net, s0.totals.net, "What's left");
    assert.ok(s0.personal.in > 0); near(s1.personal.in, 0);
    near(s1.totals.income - s0.totals.income, s0.personal.in, "the Result takes it");
    assert.equal(now.balance(), was.balance());
    const moves = (x) => x.rt.api("getAccountantPackage", { month: ym }).files.find((f) => f.kind === "movements").text;
    assert.match(moves(now), /Overpayment from Cliente Prueba/);
    assert.doesNotMatch(moves(was), /Overpayment from Cliente Prueba/);
  });
}

test("a company loan's early payment fee is the company's", () => {
  const a = copy();
  const { loan } = a.rt.api("saveBankLoan", { person: { name: "Prestamista Prueba" }, friend_id: a.friend, amount: 200, currency: "PEN", date: day(2), payment_method_id: a.pm, lender: true, company_id: a.co, project_id: "",
    description: "Préstamo", installments: [{ due_date: day(10), principal: 100, interest: 5, fees: 0 }, { due_date: day(25), principal: 100, interest: 5, fees: 0 }] });
  const res = a.rt.api("recordEarlyPayment", { loan_id: loan.id, date: day(12), payment_method_id: a.pm, principal: 50, fee: 5, category_id: a.cat("expense") });
  assert.deepEqual(a.link(res.fee_entry_id), [a.co, ""]);
});

test("two companies: the loan says which one; loans of two companies together: nothing is guessed", () => {
  const a = copy("PEN", { companies: 2 });
  const other = a.rt.rows("Companies")[1].id;
  a.owed({ company_id: other });
  assert.deepEqual(a.link(a.repay(130).overpayment_entry.id), [other, ""]);
  a.owed({ company_id: other }); a.owed(a.company);
  assert.deepEqual(a.link(a.repay(230).overpayment_entry.id), PERSONAL);
});

test("the owner's copy and a friend's copy do not change; an extra saved before the rule is not touched", () => {
  const f = copy("PEN", { companyCopy: false });
  f.owed({});
  const id = f.repay(130).overpayment_entry.id;
  assert.equal(f.rt.run("companyOfLoans_(getAllRows('Loans'))"), null);
  assert.equal(f.rt.sheet("Entries").rows[0].includes("personal_kept"), false);
  assert.equal(f.entry(id).company_id || "", "");
  // the owner's kind of copy: the Business pack on, not a company copy
  const o = copy("PEN", { companyCopy: false });
  o.rt.run("setSetting_('business_features', 'yes')");
  if (o.rt.run("businessOn_()")) {
    const co = o.rt.api("addCompany", { name: "Mi Empresa" });
    o.owed({ company_id: co.id || o.rt.rows("Companies")[0].id });
    assert.equal(o.entry(o.repay(130).overpayment_entry.id).company_id || "", "");
  }
  // an old extra: personal on a company loan
  const a = copy();
  a.rt.run("var KEEP_ = companyOfLoans_; companyOfLoans_ = function () { return null; };");
  a.owed(a.inP1);
  const old = a.repay(130, { overpay_category_id: a.cat("income") }).overpayment_entry.id;
  a.rt.run("companyOfLoans_ = KEEP_;");
  a.owed(a.company);
  a.repay(50);
  const st = a.rt.rows("Settlements").find((s) => s.gap_entry_id === old);
  a.rt.api("reassignRepayment", { id: st.id, loan_ids: [st.loan_id], limit: true, amount: 135 });
  assert.deepEqual(a.link(old), PERSONAL);
});
