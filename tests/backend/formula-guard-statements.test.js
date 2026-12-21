// Text from outside the app (statement lines, file names, e-mailed statements' names and labels, notes) never lands in the Sheet as a
// formula (Rafael, 2.110), and every flow that reads it back still works. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));
const F = '=HYPERLINK("http://example.invalid","x")';
const noFormula = (rt, sheet) => {
  const all = JSON.stringify(run(rt, `getAllRows(${JSON.stringify(sheet)})`));
  const bad = all.indexOf("#FORMULA#");
  assert.equal(bad, -1, sheet + " holds a formula: " + all.slice(bad, bad + 80));
};

const lines = [
  { date: "2019-03-05", description: F, amount: -23.47, currency: "PEN" },
  { date: "2019-03-06", description: "  +51 shop", amount: -10, currency: "PEN" },
  { date: "2019-03-07", description: "@market", amount: -40.1, currency: "PEN" }
];
const stmt = (pm) => ({ key: pm.key, kind: "visa", verified: true, balances: {}, file_name: "=evil.csv",
  period: { start: "2019-03-01", end: "2019-03-31" }, lines });
const plan = (rt, s) => run(rt, `planStatementHistory(${JSON.stringify({ statements: [s] })})`);
const save = (rt, s, actions) => run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun: false, filename: "=evil.csv", statements: [s], actions })})`);

test("a statement line and a file name starting with = are stored as text; re-reading and Undo still work", () => {
  const { rt } = freshApp({ small: true });
  rt.api("savePaymentMethod", { nickname: "Tarjeta prueba", type: "credit", currencies: ["PEN"], last_4: "4321" });
  const acct = { key: "4321" };
  const s = stmt(acct);
  const p = plan(rt, s);
  const res = save(rt, s, p.actions);
  ["Statement Lines", "Import Batches", "Entries", "Statement Uploads"].forEach((t) => { if (run(rt, `!!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(${JSON.stringify(t)})`)) noFormula(rt, t); });
  const stLines = run(rt, "getAllRows('Statement Lines')");
  assert.ok(stLines.some((l) => l.description === F), "the line reads back as written: " + JSON.stringify(stLines.map((l) => l.description)));
  assert.ok(stLines.some((l) => l.description === "  +51 shop"), "spaces before the sign are kept");
  const batch = run(rt, `getAllRows('Import Batches').filter(function (b) { return b.id === ${JSON.stringify(res.batchId)}; })[0]`);
  assert.equal(batch.filename, "=evil.csv");
  const made = run(rt, "getAllRows('Entries').filter(function (e) { return String(e.external_id).indexOf('stmt-') === 0; })");
  assert.equal(made.length, 3);
  assert.ok(made.some((e) => e.description.indexOf("=") === 0 || /hyperlink/i.test(e.description)));
  const again = plan(rt, s);
  assert.equal(again.summary.counts.expenses || 0, 0, "the same statement read again adds nothing");
  run(rt, `undoStatementBatch(${JSON.stringify({ batchId: res.batchId })})`);
  assert.equal(run(rt, "getAllRows('Entries').filter(function (e) { return String(e.external_id).indexOf('stmt-') === 0; }).length"), 0, "Undo removed the entries");
  assert.equal(run(rt, `getAllRows('Statement Lines').filter(function (l) { return l.batch_id === ${JSON.stringify(res.batchId)}; }).length`), 0, "Undo removed the lines");
  assert.equal(plan(rt, s).summary.counts.expenses, 3, "after Undo the statement is new again");
});

test("e-mailed statements, senders, notices and gaps keep outside text as text and are still found", () => {
  const { rt } = freshApp({ entries: 0 });
  rt.run(`ensureStatementInboxSheet_(); ensureStatementSendersSheet_(); ensureStatementGapsSheet_();
    appendRowsBulk_('Statement Inbox', [{ id: 'in-1', message_id: 'm-1', attachment_name: '=evil.pdf', sender_key: 'k', bank_label: '+Bank', bank_keyword: 'b',
      received: '2026-11-01', status: 'new', created_at: '2026-11-01' }]);
    appendRowsBulk_('Statement Senders', [{ address: 'a@bank.example', label: '-Label', bank_keyword: 'b', added_at: '2026-11-01' }]);
    appendRowObject('Statement Gaps', { id: 'g-1', account_key: 'k', account_label: '@Acct', note: '\\t=1+1', status: 'open', created_at: '2026-11-01' });
    updateRowFields_('Statement Inbox', 'in-1', { status: 'dismissed', bank_label: '=Other' });`);
  ["Statement Inbox", "Statement Senders", "Statement Gaps"].forEach((t) => noFormula(rt, t));
  const inbox = run(rt, "getAllRows('Statement Inbox')[0]");
  assert.equal(inbox.attachment_name, "=evil.pdf");
  assert.equal(inbox.bank_label, "=Other");
  assert.equal(inbox.status, "dismissed", "the row was found by its id");
  assert.equal(run(rt, "getAllRows('Statement Senders')[0].label"), "-Label");
  const gap = run(rt, "getAllRows('Statement Gaps')[0]");
  assert.equal(gap.account_label, "@Acct");
  assert.equal(gap.note, "\t=1+1");
  // A notice with the same key is found again and updated, not added twice.
  rt.run(`addNotice_('budget', 'nk-1', '=SUM(1)'); addNotice_('budget', 'nk-1', '-over budget at =Shop');`);
  noFormula(rt, "Notices");
  const notices = run(rt, "getAllRows('Notices').filter(function (n) { return n.key === 'nk-1'; })");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].text, "-over budget at =Shop");
});

test("the guard also covers rows written in bulk to tabs already listed, and leading spaces", () => {
  const { rt } = freshApp({ entries: 0 });
  const g = (v) => rt.run(`sheetSafeText_(${JSON.stringify(v)})`);
  assert.equal(g("  =1+1"), "'  =1+1");
  assert.equal(g("\n@x"), "'\n@x");
  assert.equal(g(" -5"), " -5", "a number stays a number");
  assert.equal(g(" plain"), " plain");
  rt.run(`appendObjectsBatch_('Tags', [{ id: 'tg-1', name: ${JSON.stringify(F)} }])`);
  noFormula(rt, "Tags");
  rt.run(`appendRowObject('Category Keywords', { id: 'ck-1', keyword: '=kw', category_name: 'Other' })`);
  noFormula(rt, "Category Keywords");
  assert.equal(run(rt, "getAllRows('Category Keywords').filter(function (k) { return k.id === 'ck-1'; })[0].keyword"), "=kw");
});
