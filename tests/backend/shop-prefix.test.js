// Shop names without the payment company that took the card (backend/CategoryGuess.gs tidyShopName_; owner, 2026-12-20):
// "IZI*LA BRASA NORTE" -> "LA BRASA NORTE" in bank e-mails, statement files and Apple Pay, and the hidden shop key drops it too, so
// what the app learned under "izi …" still counts. Made-up shops, amounts and numbers only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, bcpEmail, today } = require("./helpers");

const run = (rt, code) => JSON.parse(rt.run(`JSON.stringify(${code})`));
const tidy = (rt, t) => run(rt, `tidyShopName_(${JSON.stringify(t)})`);
const key = (rt, t) => run(rt, `normalizeMerchant_(${JSON.stringify(t)})`);

test("the payment company in front (or Amazon's at the end) is removed; nothing else", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(tidy(rt, "IZI*LA BRASA NORTE"), "LA BRASA NORTE");
  assert.equal(tidy(rt, "IZI *LA BRASA NORTE"), "LA BRASA NORTE");
  assert.equal(tidy(rt, "SUMUP *CAFE ROMA"), "CAFE ROMA");
  assert.equal(tidy(rt, "SUMUP CAFE ROMA"), "CAFE ROMA");
  assert.equal(tidy(rt, "CULQI*TIENDA SOL"), "TIENDA SOL");
  assert.equal(tidy(rt, "MERPAGO*LIBRERIA NORTE"), "LIBRERIA NORTE");
  assert.equal(tidy(rt, "PAYU*FLORES DEL VALLE"), "FLORES DEL VALLE");
  assert.equal(tidy(rt, "DLO*MUSICA PLUS"), "MUSICA PLUS");
  assert.equal(tidy(rt, "PAYPAL *JUEGOS SUR"), "JUEGOS SUR");
  assert.equal(tidy(rt, "SQ *PANADERIA LUZ"), "PANADERIA LUZ");
  assert.equal(tidy(rt, "AMAZON MKTPLACE PMTS"), "AMAZON");
  assert.equal(tidy(rt, "AMAZON MKTPLACE PMTS*1A2B3C"), "AMAZON");
  // Left alone: the letters inside a real name, a short name with no "*", a name that would be left empty, the case.
  assert.equal(tidy(rt, "IZIMODA BOUTIQUE"), "IZIMODA BOUTIQUE");
  assert.equal(tidy(rt, "SQ PANADERIA"), "SQ PANADERIA");
  assert.equal(tidy(rt, "DLO PRODUCTOS"), "DLO PRODUCTOS");
  assert.equal(tidy(rt, "IZIPAY"), "IZIPAY");
  assert.equal(tidy(rt, "IZI*"), "IZI*");
  assert.equal(tidy(rt, "Sumup *Cafe Roma"), "Cafe Roma");
  // The hidden key: the same shop through Izipay or directly is one shop, and an old key read again gives the new one.
  assert.equal(key(rt, "IZI*LA BRASA NORTE"), "la brasa norte");
  assert.equal(key(rt, "izi la brasa norte"), "la brasa norte");
  assert.equal(key(rt, "amazon mktplace pmts"), "amazon");
  assert.equal(key(rt, "izipay"), "izipay");
});

test("a bank e-mail's purchase arrives without the payment company, and an older 'izi …' history still guesses its category", () => {
  const { rt } = freshApp({ small: true });
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  // Two confirmed purchases saved before this change, under the old key with the prefix.
  ["2026-01-05", "2026-01-12"].forEach((date, i) => rt.run(`appendRowObject('Entries', ${JSON.stringify({
    id: "old-izi-" + i, type: "expense", date, amount: 30, currency: "PEN", category_id: cat.id, description: "IZI*LA BRASA NORTE",
    paid_by: "me", status: "confirmed", source: "email", merchant: "izi la brasa norte", created_at: date + "T12:00:00" })})`));
  // As the key in the real Sheet shows it ("izi la brasa norte"): the e-mail's own text cleaner drops a "*", so the reader gets "IZI LA …".
  bcpEmail(rt, { merchant: "IZI *LA BRASA NORTE", op: "PREFIX-1" });
  rt.run("processEmails()");
  const e = rt.rows("Entries").find((x) => String(x.external_id || "").includes("PREFIX-1"));
  assert.ok(e, "read");
  assert.equal(e.description, "LA BRASA NORTE");
  assert.equal(e.merchant, "la brasa norte");
  assert.equal(e.category_id, cat.id, "the category learned under the old key is still guessed");
});

test("a payment company glued to the shop by its '*' is taken off before the e-mail reader drops the '*'", () => {
  const { rt } = freshApp({ small: true });
  bcpEmail(rt, { merchant: "SQ*PANADERIA LUZ", op: "GLUED-1" });
  bcpEmail(rt, { merchant: "IZI*LA BRASA NORTE", op: "GLUED-2", amount: "14.00" });
  bcpEmail(rt, { merchant: "RAPPI*PERU", op: "GLUED-3", amount: "16.00" });   // another shop's "*": dropped as before
  rt.run("processEmails()");
  const by = (op) => rt.rows("Entries").find((x) => String(x.external_id || "").includes(op));
  assert.equal(by("GLUED-1").description, "PANADERIA LUZ");
  assert.equal(by("GLUED-1").merchant, "panaderia luz");
  assert.equal(by("GLUED-2").description, "LA BRASA NORTE");
  assert.equal(by("GLUED-3").description, "RAPPIPERU");
  assert.equal(by("GLUED-3").merchant, "rappiperu", "other shops keep the key they always had");
});

test("a statement file's purchase is named without the payment company", () => {
  const { rt, data } = freshApp({ entries: 20 });
  const savings = data.pms.find((p) => p.type === "debit");
  const stmt = {
    key: savings.last_4, kind: "savings", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: { PEN: { closing: 1000 } }, file_name: "s.pdf",
    lines: [{ date: "2019-03-05", description: "IZI*BODEGA LA ESQUINA", amount: -23.47, currency: "PEN" }]
  };
  const plan = run(rt, `planStatementHistory(${JSON.stringify({ statements: [stmt] })})`);
  rt.run(`applyStatementDecisions(${JSON.stringify({ dryRun: false, filename: "history", statements: [stmt], actions: plan.actions })})`);
  const e = rt.rows("Entries").find((x) => x.date === "2019-03-05" && Math.abs(Number(x.amount) - 23.47) < 0.001);
  assert.ok(e, "added");
  assert.ok(!/izi/i.test(e.description), e.description);
  assert.match(e.description, /bodega la esquina/i);
  assert.equal(e.merchant, "bodega la esquina");
});

test("an Apple Pay capture is named without the payment company", () => {
  const { rt } = freshApp({ small: true });
  const k = rt.api("makeApplePayKey").key;
  rt.ctx.__k = k;
  rt.ctx.__body = JSON.stringify({ amount: "S/ 12.00", merchant: "SUMUP *CAFE ROMA", card: "Test Visa" });
  const res = JSON.parse(rt.run("doPost({ parameter: { k: __k }, postData: { contents: __body } }).getContent()"));
  assert.equal(res.ok, true, JSON.stringify(res));
  const e = rt.rows("Entries").find((x) => x.source === "shortcut");
  assert.equal(e.description, "CAFE ROMA");
  assert.equal(e.merchant, "cafe roma");
  assert.ok(today());
});
