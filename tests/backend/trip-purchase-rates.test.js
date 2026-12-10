// Trips & events — "Rates from your purchases" (owner, 2026-12-09): the trip screen shows, per pair of currencies, the totals of the
// listed prices and of what the card charged (Charges.gs), so the phone shows total listed / total charged. Shown only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

function setup() {
  const { rt } = freshApp({ entries: 50 });
  rt.run(`appendRowObject('Categories', { id: 'cat-a', name: 'Food test', type: 'expense', icon: '', color: '#ccc', parent_id: '' });`);
  const trip = rt.api("addTrip", { name: "Costa", kind: "trip", start_date: "2026-12-10", end_date: "2026-12-15", currency: "USD" });
  const add = (id, fields) => {
    const e = Object.assign({ id, type: "expense", date: "2026-12-11", category_id: "cat-a", description: id, paid_by: "me", status: "confirmed", source: "manual", trip_id: trip.id }, fields);
    rt.run(`ensureEntriesChargeColumns_(); appendRowObject('Entries', ${JSON.stringify(e)});`);
  };
  return { rt, trip, add, detail: () => rt.api("getTripDetail", { id: trip.id }) };
}

test("listed and charged totals per pair of currencies, waiting charges and plain expenses left out", () => {
  const { add, detail } = setup();
  add("a", { amount: 10, currency: "USD", paid_amount: 5000, paid_currency: "CRC" });
  add("b", { amount: 30, currency: "USD", paid_amount: 15600, paid_currency: "CRC" });
  add("c", { amount: 20, currency: "PEN", paid_amount: 2700, paid_currency: "CRC" });
  add("d", { amount: 9000, currency: "CRC", paid_amount: 9000, paid_currency: "CRC", charge_pending: "1" });   // still waiting
  add("e", { amount: 12, currency: "USD" });   // no listed price
  add("f", { amount: 15, currency: "USD", paid_amount: 15, paid_currency: "USD" });   // same currency
  const rates = detail().purchaseRates;
  assert.deepEqual(rates, [
    { listed_currency: "CRC", charged_currency: "PEN", listed: 2700, charged: 20, count: 1 },
    { listed_currency: "CRC", charged_currency: "USD", listed: 20600, charged: 40, count: 2 }
  ]);
  assert.equal(rates[1].listed / rates[1].charged, 515, "total listed / total charged (bigger purchases weigh more)");
});

test("a trip with no such purchase has an empty list", () => {
  const { add, detail } = setup();
  add("a", { amount: 10, currency: "USD" });
  assert.deepEqual(detail().purchaseRates, []);
});
