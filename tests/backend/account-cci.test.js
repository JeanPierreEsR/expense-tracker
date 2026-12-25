// More numbers that identify an account (backend/AccountCci.gs; owner, 2026-12-19): a bank account's interbank code (CCI), pasted whole
// or typed as its last 4 (only the last 4 are kept), and numbers learned from Needs review ("From now on, •••• 1234 also identifies…"),
// always ADDED to the account's numbers. Made-up names, numbers and amounts only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, bcpEmail } = require("./helpers");

const js = (v) => JSON.stringify(v);
const catId = (rt) => rt.rows("Categories").find((c) => c.type === "expense").id;
const run = (rt, code) => JSON.parse(rt.run(`JSON.stringify(${code})`));
const pmById = (rt, id) => rt.rows("Payment Methods").find((p) => p.id === id);
const bankId = (rt, name) => (rt.rows("Banks").find((b) => b.name === name) || rt.api("addBank", { name })).id;

test("the CCI box takes a whole pasted code (dashes or spaces) or its last 4, and keeps only the last 4", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(run(rt, `cciLast4FromInput_('002-111-123456784321-99')`), "2199");
  assert.equal(run(rt, `cciLast4FromInput_('002 111 123456784321 99')`), "2199");
  assert.equal(run(rt, `cciLast4FromInput_('0021111234567843219 9')`), "2199");
  assert.equal(run(rt, `cciLast4FromInput_('2199')`), "2199");
  assert.equal(run(rt, `cciLast4FromInput_('')`), "");
  assert.equal(run(rt, `cciLast4FromInput_('1234567')`), null);
  assert.equal(run(rt, `cciLast4FromInput_('12ab')`), null);
  const pm = rt.api("savePaymentMethod", { nickname: "Made-up savings", type: "debit", bank_id: bankId(rt, "Interbank"), last_4: "4321", currencies: ["PEN", "USD"],
    cci_last_4: [{ currency: "PEN", digits: "003-200-123456784321-45" }, { currency: "USD", digits: "0099" }] });
  assert.equal(pm.cci_last_4, "PEN:2145,USD:0099");
  const row = pmById(rt, pm.id);
  assert.equal(String(row.cci_last_4), "PEN:2145,USD:0099");
  assert.ok(!JSON.stringify(row).includes("123456784321"), "the full code is never stored");
  // A bad one refuses the whole save before anything is written.
  const before = rt.rows("Payment Methods").length;
  assert.throws(() => rt.api("savePaymentMethod", { nickname: "Another made-up", type: "debit", cci_last_4: [{ currency: "", digits: "12345" }] }), /CCI/);
  assert.equal(rt.rows("Payment Methods").length, before);
});

test("a card keeps no CCI; an older phone that sends none keeps the one saved", () => {
  const { rt } = freshApp({ small: true });
  const card = rt.api("savePaymentMethod", { nickname: "Made-up card", type: "credit", last_4: "1111", cci_last_4: [{ currency: "", digits: "2222" }] });
  assert.equal(String(card.cci_last_4 || ""), "");
  const pm = rt.api("savePaymentMethod", { nickname: "Made-up one-currency", type: "debit", last_4: "3333", currencies: ["PEN"], cci_last_4: [{ currency: "", digits: "4444" }] });
  assert.equal(pm.cci_last_4, "PEN:4444", "a one-currency account's code takes its currency");
  const again = rt.api("savePaymentMethod", { id: pm.id, nickname: "Made-up one-currency", type: "debit", last_4: "3333", currencies: ["PEN"] });
  assert.equal(again.cci_last_4, "PEN:4444");
});

// SIP "Transferencia a otro banco" to the person's own account (see sip-otro-banco.test.js): the CCI's own last 4 find the account
// whose CCI was typed, even when its account number is not the four digits in the middle of the code.
const SIP = "no-reply@operaciones.agora.pe";
const sipBody = (cci, op) => [
  "Hola Eva", "Por tu seguridad, te enviamos", "los datos de tu operación.", "",
  "Operación realizada: Transferencia a otro banco", "", "Monto", "S/ 500.00", "Origen", "Cuenta Prueba Plus Soles", "Destino", "Eva Carla Ramos Torres",
  "banco Prueba Del Perú", cci, "Fecha y Hora", "01/02/2026 - 10:33", "ITF", "Gratis", "Nro. de Operación", op
].join("\n");

test("an e-mail naming a CCI lands on the account whose CCI ends that way", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`setSetting_('owner_names', 'Eva Carla Ramos Torres')`);
  const pid = (x) => x.id || (x.paymentMethod && x.paymentMethod.id);
  pid(rt.api("addPaymentMethod", { nickname: "PruebaPlus", type: "debit", last_4: "" }));
  // Account number 9876 (not inside the code), CCI typed as the last 4 of the code.
  const dest = rt.api("savePaymentMethod", { nickname: "Destino prueba", type: "debit", last_4: "9876", currencies: ["PEN"], cci_last_4: [{ currency: "PEN", digits: "5599" }] });
  rt.svc.gmail.addEmail({ from: SIP, subject: "Realizaste una operación", body: sipBody("002-111-123456785555-99", "910001"), });
  rt.run("processEmails()");
  const e = rt.rows("Entries").find((x) => x.source === "email" && String(x.external_id) === "910001");
  assert.ok(e, "read");
  assert.equal(e.type, "transfer");
  assert.equal(e.to_payment_method_id, dest.id);
});

test("Needs review: an e-mail's unknown digits are kept, and Confirm with 'also identifies' ADDS them to the account", () => {
  const { rt } = freshApp({ small: true });
  const bcp = bankId(rt, "BCP");
  // The made-up BCP e-mail names debit card ****1234; the person's BCP account has another number.
  rt.rows("Payment Methods").filter((p) => p.bank_id === bcp).forEach((p) =>
    rt.api("savePaymentMethod", { id: p.id, nickname: p.nickname, type: p.type, bank_id: bcp, last_4: p.type === "debit" ? "7000" : "7001" }));
  const acct = rt.api("savePaymentMethod", { nickname: "BCP made-up ahorros", type: "debit", bank_id: bcp, last_4: "5555", currencies: ["PEN"] });
  bcpEmail(rt, { op: "LEARN-1" });
  bcpEmail(rt, { op: "LEARN-2", amount: "11.00" });
  rt.run("processEmails()");
  const waiting = rt.rows("Entries").filter((x) => /LEARN-/.test(String(x.external_id || "")));
  assert.equal(waiting.length, 2);
  waiting.forEach((w) => { assert.ok(!w.payment_method_id, "no account matched"); assert.equal(String(w.email_digits), "1234|" + bcp); });
  const first = waiting.find((w) => /LEARN-1/.test(w.external_id));
  const out = rt.api("saveEntryAll", { kind: "confirm", id: first.id, fields: { payment_method_id: acct.id, category_id: catId(rt) }, learn_digits: true });
  assert.deepEqual(out.learned, { digits: "1234", account: "BCP made-up ahorros", filled: 1 });
  const row = pmById(rt, acct.id);
  assert.equal(String(row.last_4), "5555", "the account's own number stays");
  assert.equal(String(row.also_last_4), "1234");
  // The other waiting e-mail with the same digits got the account too, and the next one arrives with it.
  assert.equal(rt.rows("Entries").find((x) => /LEARN-2/.test(String(x.external_id))).payment_method_id, acct.id);
  bcpEmail(rt, { op: "LEARN-3", amount: "12.00" });
  rt.run("processEmails()");
  assert.equal(rt.rows("Entries").find((x) => /LEARN-3/.test(String(x.external_id))).payment_method_id, acct.id);
  // The coverage list still has one row per OWN number only.
  assert.deepEqual(run(rt, `pmLast4List_(getAllRows('Payment Methods').find(function (p) { return p.id === ${js(acct.id)}; }))`), ["5555"]);
});

test("not learned when unticked, when another account already answers, or for an account of another bank; an ✕ removes it", () => {
  const { rt } = freshApp({ small: true });
  const bcp = bankId(rt, "BCP"), ibk = bankId(rt, "Interbank");
  rt.rows("Payment Methods").filter((p) => p.bank_id === bcp).forEach((p) =>
    rt.api("savePaymentMethod", { id: p.id, nickname: p.nickname, type: p.type, bank_id: bcp, last_4: p.type === "debit" ? "7000" : "7001" }));
  const a = rt.api("savePaymentMethod", { nickname: "BCP made-up A", type: "debit", bank_id: bcp, last_4: "5555", currencies: ["PEN"] });
  const other = rt.api("savePaymentMethod", { nickname: "Interbank made-up", type: "debit", bank_id: ibk, last_4: "6666", currencies: ["PEN"] });
  ["N-1", "N-2", "N-3"].forEach((op, i) => bcpEmail(rt, { op, amount: String(20 + i) + ".00" }));
  rt.run("processEmails()");
  const byOp = (op) => rt.rows("Entries").find((x) => String(x.external_id || "").includes(op));
  // Unticked: saved, nothing learned.
  let out = rt.api("saveEntryAll", { kind: "confirm", id: byOp("N-1").id, fields: { payment_method_id: a.id, category_id: catId(rt) } });
  assert.ok(!out.learned);
  assert.equal(String(pmById(rt, a.id).also_last_4 || ""), "");
  // Another bank's account: not learned.
  out = rt.api("saveEntryAll", { kind: "confirm", id: byOp("N-2").id, fields: { payment_method_id: other.id, category_id: catId(rt) }, learn_digits: true });
  assert.ok(!out.learned);
  // Learned, then removed with the account window's ✕ (the phone sends the list it still shows; nothing can be added that way).
  out = rt.api("saveEntryAll", { kind: "confirm", id: byOp("N-3").id, fields: { payment_method_id: a.id, category_id: catId(rt) }, learn_digits: true });
  assert.equal(out.learned.digits, "1234");
  const kept = rt.api("savePaymentMethod", { id: a.id, nickname: "BCP made-up A", type: "debit", bank_id: bcp, last_4: "5555", currencies: ["PEN"], also_last_4: ["9999"] });
  assert.equal(kept.also_last_4, "", "removed, and 9999 was not added");
});

test("a CCI row is never dropped silently: the same currency twice, no currency on a two-currency account, or a currency it lacks is refused (testers 2.109.2)", () => {
  const { rt } = freshApp({ small: true });
  const before = rt.rows("Payment Methods").length;
  const base = { nickname: "Made-up two-currency", type: "debit", last_4: "1212", currencies: ["PEN", "USD"] };
  assert.throws(() => rt.api("savePaymentMethod", { ...base, cci_last_4: [{ currency: "PEN", digits: "7845" }, { currency: "PEN", digits: "1111" }] }), /already has an interbank code/);
  assert.throws(() => rt.api("savePaymentMethod", { ...base, cci_last_4: [{ currency: "", digits: "7845" }] }), /which currency/);
  assert.throws(() => rt.api("savePaymentMethod", { ...base, cci_last_4: [{ currency: "EUR", digits: "7845" }] }), /not in EUR/);
  assert.equal(rt.rows("Payment Methods").length, before, "nothing written");
  const pm = rt.api("savePaymentMethod", { ...base, cci_last_4: [{ currency: "PEN", digits: "7845" }, { currency: "USD", digits: "" }] });
  assert.equal(pm.cci_last_4, "PEN:7845", "an empty box is simply no code");
  // An edit that sends no currency list is checked against the saved one.
  assert.throws(() => rt.api("savePaymentMethod", { id: pm.id, nickname: base.nickname, type: "debit", last_4: "1212", cci_last_4: [{ currency: "", digits: "9999" }] }), /which currency/);
  // A card still keeps none, without a refusal.
  const card = rt.api("savePaymentMethod", { nickname: "Made-up card two", type: "credit", last_4: "3434", cci_last_4: [{ currency: "PEN", digits: "0001" }, { currency: "PEN", digits: "0002" }] });
  assert.equal(String(card.cci_last_4 || ""), "");
});

// AhorraMás (owner, 2026-12-24): its CCI ends with the account number itself, so the digits in the middle of the code match nothing.
const IBK = "servicioalcliente@netinterbank.com.pe";
const ibkBody = (cci, op, amount, name) => ["Hola EVA, te enviamos tu", "Constancia de transferencia", "Código de operación", op, "Fecha y hora", "01 Feb 2026 10:33 AM",
  "Cuenta a cargo", "Cuenta Simple", "898 1234567111", "Cuenta destino", name || "Eva Carla Ramos Torres", cci,
  "Tipo de operación", "Transferencia inmediata", "Monto y moneda", amount || "S/ 500.00", "Comisión", "S/ 0.00", "Monto total", amount || "S/ 500.00"].join("\n");
const CCI_END = "09900131000299998760";   // middle digits 9987, last four 8760

function endingApp() {
  const { rt } = freshApp({ small: true });
  rt.run(`setSetting_('owner_names', 'Eva Carla Ramos Torres')`);
  const add = (nickname, extra) => rt.api("savePaymentMethod", { nickname, type: "debit", currencies: ["PEN"], ...extra });
  const read = (op, ...rest) => {
    rt.svc.gmail.addEmail({ from: IBK, subject: "Constancia de transferencia", body: ibkBody(rest[0], op, rest[1], rest[2]) });
    rt.run("processEmails()");
    const e = rt.rows("Entries").find((x) => x.source === "email" && String(x.external_id) === op);
    assert.ok(e, "read");
    return e;
  };
  return { rt, add, read };
}

test("a CCI that ends with the account number itself finds the account with no CCI typed, in the transfer's currency", () => {
  const { add, read } = endingApp();
  const dest = add("Ahorro prueba", { last_4: "8760", currencies: ["PEN", "USD"], last_4_more: [{ currency: "USD", digits: "8763" }] });
  const soles = read("920001", CCI_END);
  assert.equal(soles.type, "transfer");
  assert.equal(soles.status, "pending");
  assert.equal(soles.to_payment_method_id, dest.id);
  assert.equal(read("920002", "09900131000299998763", "US$ 20.00").to_payment_method_id, dest.id, "the dollar number, for dollars");
  assert.ok(!read("920003", CCI_END, "US$ 21.00").to_payment_method_id, "the soles number does not answer for dollars");
});

test("the ending is only a last resort: a typed CCI and the middle digits win; a card, two accounts or another person never match", () => {
  let a = endingApp();
  a.add("Final", { last_4: "8760" });
  const middle = a.add("Medio", { last_4: "9987" });
  const viaMiddle = a.read("930001", CCI_END).to_payment_method_id;
  assert.equal(viaMiddle, middle.id);
  const typed = a.add("Con CCI", { last_4: "1212", cci_last_4: [{ currency: "PEN", digits: "8760" }] });
  assert.equal(a.read("930002", CCI_END, "S/ 31.00").to_payment_method_id, typed.id);

  a = endingApp();
  a.rt.api("savePaymentMethod", { nickname: "Tarjeta prueba", type: "credit", last_4: "8760", currencies: ["PEN"] });
  assert.ok(!a.read("930003", CCI_END).to_payment_method_id, "a card has no CCI");
  a.add("Uno", { last_4: "8760" });
  a.add("Dos", { last_4: "8760" });
  const two = a.read("930004", CCI_END, "S/ 32.00");
  assert.equal(two.type, "transfer");
  assert.ok(!two.to_payment_method_id, "several: left blank");
  a = endingApp();
  a.add("Uno", { last_4: "8760" });
  const other = a.read("930005", CCI_END, "S/ 33.00", "Persona Inventada Prueba");
  assert.equal(other.type, "expense");
  assert.ok(!other.to_payment_method_id);
});

test("the same through the rule pack, which reads this e-mail first", () => {
  const { rt, add, read } = endingApp();
  const pack = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../docs/rules/email-rules.json"), "utf8");
  rt.api("setRulePack", { text: pack });
  assert.ok(run(rt, `rulePackLoad_().rules.length`) > 0, "the pack is loaded");
  const dest = add("Ahorro prueba", { last_4: "8760" });
  assert.equal(read("940001", CCI_END).to_payment_method_id, dest.id);
});
