// Speed audit Batch 3 (2026-12-17): one read for many entries — Needs review's "Confirm the N that are ready", the questions after it,
// and the one-time relink repair looked entries up one at a time. Same answers, far fewer trips. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

function waiting(rt, n, extra = () => ({})) {
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const pm = rt.rows("Payment Methods")[0];
  const ids = [];
  for (let i = 0; i < n; i++) {
    const e = Object.assign({ id: "b3-wait-" + i, type: "expense", date: "2026-11-20", amount: 10 + i, currency: "PEN", category_id: cat.id,
      description: "Batch3 " + i, paid_by: "me", payment_method_id: pm.id, status: "pending", source: "email" }, extra(i));
    rt.run(`appendRowObject('Entries', ${JSON.stringify(e)});`);
    ids.push(e.id);
  }
  return ids;
}

test("confirming many waiting entries reads the sheets about once each, not once per entry", () => {
  const { rt } = freshApp();
  const ids = waiting(rt, 25);
  rt.resetStats();
  const out = rt.api("confirmEntries", { items: ids.map((id) => ({ id })) });
  assert.equal(out.confirmed.length, 25);
  assert.ok(rt.stats.reads <= 25 + 12, "reads: " + rt.stats.reads);   // one per entry to find its row for the write, plus a few
  assert.ok(rt.rows("Entries").filter((e) => ids.includes(e.id)).every((e) => e.status === "confirmed"));
});

test("a bill on one of them is still removed; entries with no bill cost no delete pass", () => {
  const { rt } = freshApp({ entries: 20 });
  const ids = waiting(rt, 6);
  rt.run(`ensureEntryBillsSheet_(); appendRowObject('Entry Bills', { id: 'b3-bill', entry_id: '${ids[2]}', bill: '{}' }); appendRowObject('Entry Bills', { id: 'b3-other', entry_id: 'not-these', bill: '{}' });`);
  rt.api("confirmEntries", { items: ids.map((id) => ({ id })) });
  assert.deepEqual(rt.rows("Entry Bills").map((b) => b.entry_id), ["not-these"]);
});

test("getEntriesByIds_: copies of the entries found, missing ids left out, the same whether few or many", () => {
  const { rt } = freshApp({ entries: 20 });
  const all = rt.rows("Entries");
  const few = rt.run(`getEntriesByIds_([${JSON.stringify(all[0].id)}, 'nope'])`);
  assert.deepEqual(Object.keys(few), [all[0].id]);
  const many = rt.run(`getEntriesByIds_(${JSON.stringify(all.slice(0, 5).map((e) => e.id).concat(["nope"]))})`);
  assert.deepEqual(Object.keys(many).sort(), all.slice(0, 5).map((e) => e.id).sort());
  assert.equal(Number(many[all[1].id].amount), Number(all[1].amount));
  const same = rt.run(`withRowsMemo_(function () { var a = getEntriesByIds_(${JSON.stringify(all.slice(0, 3).map((e) => e.id))});
    a[${JSON.stringify(all[0].id)}].amount = 999999; return getEntryById_(${JSON.stringify(all[0].id)}).amount; })`);
  assert.equal(Number(same), Number(all[0].amount), "a copy: changing it changes nothing remembered");
});

test("the one-time relink repair reads Entries at most once, and not at all when there is nothing to relink", () => {
  const { rt } = freshApp();
  rt.api("getMeta");
  rt.resetStats(); rt.stats.bySheet = {};
  rt.run("healRelinkForgivenShares_()");
  assert.equal(rt.stats.bySheet.Entries || 0, 0);
  const l = rt.rows("Loans").find((x) => x.origin === "entry" && x.entry_id && x.status === "outstanding");
  rt.run(`appendRowObject('Loans', ${JSON.stringify(Object.assign({}, l, { id: "b3-kept", status: "forgiven", entry_id: "" }))});`);
  rt.resetStats(); rt.stats.bySheet = {};
  rt.run("healRelinkForgivenShares_()");
  assert.ok((rt.stats.bySheet.Entries || 0) <= 1, "Entries read " + rt.stats.bySheet.Entries + "×");
  assert.equal(rt.rows("Loans").find((x) => x.id === "b3-kept").entry_id, l.entry_id, "relinked as before");
  assert.ok(!rt.rows("Loans").some((x) => x.id === l.id), "the duplicate open debt is gone");
});
