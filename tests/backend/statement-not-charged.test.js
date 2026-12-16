// "Not on this statement: the bank may never have charged it" (owner's plan, 2026-11-26, Part B): an expense or income saved on the
// statement's account, inside its period, that no line shows. Nothing is pre-picked; the person removes it (safety copy, Undo restores),
// moves it to another account, or keeps it (never asked again). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

function setup() {
  const { rt } = freshApp({ small: true });
  const bank = rt.api("savePaymentMethod", { nickname: "Ahorros Prueba", type: "debit", currencies: ["PEN"], last_4: "4321" });
  const other = rt.api("savePaymentMethod", { nickname: "Otra Prueba", type: "debit", currencies: ["PEN"], last_4: "6543" });
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta Prueba", type: "credit", currencies: ["PEN"], last_4: "8765" });
  const add = (fields, opts) => rt.api("saveEntryAll", { kind: "create", fields: Object.assign({ type: "expense", currency: "PEN", paid_by: "me", payment_method_id: bank.id }, fields),
    splits: opts && opts.splits }).id;
  const fromEmail = (id) => rt.run(`updateRowFields_('Entries', ${JSON.stringify(id)}, { source: 'email' })`);
  const stmt = (key, lines, extra) => Object.assign({ key, kind: "savings", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "s.pdf", lines }, extra || {});
  return { rt, bank, other, card, add, fromEmail, stmt };
}
const plan = (rt, statements, on) => run(rt, `planStatementHistory(${JSON.stringify({ statements, notCharged: on !== false })})`);
const save = (rt, statements, actions, dryRun) => run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun, filename: "s", statements, actions })})`);
const row = (rt, id) => rt.rows("Entries").find((e) => e.id === id);
const LINE = { date: "2019-03-03", description: "TAMBO", amount: -12, currency: "PEN" };

test("an e-mailed expense no line shows is listed first, with its reason; nothing is pre-picked", () => {
  const { rt, add, fromEmail, stmt } = setup();
  const typed = add({ date: "2019-03-05", amount: 20, description: "Mercado" });
  const ins = add({ date: "2019-03-12", amount: 50, description: "Seguro Pacifico" });
  fromEmail(ins);
  add({ date: "2019-03-03", amount: 12, description: "Tambo" });   // on the statement
  add({ date: "2019-04-02", amount: 9, description: "Later" });     // after the period
  const p = plan(rt, [stmt("4321", [LINE])]);
  assert.deepEqual(p.summary.notCharged.map((n) => [n.id, n.reason]), [[ins, "email"], [typed, ""]]);
  assert.equal(p.summary.notCharged[0].effect, -50);
  assert.ok(!p.actions.some((a) => /not_charged/.test(a.type)), "never chosen by itself");
  assert.equal((plan(rt, [stmt("4321", [LINE])], false).summary.notCharged || []).length, 0, "an older phone is not shown it");
});

test("Remove it: the entry goes (safety copy in Recently deleted) and the upload's Undo brings it back", () => {
  const { rt, add, stmt } = setup();
  const id = add({ date: "2019-03-12", amount: 50, description: "Seguro Pacifico" });
  const s = stmt("4321", [LINE]);
  const res = save(rt, [s], [{ type: "add_history_expense", stmt: 0, line: 0 }, { type: "remove_not_charged", stmt: 0, entryId: id }], false);
  assert.equal(res.notChargedRemoved, 1);
  assert.equal(row(rt, id), undefined);
  assert.ok(run(rt, "listDeletedEntries()").batches.some((b) => b.entries.some((e) => e.entry_id === id)));
  run(rt, `undoStatementBatch({ batchId: ${JSON.stringify(res.batchId)} })`);
  assert.equal(row(rt, id).description, "Seguro Pacifico");
});

test("Paid from another account moves it; Keep it is never asked again", () => {
  const { rt, add, other, stmt } = setup();
  const a = add({ date: "2019-03-12", amount: 50, description: "Seguro" });
  const b = add({ date: "2019-03-14", amount: 30, description: "Gimnasio" });
  const s = stmt("4321", [LINE]);
  save(rt, [s], [{ type: "move_not_charged", stmt: 0, entryId: a, pmId: other.id }, { type: "keep_not_charged", stmt: 0, entryId: b }], false);
  assert.equal(row(rt, a).payment_method_id, other.id);
  assert.equal(plan(rt, [s]).summary.notCharged.length, 0);
});

test("a card's last 3 days, a misread statement and an app's export ask nothing", () => {
  const { rt, add, card, stmt } = setup();
  add({ date: "2019-03-30", amount: 40, description: "Wong", payment_method_id: card.id });
  add({ date: "2019-03-10", amount: 25, description: "Plaza Vea", payment_method_id: card.id });
  const c = stmt("8765", [{ date: "2019-03-03", description: "TAMBO", amount: -12, currency: "PEN" }], { kind: "visa" });
  assert.deepEqual(plan(rt, [c]).summary.notCharged.map((n) => n.description), ["Plaza Vea"]);
  assert.equal(plan(rt, [Object.assign({}, c, { verified: false })]).summary.notCharged.length, 0);
  assert.equal(plan(rt, [Object.assign({}, c, { kind: "csv", verified: false, unclear: 2 })]).summary.notCharged.length, 0);
  assert.equal(plan(rt, [Object.assign({}, c, { kind: "csv", verified: false, source: "app" })]).summary.notCharged.length, 0);
});

test("two e-mails for one charge: the twin the statement shows is matched, the other is listed", () => {
  const { rt, add, stmt } = setup();
  add({ date: "2019-03-03", amount: 12, description: "Tambo" });
  const twin = add({ date: "2019-03-04", amount: 12, description: "Tambo" });
  const p = plan(rt, [stmt("4321", [LINE])]);
  assert.deepEqual(p.summary.notCharged.map((n) => [n.id, n.reason]), [[twin, "twice"]]);
});

test("the save refuses an entry that changed since, or a repayment's money", () => {
  const { rt, add, card, stmt } = setup();
  const id = add({ date: "2019-03-12", amount: 50, description: "Seguro", payment_method_id: card.id });
  assert.throws(() => save(rt, [stmt("4321", [LINE])], [{ type: "remove_not_charged", stmt: 0, entryId: id }], true), /changed since it was read/);
});

// Fixes after the small testers team (2026-11-26).
test("an entry changed after the statement was read is not removed (the phone sends what it showed)", () => {
  const { rt, add, stmt } = setup();
  const id = add({ date: "2019-03-12", amount: 33, description: "Cafe" });
  rt.run(`updateRowFields_('Entries', ${JSON.stringify(id)}, { amount: 77 })`);
  assert.throws(() => save(rt, [stmt("4321", [LINE])], [{ type: "remove_not_charged", stmt: 0, entryId: id, seen: { amount: 33, date: "2019-03-12", description: "Cafe" } }], false), /changed after the statement was read/);
  assert.equal(Number(row(rt, id).amount), 77);
});

test("Undo counts entries, not cells, and names a removed entry it could not bring back", () => {
  const { rt, add, stmt } = setup();
  const a = add({ date: "2019-03-12", amount: 50, description: "Seguro" });
  const b = add({ date: "2019-03-14", amount: 30, description: "Gimnasio" });
  const res = save(rt, [stmt("4321", [LINE])], [{ type: "remove_not_charged", stmt: 0, entryId: a }, { type: "remove_not_charged", stmt: 0, entryId: b }], false);
  const batches = run(rt, "listDeletedEntries()").batches;
  run(rt, `forgetDeletedEntries({ ids: [${JSON.stringify(b)}] })`);   // deleted for good meanwhile
  assert.ok(batches.length);
  const u = run(rt, `undoStatementBatch({ batchId: ${JSON.stringify(res.batchId)} })`);
  assert.equal(u.restoredEntries, 1);
  assert.deepEqual(u.notRestored.map((x) => [x.description, x.amount]), [["Gimnasio", 30]]);
  assert.ok(row(rt, a));
});

test("waiting entries: the ones the statement shows are counted, the ones it doesn't are named; a shared entry names who shares it", () => {
  const { rt, add, stmt, bank } = setup();
  const friend = rt.api("addFriend", { name: "Ana Lo " + Math.random().toString(36).slice(2, 6) });
  rt.run(`appendRowObject('Entries', ${JSON.stringify({ id: "w-1", type: "expense", date: "2019-03-03", amount: 12, currency: "PEN", payment_method_id: bank.id, status: "pending", source: "email", description: "Tambo", paid_by: "me" })})`);
  rt.run(`appendRowObject('Entries', ${JSON.stringify({ id: "w-2", type: "expense", date: "2019-03-09", amount: 24.5, currency: "PEN", payment_method_id: bank.id, status: "pending", source: "email", description: "Cafe Central", paid_by: "me" })})`);
  add({ date: "2019-03-20", amount: 60, description: "Cena" }, { splits: [{ friend_id: friend.id, amount: 30 }] });
  const p = plan(rt, [stmt("4321", [LINE])]);
  assert.equal(p.summary.waitingProved, 1);
  assert.deepEqual(p.summary.waitingMissing.map((w) => w.description), ["Cafe Central"]);
  const cena = p.summary.notCharged.find((n) => n.description === "Cena");
  assert.equal(cena.shares[0].amount, 30);
});

// A shared expense whose friend's share was cancelled against a debt the other way (no money moved): the repaid check counted only
// real money, so a statement save removed it and quietly undid the netting (owner, 2026-12-14).
function nettedShare() {
  const t = setup();
  const fr = t.rt.api("addFriend", { name: "Zed Prueba" });
  const id = t.add({ date: "2019-03-12", amount: 100, description: "Cena" }, { splits: [{ friend_id: fr.id, amount: 50 }] });
  const taxi = t.rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", currency: "PEN", paid_by: fr.id, date: "2019-03-13", amount: 100, description: "Taxi" } });
  t.rt.api("saveEntrySplits", { entryId: taxi.id, splits: [] });   // the "I owe them" debt
  t.rt.api("recordRepayment", { friend_id: fr.id, direction: "i_owe_them", amount: 50, currency: "PEN", date: "2019-03-20", payment_method_id: t.bank.id });
  const loans = () => t.rt.rows("Loans").filter((l) => l.friend_id === fr.id).map((l) => [l.description, l.status]).sort();
  return Object.assign(t, { fr, id, loans });
}

test("a shared expense whose share was netted against another debt is refused, like one repaid with money", () => {
  const t = nettedShare();
  const before = t.loans();
  assert.deepEqual(before, [["Cena", "repaid"], ["Taxi", "repaid"]]);
  assert.throws(() => save(t.rt, [t.stmt("4321", [LINE])], [{ type: "remove_not_charged", stmt: 0, entryId: t.id }], false), /loan, a repayment/);
  assert.ok(row(t.rt, t.id), "still there");
  assert.deepEqual(t.loans(), before, "the netting stays");
  assert.equal(run(t.rt, `previewEntriesDelete({ ids: [${JSON.stringify(t.id)}] })`).items[0].reason, "repaidLoans", "Home's delete of several says so too");
});

test("restoring an expense removed before this check: its share is counted again, never left 'repaid' with nothing paying it", () => {
  const t = nettedShare();
  // What an earlier release did: removed it, netting undone (simulated by the delete underneath the check).
  t.rt.run(`(function () { var copy = snapshotEntriesForUndo_([${JSON.stringify(t.id)}]); deleteEntry_(${JSON.stringify(t.id)}); return copy; })()`);
  assert.deepEqual(t.loans(), [["Taxi", "partially_repaid"]]);
  const b = run(t.rt, "listDeletedEntries()").batches[0];
  run(t.rt, `restoreDeletedEntries({ batch_id: ${JSON.stringify(b.batch_id)} })`);
  assert.deepEqual(t.loans(), [["Cena", "outstanding"], ["Taxi", "partially_repaid"]], "both owed again: the balance between them is right");
});

// A purchase refunded in full to the same account, the bank showing neither (owner, 2026-12-15: a tour cancelled before it posted).
function refunded() {
  const t = setup();
  const friend = t.rt.api("addFriend", { name: "Grupo Prueba" });
  const buy = (date, amount, desc) => t.add({ date, amount, description: desc || "Catamaran" });
  const refund = (id, amount, date, extra) => t.rt.api("recordRefund", Object.assign({ entry_id: id, amount, date, payment_method_id: t.bank.id }, extra || {}));
  const ids = (p) => p.summary.notCharged.map((n) => n.id);
  return Object.assign(t, { friend, buy, refund, ids });
}

test("a purchase refunded in full to the same account, inside the dates, with no line for either: neither is asked", () => {
  const t = refunded();
  const p = t.buy("2019-03-10", 200);
  t.rt.api("saveEntrySplits", { entryId: p, splits: [{ friend_id: t.friend.id, amount: 100 }] });
  t.refund(p, 200, "2019-03-10");   // the person's part (a minus expense) + the group's part (money it is owed back)
  assert.deepEqual(t.rt.rows("Entries").filter((e) => e.refund_of === p).map((e) => e.type).sort(), ["expense", "transfer"]);
  const other = t.buy("2019-03-12", 50, "Seguro");
  assert.deepEqual(t.ids(plan(t.rt, [t.stmt("4321", [LINE])])), [other]);
});

test("a partial refund, a refund to another account, or a refund line the bank does show: still asked", () => {
  const t = refunded();
  const part = t.buy("2019-03-10", 200, "Parcial");
  t.refund(part, 80, "2019-03-11");
  const moved = t.buy("2019-03-14", 60, "Otra cuenta");
  t.refund(moved, 60, "2019-03-15", { payment_method_id: t.other.id });
  const shown = t.buy("2019-03-18", 40, "Con linea");
  t.refund(shown, 40, "2019-03-19");
  const lines = [LINE, { date: "2019-03-19", description: "DEVOLUCION CON LINEA", amount: 40, currency: "PEN" }];
  const got = t.ids(plan(t.rt, [t.stmt("4321", lines)]));
  assert.ok(got.includes(part) && got.includes(moved) && got.includes(shown), JSON.stringify(got));
  assert.ok(plan(t.rt, [t.stmt("4321", lines)]).summary.notCharged.every((n) => !n.refundPair), "no note: not a full refund here");
});

test("a full refund outside the statement's dates: still asked, with a note naming the other date", () => {
  const t = refunded();
  const p = t.buy("2019-03-20", 90);
  t.refund(p, 90, "2019-04-03");
  const n = plan(t.rt, [t.stmt("4321", [LINE])]).summary.notCharged.find((x) => x.id === p);
  assert.deepEqual(n.refundPair, { kind: "purchase", date: "2019-04-03" });
  // The next month's statement asks about the refund, naming the purchase's date.
  const april = t.stmt("4321", [{ date: "2019-04-08", description: "TAMBO", amount: -5, currency: "PEN" }], { period: { start: "2019-04-01", end: "2019-04-30" } });
  const r = plan(t.rt, [april]).summary.notCharged;
  assert.equal(r.length, 1);
  assert.deepEqual(r[0].refundPair, { kind: "refund", date: "2019-03-20" });
});

// A purchase split by category (PurchaseParts.gs) is one payment: the line names its main part, and every part is explained by it
// (owner, 2026-12-15: the Gifts part of a split Amazon purchase was listed as "never charged").
test("a purchase split by category: the line of the whole explains every part, now and on a later upload", () => {
  const t = setup();
  const cats = t.rt.api("getMeta").categories.filter((c) => c.type === "expense");
  const mainId = "11111111-2222-4333-8444-555555555555", partId = "11111111-2222-4333-8444-666666666666";
  t.rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: "2019-03-10", amount: 120, currency: "PEN", category_id: cats[0].id,
    description: "Tienda Online", paid_by: "me", payment_method_id: t.bank.id, client_id: mainId, tag_ids: [] },
    splits: [], parts: [{ id: partId, category_id: cats[1].id, amount: 40, splits: [] }] });
  assert.equal(row(t.rt, partId).purchase_id, mainId);
  const s = t.stmt("4321", [LINE, { date: "2019-03-10", description: "TIENDA ONLINE", amount: -160, currency: "PEN" }]);
  const p = plan(t.rt, [s]);
  assert.deepEqual(p.summary.notCharged.map((n) => n.id), [], "neither part is asked");
  // A saved statement whose line is the purchase (it names the main part only): it covers both parts on a later upload.
  save(t.rt, [s], [{ type: "add_history_expense", stmt: 0, line: 0 }], false);
  t.rt.run(`appendRowObject('Statement Lines', { id: 'cov-1', line_key: 'cov-1', account_key: '4321', period_end: '2019-03-31', date: '2019-03-10', description: 'TIENDA ONLINE', amount: -160, currency: 'PEN', outcome: 'matched', entry_id: ${JSON.stringify(mainId)}, batch_id: 'b', created_at: '2019-04-01' }); STMT_COVERAGE_MEMO_ = null;`);
  const again = plan(t.rt, [t.stmt("4321", [LINE])]);
  assert.ok(!again.summary.notCharged.some((n) => n.id === mainId || n.id === partId), JSON.stringify(again.summary.notCharged));
});
