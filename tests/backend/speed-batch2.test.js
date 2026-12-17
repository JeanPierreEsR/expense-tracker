// Speed audit Batch 2 (2026-12-17): saves remember what they read. The stale-memory alarm (tests/harness) stops any test where a write
// reaches a tab whose rows are still remembered; these tests cover the new shortcuts' answers. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

test("a row looked up from the remembered rows is a copy: changing it changes nothing remembered", () => {
  const { rt } = freshApp({ entries: 20 });
  const e = rt.rows("Entries").find((x) => x.type === "expense");
  const after = rt.run(`withRowsMemo_(function () {
    var a = getEntryById_(${JSON.stringify(e.id)}); a.amount = 999999;
    return [getEntryById_(${JSON.stringify(e.id)}).amount, getAllRows('Entries').filter(function (r) { return r.id === ${JSON.stringify(e.id)}; })[0].amount];
  })`);
  assert.deepEqual(Array.from(after, Number), [Number(e.amount), Number(e.amount)]);
});

test("the refund check reads one column inside a save and finds refunds kept on entries and on friends' debts", () => {
  const { rt } = freshApp({ entries: 20 });
  const [a, b, c] = rt.rows("Entries").filter((x) => x.type === "expense").map((x) => x.id);
  rt.run(`ensureRefundColumns_(); updateRowFields_('Entries', ${JSON.stringify(b)}, { refund_of: ${JSON.stringify(a)} })`);
  assert.equal(rt.run(`anyRefundOf_(${JSON.stringify(a)})`), true);
  assert.equal(rt.run(`anyRefundOf_(${JSON.stringify(c)})`), false);
  assert.equal(rt.run(`withRowsMemo_(function () { return anyRefundOf_(${JSON.stringify(a)}); })`), true);
  rt.resetStats();
  rt.run(`MEMO_IN_SAVE_ = true; try { withRowsMemo_(function () { anyRefundOf_(${JSON.stringify(c)}); }); } finally { MEMO_IN_SAVE_ = false; }`);
  assert.ok(rt.stats.cellsRead < rt.rows("Entries").length * 3, "a column, not the whole tab");
  const loanFree = rt.rows("Entries").filter((x) => x.type === "expense")[3].id;
  rt.run(`appendRowObject('Loans', { id: 'ln-rf', friend_id: 'f-x', direction: 'they_owe_me', amount: 5, currency: 'PEN', origin: 'entry', refund_of: ${JSON.stringify(loanFree)} })`);
  const links = rt.api("getEntryRepaymentLinks", { id: loanFree });
  assert.ok(links.purchaseRefunds && links.purchaseRefunds.amount > 0, "a refund kept on a friend's debt still counts");
});

test("ending a budget and applying the best projection methods do not re-read their tab for each item", () => {
  const { rt } = freshApp();
  const ids = rt.rows("Budgets").map((b) => b.id);
  rt.resetStats(); rt.stats.bySheet = {};
  rt.api("endBudgets", { ids });
  assert.ok((rt.stats.bySheet["Budget History"] || 0) <= 2, "Budget History read " + rt.stats.bySheet["Budget History"] + "×");
  rt.resetStats(); rt.stats.bySheet = {};
  rt.api("applyBestProjectionMethods", {});
  assert.ok((rt.stats.bySheet["Categories"] || 0) <= 4, "Categories read " + rt.stats.bySheet["Categories"] + "×");
});
