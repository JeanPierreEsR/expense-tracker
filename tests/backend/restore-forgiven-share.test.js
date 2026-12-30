// A shared expense whose friend's share was FORGIVEN, deleted (a statement's "remove it" or Home's delete of several) and restored: the
// forgiven debt is linked back, so the next save of the expense never makes a second, open debt (owner, 2026-12-14). Plus the one-time
// repair of a copy where that already happened. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function setup() {
  const { rt, data } = freshApp({ entries: 20 });
  const pm = data.pms[3].id;
  const cat = data.cats.find((c) => c.type === "expense");
  const shared = rt.api("createEntry", { type: "expense", date: today(), amount: 109.2, currency: "PEN", category_id: cat.id, description: "Protein bars", paid_by: "me", payment_method_id: pm });
  const bea = rt.api("addFriend", { name: "Forgive Bea" });
  rt.api("saveEntrySplits", { entryId: shared.id, splits: [{ friend_id: bea.id, amount: 54.6 }] });
  const loan = rt.rows("Loans").find((l) => l.entry_id === shared.id);
  rt.api("forgiveLoan", { id: loan.id, amount: 54.6, category_id: cat.id, date: today() });
  return { rt, shared, bea, loan };
}
// What a delete of several did until 2026-12-30: the expense went to Recently deleted and its forgiven debt stayed, unlinked. Copies made
// then are still there for 30 days. (Now such an expense is left out: it is deleted on its own, and what was forgiven goes with it.)
function oldDelete(rt, id) {
  rt.run(`(function (id) {
    snapshotEntriesForUndo_([id]);
    deleteRowsWhere_('Entries', function (r) { return r.id === id; });
    deleteRowsWhere_('Entry Splits', function (r) { return r.entry_id === id; });
    getAllRows('Loans').filter(function (l) { return l.entry_id === id; }).forEach(function (l) { updateRowFields_('Loans', l.id, { entry_id: '' }); });
  })(${JSON.stringify(id)})`);
}
const beaLoans = (rt, bea) => rt.rows("Loans").filter((l) => l.friend_id === bea.id);

test("restore links the forgiven debt back; saving the expense again makes no new debt", () => {
  const { rt, shared, bea, loan } = setup();
  oldDelete(rt, shared.id);
  assert.equal(beaLoans(rt, bea).length, 1, "the forgiven debt is kept");
  assert.equal(String(beaLoans(rt, bea)[0].entry_id || ""), "", "…unlinked while its expense is gone");
  rt.api("restoreDeletedEntries", { ids: [shared.id] });
  assert.equal(beaLoans(rt, bea).length, 1);
  assert.equal(beaLoans(rt, bea)[0].entry_id, shared.id, "linked back to the restored expense");
  rt.api("saveEntrySplits", { entryId: shared.id, splits: [{ friend_id: bea.id, amount: 54.6 }] });
  const after = beaLoans(rt, bea);
  assert.equal(after.length, 1, "no second debt");
  assert.equal(after[0].id, loan.id);
  assert.equal(after[0].status, "forgiven");
});

test("the one-time repair links the forgiven debt back and removes the duplicate made before the fix", () => {
  const { rt, shared, bea, loan } = setup();
  oldDelete(rt, shared.id);
  rt.api("restoreDeletedEntries", { ids: [shared.id] });
  // The state the old restore left: the forgiven debt unlinked, and a new open one from the next save.
  rt.run(`updateRowFields_('Loans', ${JSON.stringify(loan.id)}, { entry_id: '' })`);
  rt.api("saveEntrySplits", { entryId: shared.id, splits: [{ friend_id: bea.id, amount: 54.6 }] });
  assert.equal(beaLoans(rt, bea).length, 2, "the duplicate exists");
  assert.equal(beaLoans(rt, bea).filter((l) => l.status === "outstanding").length, 1);
  rt.run("healRelinkForgivenShares_()");
  const after = beaLoans(rt, bea);
  assert.equal(after.length, 1);
  assert.equal(after[0].id, loan.id);
  assert.equal(after[0].entry_id, shared.id);
  rt.run("healRelinkForgivenShares_()");   // twice changes nothing
  assert.equal(beaLoans(rt, bea).length, 1);
});

test("the repair leaves alone an open debt with a repayment, or a different amount", () => {
  const { rt, shared, bea, loan } = setup();
  oldDelete(rt, shared.id);
  rt.api("restoreDeletedEntries", { ids: [shared.id] });
  rt.run(`updateRowFields_('Loans', ${JSON.stringify(loan.id)}, { entry_id: '' })`);
  rt.api("saveEntrySplits", { entryId: shared.id, splits: [{ friend_id: bea.id, amount: 50 }] });
  rt.run("healRelinkForgivenShares_()");
  assert.equal(beaLoans(rt, bea).length, 2, "amounts differ: not the same share, nothing touched");
});

test("deleting several leaves out an expense with something forgiven, and changes nothing on it", () => {
  const { rt, shared, bea } = setup();
  const r = rt.api("deleteEntries", { ids: [shared.id] });
  assert.deepEqual(r.kept, [{ id: shared.id, reason: "repaidLoans" }]);
  assert.equal(beaLoans(rt, bea)[0].entry_id, shared.id);
  assert.equal(beaLoans(rt, bea)[0].status, "forgiven");
});
