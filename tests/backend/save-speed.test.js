// Speed inside one save (2026-11-30): while saveEntryAll runs, each row's place, each tab's column names and the rows of Loans and
// Settlements are remembered (Api.gs, withSaveMemo_). A confirm went to the Sheet 65 times, an edit 39. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
function measure(rt, action, payload) {
  rt.resetStats(); rt.stats.bySheet = {};
  const out = rt.api(action, payload);
  const st = { reads: rt.stats.reads, cells: rt.stats.cellsRead, bySheet: rt.stats.bySheet };
  delete rt.stats.bySheet;
  return { out, st };
}
function warm() {
  const { rt } = freshApp();
  rt.api("getMeta"); rt.api("getStartupBundle");
  return rt;
}

test("a confirm from Needs review and an edit go to the Sheet far less often, and still save what was asked", () => {
  const rt = warm();
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const pend = rt.rows("Entries").find((e) => e.status === "pending" && e.type === "expense");
  const c = measure(rt, "saveEntryAll", { kind: "confirm", id: pend.id, fields: { category_id: cat.id } });
  assert.ok(c.st.reads <= 35, "confirm reads " + c.st.reads + " " + JSON.stringify(c.st.bySheet));
  assert.ok((c.st.bySheet["Loans"] || 0) <= 1, "Loans read once at most: " + c.st.bySheet["Loans"]);
  const after = rt.rows("Entries").find((e) => e.id === pend.id);
  assert.equal(after.status, "confirmed");
  assert.equal(after.category_id, cat.id);
  const mine = rt.rows("Entries").find((e) => e.status === "confirmed" && e.type === "expense" && e.paid_by === "me" && e.id !== pend.id);
  const u = measure(rt, "saveEntryAll", { kind: "update", id: mine.id, fields: { amount: 77.7 }, tag_ids: [] });
  assert.ok(u.st.reads <= 30, "edit reads " + u.st.reads + " " + JSON.stringify(u.st.bySheet));
  assert.equal(Number(rt.rows("Entries").find((e) => e.id === mine.id).amount), 77.7);
});

test("a confirm of a friend-paid expense still makes the friend's debt; a confirm with a split still makes the shares", () => {
  const rt = warm();
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const friend = rt.rows("Friends")[0];
  const pend = rt.rows("Entries").filter((e) => e.status === "pending" && e.type === "expense");
  rt.api("saveEntryAll", { kind: "confirm", id: pend[0].id, fields: { category_id: cat.id, paid_by: friend.id } });
  assert.ok(rt.rows("Loans").some((l) => l.entry_id === pend[0].id && l.friend_id === friend.id), "friend-paid: a debt");
  rt.api("saveEntryAll", { kind: "confirm", id: pend[1].id, fields: { category_id: cat.id, paid_by: "me" }, splits: [{ friend_id: friend.id, amount: 1 }] });
  assert.ok(rt.rows("Loans").some((l) => l.entry_id === pend[1].id && l.direction === "they_owe_me"), "split: the friend owes their share");
});

test("inside a save, a row moved by a deletion is found again, and a column added mid-save is seen", () => {
  const rt = warm();
  const out = plain(rt.run(`(function () {
    return withSaveMemo_(function () {
      var all = getAllRows('Entries');
      var target = all[all.length - 1].id, first = all[0].id;
      var a = getEntryById_(target);
      deleteEntry_(first);   // every row below moves up one
      var b = getEntryById_(target);
      var before = getHeaders(sheetRaw_('Entries')).length;
      var sh = headerSheet_('Entries');
      sh.getRange(1, getHeaders(sh).length + 1).setValue(headerAdded_('speed_probe_col'));
      var after = getHeaders(sheetRaw_('Entries'));
      return { a: a && a.id, b: b && b.id, target: target, grew: after.length === before + 1 && after.indexOf('speed_probe_col') !== -1 };
    });
  })()`));
  assert.equal(out.a, out.target);
  assert.equal(out.b, out.target, "found again after the rows moved");
  assert.ok(out.grew, "the new column is seen");
});
