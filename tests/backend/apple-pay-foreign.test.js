// Apple Pay in another currency (owner, 2026-12-04): Apple Pay says what was paid at the shop (colones), the bank e-mail what the card
// charged (dollars). When they fit the month's rate they become ONE entry with both amounts, in either order; unclear = no join, the
// Apple Pay entry waits for its charge. All values are made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today, BCP_SENDER } = require("./helpers");

const pay = (rt, body) => {
  rt.ctx.__k = rt.api("getApplePaySetup").key || rt.api("makeApplePayKey").key;
  rt.ctx.__body = JSON.stringify(body);
  return JSON.parse(rt.run("doPost({ parameter: { k: __k }, postData: { contents: __body } }).getContent()"));
};
// A BCP card ending 1234 that is charged in soles or dollars, and rates for this month: 1 USD = 3.75, 1 CRC = 0.0074 (CRC 12,500 ≈ USD 24.67).
const setUp = () => {
  const { rt } = freshApp({ small: true });
  rt.run(`(function () { var b = getAllRows('Banks').find(function (x) { return x.name === 'BCP'; });
    appendRowObject('Payment Methods', { id: 'pm-fx', nickname: 'Test BCP card', type: 'debit', bank_id: b.id, last_4: '1234', currencies: 'PEN,USD' }); })()`);
  const month = today().slice(0, 7);   // the backend's month (Lima), not the UTC one: on a month's last evening UTC is already in the next
  rt.run(`setExchangeRate('USD', '${month}', 3.75)`);
  rt.run(`setExchangeRate('CRC', '${month}', 0.0074)`);
  rt.__before = new Set(rt.rows("Entries").map((e) => e.id));
  return rt;
};
const usdEmail = (rt, amount, merchant, op) => rt.svc.gmail.addEmail({
  from: BCP_SENDER, subject: "Realizaste un consumo con tu tarjeta de débito BCP",
  body: ["Total del consumo: US$ " + amount, "Empresa: " + merchant, "Número de Tarjeta de Débito: ****1234", "Número de operación: " + op].join("\n")
});
// Only the rows this test made (the small test data has e-mail entries of its own).
const live = (rt) => rt.rows("Entries").filter((e) => !rt.__before.has(e.id) && (e.source === "shortcut" || e.source === "email"));

test("Apple Pay in colones first, the dollar e-mail second: one entry with both amounts", () => {
  const rt = setUp();
  const res = pay(rt, { amount: "CRC 12,500.00", merchant: "Soda La Esquina", card: "BCP Visa 1234" });
  assert.equal(res.ok, true, JSON.stringify(res));
  let [e] = live(rt);
  assert.equal(e.currency, "CRC");
  assert.equal(e.charge_pending, "1", "it waits for what the card charged");
  usdEmail(rt, "24.50", "SODA LA ESQUINA", "880001");
  const scan = JSON.parse(JSON.stringify(rt.run("processEmails()")));
  assert.equal(scan.created, 0, JSON.stringify(scan));
  const all = live(rt);
  assert.equal(all.length, 1);
  e = all[0];
  assert.equal(e.currency, "USD");
  assert.equal(Number(e.amount), 24.5);
  assert.equal(e.paid_currency, "CRC");
  assert.equal(Number(e.paid_amount), 12500);
  assert.equal(e.charge_pending, "");
  assert.equal(e.description, "Soda La Esquina");
  assert.match(e.applepay, /^joined\|/);
  rt.run("processEmails()");
  assert.equal(live(rt).length, 1, "a second scan does not bring the e-mail back");
});

test("the dollar e-mail first, Apple Pay in colones second: the e-mail's entry takes what was paid and the shop's name", () => {
  const rt = setUp();
  usdEmail(rt, "24.80", "SODA LA ESQUINA", "880002");
  rt.run("processEmails()");
  const res = pay(rt, { amount: "₡12.500,00", merchant: "Soda La Esquina", card: "BCP Visa 1234" });
  assert.equal(res.data.joined, true, JSON.stringify(res));
  const all = live(rt);
  assert.equal(all.length, 1);
  const e = all[0];
  assert.equal(e.source, "email");
  assert.equal(e.currency, "USD");
  assert.equal(Number(e.amount), 24.8);
  assert.equal(e.paid_currency, "CRC");
  assert.equal(Number(e.paid_amount), 12500);
  assert.equal(e.description, "Soda La Esquina");
  assert.equal(e.wallet_card, "BCP Visa 1234");
  // The automation run again a minute later is a repeat, not a second purchase.
  const again = pay(rt, { amount: "₡12.500,00", merchant: "Soda La Esquina", card: "BCP Visa 1234", time: new Date(Date.now() + 61000).toISOString() });
  assert.equal(again.data.repeat, true, JSON.stringify(again));
  assert.equal(live(rt).length, 1);
});

test("a charge far from the rate, or no rate on file, never joins by itself", () => {
  const rt = setUp();
  pay(rt, { amount: "CRC 12,500.00", merchant: "Soda La Esquina", card: "BCP Visa 1234" });
  usdEmail(rt, "40.00", "SODA LA ESQUINA", "880003");
  rt.run("processEmails()");
  assert.equal(live(rt).length, 2);
  const ap = live(rt).find((e) => e.source === "shortcut");
  assert.equal(ap.charge_pending, "1");
  assert.equal(ap.applepay, "wait");
  // The e-mail's card in Needs review asks "Is this the charge of …?".
  const mail = rt.api("listPendingEntries").find((e) => e.external_id === "880003");
  assert.equal(mail.charge_match && mail.charge_match.entryId, ap.id);
  // "Yes, same purchase": one entry, both amounts, and the e-mail is never read in again.
  rt.api("fillChargeFromReview", { pendingId: mail.id, entryId: ap.id });
  const after = live(rt);
  assert.equal(after.length, 1);
  assert.equal(after[0].currency, "USD");
  assert.equal(after[0].paid_currency, "CRC");
  assert.equal(after[0].applepay, "joined|880003");
  rt.run("processEmails()");
  assert.equal(live(rt).length, 1);

  const rt2 = setUp();
  pay(rt2, { amount: "GTQ 190.00", merchant: "Tienda", card: "BCP Visa 1234" });   // no GTQ rate
  usdEmail(rt2, "24.60", "TIENDA", "880004");
  rt2.run("processEmails()");
  assert.equal(live(rt2).length, 2);
});

test("two purchases that both fit: no guess", () => {
  const rt = setUp();
  pay(rt, { amount: "CRC 12,500.00", merchant: "Shop One", card: "BCP Visa 1234" });
  pay(rt, { amount: "CRC 12,600.00", merchant: "Shop Two", card: "BCP Visa 1234" });
  usdEmail(rt, "24.70", "SHOP", "880005");
  rt.run("processEmails()");
  assert.equal(live(rt).length, 3);
});

test("a payment in a currency the card uses is untouched (no charge to wait for)", () => {
  const rt = setUp();
  pay(rt, { amount: "US$ 10.00", merchant: "Shop", card: "BCP Visa 1234" });
  const [e] = live(rt);
  assert.equal(e.currency, "USD");
  assert.ok(!e.charge_pending);
});

test("the heal joins pairs already waiting from before the update", () => {
  const rt = setUp();
  usdEmail(rt, "24.50", "SODA LA ESQUINA", "880006");
  rt.run("processEmails()");
  rt.run("ensureApplePayColumns_()");
  const mailId = live(rt).find((e) => e.source === "email").id;
  // Colones entries as the old code left them: not waiting for a charge.
  const day = new Date().toISOString().slice(0, 10), at = rt.rows("Entries").find((e) => e.id === mailId).created_at;
  const old = (id, amount, shop) => rt.run(`appendRowObject('Entries', { id: '${id}', type: 'expense', date: '${day}', amount: ${amount}, currency: 'CRC',
    description: '${shop}', payment_method_id: 'pm-fx', paid_by: 'me', status: 'pending', source: 'shortcut', external_id: 'applepay-${id}',
    created_at: '${at}', merchant: '', applepay: 'wait', wallet_card: 'BCP Visa 1234' })`);
  old("old1", 12500, "Soda La Esquina");
  old("old2", 5000, "Lonely Shop");
  rt.run("healApplePayForeignPairs_()");
  const all = live(rt);
  assert.equal(all.length, 2, JSON.stringify(all.map((e) => [e.source, e.currency, e.amount])));
  const mail = all.find((e) => e.id === mailId);
  assert.equal(mail.paid_currency, "CRC");
  assert.equal(Number(mail.paid_amount), 12500);
  assert.equal(mail.description, "Soda La Esquina");
  assert.equal(mail.applepay, "joined|applepay-old1");
  assert.equal(all.find((e) => e.id === "old2").charge_pending, "1");
  rt.run("processEmails()");
  assert.equal(live(rt).length, 2, "the e-mail is not read again");
});
