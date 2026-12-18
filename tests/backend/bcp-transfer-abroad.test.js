// BCP transfers abroad (2026-12-18, owner): two e-mails for ONE operation, read by rule-pack rules with no code twin. The request
// ("Constancia de Envío de Solicitud de Transferencia al Exterior") and the bank's confirmation ("Transferencia al Exterior - K…") share the
// transfer code, so only the first to arrive makes entries: a waiting TRANSFER for the amount sent and a waiting "Bank fees" expense for the
// fee, linked by `fee_of` (EmailFees.gs). A bank statement line of the two together matches both. Made-up text in the bank's layout.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { freshApp } = require("./helpers");

const SENDER = "notificaciones@notificacionesbcp.com.pe";
const SUBJ_REQUEST = "Constancia de Envío de Solicitud de Transferencia al Exterior - Servicio de Notificaciones BCP";
const SUBJ_DONE = (code) => "Transferencia al Exterior - " + code;
const request = ({ amount = "1000.00", fee = "15.00", total = "1015.00", code = "K000111", last4 = "0005" } = {}) => [
  "Hola ANA,", "",
  "Realizaste una solicitud de transferencia al exterior", "de USD " + amount + " desde tu Cuenta de ahorros.", "",
  "Montos", "", "Monto enviado USD " + amount, "", "Comisión (Incluye gastos OUR) USD " + fee, "", "Total cobrado USD " + total, "",
  "Datos de la operación", "", "Operación realizada Transferencia al exterior", "Desde Cuenta de ahorros", "**** " + last4, "",
  "Código de transferencia " + code, "Número de operación 1234", "", "Nombre del beneficiario Ana Lo Prueba"
].join("\n");
const done = ({ amount = "1,000.00", fee = "15.00", total = "1,015.00", code = "K000111", account = "000111222330005" } = {}) => [
  "Hola ANA LO PRUEBA ,", "", "Realizaste una transferencia al exterior por USD", amount + " desde tu Cuenta BCP.", "",
  "Montos", "", "Monto transferido USD " + amount, "Tipo de cambio -", "Contravalor -",
  "Comisión de transferencia USD " + fee, "Comisión por envio de SWIFT USD 0.00", "Gasto OUR USD 0.00", "Total debitado USD " + total, "",
  "Datos de la operación", "", "Cuenta de origen " + account, "Beneficiario ANA LO PRUEBA", "Número de referencia " + code
].join("\n");

const run = (rt) => JSON.parse(JSON.stringify(rt.run("processEmails()")));
function setup() {
  const { rt, data } = freshApp({ entries: 5 });
  rt.api("setRulePack", { text: fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8") });
  return { rt, data };
}
const fromMail = (rt) => rt.rows("Entries").filter((e) => e.source === "email" && /^K000/.test(String(e.external_id)));
const unread = (rt) => { try { return rt.rows("Unread Emails").filter((r) => r.sender === SENDER); } catch (e) { return []; } };

test("the request e-mail makes a waiting transfer and a linked waiting bank fee", () => {
  const { rt } = setup();
  rt.svc.gmail.addEmail({ from: SENDER, subject: SUBJ_REQUEST, body: request() });
  assert.equal(run(rt).created, 2);
  const rows = fromMail(rt);
  const transfer = rows.find((e) => e.type === "transfer");
  const fee = rows.find((e) => e.type === "expense");
  assert.ok(transfer && fee);
  assert.equal(Number(transfer.amount), 1000);
  assert.equal(transfer.currency, "USD");
  assert.equal(transfer.status, "pending");
  assert.equal(transfer.description, "Transferencia al exterior - Ana Lo Prueba");
  assert.equal(String(transfer.external_id), "K000111");
  assert.equal(Number(fee.amount), 15);
  assert.equal(fee.currency, "USD");
  assert.equal(fee.status, "pending");
  assert.equal(fee.fee_of, transfer.id);
  assert.equal(fee.payment_method_id, transfer.payment_method_id);
  const cat = rt.rows("Categories").find((c) => c.id === fee.category_id);
  assert.equal(cat && cat.key, "bank_fees");
  assert.equal(unread(rt).length, 0, "nothing logged as unreadable");
});

test("the bank's confirmation of the same transfer makes nothing more, whichever comes first", () => {
  const { rt } = setup();
  rt.svc.gmail.addEmail({ from: SENDER, subject: SUBJ_REQUEST, body: request() });
  run(rt);
  rt.svc.gmail.addEmail({ from: SENDER, subject: SUBJ_DONE("K000111"), body: done() });
  assert.equal(run(rt).created, 0);
  assert.equal(fromMail(rt).length, 2);
  assert.equal(unread(rt).length, 0);

  const other = setup().rt;
  other.svc.gmail.addEmail({ from: SENDER, subject: SUBJ_DONE("K000222"), body: done({ code: "K000222" }) });
  assert.equal(run(other).created, 2, "the confirmation alone makes the transfer and its fee");
  other.svc.gmail.addEmail({ from: SENDER, subject: SUBJ_REQUEST, body: request({ code: "K000222" }) });
  assert.equal(run(other).created, 0);
});

test("no fee written (or a total equal to the amount) makes only the transfer", () => {
  const { rt } = setup();
  rt.svc.gmail.addEmail({ from: SENDER, subject: SUBJ_REQUEST, body: request({ fee: "0.00", total: "1000.00", code: "K000333" }) });
  assert.equal(run(rt).created, 1);
  assert.equal(fromMail(rt)[0].type, "transfer");
});

// The whole statement path (analyzeStatements): one line for transfer + fee, or one line each.
const analyse = (rt, pm, lines) => {
  const stmt = { key: pm.last_4, kind: "savings", verified: true, period: { start: "2026-03-01", end: "2026-03-31" }, balances: { USD: { closing: 1000 } }, file_name: "x.pdf", lines };
  return JSON.parse(rt.run(`JSON.stringify(analyzeStatements(${JSON.stringify({ statements: [stmt] })}))`)).statements[0].lines;
};
function confirmedPair(rt, pm) {
  const t = { id: "t-abroad", type: "transfer", date: "2026-03-02", amount: 1000, currency: "USD", payment_method_id: pm.id, status: "confirmed", source: "email", description: "Transferencia al exterior" };
  const f = { id: "f-abroad", type: "expense", date: "2026-03-02", amount: 15, currency: "USD", payment_method_id: pm.id, status: "confirmed", source: "email", description: "Comisión: Transferencia al exterior", category_id: rt.rows("Categories").find((c) => c.type === "expense").id, fee_of: "t-abroad" };
  rt.run(`ensureColumn_('Entries', 'fee_of'); appendRowObject('Entries', ${JSON.stringify(t)}); appendRowObject('Entries', ${JSON.stringify(f)});`);
}

test("statement: one bank line for transfer + fee matches both entries", () => {
  const { rt, data } = setup();
  const pm = data.pms[3];
  confirmedPair(rt, pm);
  const [line] = analyse(rt, pm, [{ date: "2026-03-02", description: "TRANSF EXTERIOR", amount: -1015, currency: "USD" }]);
  assert.equal(line.status, "matched");
  assert.equal(line.entry.id, "t-abroad");
  assert.equal(line.gapEntryId, "f-abroad");
});

test("statement: two bank lines (transfer and fee) match one each", () => {
  const { rt, data } = setup();
  const pm = data.pms[3];
  confirmedPair(rt, pm);
  const lines = analyse(rt, pm, [
    { date: "2026-03-02", description: "TRANSF EXTERIOR", amount: -1000, currency: "USD" },
    { date: "2026-03-02", description: "COMISION TRANSF EXTERIOR", amount: -15, currency: "USD" }
  ]);
  assert.equal(lines[0].status, "matched");
  assert.equal(lines[0].entry.id, "t-abroad");
  assert.equal(lines[1].status, "matched");
  assert.equal(lines[1].entry.id, "f-abroad");
});

test("an older backend that does not know `fee` skips just these rules and keeps the rest of the pack", () => {
  const { rt } = freshApp({ small: true });
  const text = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8");
  const v = JSON.parse(rt.run(`(function () { var keep = RULE_PACK_RULE_KEYS_; RULE_PACK_RULE_KEYS_ = keep.filter(function (k) { return k !== 'fee'; });
    try { return JSON.stringify(rulePackValidate_(${JSON.stringify(text)})); } finally { RULE_PACK_RULE_KEYS_ = keep; } })()`));
  assert.equal(v.ok, true);
  assert.ok(v.skipped.indexOf("bcp-exterior-solicitud") >= 0 && v.skipped.indexOf("bcp-exterior-realizada") >= 0);
  assert.ok(v.pack.rules.some((r) => r.id === "bcp-consumo-debito"));
});
