// Business 2, piece 8: the change log (ChangeLog.gs) and closing a month (MonthClose.gs), company copies only. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

function companyCopy() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  rt.run("ROWS_MEMO_ = null; seedCategories();");
  rt.run("setSetting_('company_copy', 'yes')");
  rt.api("saveCompanySetup", { sector: "construction", name: "Constructora Andina", projects: ["Obra Norte"] });
  return rt;
}
// A month that has ended: two months back.
const ym = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 2); return d.toISOString().slice(0, 7); })();
const day = (n) => `${ym}-${String(n).padStart(2, "0")}`;
const expCat = (rt) => rt.rows("Categories").find((c) => c.type === "expense").id;
const pm = (rt) => rt.rows("Payment Methods")[0].id;
const spend = (rt, amount, d = day(10), description = "Cemento") =>
  rt.api("createEntry", { type: "expense", date: d, amount, currency: "PEN", category_id: expCat(rt), description, payment_method_id: pm(rt), paid_by: "me" });

test("every kind of change leaves its line: created, changed (before and after), deleted, with the source", () => {
  const rt = companyCopy();
  const e = spend(rt, 100);
  rt.api("updateEntry", { id: e.id, fields: { amount: 120, description: "Cemento gris" } });
  const log = rt.api("listChangeLog", { entry_id: e.id }).lines;
  assert.ok(log.some((l) => l.action === "create" && l.table === "Entries" && l.source === "app" && l.month === ym));
  const amount = log.find((l) => l.action === "update" && l.field === "amount");
  assert.equal(amount.before, "100");
  assert.equal(amount.after, "120");
  assert.ok(log.some((l) => l.field === "description" && l.before === "Cemento" && l.after === "Cemento gris"));
  assert.ok(!log.some((l) => l.field === "updated_at"));
  rt.api("deleteEntries", { ids: [e.id] });
  const after = rt.api("listChangeLog", { month: ym }).lines;
  const del = after.find((l) => l.action === "delete" && l.row_id === e.id);
  assert.ok(del);
  assert.match(del.before, /Cemento gris/);
  // a loan and a partner's contribution are logged too
  const friend = rt.api("addFriend", { name: "Socio Prueba", role: "partner" });
  rt.api("addLoan", { friend_id: friend.id, direction: "i_owe_them", amount: 500, currency: "PEN", date: day(12), payment_method_id: pm(rt) });
  assert.ok(rt.api("listChangeLog", { month: ym }).lines.some((l) => l.table === "Loans" && l.action === "create"));
});

test("closing a month keeps its figures and the bank check; a later change in it is detected and listed", () => {
  const rt = companyCopy();
  rt.api("setPaymentMethodOpeningBalance", { id: pm(rt), balances: [{ currency: "PEN", amount: 1000, date: day(1) }] });
  const e = spend(rt, 200);
  const open = rt.api("getMonthClose", { month: ym });
  assert.equal(open.ended, true);
  assert.equal(open.closed, false);
  const acct = open.accounts.find((a) => a.payment_method_id === pm(rt) && a.currency === "PEN");
  assert.ok(acct, "the account with a starting balance is offered for the bank check");
  const closed = rt.api("closeMonth", { month: ym, bank: [{ payment_method_id: acct.payment_method_id, currency: "PEN", bank_amount: acct.amount - 5 }] });
  assert.equal(closed.closed, true);
  assert.equal(closed.changed, false);
  assert.equal(closed.close.bank_check[0].difference, -5);
  assert.ok(closed.close.figures.byCategory.some((c) => c.amount === 200 && c.currency === "PEN"));
  assert.ok(rt.api("getMeta", {}).closedMonths.includes(ym));
  // a change through the app: detected, with its line
  rt.api("updateEntry", { id: e.id, fields: { amount: 250 } });
  const changed = rt.api("getMonthClose", { month: ym });
  assert.equal(changed.changed, true);
  assert.equal(changed.hand_edited, false);
  assert.ok(changed.changes.some((l) => l.field === "amount" && l.after === "250"));
  // reopening is allowed and logged
  const reopened = rt.api("reopenMonth", { month: ym });
  assert.equal(reopened.closed, false);
  assert.ok(rt.api("listChangeLog", { month: ym }).lines.some((l) => l.action === "reopen"));
  assert.ok(!rt.api("getMeta", {}).closedMonths.includes(ym));
});

test("an edit by hand in the Sheet after the close is detected (no line in the log)", () => {
  const rt = companyCopy();
  const e = spend(rt, 300);
  rt.api("closeMonth", { month: ym, bank: [] });
  // by hand: straight into the fake sheet, no server code involved
  const sheet = rt.sheet("Entries");
  const h = sheet.rows[0];
  const row = sheet.rows.find((r) => r[h.indexOf("id")] === e.id);
  row[h.indexOf("amount")] = 333;
  rt.run("ROWS_MEMO_ = null;");
  const s = rt.api("getMonthClose", { month: ym });
  assert.equal(s.changed, true);
  assert.equal(s.hand_edited, true);
});

test("the current month cannot be closed; the Overview of a whole month carries its close state", () => {
  const rt = companyCopy();
  const now = new Date().toISOString().slice(0, 7);
  assert.throws(() => rt.api("closeMonth", { month: now, bank: [] }));
  const last = (() => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)); return d.toISOString().slice(0, 10); })();
  const sum = rt.api("getPeriodSummary", { startDate: `${ym}-01`, endDate: last });
  assert.equal(sum.company.close.month, ym);
  assert.equal(rt.api("getPeriodSummary", { startDate: `${ym}-02`, endDate: last }).company.close, null);
});

test("not a company copy: no log is written, nothing can be closed", () => {
  const { rt } = freshApp({ small: true });
  const cat = rt.rows("Categories").find((c) => c.type === "expense").id;
  rt.api("createEntry", { type: "expense", date: day(5), amount: 10, currency: "PEN", category_id: cat, description: "x", paid_by: "me" });
  assert.equal(rt.run("SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Change Log') ? 1 : 0"), 0);
  assert.throws(() => rt.api("closeMonth", { month: ym, bank: [] }));
  assert.deepEqual(rt.api("getMeta", {}).closedMonths, []);
});

// Testers 2.68.2 (Ingrid, Carlos): one ordinary change in the app after the close used to hide a hand edit of another row.
test("a hand edit is still detected when the app also changed something after the close; the hand-edited row is named", () => {
  const rt = companyCopy();
  const a = spend(rt, 300, day(10), "Cemento");
  const b = spend(rt, 50, day(11), "Clavos");
  rt.api("closeMonth", { month: ym, bank: [] });
  rt.api("updateEntry", { id: b.id, fields: { amount: 55 } });   // through the app: logged
  const sheet = rt.sheet("Entries");
  const h = sheet.rows[0];
  sheet.rows.find((r) => r[h.indexOf("id")] === a.id)[h.indexOf("amount")] = 333;   // by hand: no log line
  rt.run("ROWS_MEMO_ = null;");
  const s = rt.api("getMonthClose", { month: ym });
  assert.equal(s.changed, true);
  assert.ok(s.changes.length >= 1, "the app's change is listed");
  assert.equal(s.hand_edited, true);
  assert.deepEqual(s.hand_rows.map((r) => [r.row_id, r.what]), [[a.id, "changed"]]);
  // only the app's change: no hand edit
  const rt2 = companyCopy();
  const c = spend(rt2, 10);
  rt2.api("closeMonth", { month: ym, bank: [] });
  rt2.api("updateEntry", { id: c.id, fields: { amount: 12 } });
  assert.equal(rt2.api("getMonthClose", { month: ym }).hand_edited, false);
});

// testers 2.80.0 (Lucho; month close checked by hand): "What is owed" and what the close keeps count everything the company owes,
// a contact's loan and a subcontractor's guarantee included; a contract payment corrected after the close is not a hand edit.
test("everything the company owes, in Overview and in the close; a corrected contract payment is logged", () => {
  const rt = companyCopy();
  const contact = rt.api("addFriend", { name: "Contacto Comun" });
  rt.api("addLoan", { friend_id: contact.id, direction: "i_owe_them", amount: 5000, currency: "PEN", date: day(10), payment_method_id: pm(rt) });
  const project = rt.rows("Projects")[0].id;
  const labor = rt.rows("Categories").find((c) => c.name === "Labor").id;
  const c = rt.api("saveContract", { project_id: project, supplier_name: "Encofrados Lima", amount: 100000, currency: "PEN", advance_pct: 20, retention_pct: 5 });
  const val = rt.api("createEntry", { type: "expense", date: day(8), amount: 28500, currency: "PEN", category_id: labor, description: "Val 1", payment_method_id: pm(rt),
    paid_by: "me", project_id: project, contract_payment: { contract_id: c.id, kind: "valuation", gross: 30000, advance_amortized: 0, retention_held: 1500 } });
  const last = rt.run(`monthLastDay_('${ym}')`);
  const owed = rt.api("getPeriodSummary", { startDate: `${ym}-01`, endDate: last }).company.owed;
  assert.ok(owed.some((p) => p.name === "Contacto Comun" && p.lines[0].amount === 5000), "a contact's loan");
  assert.ok(owed.some((p) => /Encofrados Lima/.test(p.name) && p.lines[0].amount === 1500), "the guarantee kept");
  const closed = rt.api("closeMonth", { month: ym, bank: [] });
  assert.ok(closed.close.figures.owed.some((o) => o.name === "Contacto Comun" && o.net === -5000));
  assert.ok(closed.close.figures.owed.some((o) => /Encofrados Lima/.test(o.name) && o.net === -1500));
  rt.api("saveEntryAll", { kind: "update", id: val.id, fields: { amount: 28000, contract_payment: { contract_id: c.id, kind: "valuation", gross: 30000, advance_amortized: 0, retention_held: 2000 } } });
  const after = rt.api("getMonthClose", { month: ym });
  assert.equal(after.changed, true);
  assert.equal(after.hand_edited, false, "changed through the app, not by hand");
  assert.ok(after.changes.some((l) => l.table === "Contract Payments"));
});

// Owner, 2026-12-28 (testers 2.119.2, Carlos): a company started here in December was offered January to November too.
test("months to close start from the month of the opening balances, not from the openings the app makes by itself", () => {
  const rt = companyCopy();
  const year = Number(ym.slice(0, 4)) - 1, open = () => Array.from(rt.run(`monthsOpenInYear_(${year})`));
  assert.equal(open().length, 12, "older entries and no opening typed: every month");
  rt.api("setPaymentMethodOpeningBalance", { id: pm(rt), balances: [{ currency: "PEN", amount: 1000, date: `${year}-11-01` }] });
  assert.deepEqual(open(), [`${year}-11`, `${year}-12`]);
});

test("the balances file compares the bank's figure with the balance as it is now", () => {
  const rt = companyCopy();
  rt.api("setPaymentMethodOpeningBalance", { id: pm(rt), balances: [{ currency: "PEN", amount: 1000, date: day(1) }] });
  const e = spend(rt, 200);
  const acct = rt.api("getMonthClose", { month: ym }).accounts.find((a) => a.payment_method_id === pm(rt) && a.currency === "PEN");
  rt.api("closeMonth", { month: ym, bank: [{ payment_method_id: acct.payment_method_id, currency: "PEN", bank_amount: acct.amount }] });
  const line = () => rt.api("getAccountantPackage", { month: ym }).files.find((f) => f.kind === "balances").text.split("\n").map((l) => l.split(",")).find((r) => r[1] === "PEN" && Number(r[4]) === acct.amount);
  assert.equal(Number(line()[5]), 0);
  rt.api("updateEntry", { id: e.id, fields: { amount: 250 } });
  assert.deepEqual([Number(line()[3]), Number(line()[4]), Number(line()[5])], [Math.round((acct.amount - 50) * 100) / 100, acct.amount, 50]);
});

test("the corrected package names a deleted entry; a personal row changed by hand shows no detail on the close card", () => {
  const rt = companyCopy();
  const gone = spend(rt, 77, day(12), "Alquiler de mezcladora");
  const mine = rt.api("createEntry", { type: "expense", date: day(9), amount: 60, currency: "PEN", category_id: expCat(rt), description: "Colegio Secreto", payment_method_id: pm(rt), paid_by: "me", company_id: "", project_id: "" });
  rt.api("closeMonth", { month: ym, bank: [] });
  rt.api("sendAccountantPackage", { month: ym, to: "contadora@example.com" });
  rt.api("discardEntry", { id: gone.id });
  rt.api("sendAccountantPackage", { month: ym, to: "contadora@example.com" });
  const body = rt.svc.mailLog[rt.svc.mailLog.length - 1].body;
  assert.match(body, new RegExp(`${day(12)} Alquiler de mezcladora PEN 77.*\\((deleted|eliminado)\\)`));
  const sheet = rt.sheet("Entries"), h = sheet.rows[0];
  sheet.rows.find((r) => r[h.indexOf("id")] === mine.id)[h.indexOf("amount")] = 61;
  rt.run("ROWS_MEMO_ = null;");
  const row = rt.api("getMonthClose", { month: ym }).hand_rows.find((r) => r.row_id === mine.id);
  assert.match(row.label, /Personal entry|Movimiento personal/);
  assert.doesNotMatch(row.label, /Secreto|61/);
});
