// The testers' items the owner approved on 2026-12-29 (report "Testers report 2.121.1"): sender check, one cent, long names, a Programmed
// amount changed after an unpaid month, which of several debts is paid, two Uber rides at one price, a debt's currency changed by a receipt.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today, bcpEmail, BCP_SENDER } = require("./helpers");

const ymBack = (n) => { const [y, m] = today().split("-").map(Number); return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 7); };
const LAST = ymBack(1), THIS = ymBack(0);
const scan = (rt) => rt.run("processEmails()");
const mail = (rt, from, merchant, op) => rt.svc.gmail.addEmail({ from, subject: "Realizaste un consumo con tu tarjeta de débito BCP",
  body: `Total del consumo: S/ 25.50\nEmpresa: ${merchant}\nNúmero de Tarjeta de Débito: ****1234\nNúmero de operación: ${op}` });

test("an e-mail whose NAME is the bank's address, sent from another one, makes no entry; the bank's own does", () => {
  const { rt } = freshApp({ small: true });
  mail(rt, `"${BCP_SENDER}" <someone@example.com>`, "Fake Shop", "111222");
  mail(rt, `${BCP_SENDER}.example.com`, "Other Fake Shop", "111223");
  mail(rt, `Notificaciones BCP <${BCP_SENDER}>`, "Real Shop", "111224");
  mail(rt, BCP_SENDER, "Plain Shop", "111225");
  scan(rt);
  const got = rt.rows("Entries").filter((e) => e.source === "email" && /shop/i.test(e.description)).map((e) => e.description).sort();
  assert.deepEqual(got, ["Plain Shop", "Real Shop"]);
});

test("a name read from an e-mail is cut at 120 characters, a normal one is left alone", () => {
  const { rt } = freshApp({ small: true });
  mail(rt, BCP_SENDER, "Bodega " + "Larga ".repeat(60), "111226");
  bcpEmail(rt, { merchant: "Corner Cafe", op: "111227" });
  scan(rt);
  const names = rt.rows("Entries").filter((e) => e.source === "email").map((e) => e.description);
  assert.ok(names.includes("Corner Cafe"));
  const long = names.find((n) => /^Bodega/.test(n));
  assert.ok([...long].length <= 120 && long.endsWith("…"), String([...long].length));
});

test("what a repayment stores never carries a subtraction's crumbs", () => {
  const { rt, data } = freshApp({ small: true });
  const f = rt.api("addFriend", { name: "Cent Friend" });
  const loan = rt.api("addLoan", { friend_id: f.id, direction: "they_owe_me", amount: 300, currency: "PEN", date: THIS + "-01", opening: true });
  const repay = (x) => rt.api("recordRepayment", { friend_id: f.id, direction: "they_owe_me", currency: "PEN", date: today(), payment_method_id: data.pms[3].id, ...x });
  repay({ amount: 1, paid_with: { currency: "USD", amount: 54.05, rate: 3.7, rate_base: "USD" } });
  repay({ amount: 150 });
  const amounts = rt.rows("Settlements").filter((s) => s.loan_id === loan.id).map((s) => Number(s.amount));
  assert.deepEqual(amounts, [199.99, 100.01]);
});

test("changing a Programmed amount leaves last month's unpaid one at what it was, with its own shares", () => {
  const { rt, data } = freshApp({ small: true });
  rt.svc.props.set("EXPECTED_CARRY_FROM", LAST);
  const cat = data.cats.find((c) => c.type === "expense");
  const f = rt.api("addFriend", { name: "Flat Mate" });
  const r = rt.api("addRecurringExpense", { category_id: cat.id, description: "Made-up rent", amount: 4000, currency: "PEN", frequency: "monthly", day: 15, splits: [{ friend_id: f.id, amount: 1000 }] });
  const items = () => rt.api("listExpectedRecurringItems").groups.flatMap((g) => g.items).filter((i) => i.id === r.id).map((i) => [i.from_month, i.amount, i.full_amount]);
  rt.run(`updateRowFields_('Recurring Expenses', ${JSON.stringify(r.id)}, { made_month: '' })`);
  rt.api("updateRecurringExpense", { id: r.id, description: "Made-up rent, flat 2" });
  assert.equal(String(rt.rows("Recurring Expenses").find((x) => x.id === r.id).amount_before || ""), "", "another change keeps nothing");
  rt.api("updateRecurringExpense", { id: r.id, amount: 5000, splits: [{ friend_id: f.id, amount: 1500 }] });
  rt.api("updateRecurringExpense", { id: r.id, amount: 5200 });   // corrected the same month: last month's is still the first one
  assert.deepEqual(items().sort(), [["", 3700, 5200], [LAST, 3000, 4000]]);
  const old = rt.api("listExpectedRecurringItems").groups.flatMap((g) => g.items).find((i) => i.id === r.id && i.from_month);
  assert.deepEqual(old.shares.map((s) => s.amount), [1000]);
});

test("a month already paid at the old amount does not come back as unpaid when the amount changes", () => {
  const { rt, data } = freshApp({ small: true });
  rt.svc.props.set("EXPECTED_CARRY_FROM", LAST);
  const cat = data.cats.find((c) => c.type === "expense");
  const r = rt.api("addRecurringExpense", { category_id: cat.id, description: "Made-up fee", amount: 4321.5, currency: "PEN", frequency: "monthly", day: 15 });
  rt.run(`updateRowFields_('Recurring Expenses', ${JSON.stringify(r.id)}, { made_month: '' })`);
  rt.api("createEntry", { type: "expense", date: LAST + "-15", amount: 4321.5, currency: "PEN", category_id: cat.id, description: "Fee", paid_by: "me", payment_method_id: data.pms[3].id });
  rt.api("updateRecurringExpense", { id: r.id, amount: 6000 });
  assert.equal(rt.api("listExpectedRecurringItems").groups.flatMap((g) => g.items).filter((i) => i.id === r.id && i.from_month).length, 0);
});

test("soles and dollars owed, euros paid: both debts come back; the paid currency owed too, or a chosen debt, narrows it", () => {
  const { rt } = freshApp({ small: true });
  const f = rt.api("addFriend", { name: "Two Debts" });
  for (const [amount, currency] of [[370, "PEN"], [50, "USD"]]) rt.api("addLoan", { friend_id: f.id, direction: "they_owe_me", amount, currency, date: THIS + "-01", opening: true });
  const ask = (x) => rt.api("getRepayOtherCurrency", { friend_id: f.id, direction: "they_owe_me", date: today(), ...x });
  const both = ask({ currency: "EUR" });
  assert.deepEqual([both.debts.map((d) => d.currency), both.currency], [["PEN", "USD"], ""]);
  assert.deepEqual(ask({ currency: "USD" }).debts, []);
  const chosen = ask({ currency: "USD", debt_currency: "PEN" });
  assert.deepEqual([chosen.debts.length, chosen.currency], [1, "PEN"]);
});

test("Home's row of a repayment in another currency knows what the debt dropped", () => {
  const { rt, data } = freshApp({ small: true });
  const f = rt.api("addFriend", { name: "Row Friend" });
  for (const n of [400, 200]) rt.api("addLoan", { friend_id: f.id, direction: "they_owe_me", amount: n, currency: "PEN", date: THIS + "-01", opening: true });
  rt.api("recordRepayment", { friend_id: f.id, direction: "they_owe_me", currency: "PEN", amount: 1, date: today(), payment_method_id: data.pms[3].id, paid_with: { currency: "USD", amount: 160, rate: 3.75, rate_base: "USD" } });
  const e = rt.api("listEntries", {}).find((x) => x.link && x.link.friend_id === f.id);
  assert.deepEqual([e.amount, e.currency, e.link.debt], [160, "USD", { currency: "PEN", amount: 600 }]);
});

const ride = (rt, id, note) => rt.run(`(ensureColumn_('Entries', 'uber_ride'), appendRowObject('Entries', { id: ${JSON.stringify(id)}, type: 'expense', date: ${JSON.stringify(today())}, amount: 14.5,
  currency: 'PEN', description: 'Uber', merchant: 'uber', status: 'pending', source: 'email', paid_by: 'me', created_at: nowTimestamp_(), uber_ride: ${JSON.stringify(JSON.stringify(note))} }))`);
test("two Uber rides at one price asked for at different times are no duplicate; the same minute still is, and a hold and its final charge too", () => {
  const { rt } = freshApp({ small: true });
  const d = today();
  const twins = (a, b) => { ride(rt, "u1", a); ride(rt, "u2", b); const got = rt.api("listPendingEntries").find((e) => e.id === "u1").twins.length;
    rt.run("deleteRowsWhere_('Entries', function (r) { return r.id === 'u1' || r.id === 'u2'; })"); return got; };
  const rec = (t) => ({ r: "receipt", s: `${d}T${t}`, p: `${d}T${t}`, amt: 14.5, cur: "PEN" }), bank = (t, n = "UBER") => ({ r: "bank", t: `${d}T${t}`, n });
  assert.equal(twins(rec("08:10:00"), rec("18:40:00")), 0);
  assert.equal(twins(rec("08:10:00"), rec("08:10:00")), 1);
  assert.equal(twins(bank("08:10:00"), bank("18:40:00")), 0);
  assert.equal(twins(bank("08:10:00", "UBER PENDING"), bank("08:40:00")), 1);
});

test("a receipt that changes a friend's debt to another currency leaves one alert; one that does not, none", () => {
  const { rt } = freshApp({ small: true });
  const f = rt.api("addFriend", { name: "Ride Friend" });
  const make = (id) => { ride(rt, id, { r: "bank", t: today() + "T08:10:00", n: "UBER" });
    rt.run(`(updateRowFields_('Entries', '${id}', { currency: 'USD', amount: 4 }), saveEntrySplits('${id}', [{ friend_id: ${JSON.stringify(f.id)}, amount: 2 }]))`); };
  const told = () => (rt.run("getAllRows('Notices')") || []).filter((n) => n.kind === "uber");
  rt.run("ensureNoticesSheet_()");
  make("n1");
  rt.run("uberSetCharge_(getEntryById_('n1'), { amount: 4.2, currency: 'USD' })");
  assert.equal(told().length, 0);
  rt.run("uberSetCharge_(getEntryById_('n1'), { amount: 4.2, currency: 'USD', paid: 15.4, paidCur: 'PEN' })");
  assert.equal(told().length, 1);
  assert.match(told()[0].text, /Ride Friend.*7\.70.*2\.10/);
});
