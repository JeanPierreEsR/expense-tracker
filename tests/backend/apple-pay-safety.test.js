// Apple Pay capture safety fixes (owner approved, 2026-11-29): a payment whose amount or currency is to check is saved as "check",
// never joins a bank e-mail and is never confirmed in bulk (app, confirmEntries, bots); odd amounts are never read silently; a limit
// of 100 payments an hour per link, with one warning; a bare "$" never means soles; a tie between look-alike payments goes to the
// matching shop; the card's name reaches Needs review; a repeat within 3 minutes saves nothing and shows nothing. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { freshApp, today, bcpEmail } = require("./helpers");

const key = (rt) => rt.api("makeApplePayKey").key;
const pay = (rt, k, body) => {
  rt.ctx.__k = k;
  rt.ctx.__body = JSON.stringify(body);
  return JSON.parse(rt.run("doPost({ parameter: { k: __k }, postData: { contents: __body } }).getContent()"));
};
const shortcutRows = (rt) => rt.rows("Entries").filter((e) => e.source === "shortcut");
const addBcpCard = (rt, currencies) => rt.run(`(function () { var b = getAllRows('Banks').find(function (x) { return x.name === 'BCP'; });
  var pm = { id: 'pm-ap-safe', nickname: 'Test BCP debit', type: 'debit', bank_id: b.id, last_4: '1234'${currencies ? `, currencies: ${JSON.stringify(currencies)}` : ""} };
  appendRowObject('Payment Methods', pm); return pm.id; })()`);
const sheetTime = (rt, msAgo) => rt.run(`Utilities.formatDate(new Date(Date.now() - ${msAgo}), SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), "yyyy-MM-dd'T'HH:mm:ss")`);

// The app's own rule (docs/app.js reviewIssue_), run as it is written there.
const reviewIssue = (() => {
  const src = fs.readFileSync(path.join(__dirname, "../../docs/app.js"), "utf8");
  const m = src.match(/function reviewIssue_\(entry\) \{[\s\S]*?\n\}\n/);
  return new Function(m[0] + "; return reviewIssue_;")();
})();

test("odd amounts are never read silently: they wait as 'check' with the text iOS sent", () => {
  const { rt } = freshApp({ small: true });
  const info = (t) => JSON.parse(JSON.stringify(rt.run(`applePayAmountInfo_(${JSON.stringify(t)})`)));
  for (const t of ["-S/ 12.50", "S/ -12.50", "S/ −12.50", "1e5 USD", "S/ 1,5,5", "S/ 1.234.5", "S/ 1234,567", "S/ 9999999999999"]) {
    assert.equal(info(t).odd, true, t);
  }
  for (const t of ["S/ 12.50", "1,234.56 US$", "1.234,56 €", "4,99 €", "$1,234", "S/ 1 234,50", "S/ 1,234,567.00", "12.50", "PEN 10"]) {
    assert.equal(info(t).odd, false, t);
  }
  const k = key(rt);
  for (const [i, amount] of ["-S/ 12.50", "S/ 1,5,5", "1e5 USD", "S/ 9999999999999"].entries()) {
    const res = pay(rt, k, { amount, merchant: "Cafe Luna " + i, card: "Visa 1234" });
    assert.equal(res.data.saved, true, amount);
    assert.match(res.data.message, /Check its amount and currency/, amount);
  }
  const rows = shortcutRows(rt);
  assert.equal(rows.length, 4);
  rows.forEach((e) => { assert.equal(e.applepay, "check", e.description); assert.match(e.description, /check the amount and currency: /); });
  assert.equal(Number(rows.find((e) => /Luna 3/.test(e.description)).amount), 0, "more than the largest amount is never stored");
  // A good amount still waits as before.
  pay(rt, k, { amount: "S/ 8.00", merchant: "Panaderia Sol", card: "Visa 1234" });
  assert.equal(shortcutRows(rt).find((e) => e.description === "Panaderia Sol").applepay, "wait");
});

test("a bare '$' never means soles: on a soles-only card it waits as 'check'", () => {
  const { rt } = freshApp({ small: true });
  addBcpCard(rt, "PEN");
  const k = key(rt);
  // Teach the card: the next payment knows it is the soles-only account.
  pay(rt, k, { amount: "S/ 1.00", merchant: "Teach", card: "BCP Debit 1234" });
  const res = pay(rt, k, { amount: "$4.99", merchant: "Online Store", card: "BCP Debit 1234" });
  assert.match(res.data.message, /Check its amount and currency/);
  const e = shortcutRows(rt).find((x) => /Online Store/.test(x.description));
  assert.equal(e.applepay, "check");
  assert.notEqual(e.currency, "PEN");
});

test("a 'check' payment never joins the bank e-mail, either way round", () => {
  const { rt } = freshApp({ small: true });
  addBcpCard(rt);
  const k = key(rt);
  // Apple Pay first (no sign: to check), the e-mail second: the e-mail makes its own entry.
  pay(rt, k, { amount: "25.50", merchant: "Cafe Luna", card: "BCP Debit 1234" });
  bcpEmail(rt, { amount: "25.50", merchant: "CAFE LUNA", op: "888001" });
  const res = JSON.parse(JSON.stringify(rt.run("processEmails()")));
  assert.equal(res.created, 1);
  assert.equal(shortcutRows(rt)[0].applepay, "check");
  // The e-mail first, an odd Apple Pay amount second: no join either.
  bcpEmail(rt, { amount: "30.00", merchant: "PANADERIA SOL", op: "888002" });
  rt.run("processEmails()");
  const before = rt.rows("Entries").length;
  const r2 = pay(rt, k, { amount: "-S/ 30.00", merchant: "Panaderia Sol", card: "BCP Debit 1234" });
  assert.notEqual(r2.data.joined, true);
  assert.equal(rt.rows("Entries").length, before + 1);
  const mail = rt.rows("Entries").find((e) => e.source === "email" && Number(e.amount) === 30);
  assert.equal(String(mail.applepay || ""), "");
});

test("a 'check' payment is never confirmed in bulk: the app's rule, confirmEntries; its own card still confirms it", () => {
  const { rt } = freshApp({ small: true });
  const k = key(rt);
  pay(rt, k, { amount: "12.50", merchant: "Cafe Luna", card: "Visa 1234" });
  pay(rt, k, { amount: "S/ 9.00", merchant: "Panaderia Sol", card: "Visa 1234" });
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  shortcutRows(rt).forEach((e) => rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'category_id', ${JSON.stringify(cat.id)})`));
  const check = shortcutRows(rt).find((e) => e.applepay === "check");
  const good = shortcutRows(rt).find((e) => e.applepay === "wait");
  // The waiting list carries the column the app reads, and the card's name.
  const listed = rt.api("listPendingEntries");
  const lc = listed.find((e) => e.id === check.id);
  assert.equal(lc.applepay, "check");
  assert.equal(lc.wallet_card, "Visa 1234");
  assert.equal(reviewIssue(lc), "applePayCheck");
  assert.equal(reviewIssue(listed.find((e) => e.id === good.id)), "");
  const res = rt.api("confirmEntries", { items: [{ id: check.id }, { id: good.id }] });
  assert.deepEqual(res.confirmed, [good.id]);
  assert.deepEqual(res.kept, [{ id: check.id, reason: "applePayCheck" }]);
  // Its own card: the person fixes the amount and confirms.
  rt.api("updateEntry", { id: check.id, fields: { amount: 12.5, currency: "PEN" } });
  rt.api("confirmEntry", { id: check.id });
  const after = rt.rows("Entries").find((e) => e.id === check.id);
  assert.equal(after.status, "confirmed");
  assert.equal(Number(after.amount), 12.5);
});

const SECRET = "test-relay-secret-0123456789abcdef";
function waApp() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET);
  rt.svc.props.set("REVIEW_BOT", "whatsapp");
  rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00");
  const sent = [];
  let out = 0, inId = 0;
  rt.state.fetchHandler = (url, opts) => {
    if (String(url).endsWith("/send")) { sent.push(JSON.parse(opts.payload).message); return { messages: [{ id: "wamid.out" + (++out) }] }; }
    return { ok: true, result: { message_id: 1 } };
  };
  const post = (msg) => {
    rt.ctx.__body = JSON.stringify({ whatsapp: Object.assign({ id: "wamid.in" + (++inId), from: "51900000000", timestamp: Math.floor(Date.now() / 1000) }, msg), relay_secret: SECRET });
    return JSON.parse(rt.run("doPost({ postData: { contents: __body } }).getContent()"));
  };
  const body = (m) => (m.text && m.text.body) || (m.interactive && m.interactive.body.text) || "";
  rt.rows("Entries").filter((e) => e.status === "pending").forEach((e) => rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'status', 'confirmed')`));
  return { rt, sent, body, text: (t) => post({ type: "text", text: t }) };
}

test("the bots' Confirm all ready keeps a 'check' payment and says why, in both languages", () => {
  const a = waApp();
  const k = key(a.rt);
  pay(a.rt, k, { amount: "12.50", merchant: "Cafe Luna", card: "Visa 1234" });
  pay(a.rt, k, { amount: "S/ 9.00", merchant: "Panaderia Sol", card: "Visa 1234" });
  pay(a.rt, k, { amount: "S/ 7.00", merchant: "Kiosko Mar", card: "Visa 1234" });
  const cat = a.rt.rows("Categories").find((c) => c.type === "expense");
  shortcutRows(a.rt).forEach((e) => a.rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'category_id', ${JSON.stringify(cat.id)})`));
  const judged = JSON.parse(JSON.stringify(a.rt.run("botReadyPending_()")));
  assert.equal(judged.kept.applePayCheck, 1);
  assert.equal(judged.ready.length, 2);
  a.text("confirm all");
  const check = shortcutRows(a.rt).find((e) => e.applepay === "check");
  assert.equal(check.status, "pending");
  assert.equal(shortcutRows(a.rt).filter((e) => e.status === "confirmed").length, 2);
  assert.match(a.body(a.sent[a.sent.length - 1]), /1 Apple Pay payment whose amount or currency you should check: confirm it on its own message/);
  assert.match(String(a.rt.run(`tr_('botAll.kept.applePayCheck', { n: 2 }, 'es')`)),
    /2 pagos con Apple Pay cuyo monto o moneda debes revisar/);
});

test("at most 100 payments an hour per link; beyond, nothing is saved and ONE warning goes out", () => {
  const a = waApp();
  a.text("pendientes");   // the bot knows the person's number once they have written
  const k = key(a.rt);
  const now = Date.now();
  a.rt.svc.props.set("APPLE_PAY_RECENT", JSON.stringify(Array.from({ length: 99 }, (_, i) => now - 1000 - i)));
  assert.equal(pay(a.rt, k, { amount: "S/ 5.00", merchant: "Cafe Luna", card: "Visa 1234" }).data.saved, true, "the 100th is let in");
  const sentBefore = a.sent.length;
  const r = pay(a.rt, k, { amount: "S/ 6.00", merchant: "Panaderia Sol", card: "Visa 1234" });
  assert.equal(r.data.saved, false);
  assert.equal(r.data.limited, true);
  assert.equal(r.message, "Too many payments in one hour. If this isn't you, make a new link in the app.");
  pay(a.rt, k, { amount: "S/ 7.00", merchant: "Kiosko Mar", card: "Visa 1234" });
  assert.equal(shortcutRows(a.rt).length, 1);
  const warnings = a.sent.slice(sentBefore).map(a.body).filter((t) => /more than 100 payments in one hour/.test(t));
  assert.equal(warnings.length, 1, "one warning an hour");
  assert.match(warnings[0], /make a new link/);
  // An hour later the count has room again.
  a.rt.svc.props.set("APPLE_PAY_RECENT", JSON.stringify(Array.from({ length: 100 }, () => now - 3601000)));
  assert.equal(pay(a.rt, k, { amount: "S/ 8.00", merchant: "Tienda Rio", card: "Visa 1234" }).data.saved, true);
});

test("e-mail second: a tie between look-alike Apple Pay payments goes to the matching shop", () => {
  const { rt } = freshApp({ small: true });
  addBcpCard(rt);
  const k = key(rt);
  const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
  pay(rt, k, { amount: "S/ 15.00", merchant: "Panaderia Sol", card: "BCP Debit 1234", time: iso(40 * 60000) });
  pay(rt, k, { amount: "S/ 15.00", merchant: "Cafe Luna", card: "BCP Debit 1234", time: iso(60000) });   // closer in time
  bcpEmail(rt, { amount: "15.00", merchant: "PANADERIA SOL SAC", op: "888010" });
  rt.run("processEmails()");
  const rows = shortcutRows(rt);
  assert.match(rows.find((e) => e.description === "Panaderia Sol").applepay, /^joined\|/);
  assert.equal(rows.find((e) => e.description === "Cafe Luna").applepay, "wait");
  // With no shop in common, the closest in time wins as before.
  pay(rt, k, { amount: "S/ 18.00", merchant: "Tienda Rio", card: "BCP Debit 1234", time: iso(40 * 60000) });
  pay(rt, k, { amount: "S/ 18.00", merchant: "Kiosko Mar", card: "BCP Debit 1234", time: iso(60000) });
  bcpEmail(rt, { amount: "18.00", merchant: "COMERCIO 0042", op: "888011" });
  rt.run("processEmails()");
  assert.match(shortcutRows(rt).find((e) => e.description === "Kiosko Mar").applepay, /^joined\|/);
  // Names that differ by one letter (testers re-check): the e-mail of "KIOSKO B SAC" joins Kiosko B, even when Kiosko A is closer.
  pay(rt, k, { amount: "S/ 21.00", merchant: "Kiosko B", card: "BCP Debit 1234", time: iso(40 * 60000) });
  pay(rt, k, { amount: "S/ 21.00", merchant: "Kiosko A", card: "BCP Debit 1234", time: iso(60000) });
  bcpEmail(rt, { amount: "21.00", merchant: "KIOSKO B SAC", op: "888012" });
  rt.run("processEmails()");
  assert.match(shortcutRows(rt).find((e) => e.description === "Kiosko B").applepay, /^joined\|/);
  assert.equal(shortcutRows(rt).find((e) => e.description === "Kiosko A").applepay, "wait");
});

test("Apple Pay second: a tie between look-alike bank e-mails goes to the matching shop", () => {
  const { rt } = freshApp({ small: true });
  const pmId = addBcpCard(rt);
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const mail = (id, merchant, msAgo) => rt.run(`appendRowObject('Entries', ${JSON.stringify({ id, type: "expense", date: today(), amount: 22, currency: "PEN", category_id: cat.id, description: merchant, payment_method_id: pmId, paid_by: "me", status: "pending", source: "email", external_id: "op-" + id, merchant: merchant.toLowerCase(), created_at: sheetTime(rt, msAgo) })})`);
  mail("mail-sol", "PANADERIA SOL", 30 * 60000);
  mail("mail-luna", "CAFE LUNA", 60000);   // closer in time
  const res = pay(rt, key(rt), { amount: "S/ 22.00", merchant: "Panaderia Sol Miraflores", card: "BCP Debit 1234" });
  assert.equal(res.data.joined, true);
  assert.match(rt.rows("Entries").find((e) => e.id === "mail-sol").applepay, /^joined\|applepay-/);
  assert.equal(String(rt.rows("Entries").find((e) => e.id === "mail-luna").applepay || ""), "");
});

test("a repeat within 3 minutes saves nothing and sends no message (an empty one showed a blank 'Notification'); a later one is a new payment", () => {
  const { rt } = freshApp({ small: true });
  const k = key(rt);
  const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
  pay(rt, k, { amount: "S/ 7.20", merchant: "Cafe Luna", card: "Visa 1234", time: iso(2 * 60000) });
  // Same card, amount and shop, sent again with a later time (another minute: another id).
  const again = pay(rt, k, { amount: "S/ 7.20", merchant: "Cafe Luna", card: "Visa 1234", time: iso(0) });
  assert.equal(again.data.repeat, true);
  assert.equal("message" in again.data, false);
  assert.equal("message" in again, false);
  // The exact same send: still a repeat, still silent.
  const exact = pay(rt, k, { amount: "S/ 7.20", merchant: "Cafe Luna", card: "Visa 1234", time: iso(2 * 60000) });
  assert.equal(exact.data.repeat, true);
  assert.equal("message" in exact, false);
  assert.equal(shortcutRows(rt).length, 1);
  // Another card, another shop or another amount is not a repeat.
  pay(rt, k, { amount: "S/ 7.20", merchant: "Cafe Luna", card: "Mastercard 5678", time: iso(0) });
  pay(rt, k, { amount: "S/ 7.20", merchant: "Panaderia Sol", card: "Visa 1234", time: iso(0) });
  pay(rt, k, { amount: "S/ 7.30", merchant: "Cafe Luna", card: "Visa 1234", time: iso(0) });
  assert.equal(shortcutRows(rt).length, 4);
  // More than 3 minutes later: a new payment (two coffees).
  const later = pay(rt, k, { amount: "S/ 7.20", merchant: "Cafe Luna", card: "Visa 1234", time: new Date(Date.now() + 2 * 60000).toISOString() });
  assert.equal(later.data.saved, true);
  assert.equal(shortcutRows(rt).length, 5);
});

test("the card's name reaches the Needs review card", () => {
  const { rt } = freshApp({ small: true });
  pay(rt, key(rt), { amount: "S/ 3.00", merchant: "Cafe Luna", card: "Visa 1234" });
  const [e] = rt.api("listPendingEntries").filter((x) => x.source === "shortcut");
  assert.equal(e.wallet_card, "Visa 1234");
  const src = fs.readFileSync(path.join(__dirname, "../../docs/strings.js"), "utf8");
  assert.match(src, /"review\.applePayCard": \{ en: "Apple Pay · \{card\}", es: "Apple Pay · \{card\}" \}/);
});

// Re-check by the security tester (2026-11-29): what the first fixes still let through.
test("more odd amounts wait as 'check': other dashes, a minus after the number, brackets, junk after the digits, a second number", () => {
  const { rt } = freshApp({ small: true });
  const k = key(rt);
  const odd = ["S/ ‒5", "S/ ﹣5", "S/ －5", "S/ 5-", "(S/ 5)", "S/ 1×10^3", "S/ 1٬234.50", "S/ 5e", "S/ 12.345"];
  odd.forEach((amount, i) => { pay(rt, k, { amount, merchant: "Odd shop " + i, card: "Visa 1234" }); });
  const rows = shortcutRows(rt);
  odd.forEach((amount, i) => {
    const e = rows.find((r) => r.description.startsWith("Odd shop " + i + " ("));
    assert.ok(e, `${amount}: saved with the check text`);
    assert.equal(e.applepay, "check", amount);
  });
  pay(rt, k, { amount: "¥1,500", merchant: "Tokyo shop", card: "Visa 1234" });
  const yen = shortcutRows(rt).find((r) => r.description === "Tokyo shop");
  assert.ok(yen && yen.applepay === "wait" && Number(yen.amount) === 1500, "a currency with no cents: 1,500 is a thousands mark, sure");
  pay(rt, k, { amount: "5 EUR", merchant: "Euro shop", card: "Visa 1234" });
  assert.equal(shortcutRows(rt).find((r) => r.description === "Euro shop").applepay, "wait", "a code after the number is not an exponent");
});

test("a shop's digits count: 'Cafe Luna 2' right after 'Cafe Luna' is a new payment, not a repeat", () => {
  const { rt } = freshApp({ small: true });
  const k = key(rt);
  pay(rt, k, { amount: "S/ 10.00", merchant: "Cafe Luna", card: "Visa 1234" });
  const r = pay(rt, k, { amount: "S/ 10.00", merchant: "Cafe Luna 2", card: "Visa 1234" });
  assert.equal(r.data.saved, true, JSON.stringify(r));
  assert.equal(shortcutRows(rt).length, 2);
  const again = pay(rt, k, { amount: "S/ 10.00", merchant: "cafe  luna 2", card: "Visa 1234" });
  assert.equal(again.data.repeat, true, "case and spaces still ignored");
});

test("a new link starts a fresh hour", () => {
  const { rt } = freshApp({ small: true });
  const k = key(rt);
  rt.svc.props.set("APPLE_PAY_RECENT", JSON.stringify(Array.from({ length: 100 }, () => Date.now() - 1000)));
  assert.equal(pay(rt, k, { amount: "S/ 3.00", merchant: "Blocked", card: "Visa 1234" }).data.limited, true);
  const k2 = rt.api("makeApplePayKey", { replace: true }).key;
  assert.equal(pay(rt, k2, { amount: "S/ 3.00", merchant: "Fresh", card: "Visa 1234" }).data.saved, true);
  assert.equal(pay(rt, k, { amount: "S/ 4.00", merchant: "Old link", card: "Visa 1234" }).ok, false, "the old link is dead");
});
