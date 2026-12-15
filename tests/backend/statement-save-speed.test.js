// A statement save that removes "not charged" entries or takes what the card charged in another currency must not read the whole
// history over and over (owner, 2026-12-14: one such save took almost 4 minutes on Google; two removals read the history 26 times,
// three dollar charges 37 times). Same results as before, far fewer reads. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));
const save = (rt, statements, actions) => run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun: false, filename: "s", statements, actions })})`);
// Whole-tab reads of one sheet during `fn` (a one-row read, the column names or one entry, is not counted).
function bigReads(rt, sheet, fn) {
  rt.resetStats(); const by = {}; rt.stats.bySheet = by;
  try { fn(); } finally { delete rt.stats.bySheet; }
  return by[sheet] || 0;
}

test("removing two 'not charged' entries (one shared): removed as before, the history read a handful of times, not once per check", () => {
  const { rt } = freshApp({ entries: 400 });
  const bank = rt.api("savePaymentMethod", { nickname: "Ahorros Prueba", type: "debit", currencies: ["PEN"], last_4: "4321" });
  const friend = rt.api("addFriend", { name: "Ana Lo Prueba" });
  const add = (fields, splits) => rt.api("saveEntryAll", { kind: "create", fields: Object.assign({ type: "expense", currency: "PEN", paid_by: "me", payment_method_id: bank.id }, fields), splits }).id;
  const a = add({ date: "2019-03-12", amount: 50, description: "Seguro" }, [{ friend_id: friend.id, amount: 10 }]);
  const b = add({ date: "2019-03-14", amount: 30, description: "Gimnasio" });
  add({ date: "2019-03-03", amount: 12, description: "Tambo" });
  const stmt = { key: "4321", kind: "savings", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "s.pdf",
    lines: [{ date: "2019-03-03", description: "TAMBO", amount: -12, currency: "PEN" }] };
  let res;
  const n = bigReads(rt, "Entries", () => { res = save(rt, [stmt], [{ type: "remove_not_charged", stmt: 0, entryId: a }, { type: "remove_not_charged", stmt: 0, entryId: b }]); });
  assert.equal(res.notChargedRemoved, 2);
  const left = rt.rows("Entries").map((e) => e.id);
  assert.ok(!left.includes(a) && !left.includes(b));
  assert.ok(!rt.rows("Entry Splits").some((s) => s.entry_id === a), "the shared one's split went with it");
  assert.ok(n <= 14, "history read " + n + " times (was 26)");
  run(rt, `undoStatementBatch({ batchId: ${JSON.stringify(res.batchId)} })`);
  assert.ok(rt.rows("Entries").some((e) => e.id === a) && rt.rows("Entries").some((e) => e.id === b), "Undo brings both back");
});

test("three purchases charged in dollars: each takes the charge and keeps what was paid, with far fewer reads", () => {
  const { rt } = freshApp({ entries: 400 });
  const card = rt.api("savePaymentMethod", { nickname: "Visa Prueba", type: "credit", currencies: ["PEN", "USD"], last_4: "2468" });
  rt.api("setExchangeRate", { currency: "USD", month: "2019-03", rate: 3.4 });
  const friend = rt.api("addFriend", { name: "Ana Lo Prueba" });
  const add = (date, amount, description, splits) => rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date, amount, currency: "PEN", description,
    paid_by: "me", payment_method_id: card.id }, splits }).id;
  const ids = [add("2019-03-12", 20.9, "Spotify"), add("2019-03-13", 12.9, "Apple.com/bill"), add("2019-03-14", 24.9, "Apple.com/bill", [{ friend_id: friend.id, amount: 5 }])];
  const stmt = { key: "2468", kind: "visa", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "v.pdf", lines: [
    { date: "2019-03-12", description: "Spotify P48099FD25", amount: -6.15, currency: "USD" },
    { date: "2019-03-13", description: "Apple.com/bill", amount: -3.79, currency: "USD" },
    { date: "2019-03-14", description: "Apple.com/bill", amount: -7.32, currency: "USD" }] };
  const plan = run(rt, `planStatementHistory(${JSON.stringify({ statements: [stmt] })})`);
  assert.deepEqual(plan.actions.map((x) => x.type), ["use_bank_charge", "use_bank_charge", "use_bank_charge"]);
  let res;
  const n = bigReads(rt, "Entries", () => { res = save(rt, [stmt], plan.actions); });
  assert.equal(res.recharges, 3);
  const rows = ids.map((id) => rt.rows("Entries").find((e) => e.id === id));
  assert.deepEqual(rows.map((e) => [e.currency, Number(e.amount), Number(e.paid_amount), e.paid_currency]),
    [["USD", 6.15, 20.9, "PEN"], ["USD", 3.79, 12.9, "PEN"], ["USD", 7.32, 24.9, "PEN"]]);
  assert.ok(n <= 16, "history read " + n + " times (was 37)");
});

test("working out what to add reads each sheet once (owner, 2026-12-14: one card statement took 46 s)", () => {
  const { rt } = freshApp({ entries: 400 });
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta Prueba", type: "credit", currencies: ["PEN"], last_4: "8765" });
  const lines = [];
  for (let i = 0; i < 10; i++) {
    const d = "2019-03-" + String(11 + i).padStart(2, "0"), amt = 10 + i;
    rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: d, amount: amt, currency: "PEN", description: "Tienda " + i, paid_by: "me", payment_method_id: card.id } });
    lines.push({ date: d, description: "TIENDA " + i, amount: -amt, currency: "PEN" });
  }
  const stmt = { key: "8765", kind: "sip", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: { PEN: { closing: -145 } }, file_name: "c.pdf", lines };
  rt.resetStats(); const by = {}; rt.stats.bySheet = by;
  let plan;
  try { plan = rt.api("planStatementHistory", { statements: [stmt], startBank: true, flips: true, notCharged: true, filed: true }); } finally { delete rt.stats.bySheet; }
  assert.ok(plan.actions.length >= 10);
  assert.equal(by.Entries, 1, "the history is read once");
  // two small tables are read twice (a "make sure the column exists" check drops them); nothing more than that
  const many = Object.entries(by).filter(([k, v]) => !/1 row/.test(k) && v > 2);
  assert.deepEqual(many, [], "read more than twice: " + JSON.stringify(many));
});

test("the save itself reads each big table about once (owner, 2026-12-15: a card statement's save took 51 s, plus a 16 s check first)", () => {
  const { rt } = freshApp({ entries: 400 });
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta Prueba", type: "credit", currencies: ["PEN"], last_4: "8765" });
  rt.api("setPaymentMethodOpeningBalance", { id: card.id, balances: [{ currency: "PEN", amount: 0, date: "2019-02-28" }] });
  rt.run("ensureSettlementsTransferEntryColumn_(); ensureSettlementsGapColumn_();");   // as on a copy that has used Loans
  rt.run(`getAllRows('Categories').filter(function (c) { return c.name === 'Bank fees' || c.key === 'bank_fees'; }).forEach(function (c) { updateRowFields_('Categories', c.id, { name: 'Comisiones viejas', key: '' }); })`);
  const lines = [], ids = [];
  let total = 0;
  for (let i = 0; i < 12; i++) {
    const d = "2019-03-" + String(1 + i).padStart(2, "0"), amt = 20 + i;
    ids.push(rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: d, amount: i < 4 ? amt + 3 : amt, currency: "PEN", description: "Tienda " + i,
      paid_by: "me", payment_method_id: card.id } }).id);
    lines.push({ date: d, description: "TIENDA " + i, amount: -amt, currency: "PEN" });
    total -= amt;
  }
  lines.push({ date: "2019-03-28", description: "COMISION MEMBRESIA", amount: -5, currency: "PEN" });
  total -= 5;
  const stmt = { key: "8765", kind: "sip", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: { PEN: { closing: total } }, file_name: "c.pdf", lines };
  // four purchases the card charged less, the rest matched, one bank fee (its category is made by the save), the balance set
  const actions = lines.map((l, i) => i === 12 ? { type: "record_fee", stmt: 0, line: i } : i < 4 ? { type: "use_bank_amount", stmt: 0, line: i, entryId: ids[i] }
    : { type: "match", stmt: 0, line: i, entryId: ids[i] });
  actions.push({ type: "set_balance", stmt: 0, currency: "PEN" });
  rt.resetStats(); const by = {}; rt.stats.bySheet = by;
  let res;
  try { res = rt.api("applyStatementDecisions", { dryRun: false, filename: "c", statements: [stmt], actions, _requestId: "speed-1" }); } finally { delete rt.stats.bySheet; }
  assert.equal(res.discounts, 4);
  assert.equal(res.created.fees, 1);
  assert.ok(rt.rows("Categories").some((c) => c.name === "Bank fees"), "the fee's category is made by the save");
  assert.ok((by.Entries || 0) <= 2, "the history read " + by.Entries + " times (was 5, plus 5 more in the check call)");
  assert.ok((by.Settlements || 0) <= 1, "repayments read " + by.Settlements + " times (was once per purchase charged less)");
  assert.ok((by["Entry Splits"] || 0) <= 1, "splits read " + by["Entry Splits"] + " times (was once per purchase charged less)");
  assert.ok(rt.stats.reads <= 34, "calls to the Sheet to read: " + rt.stats.reads + " (was 59)");
});

test("a save the server refuses leaves no category behind (the check call before it is gone)", () => {
  const { rt } = freshApp({ entries: 50 });
  // no "Bank fees" yet (renamed away), so the fee line would need it made
  rt.run(`getAllRows('Categories').filter(function (c) { return c.name === 'Bank fees' || c.key === 'bank_fees'; }).forEach(function (c) { updateRowFields_('Categories', c.id, { name: 'Comisiones viejas', key: '' }); })`);
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta Prueba", type: "credit", currencies: ["PEN"], last_4: "8765" });
  const stmt = { key: "8765", kind: "sip", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "c.pdf",
    lines: [{ date: "2019-03-28", description: "COMISION MEMBRESIA", amount: -5, currency: "PEN" }] };
  assert.throws(() => rt.api("applyStatementDecisions", { dryRun: false, filename: "c", statements: [stmt],
    actions: [{ type: "record_fee", stmt: 0, line: 0 }, { type: "match", stmt: 0, line: 7, entryId: "nope" }] }));
  assert.ok(!rt.rows("Categories").some((c) => c.name === "Bank fees"), "no Bank fees category made by a refused save");
});
