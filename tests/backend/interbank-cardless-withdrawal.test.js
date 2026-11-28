// Interbank "Solicitud de retiro sin tarjeta" (owner, 2026-11-28): only the REQUEST for a cash code, never a confirmation that the
// cash came out. It waits in Needs review as a withdrawal to Cash, and its description says it is only the request.
// Made-up names, amounts, codes and digits only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const SENDER = "servicioalcliente@netinterbank.com.pe";
const SUBJECT = "Solicitud de retiro sin tarjeta";

// The 2026 layout: labels on their own lines.
const newBody = (amount, digits, who) => ["Hola, ANA", "Te enviamos tu clave de retiro", "Clave de retiro", "", "1234", "",
  "Tiempo de duración: 3 horas", "", "Modalidad de retiro", "", "Retiro sin tarjeta", "", "Cuenta a cargo", "", "Cuenta Simple Soles", "",
  "000 00000" + digits, "", "Retiro", "", who, "", "Número de celular", "", "9000***00", "", "Monto y moneda", "", amount].join("\n");
// The 2025 layout: "Label: value".
const oldBody = (amount, digits) => ["Hola ANA,", "A continuación te enviamos el detalle de tu operación", "Solicitud de retiro sin tarjeta",
  "01 Ene 2026 09:00 AM", "Ingresa tu clave de retiro en el cajero para poder retirar el monto solicitado", "Clave de retiro", "1234",
  "Tiempo de duración de la clave: 3 horas", "Modalidad de retiro: Retiro sin tarjeta", "Cuenta cargo: Cuenta Simple Soles",
  "000 00000" + digits, "Retiro: Para mi", "Número de celular: 5190*****00", "Moneda y monto a retirar: " + amount].join("\n");

function read(rt, body, amount) {
  rt.svc.gmail.addEmail({ from: SENDER, subject: SUBJECT, body, daysAgo: 0 });
  rt.svc.props.delete("EMAIL_SCAN_LAST_AT");
  rt.run("processEmails()");
  const e = rt.rows("Entries").filter((x) => x.source === "email" && Number(x.amount) === amount).pop();
  assert.ok(e, "an entry was made");
  return e;
}
function setup() {
  const { rt } = freshApp({ small: true });
  const bank = rt.rows("Banks").find((b) => b.name === "Interbank");
  rt.api("savePaymentMethod", { nickname: "Prueba soles", type: "debit", bank_id: bank.id, last_4: "4321", currencies: ["PEN"] });
  const from = rt.rows("Payment Methods").find((p) => p.nickname === "Prueba soles");
  rt.run("ensureCashAccount_()");
  const cashId = rt.run("cashAccountId_()");
  return { rt, from, cashId };
}

test("a request for the person: a pending withdrawal from the account to Cash, saying it is only the request", () => {
  const { rt, from, cashId } = setup();
  assert.ok(cashId, "the copy has its Cash account");
  const e = read(rt, newBody("S/ 321.00", "4321", "Para mi"), 321);
  assert.equal(e.status, "pending");
  assert.equal(e.type, "transfer");
  assert.equal(e.currency, "PEN");
  assert.equal(e.payment_method_id, from.id);
  assert.equal(e.to_payment_method_id, cashId);
  assert.match(e.description, /not a confirmation|no confirma el retiro/);
});

test("the older layout reads the same way", () => {
  const { rt, from, cashId } = setup();
  const e = read(rt, oldBody("S/ 123.00", "4321"), 123);
  assert.equal(e.type, "transfer");
  assert.equal(e.payment_method_id, from.id);
  assert.equal(e.to_payment_method_id, cashId);
});

test("a request for someone else: an expense with no To, still saying it is only the request", () => {
  const { rt, from } = setup();
  const e = read(rt, newBody("S/ 77.00", "4321", "Para otra persona"), 77);
  assert.equal(e.status, "pending");
  assert.equal(e.type, "expense");
  assert.equal(e.payment_method_id, from.id);
  assert.ok(!e.to_payment_method_id);
  assert.match(e.description, /someone else|otra persona/);
});

test("More → Bank emails counts it as money going out", () => {
  const { rt } = setup();
  assert.equal(rt.run("bankKindOfRule_({ label: 'Retiro sin tarjeta (solicitud)' })"), "transfer_out");
});
