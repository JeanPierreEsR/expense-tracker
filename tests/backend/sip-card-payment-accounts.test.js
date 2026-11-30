// Sip "El pago de tu Tarjeta de Crédito Sip se realizó con éxito" (owner, 2026-11-30): the e-mail names the paying account
// ("Número de cuenta AhorraMás 00******1234") but not the card's digits. To = the person's only Sip credit card (even with other Sip
// accounts), From = the account with the digits the e-mail names. Same with the code rule and with the pack twin.
// Made-up names, amounts, numbers and digits only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { freshApp } = require("./helpers");

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8"));
const TWIN = PACK.rules.find((r) => r.id === "sip-pago-tarjeta");
const SIP = "no-reply@servicioalcliente.sip.pe";
const SUBJECT = "El pago de tu Tarjeta de Crédito Sip se realizó con éxito";
const body = (amount, digits) => ["Hola, ANA", "", "Te enviamos la constancia de pago de tu", "Tarjeta de Crédito Sip, realizado desde tu",
  "Cuenta AhorraMás Soles", "", "Número de operación: 0000000111", "", "Fecha de operación: 05:00 PM 01/02/2026", "",
  "Documento: 1******1", "", "Titular: ANA PRUEBA", "", "Número de cuenta AhorraMás 00******" + digits, "", "Monto abonado: S/" + amount, "",
  "Si no reconoces la operación, comunícate de inmediato."].join("\n");
const id = (x) => x.id || (x.paymentMethod && x.paymentMethod.id) || (x.item && x.item.id);

function setup(withPack) {
  const { rt } = freshApp({ small: true });
  const sip = rt.rows("Banks").find((b) => b.name === "SIP").id;
  const card = id(rt.api("addPaymentMethod", { nickname: "Tarjeta prueba", type: "credit", bank_id: sip, last_4: "4444" }));
  const savings = id(rt.api("addPaymentMethod", { nickname: "Ahorro prueba", type: "debit", bank_id: sip, last_4: "1234", currencies: ["PEN"] }));
  id(rt.api("addPaymentMethod", { nickname: "CTS prueba", type: "debit", bank_id: sip, last_4: "5555", currencies: ["PEN"] }));
  if (withPack) {
    const res = rt.api("setRulePack", { text: JSON.stringify({ version: 99, rules: [TWIN] }) });
    assert.equal(res.count, 1);
  }
  return { rt, card, savings };
}
function read(rt, amount, digits) {
  rt.svc.gmail.addEmail({ from: SIP, subject: SUBJECT, body: body(amount, digits), daysAgo: 0 });
  rt.svc.props.delete("EMAIL_SCAN_LAST_AT");
  rt.run("processEmails()");
  const e = rt.rows("Entries").filter((x) => x.source === "email" && Number(x.amount) === Number(amount)).pop();
  assert.ok(e, "an entry was made");
  return e;
}

for (const withPack of [false, true]) {
  const how = withPack ? "rule file" : "code rule";
  test(`${how}: To = the only Sip credit card, From = the account the e-mail names`, () => {
    const { rt, card, savings } = setup(withPack);
    const e = read(rt, "321.45", "1234");
    assert.equal(e.type, "transfer");
    assert.equal(e.status, "pending");
    assert.equal(e.to_payment_method_id, card);
    assert.equal(e.payment_method_id, savings);
  });

  test(`${how}: digits that no account has leave From blank, To still the card`, () => {
    const { rt, card } = setup(withPack);
    const e = read(rt, "123.45", "9999");
    assert.equal(e.to_payment_method_id, card);
    assert.ok(!e.payment_method_id);
  });
}

test("two Sip credit cards: the app does not guess the card", () => {
  const { rt } = setup(false);
  const sip = rt.rows("Banks").find((b) => b.name === "SIP").id;
  rt.api("addPaymentMethod", { nickname: "Otra tarjeta prueba", type: "credit", bank_id: sip, last_4: "6666" });
  const e = read(rt, "55.55", "1234");
  assert.ok(!e.to_payment_method_id);
});

test("the rule file's twin reads the same fields as the code rule", () => {
  const { rt } = setup(true);
  const b = body("10.00", "1234");
  const out = JSON.parse(JSON.stringify(rt.run(`(function () {
    var subject = ${JSON.stringify(SUBJECT)}, body = ${JSON.stringify(b)};
    var code = EMAIL_RULES.filter(function (r) { return r.label === ${JSON.stringify(TWIN.replaces)}; })[0];
    var twin = rulePackRules_()[0];
    return { code: code.extract(subject, body), twin: twin.extract(subject, body) };
  })()`)));
  assert.equal(out.code.fromLast4, "1234");
  assert.equal(out.twin.fromLast4, "1234");
  assert.equal(out.twin.amount, out.code.amount);
});
