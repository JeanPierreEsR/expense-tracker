// An overdue reminder counts only what the debts both ways with the same person leave owed, as the Loans tab does (owner,
// 2026-12-09: "Overdue: You owe Ana PEN 36.60" arrived although a later purchase shared with her meant she owed him more).
// backend/Loans.gs loanNetRemainingById_. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const setup = () => {
  const { rt } = freshApp({ small: true });
  const friend = rt.api("addFriend", { name: "Pat Test" });
  const loan = (direction, amount, date, due, currency = "PEN") =>
    rt.api("addLoan", { friend_id: friend.id, direction, amount, currency, date, due_date: due || "2099-12-31" });   // (a far date: a new copy gives a cash loan its own due date)
  const loanNotices = () => (rt.svc.ss.getSheetByName("Notices") ? rt.rows("Notices") : []).filter((n) => n.kind === "loan" && n.text.includes("Pat Test"));
  const balance = () => rt.api("listLoanBalances", {}).find((b) => b.friend_id === friend.id);
  return { rt, friend, loan, loanNotices, balance };
};

test("an overdue debt fully cancelled by a later debt the other way: no reminder, no ⚠️, not overdue on the person's screen", () => {
  const { rt, friend, loan, loanNotices, balance } = setup();
  const mine = loan("i_owe_them", 36.6, "2020-01-01", "2020-02-01");
  loan("they_owe_me", 50, "2020-01-15");
  rt.run("checkOverdueLoans()");
  assert.equal(loanNotices().length, 0, "no reminder");
  assert.equal(balance().has_overdue, false, "no ⚠️ on the Loans tab");
  const detail = JSON.parse(rt.run(`JSON.stringify(getFriendLoanDetail(${JSON.stringify(friend.id)}))`));
  assert.equal(detail.find((l) => l.id === mine.id).overdue, false);
});

test("partly cancelled: the reminder names only what is left", () => {
  const { rt, loan, loanNotices, balance } = setup();
  loan("i_owe_them", 100, "2020-01-01", "2020-02-01");
  loan("they_owe_me", 30, "2020-01-15");
  rt.run("checkOverdueLoans()");
  const n = loanNotices();
  assert.equal(n.length, 1);
  assert.ok(n[0].text.includes("70.00"), n[0].text);
  assert.equal(balance().has_overdue, true);
});

test("the oldest debt is cancelled first", () => {
  const { rt, loan, loanNotices } = setup();
  loan("i_owe_them", 40, "2020-01-01", "2020-02-01");
  loan("i_owe_them", 40, "2020-03-01", "2020-04-01");
  loan("they_owe_me", 40, "2020-05-01");
  rt.run("checkOverdueLoans()");
  const n = loanNotices();
  assert.equal(n.length, 1, "only the newer one is still owed");
  assert.ok(n[0].text.includes(rt.run("botDate_('2020-04-01')")), n[0].text);
});

test("a debt the other way in another currency cancels nothing", () => {
  const { rt, loan, loanNotices } = setup();
  loan("i_owe_them", 36.6, "2020-01-01", "2020-02-01");
  loan("they_owe_me", 500, "2020-01-15", null, "USD");
  rt.run("checkOverdueLoans()");
  assert.equal(loanNotices().length, 1);
});

test("a reminder already shown goes away once a later debt the other way cancels it", () => {
  const { rt, loan, balance } = setup();
  loan("i_owe_them", 36.6, "2020-01-01", "2020-02-01");
  rt.run("checkOverdueLoans()");
  const shown = () => JSON.stringify(rt.run("JSON.stringify(listNotices())")).includes("Pat Test");
  assert.equal(shown(), true);
  loan("they_owe_me", 36.6, "2020-01-15");
  rt.run("checkOverdueLoans()");
  assert.equal(balance(), undefined, "settled on the Loans tab");
  assert.equal(shown(), false, "the notice is closed");
});
