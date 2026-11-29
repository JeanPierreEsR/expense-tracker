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
