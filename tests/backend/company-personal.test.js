// Personal money apart (PersonalApart.gs): on a company copy with ONE company, entries marked Personal leave the company's figures and
// show as one line; the accountant's package carries only their totals. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const ym = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 2); return d.toISOString().slice(0, 7); })();
const day = (n, month = ym) => `${month}-${String(n).padStart(2, "0")}`;
const lastDay = (() => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); })();
const period = { startDate: day(1), endDate: lastDay };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg || ""}: ${a} vs ${b}`);
const SECRET = /Colegio Secreto|Regalo Secreto|Ahorro Secreto|Pendiente Secreto/;

function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\r") {} else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else cell += c;
  }
  return rows;
}
const file = (pkg, kind) => parseCsv(pkg.files.find((f) => f.kind === kind).text);
const cat = (rt, type) => rt.rows("Categories").find((c) => c.type === type && c.hidden !== "yes").id;
const companyId = (rt) => rt.rows("Companies")[0].id;
// The same copy with the rule switched off: what every figure was before this change.
const before = (rt, fn) => {
  rt.run("var KEPT_APART_ = personalApartOn_; personalApartOn_ = function () { return false; };");
  try { return fn(); } finally { rt.run("personalApartOn_ = KEPT_APART_;"); }
};

function practice(opts = {}) {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  ["Entries", "Loans", "Settlements", "Entry Splits", "Budgets", "Recurring Expenses"].forEach((t) => { rt.sheet(t).rows.length = 1; });   // only this test's own
  rt.run("ROWS_MEMO_ = null; seedCategories();");
  rt.run("setSetting_('company_copy', 'yes')");
  rt.api("saveCompanySetup", { sector: "dental", name: "Consultorio Demo", projects: ["Consultorio propio"] });
  if (opts.two) rt.api("addCompany", { name: "Otra Empresa" });
  return rt;
}
const pms = (rt) => rt.rows("Payment Methods");
function month(rt) {
  const pm = pms(rt)[0].id, co = companyId(rt);
  rt.api("setPaymentMethodOpeningBalance", { id: pm, balances: [{ currency: "PEN", amount: 1000, date: day(1) }] });
  const make = (f) => rt.api("createEntry", Object.assign({ currency: "PEN", payment_method_id: pm, paid_by: "me", project_id: "" }, f));
  const e = {};
  e.sale = make({ type: "income", date: day(4), amount: 8000, category_id: cat(rt, "income"), description: "Tratamientos", company_id: co });
  e.cost = make({ type: "expense", date: day(5), amount: 3500, category_id: cat(rt, "expense"), description: "Materiales", company_id: co });
  e.school = make({ type: "expense", date: day(6), amount: 1200, category_id: cat(rt, "expense"), description: "Colegio Secreto", company_id: "" });
  return e;
}

test("the plan's example: personal leaves income, expenses and breakdowns; What's left is the same number as before", () => {
  const rt = practice();
  month(rt);
  const old = before(rt, () => rt.api("getPeriodSummary", period));
  const now = rt.api("getPeriodSummary", period);
  near(old.totals.expense, 4700); near(old.totals.net, 3300);
  near(now.totals.income, 8000); near(now.totals.expense, 3500);
  near(now.personal.out, 1200); near(now.personal.in, 0);
  near(now.totals.net, old.totals.net, "What's left");
  near(now.breakdowns.expense.byCategory.reduce((n, c) => n + c.amount_pen, 0), 3500);
  near(now.breakdowns.expense.byPaymentMethod.reduce((n, c) => n + c.amount_pen, 0), 3500);
  near(now.breakdowns.expense.byTag.reduce((n, c) => n + c.amount_pen, 0), 3500);
  // money put in, a share with a contact and dollars: still the same What's left
  const pm = pms(rt)[0].id;
  rt.api("setExchangeRate", { currency: "USD", month: ym, rate: 3.7 });
  rt.api("createEntry", { type: "income", date: day(7), amount: 150, currency: "USD", category_id: cat(rt, "income"), description: "Regalo Secreto", payment_method_id: pm, paid_by: "me", company_id: "", project_id: "" });
  const dinner = rt.api("createEntry", { type: "expense", date: day(8), amount: 90, currency: "PEN", category_id: cat(rt, "expense"), description: "Colegio Secreto", payment_method_id: pm, paid_by: "me", company_id: "", project_id: "" });
  const friend = rt.api("addFriend", { name: "Ana Demo" });
  rt.api("saveEntrySplits", { entryId: dinner.id, splits: [{ friend_id: friend.id, amount: 45 }] });
  const old2 = before(rt, () => rt.api("getPeriodSummary", period)), now2 = rt.api("getPeriodSummary", period);
  near(now2.personal.in, 555); near(now2.personal.out, 1245, "own share only");
  near(now2.totals.net, old2.totals.net, "What's left");
  assert.equal(now2.totals.loans, old2.totals.loans, "loans do not change");
});

test("tapping a line lists its entries; income and expense list only the company's", () => {
  const rt = practice();
  const e = month(rt);
  const ids = (filter) => rt.api("listPeriodFlows", Object.assign({ filter }, period)).items.map((x) => x.entry.id).sort();
  assert.deepEqual(ids("personal_out"), [e.school.id]);
  assert.deepEqual(ids("personal_in"), []);
  assert.deepEqual(ids("expense"), [e.cost.id]);
  assert.deepEqual(ids("income"), [e.sale.id]);
  assert.deepEqual(ids("all"), [e.sale.id, e.cost.id, e.school.id].sort());
  const list = (p) => rt.api("listEntries", Object.assign({}, period, p)).map((x) => x.id).sort();
  assert.deepEqual(list({ type: "expense", noPersonal: true }), [e.cost.id]);
  assert.deepEqual(list({ type: "expense" }), [e.cost.id, e.school.id].sort(), "the whole list keeps showing everything");
});

test("an income not received yet stays the company's (it can never carry a company)", () => {
  const rt = practice();
  month(rt);
  const client = rt.api("addFriend", { name: "Paciente Demo" });
  rt.api("createEntry", { type: "income", date: day(9), amount: 400, currency: "PEN", category_id: cat(rt, "income"), description: "Tratamiento por cobrar", paid_by: client.id, income_waiting: true });
  const s = rt.api("getPeriodSummary", period);
  near(s.totals.income, 8400); near(s.personal.in, 0);
  assert.match(rt.api("getAccountantPackage", { month: ym }).files[0].text, /Tratamiento por cobrar/);
});

test("the statement to share: no personal entry in it", () => {
  const rt = practice();
  month(rt);
  const s = rt.api("buildShareStatement", Object.assign({ sections: ["categories", "projects", "sales", "partners"] }, period));
  near(s.data.categories.expense, 3500); near(s.data.categories.result, 4500);
  near(s.data.categories.expenseBy.reduce((n, c) => n + c.amount, 0), 3500);
  assert.doesNotMatch(JSON.stringify(s), SECRET);
});

for (const lang of ["en", "es"]) {
  test(`the package (${lang}): personal entries nowhere, one total per account and currency, and the balances still add up`, () => {
    const rt = practice();
    rt.run(`setSetting_('language', '${lang}')`);
    month(rt);
    const pm = pms(rt)[0].id, pm2 = pms(rt)[1].id;
    const add = (f) => rt.api("createEntry", Object.assign({ currency: "PEN", paid_by: "me", company_id: "", project_id: "", payment_method_id: pm }, f));
    rt.api("setPaymentMethodOpeningBalance", { id: pm2, balances: [{ currency: "PEN", amount: 500, date: day(1) }] });
    rt.api("setExchangeRate", { currency: "USD", month: ym, rate: 3.7 });
    add({ type: "income", date: day(7), amount: 200, category_id: cat(rt, "income"), description: "Regalo Secreto" });
    add({ type: "expense", date: day(8), amount: 60, category_id: cat(rt, "expense"), description: "Colegio Secreto", payment_method_id: pm2 });
    add({ type: "expense", date: day(9), amount: 25, currency: "USD", category_id: cat(rt, "expense"), description: "Colegio Secreto" });
    add({ type: "transfer", date: day(10), amount: 300, category_id: "", description: "Ahorro Secreto", personal_use: "1" });
    add({ type: "transfer", date: day(11), amount: 40, category_id: "", description: "Entre cuentas", to_payment_method_id: pm2 });
    // a personal item still in Needs review, and a company one
    const mk = (description, company_id) => { const x = add({ type: "expense", date: day(12), amount: 77, category_id: cat(rt, "expense"), description, company_id }); rt.run(`updateEntryFields('${x.id}', { status: 'pending' })`); };
    mk("Pendiente Secreto", "");
    mk("Pendiente del consultorio", companyId(rt));
    const pkg = rt.api("getAccountantPackage", { month: ym });
    pkg.files.forEach((f) => assert.doesNotMatch(f.text, SECRET, f.kind));
    assert.match(pkg.files.find((f) => f.kind === "pending").text, /Pendiente del consultorio/);
    const mv = file(pkg, "movements"), h = mv[0];
    const amt = h.findIndex((x) => /^(Amount|Monto)$/.test(x)), cur = h.findIndex((x) => /^(Currency|Moneda)$/.test(x)), acc = h.findIndex((x) => /^(Account|Cuenta)$/.test(x));
    assert.ok(mv.every((r) => r.length === h.length), "every row has every column");
    const lines = mv.filter((r) => r.includes("Personal use") || r.includes("Uso personal"));
    const names = pms(rt).map((p) => (lang === "es" && p.nickname === "Cash" ? "Efectivo" : p.nickname));
    assert.deepEqual(lines.map((r) => [r[acc], r[cur], Number(r[amt])]).sort(), [[names[0], "PEN", -1300], [names[0], "USD", -25], [names[1], "PEN", -60]].sort());
    assert.ok(lines.every((r) => r[0] === lastDay));
    // opening + movements = closing (a transfer between two accounts has a line on each of them, since 2.119.2)
    file(pkg, "balances").slice(1).forEach((b) => {
      let sum = Number(b[2]);
      mv.slice(1).forEach((r) => { if (r[acc] === b[0] && r[cur] === b[1]) sum += Number(r[amt]); });
      near(sum, Number(b[3]), b[0] + " " + b[1]);
    });
  });
}

for (const [lang, nature] of [["en", "Expense returned"], ["es", "Devolución de gasto"]]) test(`the package (${lang}): a company's refund is money in, in soles and in dollars, and the balances add up`, () => {
  for (const two of [false, true]) {   // the fix is for every company copy, not only those with one company
    const rt = practice({ two });
    rt.run(`setSetting_('language', '${lang}')`);
    const e = month(rt);
    const pm = pms(rt)[0].id;
    rt.api("setPaymentMethodOpeningBalance", { id: pm, balances: [{ currency: "PEN", amount: 1000, date: day(1) }, { currency: "USD", amount: 600, date: day(1) }] });
    const usd = rt.api("createEntry", { type: "expense", date: day(6), amount: 300, currency: "USD", category_id: cat(rt, "expense"), description: "Equipo", payment_method_id: pm, paid_by: "me", company_id: companyId(rt), project_id: "" });
    rt.api("recordRefund", { entry_id: e.cost.id, date: day(9), amount: 500, payment_method_id: pm });
    rt.api("recordRefund", { entry_id: usd.id, date: day(10), amount: 120, payment_method_id: pm });
    rt.api("recordRefund", { entry_id: e.school.id, date: day(9), amount: 100, payment_method_id: pm });   // a personal one: only in the total
    const pkg = rt.api("getAccountantPackage", { month: ym });
    const [, ...mv] = file(pkg, "movements");
    const [, ...bal] = file(pkg, "balances");
    const back = (cur) => mv.filter((r) => r[2] === nature && r[8] === cur).map((r) => Number(r[7])).sort((x, y) => y - x);
    assert.deepEqual(back("PEN"), two ? [500, 100] : [500]);
    assert.deepEqual(back("USD"), [120]);
    for (const [cur, closing] of [["PEN", 4900], ["USD", 420]]) {
      const b = bal.find((r) => r[1] === cur);
      near(Number(b[3]), closing, `closing ${cur}`);
      near(Number(b[2]) + mv.filter((r) => r[8] === cur).reduce((t, r) => t + Number(r[7]), 0), Number(b[3]), `opening + movements = closing, ${cur}`);
    }
  }
});

test("a corrected package says personal money changed, never what", () => {
  const rt = practice();
  const e = month(rt);
  rt.api("sendAccountantPackage", { month: ym, to: "contador@example.com" });
  const later = () => { const s = rt.sheet("Month Closes"), i = s.rows[0].indexOf("package_sent_at"); s.rows[1][i] = "2000-01-01T00:00:00"; rt.run("ROWS_MEMO_ = null;"); };
  later();
  rt.api("updateEntry", { id: e.school.id, fields: { amount: 1300, description: "Colegio Secreto Dos" } });
  rt.api("updateEntry", { id: e.cost.id, fields: { amount: 3600 } });
  const gone = rt.api("createEntry", { type: "expense", date: day(15), amount: 11, currency: "PEN", category_id: cat(rt, "expense"), description: "Regalo Secreto", payment_method_id: pms(rt)[0].id, paid_by: "me", company_id: "", project_id: "" });
  rt.api("deleteEntries", { ids: [gone.id] });
  const moved = rt.api("createEntry", { type: "expense", date: day(16), amount: 12, currency: "PEN", category_id: cat(rt, "expense"), description: "Ahorro Secreto", payment_method_id: pms(rt)[0].id, paid_by: "me", company_id: companyId(rt), project_id: "" });
  rt.api("updateEntry", { id: moved.id, fields: { company_id: "", project_id: "" } });
  rt.api("sendAccountantPackage", { month: ym, to: "contador@example.com" });
  const mail = rt.svc.mailLog[rt.svc.mailLog.length - 1];
  const text = mail.body + "\n" + mail.subject;
  assert.match(text, /Materiales/);
  assert.match(text, /3,?500.*→.*3,?600/);
  assert.doesNotMatch(text, SECRET);
  assert.equal((text.match(/Personal use:|Uso personal:/g) || []).length, 1);
});

test("a month closed and sent before this change does not show as changed", () => {
  const rt = practice();
  month(rt);
  before(rt, () => { rt.api("closeMonth", { month: ym, bank: [] }); rt.api("sendAccountantPackage", { month: ym, to: "contador@example.com" }); });
  const st = rt.api("getMonthClose", { month: ym });
  assert.equal(st.closed, true); assert.equal(st.changed, false); assert.equal(st.hand_edited, false); assert.equal(st.package.changed_since, false);
  // the new column being made (by a transfer in another month) does not touch it either
  const [y, m] = ym.split("-").map(Number);
  const other = new Date(Date.UTC(y, m, 3)).toISOString().slice(0, 10);
  rt.api("createEntry", { type: "transfer", date: other, amount: 5, currency: "PEN", category_id: "", description: "x", payment_method_id: pms(rt)[0].id, paid_by: "me", personal_use: "1" });
  assert.ok(rt.sheet("Entries").rows[0].includes("personal_use"));
  assert.equal(rt.api("getMonthClose", { month: ym }).changed, false);
  // a mark put on a transfer of the closed month IS a change
  const t = rt.api("createEntry", { type: "transfer", date: day(20), amount: 5, currency: "PEN", category_id: "", description: "y", payment_method_id: pms(rt)[0].id, paid_by: "me" });
  const print = () => rt.run(`monthFingerprint_('${ym}')`);
  const a = print();
  rt.api("updateEntry", { id: t.id, fields: { personal_use: "1" } });
  assert.notEqual(print(), a);
});

test("Budgets, Projections, Home and the month history leave personal out; What's left stays", () => {
  const rt = practice();
  const pm = pms(rt)[0].id, co = companyId(rt), c = cat(rt, "expense");
  const today = rt.run("formatCalendarDate_(new Date())"), key = today.slice(0, 7);
  const add = (company_id, amount, type = "expense", more = {}) => rt.api("createEntry", Object.assign({ type, date: today, amount, currency: "PEN", category_id: type === "transfer" ? "" : cat(rt, type), description: "z", payment_method_id: pm, paid_by: "me", company_id, project_id: "" }, more));
  add(co, 100); add("", 30); add(co, 500, "income"); add("", 20, "income");
  rt.api("addBudget", { category_id: c, amount: 1000, currency: "PEN", period_type: "monthly" });
  const spent = () => rt.api("listBudgets", {}).budgets[0].progress.spent;
  near(spent(), 100); near(before(rt, spent), 130);
  const range = { periodType: "monthly", startDate: `${key}-01`, endDate: today };
  const actual = () => rt.run(`computeAllCategoryProjections_(${JSON.stringify(range)}, '${c}')`)[0].actualPen;
  near(actual(), 100, "projections"); near(before(rt, actual), 130);
  const glance = () => rt.run("getHomeGlance()").months.slice(-1)[0], hist = () => rt.run("getMonthlyHistory({})").months.slice(-1)[0];
  for (const f of [glance, hist]) {
    const was = before(rt, f), is = f();
    near(is.expense, 100); near(is.income, 500); near(is.personalOut, 30); near(is.personalIn, 20); near(is.net, was.net, "What's left");
    assert.equal(was.personalOut, undefined);
  }
  near(rt.run(`getSpendingPace({ ranges: [{ start: '${key}-01', end: '${today}' }] })`).ranges[0].expense, 100);
});

test("the transfer 'For personal use': only out of the app, cleared when it stops being one", () => {
  const rt = practice();
  month(rt);
  const [a, b] = pms(rt).map((p) => p.id);
  const mk = (more) => rt.api("createEntry", Object.assign({ type: "transfer", date: day(10), amount: 300, currency: "PEN", category_id: "", description: "Ahorro", payment_method_id: a, paid_by: "me", personal_use: "1" }, more));
  const row = (id) => rt.rows("Entries").find((e) => e.id === id);
  const s = () => rt.api("getPeriodSummary", period);
  const t = mk({});
  assert.equal(String(row(t.id).personal_use), "1");
  near(s().personal.out, 1500); near(s().totals.net, 3000); near(s().totals.expense, 3500);
  assert.equal(rt.api("listPeriodFlows", Object.assign({ filter: "personal_out" }, period)).items.length, 2);
  const between = mk({ to_payment_method_id: b });
  assert.equal(String(row(between.id).personal_use || ""), "", "between two accounts of the app: never");
  near(s().personal.out, 1500);
  rt.api("updateEntry", { id: t.id, fields: { to_payment_method_id: b } });
  assert.equal(String(row(t.id).personal_use), "");
  near(s().personal.out, 1200);
  rt.api("updateEntry", { id: t.id, fields: { to_payment_method_id: "", personal_use: "1" } });
  near(s().personal.out, 1500);
  rt.api("updateEntry", { id: t.id, fields: { type: "expense", category_id: cat(rt, "expense"), company_id: companyId(rt), project_id: "" } });
  assert.equal(String(row(t.id).personal_use), "");
  near(s().personal.out, 1200); near(s().totals.expense, 3800);
  // a waiting item of Needs review confirmed as one, through the full form
  const w = mk({ personal_use: "", amount: 50 });
  rt.run(`updateEntryFields('${w.id}', { status: 'pending' })`);
  rt.api("saveEntryAll", { kind: "confirm", id: w.id, fields: { type: "transfer", category_id: cat(rt, "transfer"), payment_method_id: a, to_payment_method_id: "", personal_use: "1" } });
  assert.equal(row(w.id).status, "confirmed"); near(s().personal.out, 1250);
});

test("nothing changes on a copy with two companies, on the owner's copy and on a friend's copy", () => {
  const two = practice({ two: true });
  month(two);
  const friend = freshApp({ small: true }).rt; friend.svc.props.set("FEATURES", "base,gmail");
  const mine = freshApp({ small: true }).rt;
  for (const [name, rt] of [["two companies", two], ["friend", friend], ["owner", mine]]) {
    assert.equal(rt.run("personalApartOn_()"), false, name);
    assert.equal(rt.run("getCapabilities_()").personalApart, false, name);
    const [a] = pms(rt).map((p) => p.id);
    const t = rt.api("createEntry", { type: "transfer", date: day(10), amount: 300, currency: "PEN", category_id: "", description: "Fuera", payment_method_id: a, paid_by: "me", personal_use: "1" });
    rt.api("updateEntry", { id: t.id, fields: { personal_use: "1", description: "Fuera 2" } });
    assert.equal(rt.sheet("Entries").rows[0].includes("personal_use"), false, name + ": no column made");
    const s = rt.api("getPeriodSummary", period);
    assert.equal(s.personal, null, name);
    const spend = rt.rows("Entries").filter((e) => e.status === "confirmed" && e.type === "expense" && e.date >= period.startDate && e.date <= period.endDate);
    assert.equal(rt.api("listPeriodFlows", Object.assign({ filter: "expense", limit: 500 }, period)).items.length, spend.length, name);
    assert.equal(rt.api("listEntries", Object.assign({ type: "expense", noPersonal: true }, period)).length, spend.length, name);
    assert.equal(rt.run("getHomeGlance()").months[0].personalOut, undefined, name);
  }
  near(two.api("getPeriodSummary", period).totals.expense, 4700);
  assert.match(two.api("getAccountantPackage", { month: ym }).files[0].text, /Colegio Secreto/);
});

test("Personal or a company picked on a Needs review card is kept at once, and a Confirm that says nothing (a bot's) respects it", () => {
  const rt = practice();
  const pm = pms(rt)[0].id;
  const mk = (company_id) => { const e = rt.api("createEntry", { type: "expense", date: day(5), amount: 30, currency: "PEN", paid_by: "me", company_id, project_id: "", payment_method_id: pm, category_id: cat(rt, "expense"), description: "Compra prueba" }); rt.run(`updateEntryFields('${e.id}', { status: 'pending' })`); return e.id; };
  const row = (id) => rt.rows("Entries").find((e) => e.id === id);
  const a = mk(companyId(rt));
  assert.equal(rt.api("setReviewBusiness", { id: a, company_id: "", project_id: "" }).kept, true);
  assert.equal(row(a).status, "pending");
  assert.equal(row(a).company_id, "");
  assert.equal(String(rt.api("listPendingEntries", {}).find((e) => e.id === a).personal_kept), "1", "the card opens on Personal again");
  rt.run(`companyDefaultOnConfirm_(getEntryById_('${a}'), false)`);
  assert.equal(row(a).company_id, "", "still personal");
  rt.api("setReviewBusiness", { id: a, company_id: companyId(rt), project_id: "" });
  assert.equal(row(a).company_id, companyId(rt));
  assert.equal(String(row(a).personal_kept || ""), "");
  rt.run(`updateEntryFields('${a}', { status: 'confirmed' })`);
  assert.equal(rt.api("setReviewBusiness", { id: a, company_id: "", project_id: "" }).kept, false, "a confirmed entry is not touched");
  assert.equal(row(a).company_id, companyId(rt));
});
