// A purchase split by category (PurchaseParts.gs) that the card charged a little LESS (owner, 2026-12-11: "Add to my history" was
// refused with "A statement line no longer fits the purchase…"). The statement sees the purchase as ONE payment, so the save must
// judge the bank's amount against the whole purchase, and the difference comes off its first part. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const uuid = () => "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

test("a split purchase charged 0.01 less: the save is not refused, the parts add up to what the card charged, Undo puts them back", () => {
  const { rt } = freshApp({ small: true });
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta Prueba", type: "credit", currencies: ["PEN"], last_4: "8765" });
  const cats = rt.api("getMeta").categories.filter((c) => c.type === "expense");
  const mainId = uuid(), partId = uuid();
  rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: "2019-03-16", amount: 60.01, currency: "PEN", category_id: cats[0].id,
    description: "Agora shop", paid_by: "me", payment_method_id: card.id, client_id: mainId, tag_ids: [] }, splits: [],
    parts: [{ id: partId, category_id: cats[1].id, amount: 40, splits: [] }] });
  const s = { key: "8765", kind: "sip", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "c.pdf",
    lines: [{ date: "2019-03-16", description: "AGORA SHOP COMPANIA FO", amount: -100.00, currency: "PEN" }] };
  const p = run(rt, `planStatementHistory(${JSON.stringify({ statements: [s] })})`);
  assert.deepEqual(p.actions.map((a) => a.type), ["use_bank_amount"]);
  const save = (dryRun) => run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun, filename: "c", statements: [s], actions: p.actions })})`);
  save(true);
  const res = save(false);
  assert.equal(res.discounts, 1);
  const amt = (id) => Number(rt.rows("Entries").find((e) => e.id === id).amount);
  assert.equal(amt(mainId), 60);
  assert.equal(amt(partId), 40);
  run(rt, `undoStatementBatch({ batchId: ${JSON.stringify(res.batchId)} })`);
  assert.equal(amt(mainId), 60.01);
  assert.equal(amt(partId), 40);
});

test("a split purchase charged in another currency: each part takes its share of the charge and keeps what it paid; Undo puts them back", () => {
  const { rt } = freshApp({ small: true });
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta Prueba", type: "credit", currencies: ["PEN", "USD"], last_4: "8765" });
  rt.api("setExchangeRate", { currency: "USD", month: "2019-03", rate: 3.5 });
  const cats = rt.api("getMeta").categories.filter((c) => c.type === "expense");
  const mainId = uuid(), partId = uuid();
  rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: "2019-03-16", amount: 21, currency: "PEN", category_id: cats[0].id,
    description: "Apple store", paid_by: "me", payment_method_id: card.id, client_id: mainId, tag_ids: [] }, splits: [],
    parts: [{ id: partId, category_id: cats[1].id, amount: 14, splits: [] }] });
  const s = { key: "8765", kind: "sip", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "c.pdf",
    lines: [{ date: "2019-03-16", description: "APPLE STORE", amount: -10.01, currency: "USD" }] };
  const p = run(rt, `planStatementHistory(${JSON.stringify({ statements: [s] })})`);
  assert.deepEqual(p.actions.map((a) => a.type), ["use_bank_charge"]);
  const res = run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun: false, filename: "c", statements: [s], actions: p.actions })})`);
  const r = (id) => rt.rows("Entries").find((e) => e.id === id);
  // 10.01 × 21/35 = 6.006 → 6.01 on the first part (it takes the rounding), 10.01 × 14/35 = 4.004 → 4.00
  assert.deepEqual([Number(r(mainId).amount), r(mainId).currency, Number(r(mainId).paid_amount), r(mainId).paid_currency], [6.01, "USD", 21, "PEN"]);
  assert.deepEqual([Number(r(partId).amount), r(partId).currency, Number(r(partId).paid_amount), r(partId).paid_currency], [4, "USD", 14, "PEN"]);
  run(rt, `undoStatementBatch({ batchId: ${JSON.stringify(res.batchId)} })`);
  assert.deepEqual([Number(r(mainId).amount), r(mainId).currency, Number(r(partId).amount), r(partId).currency], [21, "PEN", 14, "PEN"]);
});
