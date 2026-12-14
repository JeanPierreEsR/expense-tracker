// Pack v10 (2026-11-25, owner's go after the shadow week): the Diners and SIP twins go in FRONT of their code rules (`first`). The code rules
// stay behind them as the fallback. Pack v17 (2026-12-13, owner's go after the Diners/SIP watch passed): five Interbank twins go first too;
// Interbank's purchase twin stays behind (the pack cannot yet leave the "Diners Club" purchase to its code skip rule). BCP stays behind.
// Made-up samples only (tests/rule-samples/).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { freshApp } = require("./helpers");

const js = (v) => JSON.stringify(v);
const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const PACK_TEXT = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8");
const PACK = JSON.parse(PACK_TEXT);
const sample = (bank) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "rule-samples", bank + ".json"), "utf8"));
const FIRST = ["diners-consumo", "diners-pago-tarjeta", "sip-consumo", "sip-pago-tarjeta", "sip-agora-pago-tarjeta-ignorado", "sip-transferencia-otro-banco",
  "interbank-pago-servicios", "interbank-pago-tarjeta", "interbank-transferencia", "interbank-pago-deuda", "interbank-pago-plin",
  "interbank-consumo"];

test("the live pack passes the owner's strict check", () => {
  const { rt } = freshApp({ small: true });
  const res = plain(rt.run(`rulePackValidate_(${js(PACK_TEXT)}, { strict: true })`));
  assert.equal(res.ok, true, (res.errors || []).join("; "));
});

test("exactly the Diners, SIP and six Interbank twins are first; BCP twins stay behind", () => {
  const first = PACK.rules.filter((r) => r.first === true).map((r) => r.id).sort();
  assert.deepEqual(first, FIRST.slice().sort());
  PACK.rules.filter((r) => r.replaces && r.bank === "BCP").forEach((r) => assert.notEqual(r.first, true, r.id));
  // Pack v18 (2026-12-14, owner's go): the purchase twin goes first too, safe because of the card-payment list (CardPayments.gs).
  assert.equal(PACK.rules.find((r) => r.id === "interbank-consumo").cardPayments, true);
});

test("each first twin still matches its made-up samples and reads them like its code rule", () => {
  const { rt } = freshApp({ small: true });
  const samples = Object.assign({}, sample("diners"), sample("sip"), sample("interbank"));
  FIRST.forEach((id) => {
    const rule = PACK.rules.find((r) => r.id === id);
    const code = `EMAIL_RULES.filter(function (r) { return r.sender === ${js(rule.sender)} && r.label === ${js(rule.replaces)}; })[0]`;
    (samples[id] || []).forEach((s) => {
      const want = s.matches !== false;
      assert.equal(rt.run(`rulePackCompile_(${js(rule)}).match(${js(s.subject)}, ${js(s.body)})`), want, id + " matches its sample as expected");
      if (!want) return;
      if (rule.skip) return;
      const a = plain(rt.run(`rulePackCompile_(${js(rule)}).extract(${js(s.subject)}, ${js(s.body)})`));
      const b = plain(rt.run(`(${code}).extract(${js(s.subject)}, ${js(s.body)})`));
      assert.deepEqual(plain(rt.run(`rulePackDiffFields_(${js(a)}, ${js(b)})`)), [], id + " reads like its code rule");
    });
  });
});

test("with the live pack loaded, each first twin sits in front of its code rule", () => {
  const { rt } = freshApp({ small: true });
  rt.api("setRulePack", { text: PACK_TEXT });
  const order = plain(rt.run("emailRules_().map(function (r) { return r.packId || r.label; })"));
  FIRST.forEach((id) => {
    const rule = PACK.rules.find((r) => r.id === id);
    const codeAt = order.indexOf(rule.replaces);
    assert.ok(order.indexOf(id) >= 0 && order.indexOf(id) < codeAt, id + " sits before its code rule");
  });
});

// With Interbank first: the first rule that matches each e-mail is the one the code would have used (or its twin).
test("with the live pack loaded, Interbank e-mails still reach the right rule", () => {
  const { rt } = freshApp({ small: true });
  rt.api("setRulePack", { text: PACK_TEXT });
  const IB = "servicioalcliente@netinterbank.com.pe";
  const winner = (sender, subject, body) => rt.run(`(function () { var s = ${js(sender)}, su = ${js(subject)}, b = ${js(body)};
    var r = emailRules_().filter(function (x) { return x.sender === s && x.match(su, b); })[0]; return r ? (r.packId || r.label) : null; })()`);
  // A bill paid with a credit card names both "Empresa" and "Tarjeta de crédito": still a bill payment, never a card payment.
  assert.equal(winner(IB, "Constancia de Pago", "Empresa: Luz Ejemplo\nTarjeta de crédito: ****0000\nMoneda y monto: S/ 10.00"), "interbank-pago-servicios");
  // The "Diners Club" purchase is now read by the purchase twin; the card-payment list then makes it the Diners payment, never an
  // expense (tests/backend/card-payments.test.js).
  assert.equal(winner(IB, "Realizaste un consumo con tu Tarjeta Interbank", "Comercio: Diners Club\nMonto: S/ 50.00\nTarjeta: ****0000"), "interbank-consumo");
  assert.ok(rt.run(`cardPaymentLineFor_(readEmailWithRules_(${js(IB)}, "Realizaste un consumo con tu Tarjeta Interbank", "Comercio: Diners Club\\nMonto: S/ 50.00\\nTarjeta: ****0000").fields, "Interbank")`));
  // Other Interbank e-mails the twins do not know still reach their code or pack rules.
  assert.equal(winner(IB, "Solicitud de retiro sin tarjeta", "Monto y moneda: S/ 100.00"), "Retiro sin tarjeta (solicitud)");
  assert.equal(winner(IB, "Constancia de aviso de viaje", "Destino: Ejemplo"), "interbank-aviso-de-viaje-ignorado");
  // A card-debt e-mail without "Monto pagado" is not taken by the twin: the code rule keeps it, as before.
  assert.equal(winner("notificaciones@interbank.pe", "Otro aviso", "Hola"), "Pago de deuda (transferencia interna)");
});
