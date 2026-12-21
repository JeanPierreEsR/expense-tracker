// Trips & events — the group's DEBT CURRENCY (owner, 2026-12-09). A trip may keep every debt with its group in one currency
// (Trips.debt_currency): an expense in another currency split with the group owes the group's share converted at the
// expense's month (rate table). The expense itself never changes. Debts nothing has repaid follow a change of the setting;
// repaid ones keep theirs; a missing rate leaves the debt in its own currency and the trip asks for the rate; cash lent
// inside the group keeps the currency that changed hands; a friend split directly is never touched.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

function setup(debtCurrency) {
  const { rt, data } = freshApp({ entries: 50 });
  rt.run(`appendRowObject('Categories', { id: 'cat-a', name: 'Lodging test', type: 'expense', icon: '', color: '#ccc', parent_id: '' });`);
  rt.api("setExchangeRate", { currency: "USD", month: "2026-12", rate: 4 });
  const base = { name: "Cusco", kind: "trip", start_date: "2026-12-10", end_date: "2026-12-15", currency: "PEN" };
  const trip = rt.api("addTrip", Object.assign({}, base, debtCurrency !== undefined ? { debt_currency: debtCurrency } : {}));
  const group = rt.rows("Friends").find((f) => f.trip_id === trip.id);
  const pay = data.pms[3].id;
  const front = (id, amount, currency, groupShare, friendId) => {
    const e = { id, type: "expense", date: "2026-12-11", amount, currency, category_id: "cat-a", description: id, paid_by: "me", status: "confirmed", source: "manual", trip_id: trip.id };
    rt.run(`appendRowObject('Entries', ${JSON.stringify(e)});`);
    rt.api("saveEntrySplits", { entryId: id, splits: [{ friend_id: friendId || group.id, amount: groupShare }] });
  };
  const loanOf = (entryId) => rt.rows("Loans").find((l) => l.entry_id === entryId);
  const setDebt = (cur) => rt.api("updateTrip", Object.assign({ id: trip.id }, base, { debt_currency: cur }));
  const detail = () => rt.api("getTripDetail", { id: trip.id });
  return { rt, data, trip, group, pay, front, loanOf, setDebt, detail };
}

test("no debt currency: each debt keeps its expense's currency (as before)", () => {
  const { front, loanOf, detail } = setup();
  front("e1", 100, "USD", 60);
  front("e2", 200, "PEN", 100);
  assert.equal(loanOf("e1").currency, "USD");
  assert.equal(Number(loanOf("e1").amount), 60);
  assert.equal(detail().group.rows.length, 2, "one balance line per currency");
});

test("with a debt currency the group's share is converted and the balance is one line", () => {
  const { front, loanOf, detail } = setup("PEN");
  front("e1", 100, "USD", 60);   // USD 60 = PEN 240
  front("e2", 200, "PEN", 100);
  assert.equal(loanOf("e1").currency, "PEN");
  assert.equal(Number(loanOf("e1").amount), 240);
  const d = detail();
  assert.equal(d.group.debtCurrency, "PEN");
  assert.equal(d.group.rows.length, 1);
  assert.equal(d.group.rows[0].pending, 340);
  assert.equal(d.totalMain, 40 * 4 + 100, "the trip total still counts my share from each expense");
});

test("changing the setting converts the debts nothing repaid, and back again; a repaid one stays", () => {
  const { rt, trip, pay, front, loanOf, setDebt } = setup();
  front("e1", 100, "USD", 60);
  front("e2", 50, "USD", 20);
  rt.api("recordRepayment", { friend_id: rt.rows("Friends").find((f) => f.trip_id === trip.id).id, direction: "they_owe_me", amount: 10, currency: "USD", date: "2026-12-20", payment_method_id: pay });
  const mine = new Set(["e1", "e2"].map((id) => loanOf(id).id));
  const repaid = rt.rows("Settlements").find((x) => mine.has(x.loan_id)).loan_id;
  setDebt("PEN");
  const other = ["e1", "e2"].map(loanOf).find((l) => l.id !== repaid);
  assert.equal(other.currency, "PEN");
  assert.equal(rt.rows("Loans").find((l) => l.id === repaid).currency, "USD", "a repaid debt keeps its currency");
  setDebt("");
  assert.equal(rt.rows("Loans").find((l) => l.id === other.id).currency, "USD", "back to the expense's own currency");
  assert.equal(Number(rt.rows("Loans").find((l) => l.id === other.id).amount), other.entry_id === "e1" ? 60 : 20);
});

test("a missing rate keeps the debt in its own currency, the trip asks for it, and saving it converts", () => {
  const { rt, front, loanOf, detail } = setup("PEN");
  front("e1", 1000, "MNT", 400);
  assert.equal(loanOf("e1").currency, "MNT");
  assert.ok(detail().missingRates.some((n) => n.currency === "MNT" && n.month === "2026-12"));
  rt.api("setExchangeRate", { currency: "MNT", month: "2026-12", rate: 0.004 });
  assert.equal(loanOf("e1").currency, "PEN");
  assert.equal(Number(loanOf("e1").amount), 1.6);
});

test("cash lent inside the group and a friend split directly keep their own currency", () => {
  const { rt, trip, pay, front, loanOf } = setup("PEN");
  rt.api("addFriend", { name: "Ana Test" });
  const ana = rt.rows("Friends").find((f) => f.name === "Ana Test");
  front("e1", 100, "USD", 50, ana.id);
  assert.equal(loanOf("e1").currency, "USD");
  rt.api("recordTripSettlement", { trip_id: trip.id, direction: "lent", amount: 30, currency: "USD", date: "2026-12-12", payment_method_id: pay });
  const cash = rt.rows("Loans").find((l) => l.origin !== "entry" && l.friend_id === rt.rows("Friends").find((f) => f.trip_id === trip.id).id);
  assert.equal(cash.currency, "USD");
});

test("an older screen that does not send debt_currency keeps what was chosen", () => {
  const { rt, trip } = setup("PEN");
  rt.api("updateTrip", { id: trip.id, name: "Cusco 2", kind: "trip", start_date: "2026-12-10", end_date: "2026-12-15", currency: "PEN" });
  assert.equal(rt.rows("Trips").find((t) => t.id === trip.id).debt_currency, "PEN");
});

test("several currencies: expenses in them keep theirs, any other converts into the first", () => {
  const { rt, front, loanOf, detail } = setup("PEN,USD");
  rt.api("setExchangeRate", { currency: "EUR", month: "2026-12", rate: 5 });
  front("e1", 100, "USD", 60);
  front("e2", 200, "PEN", 100);
  front("e3", 20, "EUR", 10);   // EUR 10 = PEN 50
  assert.equal(loanOf("e1").currency, "USD");
  assert.equal(loanOf("e2").currency, "PEN");
  assert.equal(loanOf("e3").currency, "PEN");
  assert.equal(Number(loanOf("e3").amount), 50);
  const g = detail().group;
  assert.deepEqual(g.debtCurrencies, ["PEN", "USD"]);
  assert.deepEqual(g.rows.map((r) => [r.currency, r.pending]), [["PEN", 150], ["USD", 60]]);
});

test("adding a currency to the set puts its unpaid debts back in it; the list is cleaned", () => {
  const { rt, trip, front, loanOf, setDebt } = setup("PEN");
  front("e1", 100, "USD", 60);
  assert.equal(loanOf("e1").currency, "PEN");
  setDebt(" pen, usd ,PEN");
  assert.equal(rt.rows("Trips").find((t) => t.id === trip.id).debt_currency, "PEN,USD");
  assert.equal(loanOf("e1").currency, "USD");
  assert.equal(Number(loanOf("e1").amount), 60);
  assert.throws(() => setDebt("PEN,dollars"));
});

// A dinner listed at CRC 51,500 and charged USD 100 (Charges.gs: amount/currency = charged, paid_* = listed), half for the group.
function chargedDinner(rt, trip, group) {
  rt.api("setExchangeRate", { currency: "CRC", month: "2026-12", rate: 0.0075 });   // CRC 51,500 ≈ PEN 386.25 ≈ USD 96.56 at the month's rate
  const e = { id: "d1", type: "expense", date: "2026-12-11", amount: 100, currency: "USD", paid_amount: 51500, paid_currency: "CRC", category_id: "cat-a", description: "dinner", paid_by: "me", status: "confirmed", source: "manual", trip_id: trip.id };
  rt.run(`ensureEntriesChargeColumns_(); appendRowObject('Entries', ${JSON.stringify(e)});`);
  rt.api("saveEntrySplits", { entryId: "d1", splits: [{ friend_id: group.id, amount: 50 }] });
}

test("an expense charged in the debt currency owes the group what the card charged, not the month's rate", () => {
  const { rt, trip, group, loanOf } = setup("USD");
  chargedDinner(rt, trip, group);
  assert.equal(loanOf("d1").currency, "USD");
  assert.equal(Number(loanOf("d1").amount), 50, "half of the USD 100 the card charged");
});

test("with the listed currency among the group's, the debt stays in it; an old month's-rate debt is corrected", () => {
  const { rt, trip, group, loanOf, setDebt } = setup("CRC,USD");
  chargedDinner(rt, trip, group);
  assert.equal(loanOf("d1").currency, "CRC");
  assert.equal(Number(loanOf("d1").amount), 25750);
  setDebt("USD");
  assert.equal(Number(loanOf("d1").amount), 50);
  // A debt converted the old way (month's rate) is put right by the next refresh (the owner's one-time heal runs the same).
  rt.run(`updateRowFields_('Loans', '${loanOf("d1").id}', { amount: 48.28 });`);
  rt.run(`refreshAllTripGroupDebts_();`);
  assert.equal(Number(loanOf("d1").amount), 50);
});

test("charged in another of the group's currencies: the debt stays in it, at the charged amount", () => {
  const { rt, trip, group, loanOf } = setup("USD,PEN");   // others convert into USD
  rt.api("setExchangeRate", { currency: "CRC", month: "2026-12", rate: 0.0075 });
  const e = { id: "s1", type: "expense", date: "2026-12-11", amount: 380, currency: "PEN", paid_amount: 51500, paid_currency: "CRC", category_id: "cat-a", description: "soles card", paid_by: "me", status: "confirmed", source: "manual", trip_id: trip.id };
  rt.run(`ensureEntriesChargeColumns_(); appendRowObject('Entries', ${JSON.stringify(e)});`);
  rt.api("saveEntrySplits", { entryId: "s1", splits: [{ friend_id: group.id, amount: 190 }] });
  assert.equal(loanOf("s1").currency, "PEN");
  assert.equal(Number(loanOf("s1").amount), 190);
});

test("a debt in its own currency is never rewritten by a refresh", () => {
  const { rt, front, loanOf } = setup("PEN,USD");
  front("e1", 100, "USD", 60);
  rt.run(`updateRowFields_('Loans', '${loanOf("e1").id}', { amount: 55 });`);   // edited by hand
  rt.run(`refreshAllTripGroupDebts_();`);
  assert.equal(Number(loanOf("e1").amount), 55);
});

test("two debts waiting for the same rate are ONE waiting line, counted twice (Elena, testers 2.109)", () => {
  const { front, detail } = setup("PEN");
  front("e1", 1000, "MNT", 400);
  front("e2", 2000, "MNT", 800);
  const d = detail();
  assert.equal(d.group.waiting.length, 1, JSON.stringify(d.group.waiting));
  assert.deepEqual(JSON.parse(JSON.stringify(d.group.waiting[0])), { currency: "MNT", month: "2026-12", count: 2 });
  const need = d.missingRates.find((n) => n.currency === "MNT");
  assert.equal(need.count, 4, "two expenses + two group debts still count as four");
});

test("a debt currency typed by hand (\"usd pen\") is read tidied, and the trip saves again (testers 2.109)", () => {
  const { rt, trip, setDebt, detail } = setup();
  const sheet = rt.svc.ss.getSheetByName("Trips");
  const col = sheet.rows[0].indexOf("debt_currency");
  const r = sheet.rows.findIndex((row) => row[0] === trip.id);
  sheet.rows[r][col] = "usd pen";
  rt.run("noteDataChange_()");
  assert.equal(detail().group.debtCurrencies.join(","), "USD,PEN");
  const listed = rt.api("listTrips", {}).find((t) => t.id === trip.id);
  assert.equal(listed.debt_currency, "USD,PEN", "the phone gets the tidied list");
  setDebt("usd pen");   // what an older phone sent back: accepted and stored tidied
  assert.equal(rt.rows("Trips").find((t) => t.id === trip.id).debt_currency, "USD,PEN");
  setDebt(" eur;  usd,EUR ");
  assert.equal(rt.rows("Trips").find((t) => t.id === trip.id).debt_currency, "EUR,USD");
});

test("an unknown debt currency is refused by name, in both languages (testers 2.109)", () => {
  const { rt, trip, setDebt } = setup();
  assert.throws(() => setDebt("PEN,XYZ"), /"XYZ" is not a currency the app knows/);
  assert.throws(() => setDebt("PE"), /"PE" is not a currency/);
  assert.equal(rt.rows("Trips").find((t) => t.id === trip.id).debt_currency || "", "", "nothing saved");
  rt.api("setLanguage", { lang: "es" });
  assert.throws(() => setDebt("XYZ"), /«XYZ» no es una moneda/);
});
