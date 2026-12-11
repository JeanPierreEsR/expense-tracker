// Home → Edit → Change → Split (owner, 2026-12-10: "pay every shared expense 60-40 with my partner"): several expenses shared with one or
// more friends at once, each divided on its own the "+" form's way, with the risky ones left alone and an Undo. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function setup() {
  const { rt, data } = freshApp({ entries: 20 });
  const pm = data.pms[3].id;
  const cat = data.cats.find((c) => c.type === "expense"), incomeCat = data.cats.find((c) => c.type === "income");
  const add = (id, extra) => rt.run(`appendRowObject('Entries', ${JSON.stringify(Object.assign({ id, type: "expense", date: today(), amount: 100, currency: "PEN", category_id: cat.id, description: id, paid_by: "me", status: "confirmed", source: "manual", payment_method_id: pm }, extra))});`);
  const ana = rt.api("addFriend", { name: "Ana Split" });
  const luis = rt.api("addFriend", { name: "Luis Split" });
  add("bs-1", {}); add("bs-2", { amount: 10.01 }); add("bs-3", { amount: 33.33 });
  add("bs-income", { type: "income", category_id: incomeCat.id });
  add("bs-friendpaid", { paid_by: ana.id });
  const splits = (id) => rt.rows("Entry Splits").filter((s) => s.entry_id === id).map((s) => [s.friend_id, Number(s.amount)]).sort();
  const debt = (id, friend) => rt.rows("Loans").filter((l) => l.origin === "entry" && l.entry_id === id && l.friend_id === friend).map((l) => Number(l.amount));
  return { rt, pm, cat, add, ana, luis, splits, debt };
}

test("the backend says it can split in bulk", () => {
  assert.equal(freshApp({ entries: 5 }).rt.api("getMeta", {}).capabilities.entriesBulkSplit, true);
});

test("60 / 40 with one friend: each expense divided on its own, rounded to the cent, a debt for the friend's part", () => {
  const { rt, ana, splits, debt } = setup();
  const res = rt.api("setEntriesSplit", { ids: ["bs-1", "bs-2", "bs-3"], mode: "percent", friends: [ana.id], percents: { [ana.id]: 40 } });
  assert.deepEqual(res.changed.map((c) => c.id).sort(), ["bs-1", "bs-2", "bs-3"]);
  assert.deepEqual(splits("bs-1"), [[ana.id, 40]]);
  assert.deepEqual(splits("bs-2"), [[ana.id, 4]], "10.01 × 40% = 4.004 → 4.00; the person keeps 6.01");
  assert.deepEqual(splits("bs-3"), [[ana.id, 13.33]]);
  assert.deepEqual(debt("bs-1", ana.id), [40], "Ana owes her part");
});

test("several people at once: percentages and Equal", () => {
  const { rt, ana, luis, splits } = setup();
  rt.api("setEntriesSplit", { ids: ["bs-1", "bs-3"], mode: "percent", friends: [ana.id, luis.id], percents: { [ana.id]: 30, [luis.id]: 20 } });
  assert.deepEqual(splits("bs-1"), [[ana.id, 30], [luis.id, 20]].sort());
  rt.api("setEntriesSplit", { ids: ["bs-1", "bs-2"], mode: "equal", friends: [ana.id, luis.id] });
  assert.deepEqual(splits("bs-1"), [[ana.id, 33.33], [luis.id, 33.33]].sort(), "the leftover cent stays with the person");
  assert.deepEqual(splits("bs-2"), [[ana.id, 3.34], [luis.id, 3.34]].sort());
});

test("not shared any more removes the split and its debts", () => {
  const { rt, ana, splits, debt } = setup();
  rt.api("setEntriesSplit", { ids: ["bs-1"], mode: "equal", friends: [ana.id] });
  const res = rt.api("setEntriesSplit", { ids: ["bs-1", "bs-2"], mode: "none" });
  assert.deepEqual(res.changed.map((c) => c.id), ["bs-1"]);
  assert.equal(res.kept.find((k) => k.id === "bs-2").reason, "same");
  assert.deepEqual(splits("bs-1"), []);
  assert.deepEqual(debt("bs-1", ana.id), []);
});

test("left alone with the reason: income, paid by a friend not picked, unknown, a repaid debt (the repayment covered both), a refund", () => {
  const { rt, add, ana, luis, splits } = setup();
  rt.api("setEntriesSplit", { ids: ["bs-1"], mode: "percent", friends: [ana.id], percents: { [ana.id]: 50 } });
  add("bs-repaid", {});
  rt.api("setEntriesSplit", { ids: ["bs-repaid"], mode: "percent", friends: [ana.id], percents: { [ana.id]: 50 } });
  rt.api("recordRepayment", { friend_id: ana.id, direction: "they_owe_me", amount: 100, currency: "PEN", date: today(), payment_method_id: rt.rows("Payment Methods")[0].id });
  rt.run("ensureRefundColumns_();");
  add("bs-refunded", {}); add("bs-refund", { type: "income", refund_of: "bs-refunded" });
  const res = rt.api("setEntriesSplit", { ids: ["bs-1", "bs-income", "bs-friendpaid", "gone", "bs-repaid", "bs-refunded", "bs-refund"], mode: "percent", friends: [luis.id], percents: { [luis.id]: 50 } });
  assert.deepEqual(res.changed, []);
  assert.deepEqual(Object.fromEntries(res.kept.map((k) => [k.id, k.reason])), { "bs-1": "repaid", "bs-income": "type", "bs-friendpaid": "payerNotPicked", gone: "missing", "bs-repaid": "repaid", "bs-refunded": "refund", "bs-refund": "type" });
  assert.deepEqual(splits("bs-repaid"), [[ana.id, 50]], "a repaid one is never touched");
});

test("paid by a friend who is picked: the person's part becomes what they owe that friend; Undo and 'none' follow", () => {
  const { rt, ana, luis, splits } = setup();
  const owe = (id) => rt.rows("Loans").filter((l) => l.origin === "entry" && l.entry_id === id).map((l) => [l.friend_id, l.direction, Number(l.amount)]);
  const res = rt.api("setEntriesSplit", { ids: ["bs-friendpaid", "bs-1"], mode: "percent", friends: [ana.id], percents: { [ana.id]: 40 } });
  assert.deepEqual(res.changed.map((c) => c.id).sort(), ["bs-1", "bs-friendpaid"]);
  assert.deepEqual(owe("bs-friendpaid"), [[ana.id, "i_owe_them", 60]], "Ana paid 100: the person owes her their 60");
  assert.deepEqual(owe("bs-1"), [[ana.id, "they_owe_me", 40]], "the person paid: Ana owes her 40");
  const three = rt.api("setEntriesSplit", { ids: ["bs-friendpaid"], mode: "equal", friends: [ana.id, luis.id] });
  assert.equal(three.changed.length, 1);
  assert.deepEqual(owe("bs-friendpaid"), [[ana.id, "i_owe_them", 33.34]], "Luis's part is only written down: no debt of his");
  rt.api("undoSetEntriesSplit", { changes: three.changed });
  assert.deepEqual(owe("bs-friendpaid"), [[ana.id, "i_owe_them", 60]], "Undo: back to 60 / 40");
  rt.api("setEntriesSplit", { ids: ["bs-friendpaid"], mode: "none" });
  assert.deepEqual(splits("bs-friendpaid"), []);
  assert.deepEqual(owe("bs-friendpaid"), [[ana.id, "i_owe_them", 100]], "not shared: all of it is owed to Ana");
});

test("the trip group: only for that trip's expenses, divided by its number of people", () => {
  const { rt, add, splits } = setup();
  const trip = rt.api("addTrip", { name: "Beach", kind: "trip", start_date: today(), end_date: today() });
  const group = rt.rows("Friends").find((f) => f.trip_id === trip.id);
  add("bs-trip", { trip_id: trip.id });
  const res = rt.api("setEntriesSplit", { ids: ["bs-trip", "bs-1"], mode: "equal", friends: [group.id], group_size: 4 });
  assert.deepEqual(res.changed.map((c) => c.id), ["bs-trip"]);
  assert.equal(res.kept.find((k) => k.id === "bs-1").reason, "groupTrip");
  assert.deepEqual(splits("bs-trip"), [[group.id, 75]], "the group owes three of four shares");
  assert.equal(Number(rt.rows("Trips").find((t) => t.id === trip.id).group_size), 4, "the number becomes the trip's");
});

test("bad requests are refused before anything changes", () => {
  const { rt, ana, luis, splits } = setup();
  assert.throws(() => rt.api("setEntriesSplit", { ids: ["bs-1"], mode: "percent", friends: [ana.id, luis.id], percents: { [ana.id]: 60, [luis.id]: 50 } }), /100/);
  assert.throws(() => rt.api("setEntriesSplit", { ids: ["bs-1"], mode: "equal", friends: [] }), /share|compartir/);
  assert.throws(() => rt.api("setEntriesSplit", { ids: ["bs-1"], mode: "equal", friends: ["nobody"] }), /not found|encontr/i);
  assert.throws(() => rt.api("setEntriesSplit", { ids: ["bs-1"], mode: "odd", friends: [ana.id] }));
  assert.deepEqual(splits("bs-1"), []);
});

test("Undo puts back each expense's own split, but never over a later change or a repayment", () => {
  const { rt, ana, luis, splits } = setup();
  rt.api("setEntriesSplit", { ids: ["bs-3"], mode: "equal", friends: [luis.id] });
  const before3 = splits("bs-3");
  const res = rt.api("setEntriesSplit", { ids: ["bs-1", "bs-2", "bs-3"], mode: "percent", friends: [ana.id], percents: { [ana.id]: 40 } });
  rt.api("setEntriesSplit", { ids: ["bs-2"], mode: "percent", friends: [ana.id], percents: { [ana.id]: 10 } });   // changed again meanwhile
  const undo = rt.api("undoSetEntriesSplit", { changes: res.changed });
  assert.deepEqual(undo.reverted.sort(), ["bs-1", "bs-3"]);
  assert.deepEqual(splits("bs-1"), []);
  assert.deepEqual(splits("bs-3"), before3, "back to what it had (Luis), not just unshared");
  assert.deepEqual(splits("bs-2"), [[ana.id, 1]], "the later change stays");
});

test("a resend gets the first answer (it is in both ONCE lists)", () => {
  const fs = require("fs"), path = require("path");
  const api = fs.readFileSync(path.join(__dirname, "../../backend/Api.gs"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "../../docs/app.js"), "utf8");
  assert.match(api, /setEntriesSplit: 1, undoSetEntriesSplit: 1/);
  assert.match(app, /"setEntriesSplit", "undoSetEntriesSplit",/);
});
