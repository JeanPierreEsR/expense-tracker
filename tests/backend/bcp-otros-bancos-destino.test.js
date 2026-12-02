// BCP "Constancia de Transferencia a Otros Bancos" to the person's OWN account (owner, 2026-12-02): the e-mail names where the money
// went ("Enviado a <name>" / "**** 1234", "Banco destino Sip"). To = the account with those digits, else the person's one account at
// that bank in that currency; the "same place, same treatment" habit never replaces it. Same with the code rule and the pack twin.
// Made-up names, amounts, numbers and digits only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { freshApp, BCP_SENDER } = require("./helpers");

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8"));
const TWIN = PACK.rules.find((r) => r.id === "bcp-transferencia-otros-bancos");
const NAME = "Eva Carla Ramos T.";

const email = (rt, { op, digits = "2468", bank = "Sip", amount = "75.00" }) => rt.svc.gmail.addEmail({
  from: BCP_SENDER, daysAgo: 0,
  subject: "Constancia de Transferencia a Otros Bancos - Servicio de Notificaciones BCP",
  body: [
    "Hola *Eva Carla,*", "", "Realizaste una transferencia de *$ " + amount + "* desde tu *Clasica.*", "",
    "*Montos*", "", "Monto enviado *$ " + amount + "* ", "Comisión *$ 0.00* ", "*Total cobrado* *$ " + amount + "* ", "",
    "*Datos de la operación*", "", "Operación realizada *Transferencia a otros bancos* ",
    "Enviado a *" + NAME + "*", "**** " + digits + " ", "Banco destino *" + bank + "* ", "Moneda *Dólares* ", "Tipo de envío *Inmediato* ",
    "Desde *Clasica*", "**** 0005 ", "Canal *Banca Móvil BCP* ", "Número de operación *" + op + "* "
  ].join("\n")
});
const entryOf = (rt, op) => rt.rows("Entries").find((e) => e.source === "email" && e.external_id === op);
const id = (x) => x.id || (x.paymentMethod && x.paymentMethod.id) || (x.item && x.item.id);
let n = 0;

function setup(withPack, sipDigits) {
  const { rt } = freshApp({ small: true });
  rt.run(`ensureEntriesMerchantColumn_(); ensureEntriesToPaymentMethodColumn_();`);
  rt.run(`setSetting_('owner_names', 'Eva Carla Ramos Torres')`);
  const bankId = (name) => rt.rows("Banks").find((b) => b.name === name).id;
  const ibk = id(rt.api("savePaymentMethod", { nickname: "Ibk prueba", type: "debit", bank_id: bankId("Interbank"), last_4: "4044", currencies: ["PEN", "USD"] }));
  const sipUsd = id(rt.api("savePaymentMethod", { nickname: "Sip dolares prueba", type: "debit", bank_id: bankId("SIP"), last_4: sipDigits || "", currencies: ["USD"] }));
  id(rt.api("savePaymentMethod", { nickname: "Sip soles prueba", type: "debit", bank_id: bankId("SIP"), last_4: "7777", currencies: ["PEN"] }));
  // The habit: three earlier transfers to this same name all went to the Interbank account.
  for (let i = 0; i < 3; i++) {
    rt.run(`appendRowObject('Entries', ${JSON.stringify({ id: "hab" + ++n, type: "transfer", date: "2026-01-0" + (i + 1), amount: 50, currency: "USD",
      category_id: "", description: NAME, merchant: "", paid_by: "me", status: "confirmed", source: "email", to_payment_method_id: ibk })});`);
  }
  if (withPack) {
    const res = rt.api("setRulePack", { text: JSON.stringify({ version: 99, rules: [Object.assign({}, TWIN, { first: true })] }) });
    assert.equal(res.count, 1);
  }
  return { rt, ibk, sipUsd };
}

for (const withPack of [false, true]) {
  const how = withPack ? "rule file" : "code rule";
  test(`${how}: digits the person's Sip account has pick it, not the Interbank habit`, () => {
    const { rt, sipUsd } = setup(withPack, "2468");
    email(rt, { op: "D-1" + withPack });
    rt.run("processEmails()");
    const e = entryOf(rt, "D-1" + withPack);
    assert.equal(e.type, "transfer");
    assert.equal(e.currency, "USD");
    assert.equal(e.to_payment_method_id, sipUsd);
  });

  test(`${how}: no account with those digits: the one Sip account in dollars`, () => {
    const { rt, sipUsd } = setup(withPack, "");
    email(rt, { op: "D-2" + withPack });
    rt.run("processEmails()");
    assert.equal(entryOf(rt, "D-2" + withPack).to_payment_method_id, sipUsd);
  });

  test(`${how}: a bank the person has no account at: To stays blank, the habit does not fill it`, () => {
    const { rt } = setup(withPack, "2468");
    email(rt, { op: "D-3" + withPack, digits: "9999", bank: "Banco Prueba" });
    rt.run("processEmails()");
    const e = entryOf(rt, "D-3" + withPack);
    assert.equal(e.type, "transfer");
    assert.ok(!e.to_payment_method_id);
  });
}

test("the rule file's twin reads the destination like the code rule", () => {
  const { rt } = setup(true, "2468");
  email(rt, { op: "D-4" });
  const out = JSON.parse(JSON.stringify(rt.run(`(function () {
    var m = GmailApp.search('')[0].getMessages()[0];
    var subject = m.getSubject(), body = m.getPlainBody();
    var code = EMAIL_RULES.filter(function (r) { return r.label === ${JSON.stringify(TWIN.replaces)}; })[0];
    return { code: code.extract(subject, body), twin: rulePackRules_()[0].extract(subject, body) };
  })()`)));
  for (const k of ["type", "amount", "currency", "toLast4", "toBankName", "toOwnAlways", "last4"]) assert.deepEqual(out.twin[k], out.code[k], k);
  assert.equal(out.code.toLast4, "2468");
  assert.equal(out.code.toBankName, "Sip");
});
