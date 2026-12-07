// Testers 2.89 (#12): "Possible duplicate" compares only entries that can be the same money. A waiting income is never a copy of a
// saved expense of the same amount (and the other way round); a transfer (a repayment recorded by hand) can still be. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));
const twinsOf = (rt, id) => run(rt, `findSameDayTwins_(getEntryById_('${id}'), getAllRows('Entries')).map(function (t) { return t.id; })`);

test("a waiting income from an e-mail is not a duplicate of an expense of the same amount; an income or a transfer still is", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`
    appendRowObject('Entries', { id: 'w1', type: 'income', date: '${today()}', amount: 123.45, currency: 'PEN', description: 'Transferencia recibida', status: 'pending', source: 'email' });
    appendRowObject('Entries', { id: 'x1', type: 'expense', date: '${today()}', amount: 123.45, currency: 'PEN', description: 'Groceries typed in', status: 'confirmed', source: 'manual' });
    appendRowObject('Entries', { id: 'i1', type: 'income', date: '${today()}', amount: 123.45, currency: 'PEN', description: 'Sold a chair', status: 'confirmed', source: 'manual' });
    appendRowObject('Entries', { id: 't1', type: 'transfer', date: '${today()}', amount: 123.45, currency: 'PEN', description: 'Repayment typed in', status: 'confirmed', source: 'manual' });
    appendRowObject('Entries', { id: 'v1', type: 'investment', date: '${today()}', amount: 123.45, currency: 'PEN', description: 'Deposit', status: 'confirmed', source: 'manual' });
    ROWS_MEMO_ = null;`);
  assert.deepEqual(twinsOf(rt, "w1").sort(), ["i1", "t1"], "the expense and the investment are left out");
});

test("a waiting expense from an e-mail is not a duplicate of an income of the same amount, even with the same name and day", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`
    appendRowObject('Entries', { id: 'w2', type: 'expense', date: '${today()}', amount: 40, currency: 'PEN', description: 'Tienda Prueba', status: 'pending', source: 'email' });
    appendRowObject('Entries', { id: 'r2', type: 'income', date: '${today()}', amount: 40, currency: 'PEN', description: 'Tienda Prueba', status: 'confirmed', source: 'email' });
    appendRowObject('Entries', { id: 'e2', type: 'expense', date: '${today()}', amount: 40, currency: 'PEN', description: 'Tienda Prueba', status: 'confirmed', source: 'email' });
    ROWS_MEMO_ = null;`);
  assert.deepEqual(twinsOf(rt, "w2"), ["e2"]);
});

// Testers 2.94.2 (Lucho): money that arrived is never a copy of money that left, and the other way round. A friend's repayment
// arriving (an e-mail income) was flagged against the "Loan to" that friend (a transfer out of an account).
test("an income from an e-mail is not a duplicate of a loan given (money out); a loan received (money in) still is", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`
    appendRowObject('Entries', { id: 'w3', type: 'income', date: '${today()}', amount: 75, currency: 'PEN', description: 'Yape de Ana Lo', status: 'pending', source: 'email', payment_method_id: 'acc-a' });
    appendRowObject('Entries', { id: 'l3', type: 'transfer', date: '${today()}', amount: 75, currency: 'PEN', description: 'Loan to Ana Lo', status: 'confirmed', source: 'manual', payment_method_id: 'acc-a', to_payment_method_id: '' });
    appendRowObject('Entries', { id: 'r3', type: 'transfer', date: '${today()}', amount: 75, currency: 'PEN', description: 'Repayment from Ana Lo', status: 'confirmed', source: 'manual', payment_method_id: '', to_payment_method_id: 'acc-a' });
    ROWS_MEMO_ = null;`);
  assert.deepEqual(twinsOf(rt, "w3"), ["r3"], "the loan given is left out");
});

test("an expense from an e-mail is not a duplicate of a loan received (money in); a repayment paid (money out) still is", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`
    appendRowObject('Entries', { id: 'w4', type: 'expense', date: '${today()}', amount: 60, currency: 'PEN', description: 'Plin a Beto Ru', status: 'pending', source: 'email', payment_method_id: 'acc-a' });
    appendRowObject('Entries', { id: 'l4', type: 'transfer', date: '${today()}', amount: 60, currency: 'PEN', description: 'Loan from Beto Ru', status: 'confirmed', source: 'manual', payment_method_id: '', to_payment_method_id: 'acc-a' });
    appendRowObject('Entries', { id: 'p4', type: 'transfer', date: '${today()}', amount: 60, currency: 'PEN', description: 'Repayment to Beto Ru', status: 'confirmed', source: 'manual', payment_method_id: 'acc-a', to_payment_method_id: '' });
    ROWS_MEMO_ = null;`);
  assert.deepEqual(twinsOf(rt, "w4"), ["p4"], "the loan received is left out");
});
