// "Is this your X?" (planMatchFor_) after the owner's "mantenimiento noviembre" (2026-12-01): an entry its own item already counts is
// not asked about, and an item with its own words (a bill whose amount changes) is only suggested for a payment that has one of them.
// Made-up names and amounts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function setup() {
  const { rt, data } = freshApp({ entries: 50 });
  rt.run(`appendRowObject('Categories', { id: 'cat-pw', name: 'Home test', type: 'expense', icon: '', color: '#ccc', parent_id: '' });`);
  const bill = (desc, amount, words, day) => rt.api("addRecurringExpense", { category_id: "cat-pw", description: desc, amount, currency: "PEN", frequency: "monthly", day, variable: true, match_words: words });
  const entry = (description, amount) => rt.api("createEntry", { type: "expense", date: today(), amount, currency: "PEN", category_id: "cat-pw", description, payment_method_id: data.pms[3].id });
  const ask = (id) => rt.run(`JSON.stringify(planMatchFor_(getEntryById_(${JSON.stringify(id)})))`);
  return { rt, bill, entry, ask };
}

test("a payment its own bill already counts is not asked about another bill", () => {
  const { bill, entry, ask } = setup();
  bill("Upkeep", 320, "mantenimiento", 15);
  bill("Power", 330, "luz", 20);
  assert.equal(ask(entry("mantenimiento noviembre", 341.72).id), "null");
});

test("a bill with its own words is not suggested for a payment without them", () => {
  const { bill, entry, ask } = setup();
  bill("Power", 330, "luz", 20);
  assert.equal(ask(entry("Painter", 341.72).id), "null");
});

test("a fixed item is still suggested when its amount is close but it did not match by itself", () => {
  const { rt, entry, ask } = setup();
  const d = Number(today().slice(8, 10));
  const it = rt.api("addRecurringExpense", { category_id: "cat-pw", description: "Rent test", amount: 1000, currency: "PEN", frequency: "monthly", day: d > 14 ? d - 12 : d + 12 });
  assert.equal(JSON.parse(ask(entry("Transfer", 1050).id)).recurring_id, it.id);
});
