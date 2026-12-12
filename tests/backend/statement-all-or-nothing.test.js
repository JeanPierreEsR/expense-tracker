// A statement save happens completely or not at all (owner, 2026-12-11: the phone said "Nothing was saved" while entries it was told to
// remove were already gone). StatementJournal.gs: a failure while writing undoes the batch before the refusal goes out; a save Google
// stops halfway is undone the next time the app starts; the phone that lost the answer asks checkStatementSave. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

function setup() {
  const { rt } = freshApp({ small: true });
  const bank = rt.api("savePaymentMethod", { nickname: "Ahorros Prueba", type: "debit", currencies: ["PEN"], last_4: "4321" });
  const other = rt.api("savePaymentMethod", { nickname: "Otra Prueba", type: "debit", currencies: ["PEN"], last_4: "6543" });
  const add = (fields) => rt.api("saveEntryAll", { kind: "create", fields: Object.assign({ type: "expense", currency: "PEN", paid_by: "me", payment_method_id: bank.id }, fields) }).id;
  const removed = add({ date: "2019-03-12", amount: 50, description: "Seguro" });
  const moved = add({ date: "2019-03-14", amount: 30, description: "Gimnasio" });
  const s = { key: "4321", kind: "savings", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: { PEN: { closing: 900 } }, file_name: "s.pdf",
    lines: [{ date: "2019-03-03", description: "TAMBO", amount: -12, currency: "PEN" }] };
  const actions = [{ type: "add_history_expense", stmt: 0, line: 0 }, { type: "remove_not_charged", stmt: 0, entryId: removed },
    { type: "move_not_charged", stmt: 0, entryId: moved, pmId: other.id }];
  const before = () => JSON.stringify(rt.rows("Entries").map((e) => [e.id, e.amount, e.payment_method_id]).sort());
  const save = (extra) => run(rt, `applyStatementDecisions(${JSON.stringify(Object.assign({ dryRun: false, filename: "s", statements: [s], actions }, extra || {}))})`);
  return { rt, bank, other, removed, moved, s, actions, before, save };
}
const count = (rt, sheet) => rt.rows(sheet).length;
const nothingLeft = (rt, snap, t) => {
  assert.equal(t.before(), snap, "every entry is as it was: the removed one is back, the moved one on its account, the new one gone");
  assert.equal(count(rt, "Import Batches"), 0, "no batch left");
  assert.equal(count(rt, "Statement Changes"), 0, "no Undo record left");
  assert.equal(count(rt, "Statement Lines"), 0, "no line remembered");
  assert.equal(count(rt, "Statement Uploads"), 0, "no upload listed");
  assert.equal(rt.run("PropertiesService.getScriptProperties().getProperty('STMT_WRITING')"), null);
};

test("a save that fails at its last step undoes everything it did, removals included, before refusing", () => {
  const t = setup(), { rt } = t;
  const snap = t.before();
  rt.run(`var origBulk_ = appendRowsBulk_, boomed_ = false; appendRowsBulk_ = function (n, o) { if (n === 'Statement Lines' && !boomed_) { boomed_ = true; throw new Error('boom'); } return origBulk_(n, o); }`);
  assert.throws(() => t.save(), /boom/);
  rt.run(`appendRowsBulk_ = origBulk_`);
  nothingLeft(rt, snap, t);
  assert.equal(run(rt, "listDeletedEntries()").batches.length, 0, "the safety copy is used up: nothing waits in Recently deleted");
});

test("a save Google stops halfway is undone at the next start, the phone is told once, and checkStatementSave says so", () => {
  const t = setup(), { rt } = t;
  const snap = t.before();
  // Stopped right after the removals: as if the run ended there (no rollback, the batch stays "writing").
  rt.run(`var origRb_ = stmtJournalRollback_; stmtJournalRollback_ = function () {};
          var origBulk_ = appendRowsBulk_; appendRowsBulk_ = function (n, o) { if (n === 'Statement Lines') throw new Error('stopped'); return origBulk_(n, o); }`);
  assert.throws(() => t.save({ _requestId: "req-stopped-1" }), /stopped/);
  rt.run(`stmtJournalRollback_ = origRb_; appendRowsBulk_ = origBulk_`);
  assert.notEqual(t.before(), snap, "half done");
  assert.deepEqual(rt.api("checkStatementSave", { requestId: "req-stopped-1" }), { state: "writing" }, "not yet stale: still writing");
  // Seven minutes later.
  rt.run(`(function () { var p = PropertiesService.getScriptProperties(), m = JSON.parse(p.getProperty('STMT_WRITING'));
    Object.keys(m).forEach(function (k) { m[k] -= 8 * 60 * 1000; }); p.setProperty('STMT_WRITING', JSON.stringify(m)); })()`);
  const bundle = rt.api("getStartupBundle", { entriesLimit: 5 });
  assert.equal(bundle.stmtUndone, 1);
  nothingLeft(rt, snap, t);
  assert.equal(rt.api("getStartupBundle", { entriesLimit: 5 }).stmtUndone, undefined, "told once");
  assert.deepEqual(rt.api("checkStatementSave", { requestId: "req-stopped-1" }), { state: "none", undone: false });
});

test("checkStatementSave: a finished save says done with its batch; one that never arrived says none", () => {
  const t = setup(), { rt } = t;
  const res = t.save({ _requestId: "req-ok-1" });
  assert.deepEqual(rt.api("checkStatementSave", { requestId: "req-ok-1" }), { state: "done", batchId: res.batchId });
  assert.deepEqual(rt.api("checkStatementSave", { requestId: "req-never" }), { state: "none", undone: false });
  assert.equal(rt.run("PropertiesService.getScriptProperties().getProperty('STMT_WRITING')"), null);
  // and its Undo still works in full
  run(rt, `undoStatementBatch({ batchId: ${JSON.stringify(res.batchId)} })`);
  assert.equal(rt.rows("Entries").find((e) => e.id === t.removed).description, "Seguro");
});
