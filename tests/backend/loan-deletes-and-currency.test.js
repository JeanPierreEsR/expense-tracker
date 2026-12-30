// Three loan problems (owner's plan, 2026-12-30): the currency of a debt already repaid or forgiven doesn't change; what was forgiven goes
// with the expense or loan it was forgiven on; the reason or the question says so. Made-up data only. (A delete cut off halfway:
// saves-take-turns.test.js.)
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

function setup() {
  const { rt, data } = freshApp({ entries: 30 });
  const cat = data.cats.find((c) => c.type === "expense").id, pm = data.pms[3].id;
  const f = rt.api("addFriend", { name: "Made-up Ana" }), g = rt.api("addFriend", { name: "Made-up Leo" });
  const expense = (o = {}) => rt.api("saveEntryAll", { kind: "create", fields: Object.assign({ type: "expense", date: "2026-12-01", amount: 100, currency: "PEN", category_id: cat, description: "Made-up dinner", paid_by: "me", payment_method_id: pm }, o), splits: [{ friend_id: f.id, amount: 40 }] }).id;
  const loans = () => rt.rows("Loans").filter((l) => l.friend_id === f.id);
  const x = { rt, cat, pm, f, g, expense, loans };
  x.loan = (id) => loans().find((l) => l.entry_id === id);
  x.pay = (loanId, amount) => rt.api("recordRepayment", { friend_id: f.id, direction: "they_owe_me", amount, currency: "PEN", date: "2026-12-02", payment_method_id: pm, allocations: [{ loan_id: loanId, amount }] });
  x.forgive = (loanId, amount) => rt.api("forgiveLoan", { id: loanId, amount, category_id: cat, date: "2026-12-03" });
  x.edit = (id, fields, splits = [{ friend_id: f.id, amount: 40 }]) => rt.api("saveEntryAll", { kind: "update", id, fields, splits });
  x.entry = (id) => rt.rows("Entries").find((e) => e.id === id);
  x.forgaveEntries = () => rt.rows("Entries").filter((e) => /^Forgave/.test(e.description) && /Made-up Ana/.test(e.description));
  x.repayments = () => { const mine = new Set(loans().map((l) => l.id)); return rt.rows("Settlements").filter((s) => mine.has(s.loan_id)); };
  x.check = (id, fields) => rt.api("checkEntryCurrencyChange", { id, fields }).blocked;
  return x;
}

test("currency: refused once repaid, with the amount and the repayment to open; nothing changes", () => {
  const x = setup(), id = x.expense();
  x.pay(x.loan(id).id, 40);
  const b = x.check(id, { currency: "USD" });
  assert.equal(b.reason, "repaid");
  assert.equal(b.friend_id, x.f.id);
  assert.ok(x.entry(b.transfer_entry_id), "the repayment's entry");
  assert.match(b.text, /Made-up Ana already repaid PEN 40\.00/);
  assert.throws(() => x.edit(id, { currency: "USD", description: "Changed" }), /already repaid/);
  assert.equal(x.entry(id).currency, "PEN");
  assert.equal(x.entry(id).description, "Made-up dinner");
  assert.equal(x.loan(id).currency, "PEN");
  assert.equal(x.loan(id).status, "repaid");
});

test("currency: the repayment pointed at another loan, or deleted, lets it change", () => {
  for (const how of ["move", "delete"]) {
    const x = setup(), id = x.expense(), other = x.expense({ description: "Made-up lunch" });
    x.pay(x.loan(id).id, 40);
    const line = x.rt.api("getFriendRepaymentHistory", { friendId: x.f.id }).repayments.find((r) => r.transfer_entry_id === x.check(id, { currency: "USD" }).transfer_entry_id);
    assert.ok(line, "the button finds it in the history");
    if (how === "move") x.rt.api("reassignRepayment", { id: line.id, loan_ids: [x.loan(other).id], amount: 40, date: "2026-12-02", payment_method_id: x.pm });
    else x.rt.api("deleteRepayment", { id: line.id });
    assert.equal(x.check(id, { currency: "USD" }), null);
    x.edit(id, { currency: "USD" });
    assert.equal(x.loan(id).currency, "USD");
    assert.equal(x.loan(id).status, "outstanding");
    assert.equal(x.loan(other).status, how === "move" ? "repaid" : "outstanding");
    assert.equal(x.loan(other).currency, "PEN");
  }
});

test("currency: refused once partly forgiven; free when nothing was repaid; other edits of a repaid expense go on", () => {
  const x = setup(), id = x.expense();
  x.edit(id, { currency: "USD" });
  assert.equal(x.loan(id).currency, "USD");
  x.edit(id, { currency: "PEN" });
  x.forgive(x.loan(id).id, 15);
  const b = x.check(id, { currency: "USD" });
  assert.equal(b.reason, "forgiven");
  assert.equal(b.transfer_entry_id, "");
  assert.match(b.text, /PEN 15\.00/);
  assert.throws(() => x.edit(id, { currency: "USD" }), /forgiven/);
  assert.equal(x.check(id, { currency: "PEN", amount: 120 }), null);
  x.edit(id, { currency: "PEN", description: "Made-up supper" });
  assert.equal(x.entry(id).description, "Made-up supper");
});

test("currency: Telegram refuses it too, with the reason, and still applies the rest", () => {
  const x = setup(), id = x.expense();
  linkTelegram(x.rt);
  x.pay(x.loan(id).id, 40);
  const say = (text) => JSON.parse(x.rt.run(`JSON.stringify(applyEditCommand_(${JSON.stringify(id)}, ${JSON.stringify(text)}))`));
  assert.match(say("currency USD").message, /already repaid PEN 40\.00/);
  assert.equal(x.entry(id).currency, "PEN");
  assert.equal(x.loan(id).currency, "PEN");
  const r = say("currency USD, note Made-up brunch");
  assert.match(r.message, /already repaid/);
  assert.equal(x.entry(id).currency, "PEN");
});

test("delete: what was forgiven goes with the expense, and the question names it", () => {
  const x = setup(), id = x.expense();
  x.forgive(x.loan(id).id, 15);
  assert.equal(x.forgaveEntries().length, 1);
  assert.deepEqual(x.rt.api("getEntryRepaymentLinks", { id }).forgivenToo, [{ friend: "Made-up Ana", currency: "PEN", direction: "they_owe_me", amount: 15 }]);
  x.rt.api("discardEntry", { id });
  assert.equal(x.forgaveEntries().length, 0);
  assert.equal(x.loans().length, 0);
  assert.equal(x.entry(id), undefined);
});

test("delete: 25 repaid and 15 forgiven asks about the 25, and follows the answer", () => {
  for (const how of ["keep", "cancel"]) {
    const x = setup(), id = x.expense();
    x.pay(x.loan(id).id, 25);
    x.forgive(x.loan(id).id, 15);
    const links = x.rt.api("getEntryRepaymentLinks", { id });
    assert.equal(links.refunds.length, 1);
    assert.equal(links.refunds[0].total, 25);
    assert.equal(links.forgivenToo[0].amount, 15);
    x.rt.api("discardEntry", { id, repayments: how });
    assert.equal(x.forgaveEntries().length, 0);
    assert.equal(x.repayments().length, 0);
    if (how === "cancel") assert.equal(x.loans().length, 0);
    else {
      assert.equal(x.loans().length, 1);
      assert.equal(x.loans()[0].direction, "i_owe_them");
      assert.equal(Number(x.loans()[0].amount), 25);
    }
  }
});

test("delete: a plain loan takes what was forgiven on it, and says how much", () => {
  const x = setup();
  const r = x.rt.api("addLoan", { friend_id: x.f.id, direction: "they_owe_me", amount: 100, currency: "PEN", date: "2026-12-01", payment_method_id: x.pm });
  const id = (r.loan || r).id;
  x.forgive(id, 40);
  const info = x.rt.api("getLoanDeleteInfo", { id });
  assert.equal(info.forgiven, 40);
  assert.equal(info.direction, "they_owe_me");
  assert.equal(info.hasRepayments, false);
  x.rt.api("deleteLoan", { id });
  assert.equal(x.forgaveEntries().length, 0);
  assert.equal(x.loans().length, 0);
});

test("delete: another expense's forgiveness is never touched", () => {
  const x = setup(), id = x.expense(), other = x.expense({ description: "Made-up lunch" });
  x.forgive(x.loan(id).id, 15);
  x.forgive(x.loan(other).id, 40);
  x.rt.api("discardEntry", { id });
  assert.equal(x.forgaveEntries().length, 1);
  assert.equal(x.loan(other).status, "forgiven");
});
