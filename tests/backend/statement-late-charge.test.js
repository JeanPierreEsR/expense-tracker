// A purchase the card charges on the NEXT statement (owner, 2026-12-14): a card statement closing on the 8th set the starting balance,
// but three purchases dated on or before the 8th were charged only on the following statement. The app took them as inside the balance
// and the next statement showed their total as unexplained. Now a purchase that a later statement of the same account charges, and that
// the statement closing on the balance's day did not, counts after the balance. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

function setup() {
  const { rt } = freshApp({ small: true });
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta Prueba", type: "credit", currencies: ["PEN"], last_4: "8765" });
  // recorded on its own day (as on a phone), so the balance's moment can come after it
  const add = (date, amount, description) => {
    const id = rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date, amount, currency: "PEN", description, paid_by: "me", payment_method_id: card.id } }).id;
    rt.run(`updateRowFields_('Entries', ${JSON.stringify(id)}, { created_at: ${JSON.stringify(date + "T12:00:00")} })`);
    return id;
  };
  const stmt = (start, end, closing, lines) => ({ key: "8765", kind: "sip", verified: true, period: { start, end },
    balances: { PEN: { closing } }, file_name: "c.pdf", lines });
  return { rt, card, add, stmt };
}
const plan = (rt, statements) => run(rt, `planStatementHistory(${JSON.stringify({ statements })})`);
const save = (rt, statements, actions) => run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun: false, filename: "c", statements, actions })})`);
const balance = (rt, pmId) => run(rt, `listPaymentMethodBalances({})`).find((b) => b.id === pmId).balances[0].amount;

// March: the card ends with 100 in the person's favour on the 10th. Two purchases of the 9th and 10th are in the app but the bank charges
// them only in the April statement (11 Mar - 10 Apr), which ends at 0.
function twoMonths() {
  const ctx = setup();
  const { rt, add, stmt } = ctx;
  add("2019-03-02", 50, "Botica Uno");
  const late1 = add("2019-03-09", 30, "Tienda Dos");
  const late2 = add("2019-03-10", 40, "Tienda Tres");
  const march = stmt("2019-02-11", "2019-03-10", 100, [{ date: "2019-03-02", description: "BOTICA UNO", amount: -50, currency: "PEN" },
    { date: "2019-03-05", description: "PAGO-PAGO CON AHORRA MAS", amount: 150, currency: "PEN" }]);
  const pm = plan(rt, [march]);
  save(rt, [march], pm.actions.filter((a) => a.type !== "set_balance").concat([{ type: "set_balance", stmt: 0, currency: "PEN" }]));
  add("2019-03-20", 20, "Tienda Cuatro");
  const april = stmt("2019-03-11", "2019-04-10", 0, [
    { date: "2019-03-09", description: "TIENDA DOS", amount: -30, currency: "PEN" },
    { date: "2019-03-11", description: "TIENDA TRES", amount: -38, currency: "PEN" },   // charged 2.00 less than recorded
    { date: "2019-03-20", description: "TIENDA CUATRO", amount: -20, currency: "PEN" },
    { date: "2019-04-02", description: "SEGURO DE DESGRAVAMEN", amount: -12, currency: "PEN" }]);
  return Object.assign(ctx, { late1, late2, april });
}

test("purchases a later statement charges count after the balance the earlier statement set: nothing unexplained", () => {
  const { rt, card, late1, late2, april } = twoMonths();
  assert.equal(balance(rt, card.id), 80, "before the April statement, the app still takes the two as inside the balance (100 - 20)");
  const p = plan(rt, [april]);
  const c = p.balance_checks[0];
  assert.equal(c.closing, 0);
  assert.equal(c.unexplained, 0, JSON.stringify(c));
  assert.equal(c.notInApp.net, -12, "the insurance line is the only one missing");
  assert.equal(c.discounted.net, 2, "the late purchase charged less is a plain discount, not a starting-balance shift");
  assert.equal(c.startShift, undefined);
  const res = save(rt, [april], p.actions);
  assert.ok(res.batchId);
  // Saved without setting a new balance: the app now counts the two after the March balance.
  assert.equal(balance(rt, card.id), 0, "100 - 30 - 38 - 20 - 12 = 0, like the bank");
  assert.ok(late1 && late2);
});

test("a balance typed mid-period is not touched by a later statement's lines", () => {
  const { rt, card, add, stmt } = setup();
  add("2019-03-09", 30, "Tienda Dos");
  rt.api("setPaymentMethodOpeningBalance", { id: card.id, balances: [{ currency: "PEN", amount: -100, date: "2019-03-10" }] });
  // the statement runs 1-31 March and holds the purchase of the 9th: the typed balance already had it
  const s = stmt("2019-03-01", "2019-03-31", -100, [{ date: "2019-03-09", description: "TIENDA DOS", amount: -30, currency: "PEN" }]);
  const c = plan(rt, [s]).balance_checks[0];
  assert.equal(c.diff, 0, JSON.stringify(c));
  assert.equal(c.unexplained, 0);
});

test("a purchase the earlier statement already charged stays inside its balance", () => {
  const { rt, card, add, stmt } = setup();
  add("2019-03-09", 30, "Tienda Dos");
  const march = stmt("2019-02-11", "2019-03-10", -30, [{ date: "2019-03-09", description: "TIENDA DOS", amount: -30, currency: "PEN" }]);
  const pm = plan(rt, [march]);
  save(rt, [march], pm.actions.filter((a) => a.type !== "set_balance").concat([{ type: "set_balance", stmt: 0, currency: "PEN" }]));
  // a later statement that (wrongly) shows the same purchase again does not pull it out of the March balance
  assert.equal(run(rt, `statementChargedAfter_(${JSON.stringify(rt.rows("Entries").find((e) => e.description === "Tienda Dos").id)}, buildOpeningsByPm_(getAllRows('Payment Methods'))[${JSON.stringify(card.id)}][0])`), false);
  assert.equal(balance(rt, card.id), -30);
});

test("the same April statement saved with 'Set balance to statement': the balance is the bank's and no difference is noted", () => {
  const { rt, card, april } = twoMonths();
  const p = plan(rt, [april]);
  assert.equal(p.balance_checks[0].unexplained, 0);
  save(rt, [april], p.actions.filter((a) => a.type !== "set_balance").concat([{ type: "set_balance", stmt: 0, currency: "PEN" }]));
  assert.equal(balance(rt, card.id), 0);
  const gaps = run(rt, `SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Statement Gaps') ? getAllRows('Statement Gaps') : []`);
  assert.ok(!gaps.some((g) => Number(g.amount)), "no difference note: " + JSON.stringify(gaps));
});
