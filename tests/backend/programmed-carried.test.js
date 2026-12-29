// "Programmed this month" keeps an earlier month's unpaid item, marked with its month, until it is paid or skipped (owner, 2026-12-28).
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const ymBack = (n) => { const [y, m] = today().split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 - n, 1)); return d.toISOString().slice(0, 7); };
const LAST = ymBack(1), THIS = ymBack(0);
const carried = (rt, id) => rt.api("listExpectedRecurringItems").groups.flatMap((g) => g.items).filter((i) => i.id === id && i.from_month);

function setup(extra = {}, { from = LAST, made = "" } = {}) {
  const { rt, data } = freshApp({ small: true });
  rt.svc.props.set("EXPECTED_CARRY_FROM", from);
  const cat = data.cats.find((c) => c.type === "expense");
  const r = rt.api("addRecurringExpense", { category_id: cat.id, description: "Made-up bill", amount: 4321.5, currency: "PEN", frequency: "monthly", day: 15, ...extra });
  rt.run(`updateRowFields_('Recurring Expenses', ${JSON.stringify(r.id)}, { made_month: ${JSON.stringify(made)} })`);
  const pay = (date) => rt.api("createEntry", { type: "expense", date, amount: 4000, currency: "PEN", category_id: cat.id, description: "Late payment", paid_by: "me", payment_method_id: data.pms[3].id });
  return { rt, r, pay };
}

test("an unpaid item of last month stays, with its month; this month's own item is not marked", () => {
  const { rt, r } = setup();
  assert.deepEqual(carried(rt, r.id).map((i) => [i.from_month, i.overdue]), [[LAST, true]]);
  assert.equal(rt.api("listExpectedRecurringItems").groups.flatMap((g) => g.items).filter((i) => i.id === r.id && !i.from_month).length, 1);
});

test("linking a payment made this month to last month's item pays that month only", () => {
  const { rt, r, pay } = setup();
  const e = pay(THIS + "-01");
  const offered = rt.api("listEntriesForRecurringMonth", { id: r.id, month: LAST, carried: true }).map((x) => x.id);
  if (today() >= THIS + "-01") assert.ok(offered.includes(e.id), "a payment made after the month is offered");
  rt.api("linkEntryToRecurring", { entryId: e.id, recurringExpenseId: r.id, month: LAST });
  assert.deepEqual(carried(rt, r.id), []);
  assert.equal(rt.api("listExpectedRecurringItems").groups.flatMap((g) => g.items).filter((i) => i.id === r.id).length, 1, "this month's is still to pay");
});

test("'Record the payment…' sends the month with the save", () => {
  const { rt, r } = setup();
  const cat = rt.rows("Recurring Expenses").find((x) => x.id === r.id).category_id;
  rt.api("saveEntryAll", { kind: "create", link_recurring_id: r.id, link_recurring_month: LAST,
    fields: { type: "expense", date: today(), amount: 4321.5, currency: "PEN", category_id: cat, description: "Paid late", paid_by: "me", client_id: "c-1" } });
  assert.deepEqual(carried(rt, r.id), []);
});

test("skipping that month takes it off; a one-time item stays until paid", () => {
  const { rt, r } = setup();
  rt.api("skipRecurringOccurrence", { id: r.id, month: LAST });
  assert.deepEqual(carried(rt, r.id), []);
  const once = setup({ frequency: "once", date: LAST + "-20" });
  assert.equal(carried(once.rt, once.r.id).length, 1);
});

test("nothing comes back from before this version, nor from before the item was made", () => {
  assert.deepEqual((({ rt, r }) => carried(rt, r.id))(setup({}, { from: THIS })), []);
  assert.deepEqual((({ rt, r }) => carried(rt, r.id))(setup({}, { made: THIS })), []);
  const { rt, r } = setup();
  rt.svc.props.delete("EXPECTED_CARRY_FROM");
  assert.deepEqual(carried(rt, r.id), []);
  assert.equal(rt.svc.props.get("EXPECTED_CARRY_FROM"), THIS, "counted from the first time it is asked");
});

test("a weekly item is not carried; one every two months is, and a link for its month pays it", () => {
  const weekly = setup({ frequency: "custom", interval: 1, interval_unit: "weeks", start_date: LAST + "-02" });
  assert.deepEqual(carried(weekly.rt, weekly.r.id), []);
  const { rt, r, pay } = setup({ frequency: "custom", interval: 2, interval_unit: "months", start_date: LAST + "-02" });
  assert.equal(carried(rt, r.id).length, 1);
  rt.api("linkEntryToRecurring", { entryId: pay(today()).id, recurringExpenseId: r.id, month: LAST });
  assert.deepEqual(carried(rt, r.id), []);
});

test("'Skip all': several earlier months in one call; twice is harmless, a deleted item is left out, a bad month is refused", () => {
  const { rt, r } = setup({}, { from: ymBack(2) });
  const items = [LAST, ymBack(2)].map((month) => ({ id: r.id, month }));
  assert.equal(carried(rt, r.id).length, 2);
  assert.equal(rt.api("skipRecurringOccurrences", { items: [...items, items[0], { id: "gone", month: LAST }] }).skipped, 2);
  assert.deepEqual(carried(rt, r.id), []);
  assert.equal(rt.api("skipRecurringOccurrences", { items }).skipped, 0);
  assert.equal(rt.rows("Recurring Skips").length, 2);
  assert.equal(rt.api("listExpectedRecurringItems").groups.flatMap((g) => g.items).filter((i) => i.id === r.id).length, 1, "this month's stays");
  assert.throws(() => rt.api("skipRecurringOccurrences", { items: [{ id: r.id, month: "soon" }] }));
});
