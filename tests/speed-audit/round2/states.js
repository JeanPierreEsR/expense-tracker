// Speed audit round 2 (2026-12-16): the situations the made-up data never had, so every remaining button can be tapped.
// Loaded by tests/harness/server.js when AUDIT_STATES is set (AUDIT_STATES=1: all; AUDIT_STATES=loans,home: only those groups).
// Everything is invented and dated relative to today. Built with the backend's own actions wherever possible (realistic rows).
const { TZ } = require("../../harness/fake-google");

const lima = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const [Y, M, D] = lima().split("-").map(Number);
const pad = (n) => String(n).padStart(2, "0");
const ago = (k, day) => { const d = new Date(Date.UTC(Y, M - 1 - k, 1)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(day)}`; };
const daysAgo = (n) => { const d = new Date(Date.UTC(Y, M - 1, D - n)); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

const GROUPS = {};

// ---------------- "+" form and Home ----------------
GROUPS.home = (c) => {
  const { api, append, rows, mainPm, expenseCat, id, daysAgo, ago, today } = c;
  const cats = rows("Categories").filter((x) => x.type === "expense");
  const friend = rows("Friends").find((f) => f.name && !/Demo|Me$/.test(f.name)) || rows("Friends")[1];
  const pm = mainPm().id;
  const e = (f) => append("Entries", Object.assign({ id: id("e"), type: "expense", date: today, amount: 25, currency: "PEN", category_id: cats[0].id, description: "Audit", paid_by: "me", payment_method_id: pm, status: "confirmed", source: "manual" }, f));
  // payee suggestion: an earlier habit in another category ("Do that")
  e({ description: "Zzz Audit Bakery", category_id: cats[3].id, date: daysAgo(20) });
  e({ description: "Zzz Audit Bakery", category_id: cats[3].id, date: daysAgo(12) });
  e({ description: "Zzz Audit Bakery", category_id: cats[3].id, date: daysAgo(5) });
  // an expense a friend paid for me (edit it, switch to Transfer → Repayment: the friend is pre-picked)
  e({ description: "Audit paid by a friend", paid_by: friend.id, payment_method_id: "", amount: 48, date: daysAgo(3) });
  // a currency with no rate at all (Home's red card: "Add the rate")
  e({ description: "Audit Tokyo ramen", currency: "JPY", amount: 1800, date: daysAgo(2) });
  // the same uncategorised amount two months running (friend copies: "It is a loan" suggestion)
  e({ description: "AUDIT TRANSFER MONTHLY", category_id: "", amount: 300, date: ago(1, 4) });
  e({ description: "AUDIT TRANSFER MONTHLY", category_id: "", amount: 300, date: ago(0, Math.min(4, Number(today.slice(8)))) });
  // two lone halves of a currency exchange within 3 days ("Link to the other side")
  const usd = rows("Payment Methods").find((p) => p.nickname === "Travel card") || rows("Payment Methods")[1];
  append("Entries", { id: id("xout"), type: "transfer", date: daysAgo(6), amount: 380, currency: "PEN", description: "Currency exchange", payment_method_id: pm, to_payment_method_id: "", paid_by: "me", status: "confirmed", source: "manual", exchange: 1 });
  append("Entries", { id: id("xin"), type: "transfer", date: daysAgo(5), amount: 100, currency: "USD", description: "Currency exchange", payment_method_id: "", to_payment_method_id: usd.id, paid_by: "me", status: "confirmed", source: "manual", exchange: 1 });
  // accounts with a known currency list ("Add USD to this account", the "+" form's listed price)
  try { api("addAccountCurrency", { id: pm, currency: "PEN" }); } catch (err) { console.error("addAccountCurrency: " + err.message); }
  // an entry paid to a Programmed item's month ("Remove link")
  const item = rows("Recurring Expenses").find((r) => /Demo Streaming/.test(r.description || ""));
  if (item) {
    const eid = id("paid");
    append("Entries", { id: eid, type: "expense", date: daysAgo(1), amount: 24.9, currency: "PEN", category_id: item.category_id, description: "Audit streaming paid", paid_by: "me", payment_method_id: pm, status: "confirmed", source: "manual" });
    try { api("linkEntryToRecurring", { entryId: eid, recurringExpenseId: item.id, month: today.slice(0, 7) }); } catch (err) { console.error("linkEntryToRecurring: " + err.message); }
  }
  // two expenses split two different ways (Home's bulk split lists the ways)
  const f2 = rows("Friends").filter((f) => f.name && f.id !== friend.id)[1] || friend;
  try {
    api("saveEntryAll", { kind: "create", fields: { type: "expense", date: daysAgo(2), amount: 60, currency: "PEN", category_id: cats[1].id, description: "Audit split way A", paid_by: "me", payment_method_id: pm, client_id: "audit-split-a" }, splits: [{ friend_id: friend.id, amount: 30 }] });
    api("saveEntryAll", { kind: "create", fields: { type: "expense", date: daysAgo(2), amount: 90, currency: "PEN", category_id: cats[1].id, description: "Audit split way B", paid_by: "me", payment_method_id: pm, client_id: "audit-split-b" }, splits: [{ friend_id: f2.id, amount: 45 }] });
  } catch (err) { console.error("split entries: " + err.message); }
};

// ---------------- Trips ----------------
GROUPS.trips = (c) => {
  const { api, append, rows, mainPm, id, daysAgo } = c;
  const beach = rows("Trips").find((t) => t.name === "Demo Beach weekend");
  if (!beach) return;
  const cats = rows("Categories").filter((x) => x.type === "expense");
  const group = rows("Friends").find((f) => String(f.trip_id || "") === String(beach.id));
  // a trip expense in a currency with no rate ("Set the rate"), and one in dollars shared with the group (the settle form's currency choice)
  append("Entries", { id: id("tj"), type: "expense", date: daysAgo(1), amount: 2500, currency: "JPY", category_id: cats[1].id, description: "Audit trip souvenir", paid_by: "me", payment_method_id: mainPm().id, status: "confirmed", source: "manual", trip_id: beach.id });
  if (group) {
    try { api("saveEntryAll", { kind: "create", fields: { type: "expense", date: daysAgo(1), amount: 80, currency: "USD", category_id: cats[1].id, description: "Audit trip boat (USD)", paid_by: "me", payment_method_id: mainPm().id, trip_id: beach.id, client_id: "audit-trip-usd" }, splits: [{ friend_id: group.id, amount: 40 }] }); }
    catch (err) { console.error("trip USD split: " + err.message); }
  }
  // the trip's estimate paid by an entry that is not in the trip ("Add to trip")
  const est = rows("Recurring Expenses").find((r) => /Demo Beach friend's share/.test(r.description || ""));
  if (est) {
    // paid on the estimate's own day and marked as its payment (what "Mark as paid" leaves), but not part of the trip
    append("Entries", { id: id("est"), type: "expense", date: String(est.date || c.today).slice(0, 10), amount: Number(est.amount), currency: est.currency || "PEN", category_id: est.category_id, description: "Audit estimate paid outside the trip", paid_by: "me", payment_method_id: mainPm().id, status: "confirmed", source: "manual", recurring_expense_id: est.id });
  }
};

// ---------------- Business on the owner's copy (not company-only) ----------------
GROUPS.business = (c) => {
  const { api, rows } = c;
  let companies = [], projects = [];
  try { companies = rows("Companies"); projects = rows("Projects"); } catch (e) { return; }
  const studio = companies.find((x) => x.name === "Demo Studio");
  const house2 = projects.find((x) => x.name === "Demo House 2");
  if (studio) { try { api("updateCompany", { id: studio.id, name: studio.name, igv_enabled: "yes" }); } catch (err) { console.error("IGV on: " + err.message); } }
  try {
    const client = api("addFriend", { name: "Audit Client", role: "client" });
    if (house2) api("updateProject", { id: house2.id, company_id: house2.company_id, name: house2.name, client_id: client.id });
    api("addFriend", { name: "Audit Client Two", role: "client" });
  } catch (err) { console.error("clients: " + err.message); }
};

// ---------------- My data ----------------
GROUPS.mydata = (c) => {
  const { api, append, rows, mainPm, id, daysAgo, today, rt } = c;
  const cats = rows("Categories").filter((x) => x.type === "expense");
  const pm = mainPm().id;
  const e = (f) => append("Entries", Object.assign({ id: id("m"), type: "expense", date: daysAgo(4), amount: 20, currency: "PEN", category_id: "", description: "Audit", paid_by: "me", payment_method_id: pm, status: "confirmed", source: "manual" }, f));
  // a monthly budget's category with an expense tagged Annual this month (the drill-down's "kept out by the Annual tag" link)
  const budgets = rows("Budgets").filter((b) => (b.period_type || "monthly") === "monthly" && b.category_id);
  const bcat = budgets.length ? budgets[0].category_id : cats[0].id;
  const annualId = id("ann");
  append("Entries", { id: annualId, type: "expense", date: today, amount: 640, currency: "PEN", category_id: bcat, description: "Audit yearly insurance", paid_by: "me", payment_method_id: pm, status: "confirmed", source: "manual" });
  append("Entry Tags", { entry_id: annualId, tag_id: "system-annual" });
  if (!budgets.length) { try { api("addBudget", { category_id: bcat, amount: 900, currency: "PEN", period_type: "monthly", start: "always" }); } catch (err) { console.error("budget: " + err.message); } }
  // Tidy my history: money paid to a person (each line has "Open the entry"), and a merchant whose history agrees (Apply all)
  e({ description: "YAPE AUDIT MARIA PEREZ", amount: 35 }); e({ description: "YAPE AUDIT MARIA PEREZ", amount: 22, date: daysAgo(9) });
  for (let i = 0; i < 5; i++) e({ description: "AUDIT DEMO MARKET", category_id: cats[0].id, amount: 18 + i, date: daysAgo(30 + i) });
  e({ description: "AUDIT DEMO MARKET", amount: 31 }); e({ description: "AUDIT DEMO MARKET", amount: 27, date: daysAgo(8) });
  // an entry saved with no account (a statement line of the same day and amount lands in "In the app with no account")
  e({ description: "AUDIT TAXI RIDE", category_id: cats[1].id, amount: 31.5, payment_method_id: "", date: "2026-11-14" });
  // a debit card with no last 4 digits ("Add digits"), an investment platform (the plan's platform pickers)
  const bank = rows("Banks")[0];
  append("Payment Methods", { id: "audit-nodigits", nickname: "Audit card no digits", type: "credit", bank_id: bank ? bank.id : "", last_4: "" });
  append("Payment Methods", { id: "audit-broker", nickname: "Audit Broker", type: "investment" });
  // two accounts of one bank in different currencies (Move or join → "Join them into one account")
  const bcp = rows("Banks").find((b) => /BCP/i.test(b.name || b.short_name || "")) || bank;
  append("Payment Methods", { id: "audit-join-pen", nickname: "Audit BCP soles", type: "debit", bank_id: bcp ? bcp.id : "", last_4: "7101", currencies: "PEN" });
  append("Payment Methods", { id: "audit-join-usd", nickname: "Audit BCP dollars", type: "debit", bank_id: bcp ? bcp.id : "", last_4: "7102", currencies: "USD" });
  // two accounts with starting balances in one currency (Move: "Keep the new balance" / "Add the old balance")
  append("Payment Methods", { id: "audit-move-a", nickname: "Audit old savings", type: "debit", bank_id: bcp ? bcp.id : "", last_4: "7201" });
  append("Payment Methods", { id: "audit-move-b", nickname: "Audit new savings", type: "debit", bank_id: bcp ? bcp.id : "", last_4: "7202" });
  append("Account Opening Balances", { id: id("ob"), payment_method_id: "audit-move-a", currency: "PEN", amount: 800, date: "2026-01-01" });
  append("Account Opening Balances", { id: id("ob"), payment_method_id: "audit-move-b", currency: "PEN", amount: 1200, date: "2026-01-01" });
  e({ description: "Audit old savings spend", category_id: cats[0].id, amount: 75, payment_method_id: "audit-move-a" });
  // a balance difference left open (Past uploads: "Mark resolved")
  rt.run("ensureStatementGapsSheet_();");
  append("Statement Gaps", { id: id("gap"), payment_method_id: pm, account_key: String(mainPm().last_4 || ""), account_label: mainPm().nickname, currency: "PEN", period_end: daysAgo(20), closing: 1500, app_balance: 1460, gap: 40, status: "open", note: "", batch_id: "", created_at: new Date().toISOString(), resolved_at: "", likely: "" });
  // statement e-mails with PDFs (the Inbox, Past emails), one of them locked with a password ("audit123")
  const F = require("./files"), M = require("../areas/mydata-files"), J = require("../../journey/files");
  const plain = M.bankPdf(12, "200-3008881234").buffer;
  const locked = F.lockedPdf([[{ x: 40, str: "AUDIT BANK STATEMENT" }], [{ x: 40, str: "This file was locked for the speed audit" }]], "audit123");
  const unreadable = J.pdf([[{ x: 40, str: "Some text line one" }], [{ x: 40, str: "Another line 12.50 text" }]]);
  const mail = (subject, name, buf, daysAgo) => rt.svc.gmail.addEmail({ from: "Diners <estadodecuenta@dinersonline.com.pe>", subject, body: "Adjuntamos su estado de cuenta.", daysAgo, attachments: [{ name, size: buf.length, type: "application/pdf", bytes: [...buf] }] });
  mail("Estado de cuenta (audit)", "audit-statement.pdf", plain, 4);
  mail("Estado de cuenta protegido (audit)", "audit-locked.pdf", locked, 3);
  mail("Estado de cuenta anterior (audit)", "audit-older.pdf", plain, 40);
  c.files = { locked, unreadable };
  // the Annual clean-up (with ANNUAL_DEMO=1): earlier flights and TV filed under ordinary categories, so its groups have a suggestion
  const travel = rows("Categories").find((x) => /travel|viaje/i.test(x.name || "")) || cats[2];
  const home = rows("Categories").find((x) => /^home$|hogar/i.test(x.name || "")) || cats[3];
  for (let k = 0; k < 3; k++) { e({ description: "Demo Air Lima-Cusco", category_id: travel.id, amount: 700 + k * 20, date: daysAgo(300 + k * 20) }); e({ description: "Demo TV store", category_id: home.id, amount: 90 + k, date: daysAgo(280 + k * 15) }); }
  // two batches deleted together from Home's Edit mode (Recently deleted: "Restore all" on one, the per-row Restore on the other)
  for (const b of [1, 2]) {
    const ids = [id("del"), id("del")];
    ids.forEach((x, k) => append("Entries", { id: x, type: "expense", date: daysAgo(3 + k), amount: 12 + b * 10 + k, currency: "PEN", category_id: cats[0].id, description: `Audit deleted ${b}.${k + 1}`, paid_by: "me", payment_method_id: pm, status: "confirmed", source: "manual" }));
    try { api("deleteEntries", { ids }); } catch (err) { console.error("deleteEntries: " + err.message); }
  }
  // two account moves already made (Recently deleted: Restore one, "Delete for good" the other)
  for (const k of [1, 2]) {
    append("Payment Methods", { id: `audit-mv${k}-from`, nickname: `Audit moved away ${k}`, type: "debit", bank_id: bcp ? bcp.id : "", last_4: `73${k}1` });
    append("Payment Methods", { id: `audit-mv${k}-to`, nickname: `Audit moved into ${k}`, type: "debit", bank_id: bcp ? bcp.id : "", last_4: `73${k}2` });
    e({ description: `Audit moved spend ${k}`, category_id: cats[0].id, amount: 15 + k, payment_method_id: `audit-mv${k}-from` });
    rt.run("ROWS_MEMO_ = null;");
    try { api("moveAccountHistory", { from: `audit-mv${k}-from`, to: `audit-mv${k}-to`, fromId: `audit-mv${k}-from`, toId: `audit-mv${k}-to` }); } catch (err) { console.error("moveAccountHistory: " + err.message); }
  }
  // a credit card known from its last statement (Balances: "known only from statements"; the balance form's "Use statement balance")
  const card = rows("Payment Methods").find((p) => p.type === "credit" && p.nickname === "Shop card") || rows("Payment Methods").find((p) => p.type === "credit");
  if (card) {
    rt.run("ensureStatementUploadsSheet_();");
    append("Statement Uploads", { id: id("su"), account_key: String(card.last_4 || ""), account_label: card.nickname, payment_method_id: card.id, kind: "card", period_start: daysAgo(40), period_end: daysAgo(10),
      closing_json: JSON.stringify({ PEN: { closing: -845.3 }, _due: daysAgo(-5) }), file_name: "audit-card-statement.pdf", processed_at: new Date().toISOString(), batch_id: "", lines_total: 0, verified: "yes", source: "upload" });
  }
};

// ---------------- Programmed items ----------------
GROUPS.plans = (c) => {
  const { append, rows, mainPm, id, ago } = c;
  // plain entries that match a Programmed item but are not linked to it ("find matching entries" → Link selected)
  const gym = rows("Recurring Expenses").find((r) => /Demo Gym/.test(r.description || ""));
  if (gym) for (let k = 14; k >= 13; k--) append("Entries", { id: id("gym"), type: "expense", date: ago(k, 5), amount: 109.9, currency: "PEN", category_id: gym.category_id, description: "Demo Gym", paid_by: "me", payment_method_id: mainPm().id, status: "confirmed", source: "manual" });
};

// ---------------- Loans ----------------
GROUPS.loans = (c) => {
  const { api, append, rows, mainPm, id, ago, daysAgo } = c;
  const pm = mainPm().id;
  const fr = (n) => rows("Friends").find((f) => f.name === n);
  const loan = (f, extra) => api("addLoan", Object.assign({ friend_id: f.id, direction: "they_owe_me", currency: "PEN", date: daysAgo(20), payment_method_id: pm, description: "Audit loan" }, extra));
  // a friend owing in soles AND dollars (the repayment sheet's currency chips)
  const owes = fr("Demo Owes me");
  if (owes) loan(owes, { amount: 20, currency: "USD", description: "Audit loan in dollars" });
  // a friend with an extra payment kept, and a new loan it can be applied to ("Apply to a loan")
  const rep = fr("Demo Repays more");
  if (rep) loan(rep, { amount: 60, description: "Audit loan after the extra" });
  // a loan of 48.40 to repay with 48.00 ("Forgive the small rest"); a second friend with several loans (the forgive list)
  const sm = api("addFriend", { name: "Audit Small rest" });
  loan(sm, { amount: 48.4 });
  const many = api("addFriend", { name: "Audit Many loans" });
  loan(many, { amount: 30, date: daysAgo(40) }); loan(many, { amount: 45, date: daysAgo(25) }); loan(many, { amount: 12.5, date: daysAgo(5) });
  // a loan whose repayment typed in the Sheet is larger than the loan (Loans: "rows typed in the Sheet do not add up")
  const typed = api("addFriend", { name: "Audit Typed in Sheet" });
  const l = loan(typed, { amount: 50 });
  const loanId = (l && (l.id || (l.loan && l.loan.id))) || (rows("Loans").filter((x) => x.friend_id === typed.id)[0] || {}).id;
  append("Settlements", { id: id("st"), loan_id: loanId, date: daysAgo(10), amount: 65, payment_method_id: pm });
  // a bank loan (a lender's screen: tap the loan row → its schedule)
  try {
    const inst = []; for (let k = 1; k <= 6; k++) inst.push({ due_date: ago(-k, 15), principal: 500, interest: 40, fees: 0 });
    api("saveBankLoan", { friend_name: "Audit Bank", amount: 3000, currency: "PEN", date: ago(0, 1), payment_method_id: pm, installments: inst, description: "Audit car loan" });
  } catch (err) { console.error("bank loan: " + err.message); }
};

// ---------------- More → settings and Business extras on the owner's copy ----------------
GROUPS.settings = (c) => {
  const { api, rows, rt, mainPm, daysAgo } = c;
  // two e-mails from a sender the app cannot read (teach the app a bank: pick an e-mail, Back, "I don't have one of these")
  for (let k = 0; k < 3; k++) rt.svc.gmail.addEmail({ from: "Audit Bank <alerts@audit-bank.example>", subject: "Consumo con tu tarjeta (audit " + (k + 1) + ")", body: "Realizaste un consumo de S/ " + (20 + k * 7) + ".50 en AUDIT SHOP " + (k + 1) + " con tu tarjeta terminada en 4321.", daysAgo: 2 + k });
  // a loan to a person filed under a project (a project screen's "Owed on this project" row)
  let projects = []; try { projects = rows("Projects"); } catch (e) { /* no pack */ }
  const house1 = projects.find((p) => p.name === "Demo House 1");
  if (house1) {
    try { const f = api("addFriend", { name: "Audit Project debtor" }); api("addLoan", { friend_id: f.id, direction: "they_owe_me", amount: 40, currency: "PEN", date: daysAgo(7), payment_method_id: mainPm().id, description: "Audit project advance", project_id: house1.id, company_id: house1.company_id }); }
    catch (err) { console.error("project loan: " + err.message); }
  }
};

// ---------------- People: the one-time "Your people are now one list" question (after the start-up heals) ----------------
const AFTER = {};
AFTER.payors = (c) => {
  const { append, rows, rt } = c;
  const f = rows("Friends").find((x) => /Demo Owes me/.test(x.name || ""));
  if (!f) return;
  append("Payors", { id: "audit-payor-1", name: f.name });
  rt.svc.props.delete ? rt.svc.props.delete("PAYORS_MERGED") : rt.svc.props.set("PAYORS_MERGED", "");
};

function apply(rt, data, which) {
  const names = String(which).split(",").map((s) => s.trim()).filter(Boolean);
  const want = names.some((n) => n === "1" || n === "all") ? Object.keys(GROUPS) : names.filter((n) => !AFTER[n]);
  const ctx = makeCtx(rt, data);
  // a brand-new copy (EMPTY=1) has no accounts, friends or entries to build on: the situations are for the made-up data copies
  if (!ctx.rows("Payment Methods").length) { console.error("AUDIT_STATES: skipped on a brand-new copy (nothing to build on)"); return; }
  for (const g of want) {
    if (!GROUPS[g]) { console.error(`AUDIT_STATES: no group "${g}" (groups: ${Object.keys(GROUPS).join(", ")})`); continue; }
    try { GROUPS[g](ctx); } catch (e) { console.error(`AUDIT_STATES ${g}: ${e.stack || e.message}`); }
    rt.run("ROWS_MEMO_ = null;");
  }
}

function makeCtx(rt, data) {
  const api = (a, p) => rt.api(a, p || {});
  const rows = (sheet) => { const r = rt.sheet(sheet).rows; const h = r[0]; return r.slice(1).map((x) => Object.fromEntries(h.map((k, i) => [k, x[i]]))); };
  const append = (sheet, obj) => rt.run(`appendRowObject(${JSON.stringify(sheet)}, ${JSON.stringify(obj)});`);
  const setting = (k, v) => rt.run(`setSetting_(${JSON.stringify(k)}, ${JSON.stringify(v)});`);
  const pmByName = (n) => rows("Payment Methods").find((p) => p.nickname === n);
  const catByName = (n) => rows("Categories").find((c) => c.name === n);
  const expenseCat = () => rows("Categories").find((c) => c.type === "expense");
  const mainPm = () => (pmByName("Main debit") || rows("Payment Methods")[0]);
  let seq = 0;
  const id = (p) => `audit-${p}-${++seq}`;
  return { rt, data, api, rows, append, setting, pmByName, catByName, expenseCat, mainPm, id, ago, daysAgo, today: lima() };
}

// Runs after the start-up heals (server.js), for what they would otherwise answer by themselves.
function after(rt, which) {
  // only when named (AUDIT_STATES=1,payors): the question is a forced choice that blocks every other tap until answered
  const want = String(which).split(",").map((s) => s.trim()).filter((g) => AFTER[g]);
  const ctx = makeCtx(rt, null);
  for (const g of want) { try { AFTER[g](ctx); } catch (e) { console.error(`AUDIT_STATES ${g}: ${e.stack || e.message}`); } rt.run("ROWS_MEMO_ = null;"); }
}

module.exports = { apply, after, GROUPS, AFTER };
