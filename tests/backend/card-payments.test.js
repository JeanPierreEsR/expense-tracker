// A purchase at a card company is the payment of that card, from any bank (CardPayments.gs, rule pack `cardPayments`, 2026-12-13).
// E-mails are made up; the shapes are the real ones.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { freshApp } = require("./helpers");

const DINERS = "dinersenlinea@dinersclub.com.pe";
const INTERBANK = "servicioalcliente@netinterbank.com.pe";
const BCP = "notificaciones@notificacionesbcp.com.pe";
const js = JSON.stringify;
const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const PACK_TEXT = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8");
const pmByNick = (rt, nick) => rt.rows("Payment Methods").find((p) => p.nickname === nick);
const scan = (rt) => { rt.svc.props.delete("EMAIL_SCAN_LAST_AT"); return rt.api("checkEmailsNow"); };
const entryWith = (rt, op) => rt.rows("Entries").find((e) => e.source === "email" && e.external_id === op);
const NOW = Date.now() - 3600000;

function setup(packText = PACK_TEXT) {
  const { rt } = freshApp({ small: true });
  if (packText) rt.api("setRulePack", { text: packText });
  return rt;
}
const dinersMail = (rt, { amount, op, at }) => rt.svc.gmail.addEmail({ from: DINERS, sentAt: at,
  subject: "Notificación Diners en Línea – COMPROBANTE DE PAGO PROCESADO",
  body: ["CONSTANCIA DE OPERACIÓN", "Datos de la operación", "N° Operación: " + op, "Usuario de tarjeta: ANA PRUEBA",
    "Monto: " + amount, "Tarjeta: **** ****** 3458", "Usted podrá visualizar el pago realizado"].join("\n") });
const bcpMail = (rt, { amount, shop, op, last4 = "8671", at }) => rt.svc.gmail.addEmail({ from: BCP, sentAt: at,
  subject: "Realizaste un consumo con tu Tarjeta de Débito BCP - Servicio de Notificaciones BCP",
  body: ["Hola Ana,", "Total del consumo                " + amount, "Empresa                 " + shop,
    "Número de Tarjeta de Débito          ************" + last4, "Número de operación          " + op].join("\n") });
const interbankMail = (rt, { amount, last4 = "2573", at }) => rt.svc.gmail.addEmail({ from: INTERBANK, sentAt: at,
  subject: "Ana, realizaste un consumo con tu Tarjeta Interbank Visa Débito Clásica",
  body: ["Ana, realizaste un consumo con tu Tarjeta Interbank Visa Débito Clásica", "Conoce el detalle:", "Tarjeta: ****" + last4,
    "Comercio: Diners Club", "Monto: " + amount, "Fecha: 26/11/2026", "Hora: 12:25 PM"].join("\n") });

test("the live pack lists Diners as a card payment, and Interbank's purchase twin carries the marker and reads first", () => {
  const pack = JSON.parse(PACK_TEXT);
  assert.deepEqual(pack.cardPayments, [{ id: "diners", bank: "Diners", merchantHas: ["diners club"] }]);
  const ib = pack.rules.find((r) => r.id === "interbank-consumo");
  assert.equal(ib.cardPayments, true);
  assert.equal(ib.first, true);
});

test("a BCP purchase at Diners Club is the Diners payment: no expense, and it fills From on the Diners payment", () => {
  const rt = setup();
  dinersMail(rt, { amount: "S/ 640.25", op: "DP-1", at: NOW });
  scan(rt);
  const n = rt.rows("Entries").length;
  bcpMail(rt, { amount: "S/ 640.25", shop: "DINERS CLUB PERU", op: "BC-1", at: NOW + 60000 });
  scan(rt);
  assert.equal(rt.rows("Entries").length, n, "no purchase at Diners Club");
  const e = entryWith(rt, "DP-1");
  assert.equal(e.type, "transfer");
  assert.equal(e.to_payment_method_id, pmByNick(rt, "Shop card").id);
  assert.equal(e.payment_method_id, pmByNick(rt, "Main debit").id, "the BCP debit card ending 8671");
});

test("BCP first: the Diners payment takes the account when it arrives", () => {
  const rt = setup();
  bcpMail(rt, { amount: "$ 85.50", shop: "DINERS CLUB", op: "BC-2", last4: "7026", at: NOW });
  scan(rt);
  dinersMail(rt, { amount: "$ 85.5", op: "DP-2", at: NOW + 30000 });
  scan(rt);
  assert.equal(entryWith(rt, "DP-2").payment_method_id, pmByNick(rt, "Savings").id);
  assert.equal(rt.run(`dinersPaidFromLoad_().length`), 0, "nothing left waiting");
});

test("no Diners account: a purchase at Diners Club stays an ordinary purchase", () => {
  const rt = setup();
  const diners = rt.rows("Banks").find((b) => b.name === "Diners");
  rt.run(`deleteRowsWhere_('Payment Methods', function (r) { return r.bank_id === ${js(diners.id)}; })`);
  bcpMail(rt, { amount: "S/ 50.00", shop: "DINERS CLUB", op: "BC-3", at: NOW });
  scan(rt);
  const e = entryWith(rt, "BC-3");
  assert.ok(e, "made as a purchase");
  assert.equal(e.type, "expense");
});

test("other shops are untouched, and without the pack list nothing changes", () => {
  const rt = setup();
  bcpMail(rt, { amount: "S/ 12.00", shop: "TIENDA PRUEBA", op: "BC-4", at: NOW });
  scan(rt);
  assert.equal(entryWith(rt, "BC-4").type, "expense");
  const rt2 = setup(null);
  bcpMail(rt2, { amount: "S/ 50.00", shop: "DINERS CLUB", op: "BC-5", at: NOW });
  scan(rt2);
  assert.equal(entryWith(rt2, "BC-5").type, "expense", "no list loaded: the old behaviour");
});

test("Interbank's purchase twin put first: the Diners Club purchase still makes no expense and still fills From", () => {
  const pack = JSON.parse(PACK_TEXT);
  pack.rules.find((r) => r.id === "interbank-consumo").first = true;
  const rt = setup(JSON.stringify(pack));
  const order = plain(rt.run("emailRules_().map(function (r) { return r.packId || r.label; })"));
  assert.ok(order.indexOf("interbank-consumo") < order.indexOf('Consumo en "Diners Club" — IGNORED, duplicate of the Diners payment email'));
  dinersMail(rt, { amount: "$ 85.5", op: "DP-6", at: NOW });
  scan(rt);
  const n = rt.rows("Entries").length;
  interbankMail(rt, { amount: "$ 85.50", at: NOW + 60000 });
  scan(rt);
  assert.equal(rt.rows("Entries").length, n, "no purchase at Diners Club");
  assert.equal(entryWith(rt, "DP-6").payment_method_id, pmByNick(rt, "Daily debit").id);
});

test("a first rule that relies on the list never goes in front when the pack has no list", () => {
  const pack = JSON.parse(PACK_TEXT);
  pack.rules.find((r) => r.id === "interbank-consumo").first = true;
  delete pack.cardPayments;
  const rt = setup(JSON.stringify(pack));
  const order = plain(rt.run("emailRules_().map(function (r) { return r.packId || r.label; })"));
  assert.ok(order.indexOf("interbank-consumo") > order.indexOf("Consumo"), "stays behind its code rule");
});

test("an older backend that does not know the marker skips only that rule", () => {
  const { rt } = freshApp({ small: true });
  // An older backend = the same check without 'cardPayments' among the known rule fields.
  const res = plain(rt.run(`(function () { var keep = RULE_PACK_RULE_KEYS_; RULE_PACK_RULE_KEYS_ = keep.filter(function (k) { return k !== 'cardPayments'; });
    try { return rulePackValidate_(${js(PACK_TEXT)}); } finally { RULE_PACK_RULE_KEYS_ = keep; } })()`));
  assert.equal(res.ok, true);
  assert.deepEqual(res.skipped, ["interbank-consumo"]);
});

test("the read-only count finds which banks e-mail a purchase at Diners Club", () => {
  const rt = setup();
  bcpMail(rt, { amount: "S/ 10.00", shop: "DINERS CLUB", op: "BC-7", at: NOW });
  interbankMail(rt, { amount: "S/ 20.00", at: NOW });
  dinersMail(rt, { amount: "S/ 30.00", op: "DP-7", at: NOW });
  const res = plain(rt.run(`cardPaymentCount_({ days: 30 })`));
  assert.equal(res.fromPack, true);
  const rows = res.cards[0].rows;
  const bcp = rows.find((r) => r.bank === "BCP"), ib = rows.find((r) => r.bank === "Interbank");
  assert.equal(bcp.purchases, 1);
  assert.equal(ib.purchases, 1, "Interbank's purchase twin reads first since pack v18; the list then makes it a card payment");
  assert.ok(!rows.some((r) => r.bank === "Diners"), "the card company's own e-mails are not counted");
  assert.ok(!JSON.stringify(res).includes("10.00"), "no amounts in the answer");
});

test("the twin check counts e-mails another code rule ignores, and whether the card-payment list catches them", () => {
  const rt = setup();
  interbankMail(rt, { amount: "S/ 20.00", at: NOW });
  const res = plain(rt.run(`rulePackTwinCheck_({ days: 30 })`));
  const row = res.twins.find((t) => t.id === "interbank-consumo");
  assert.equal(row.codeIgnores, 1);
  assert.equal(row.cardPayments, 1, "the list turns it back into a card payment: safe in front");
});
