// "See what it added" also shows the entries an upload changed (owner, 2026-12-15): what a person would notice, never the bookkeeping
// written on every matched entry (its shop key, the bank's reference). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

test("an upload's changed entries: an account filled in and a removal are listed; a plain match is not", () => {
  const { rt } = freshApp({ small: true });
  const bank = rt.api("savePaymentMethod", { nickname: "Ahorros Prueba", type: "debit", currencies: ["PEN"], last_4: "4321" });
  const add = (fields) => rt.api("saveEntryAll", { kind: "create", fields: Object.assign({ type: "expense", currency: "PEN", paid_by: "me", payment_method_id: bank.id }, fields) }).id;
  const plain = add({ date: "2019-03-03", amount: 12, description: "Tambo" });             // already on this account: only bookkeeping changes
  const noAcct = add({ date: "2019-03-05", amount: 30, description: "Farmacia", payment_method_id: "" });
  const gone = add({ date: "2019-03-12", amount: 50, description: "Seguro" });
  const s = { key: "4321", kind: "savings", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "s.pdf",
    lines: [{ date: "2019-03-03", description: "TAMBO", amount: -12, currency: "PEN" }, { date: "2019-03-05", description: "FARMACIA", amount: -30, currency: "PEN" }] };
  const p = run(rt, `planStatementHistory(${JSON.stringify({ statements: [s], notCharged: true })})`);
  const actions = p.actions.concat([{ type: "remove_not_charged", stmt: 0, entryId: gone }]);
  const res = run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun: false, filename: "s", statements: [s], actions })})`);
  assert.equal(rt.rows("Entries").find((e) => e.id === noAcct).payment_method_id, bank.id, "the plan filled in its account");
  const d = run(rt, `getStatementBatchDetails({ batchId: ${JSON.stringify(res.batchId)} })`);
  const ids = d.changes.map((c) => c.id);
  assert.ok(ids.includes(noAcct) && ids.includes(gone), JSON.stringify(d.changes));
  assert.ok(!ids.includes(plain), "a plain match is not a change");
  assert.deepEqual(d.changes.find((c) => c.id === noAcct).what, [{ field: "payment_method_id", old: "", new: "Ahorros Prueba" }]);
  assert.deepEqual(d.changes.find((c) => c.id === gone).removed, { date: "2019-03-12", description: "Seguro", amount: 50, currency: "PEN" });
  assert.equal(d.changedEntries, 2);
  // The list brings the changed entries that still exist, with the ones it created; Recent uploads counts the same two.
  const listed = rt.api("listEntries", { importBatchId: res.batchId, withChanged: true }).map((e) => e.id);
  assert.ok(listed.includes(noAcct) && !listed.includes(plain) && !listed.includes(gone));
  assert.ok(!rt.api("listEntries", { importBatchId: res.batchId }).some((e) => e.id === noAcct), "without withChanged: only what it created");
  const b = run(rt, `listStatementBatches({ limit: 5 })`).find((x) => x.batchId === res.batchId);
  assert.equal(b.entriesChanged, 2);
});
