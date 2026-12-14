// A bank that e-mails the same charge twice (rule pack `repeats`, MailRepeats.gs, 2026-12-14): Interbank sent one "pago recurrente" notice
// twice, two minutes apart, and the app made two entries. Made-up text in the bank's layout; no real amount, name or number.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { freshApp } = require("./helpers");

const SENDER = "servicioalcliente@netinterbank.com.pe";
const DIDI = "didi@pe.didiglobal.com";
const SUBJECT = "Ana, se ha realizado un pago recurrente a tu Tarjeta Interbank Visa Prueba";
const PACK_TEXT = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8");
const body = (shop, amt, card) => [
  "Ana, se ha realizado un pago recurrente a tu Tarjeta Interbank Visa Prueba", "", "Conoce el detalle:",
  "Tarjeta: ****" + card, "Comercio: " + shop, "Monto: " + amt, "Fecha: 01/02/2026", "Hora: 09:15 AM"
].join("\n");
const didiBody = (amt) => ["Thanks for riding with Express", "Fare breakdown", "Sat, 31 Oct, 2026",
  "3:40am Calle Prueba", "3:55am Calle Ejemplo", "Total S/ " + amt, "Credit / Debit Card"].join("\n");
const run = (rt) => JSON.parse(JSON.stringify(rt.run("processEmails()")));
const min = (n) => n / 1440;   // daysAgo in minutes

function setup(packText = PACK_TEXT) {
  const { rt } = freshApp({ entries: 300 });
  rt.api("setRulePack", { text: packText });
  const bank = rt.rows("Banks").find((b) => b.name === "Interbank");
  const card = rt.rows("Payment Methods").find((pm) => pm.bank_id === bank.id && pm.type === "credit");
  const mail = (shop, amt, ago, last4 = card.last_4) => rt.svc.gmail.addEmail({ from: SENDER, subject: SUBJECT, body: body(shop, amt, last4), daysAgo: min(ago) });
  return { rt, card, mail };
}
const emailEntries = (rt, amount) => rt.rows("Entries").filter((e) => e.source === "email" && Number(e.amount) === amount);

test("the live pack says Interbank's pago recurrente may come twice within 10 minutes", () => {
  assert.deepEqual(JSON.parse(PACK_TEXT).repeats, [{ rule: "interbank-pago-recurrente", minutes: 10 }]);
});

test("the owner's case: bank notice, DiDi's receipt, the same bank notice again two minutes later = ONE entry", () => {
  const { rt, card, mail } = setup();
  mail("PAG*DIDI DRIVE", "S/. 13.70", 5);
  rt.svc.gmail.addEmail({ from: DIDI, subject: "Your DiDi trip", body: didiBody("13.70"), daysAgo: min(3) });
  mail("PAG*DIDI DRIVE", "S/. 13.70", 3);
  run(rt);
  const rows = emailEntries(rt, 13.7);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].description, "DiDi Express");
  assert.equal(rows[0].payment_method_id, card.id);
});

test("the repeat arrives in a later scan: still one entry (the first copy is remembered between scans)", () => {
  const { rt, mail } = setup();
  mail("Tienda Prueba", "S/. 25.40", 4);
  assert.equal(run(rt).created, 1);
  mail("Tienda Prueba", "S/. 25.40", 1);
  const res = run(rt);
  assert.equal(res.created, 0);
  assert.equal(emailEntries(rt, 25.4).length, 1);
});

test("a back-check that reads everything again makes no second entry", () => {
  const { rt, mail } = setup();
  mail("Tienda Prueba", "S/. 31.10", 6);
  mail("Tienda Prueba", "S/. 31.10", 2);
  run(rt);
  assert.equal(emailEntries(rt, 31.1).length, 1);
  rt.run("deleteRowsWhere_('Processed Emails', function () { return true; })");
  run(rt);
  assert.equal(emailEntries(rt, 31.1).length, 1);
});

test("NOT a repeat: more than 10 minutes apart, another amount, another card, another shop", () => {
  const { rt, mail } = setup();
  mail("Tienda Prueba", "S/. 40.20", 30);
  mail("Tienda Prueba", "S/. 40.20", 5);    // 25 minutes later: a second real purchase
  mail("Tienda Prueba", "S/. 40.30", 4);    // another amount
  mail("Tienda Prueba", "S/. 40.20", 3, "0000");   // another card
  mail("Otra Tienda", "S/. 40.20", 2);      // another shop
  run(rt);
  assert.equal(emailEntries(rt, 40.2).length, 4);
  assert.equal(emailEntries(rt, 40.3).length, 1);
});

test("a pack without `repeats` keeps both copies, as before", () => {
  const pack = JSON.parse(PACK_TEXT);
  delete pack.repeats;
  const { rt, mail } = setup(JSON.stringify(pack));
  mail("Tienda Prueba", "S/. 18.80", 4);
  mail("Tienda Prueba", "S/. 18.80", 2);
  run(rt);
  assert.equal(emailEntries(rt, 18.8).length, 2);
});

test("an older backend ignores the list and still reads the rule; the owner's strict check catches mistakes", () => {
  const { rt } = setup();
  const check = (pack, strict) => JSON.parse(JSON.stringify(rt.run(`rulePackValidate_(${JSON.stringify(JSON.stringify(pack))}, { strict: ${strict} })`)));
  // An older backend = the check without the list: it does not look at unknown top-level fields when not strict.
  const old = JSON.parse(JSON.stringify(rt.run(`(function () { var keep = rulePackCheckRepeats_; rulePackCheckRepeats_ = function () { return []; };
    try { return rulePackValidate_(${JSON.stringify(PACK_TEXT)}); } finally { rulePackCheckRepeats_ = keep; } })()`)));
  assert.equal(old.ok, true);
  assert.ok(old.pack.rules.some((r) => r.id === "interbank-pago-recurrente"));
  const pack = JSON.parse(PACK_TEXT);
  assert.equal(check(pack, true).ok, true);
  for (const bad of [[{ rule: "no-such-rule", minutes: 10 }], [{ rule: "interbank-pago-recurrente", minutes: 0 }],
    [{ rule: "interbank-pago-recurrente", minutes: 90 }], [{ rule: "interbank-pago-recurrente", minutes: 10, extra: 1 }],
    [{ rule: "interbank-pago-recurrente", minutes: 10 }, { rule: "interbank-pago-recurrente", minutes: 5 }]]) {
    assert.equal(check({ ...pack, repeats: bad }, true).ok, false, JSON.stringify(bad));
  }
});
