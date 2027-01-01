// Regression tests for the 2026-10-05 fixes outside loans: income account,
// Telegram discard guard, alerts only counted when Telegram says ok,
// automation failure isolation + alerts.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today, linkTelegram } = require("./helpers");

test("manual income keeps its 'Received at' account (paid_by is a payor id)", () => {
  const { rt, data } = freshApp();
  const e = rt.api("createEntry", {
    type: "income", date: today(), amount: 500, currency: "PEN",
    category_id: data.cats.find((c) => c.type === "income").id,
    description: "Salary", paid_by: data.payors[0].id, payment_method_id: data.pms[3].id
  });
  assert.equal(e.payment_method_id, data.pms[3].id);
  assert.equal(rt.rows("Entries").find((x) => x.id === e.id).payment_method_id, data.pms[3].id);
});

test("an expense paid by a friend still has no payment method", () => {
  const { rt, data } = freshApp();
  const e = rt.api("createEntry", {
    type: "expense", date: today(), amount: 30, currency: "PEN",
    category_id: data.cats.find((c) => c.type === "expense").id,
    description: "Friend paid", paid_by: data.friends[0].id, payment_method_id: data.pms[3].id
  });
  assert.equal(e.payment_method_id, "");
});

function pendingEntry(rt, data) {
  return data.entries.find((e) => e.status === "pending");
}
const tapDiscard = (rt, chatId, entryId, n = 1) =>
  rt.rawPost(JSON.stringify({ update_id: 9000 + n, callback_query: { id: "cb" + n, data: "discard:" + entryId, message: { chat: { id: chatId }, message_id: 77 } } }));

test("Telegram Discard removes a PENDING entry", () => {
  const { rt, data } = freshApp();
  const chat = linkTelegram(rt);
  const p = pendingEntry(rt, data);
  tapDiscard(rt, chat, p.id);
  assert.equal(rt.rows("Entries").find((e) => e.id === p.id), undefined);
});

test("a late Telegram Discard tap does NOT delete an entry already confirmed in the app", () => {
  const { rt, data } = freshApp();
  const chat = linkTelegram(rt);
  const p = pendingEntry(rt, data);
  rt.api("updateEntry", { id: p.id, fields: { category_id: data.cats.find((c) => c.type === "expense").id } });
  rt.api("confirmEntry", { id: p.id });
  assert.equal(rt.rows("Entries").find((e) => e.id === p.id).status, "confirmed");

  tapDiscard(rt, chat, p.id, 2);

  assert.ok(rt.rows("Entries").find((e) => e.id === p.id), "confirmed entry must survive");
  const sent = rt.svc.fetchLog.map((f) => f.options.payload).join(" ");
  assert.match(sent, /Already confirmed/);
});

test("a Discard tap from someone else's chat is ignored", () => {
  const { rt, data } = freshApp();
  linkTelegram(rt, 555);
  const p = pendingEntry(rt, data);
  tapDiscard(rt, 999, p.id, 3);
  assert.ok(rt.rows("Entries").find((e) => e.id === p.id));
});

function overBudgetCategory(rt, data) {
  // Seeded budgets cover the first 12 expense categories; use one with no budget yet.
  const cat = data.cats.filter((c) => c.type === "expense")[14];
  const budget = rt.api("addBudget", { category_id: cat.id, amount: 100, currency: "PEN", period_type: "monthly", thresholds: "75" });
  rt.api("createEntry", {
    type: "expense", date: today(), amount: 90, currency: "PEN", category_id: cat.id,
    description: "Big spend", paid_by: "me", payment_method_id: data.pms[3].id
  });
  return budget;
}
const alertRows = (rt, budgetId) => rt.rows("Budget Alert Log").filter((r) => r.budget_id === budgetId);

test("budget alert is logged as sent when Telegram accepts it", () => {
  const { rt, data } = freshApp();
  linkTelegram(rt);
  const b = overBudgetCategory(rt, data);
  rt.run("checkBudgets()");
  assert.equal(alertRows(rt, b.id).length, 1);
});

test("budget alert is NOT logged as sent when Telegram rejects it (so it retries)", () => {
  const { rt, data } = freshApp();
  linkTelegram(rt);
  rt.state.fetchHandler = () => ({ ok: false, description: "Forbidden: bot was blocked by the user" });
  const b = overBudgetCategory(rt, data);
  rt.run("checkBudgets()");
  assert.equal(alertRows(rt, b.id).length, 0);

  rt.state.fetchHandler = null; // Telegram works again -> the next cycle delivers it
  rt.run("checkBudgets()");
  assert.equal(alertRows(rt, b.id).length, 1);
});

test("cancelling the expense that triggered a budget alert re-arms that alert", () => {
  const { rt, data } = freshApp();
  linkTelegram(rt);
  // The made-up data already has spend in this category, so size the budget
  // so that only the big entry pushes it past 75%.
  const cat = data.cats.filter((c) => c.type === "expense")[14];
  const b = rt.api("addBudget", { category_id: cat.id, amount: 5000, currency: "PEN", period_type: "monthly", thresholds: "75" });
  const spend = (description) => rt.api("createEntry", {
    type: "expense", date: today(), amount: 4500, currency: "PEN", category_id: cat.id,
    description, paid_by: "me", payment_method_id: data.pms[3].id
  });
  spend("Big spend");
  rt.run("checkBudgets()");
  assert.equal(alertRows(rt, b.id).length, 1);

  const entry = rt.rows("Entries").find((e) => e.description === "Big spend");
  rt.api("discardEntry", { id: entry.id });
  rt.run("checkBudgets()");
  assert.equal(alertRows(rt, b.id).length, 0);

  spend("Again");
  rt.run("checkBudgets()");
  assert.equal(alertRows(rt, b.id).length, 1);
});

test("one failing automation step does not stop the others, and the owner is alerted", () => {
  const { rt } = freshApp();
  linkTelegram(rt);
  rt.run(`
    var __ran = [];
    pingWebApp_ = function () {};
    processEmails = function () { __ran.push('emails'); return { unparsed: 2, errors: 0, unparsedSubjects: ['Bank notice'] }; };
    pollTelegramUpdates = function () { __ran.push('telegram'); throw new Error('boom'); };
    checkBudgets = function () { __ran.push('budgets'); };
    checkOverdueLoans = function () { __ran.push('loans'); };
    backfillInvestmentCategories_ = function () { __ran.push('invest'); };
    scanStatementInbox_ = function () { __ran.push('stmt'); };
    retryStatementInboxNudges_ = function () {};
  `);
  rt.run("runAutomation()");
  assert.deepEqual(JSON.parse(rt.run("JSON.stringify(__ran)")), ["emails", "telegram", "budgets", "loans", "invest", "stmt"]);
  const sent = rt.svc.fetchLog.map((f) => f.options.payload).join(" ");
  assert.match(sent, /automatic check \(every 15 minutes\) ran into a problem/);
  assert.match(sent, /boom/);
  assert.match(sent, /2 could not be read/);
});

test("automation alerts are throttled (not every 15 minutes)", () => {
  const { rt } = freshApp();
  linkTelegram(rt);
  rt.run(`
    pingWebApp_ = function () {}; processEmails = function () { return null; };
    pollTelegramUpdates = function () { throw new Error('boom'); };
    checkBudgets = function () {}; checkOverdueLoans = function () {};
    backfillInvestmentCategories_ = function () {}; scanStatementInbox_ = function () {}; retryStatementInboxNudges_ = function () {};
  `);
  rt.run("runAutomation()"); rt.run("runAutomation()");
  const alerts = rt.svc.fetchLog.filter((f) => /automatic check \(every 15 minutes\) ran into a problem/.test(f.options.payload));
  assert.equal(alerts.length, 1);
});

// ---- Telegram "type transfer" on a received (income) entry; "from none" ----
function pendingYapeReceived(rt, data) {
  const e = rt.api("createEntry", {
    type: "income", date: "2026-10-12", amount: 1, currency: "PEN", category_id: "", description: "Yape de Ana Lo*",
    payment_method_id: data.pms[3].id, paid_by: ""
  });
  rt.run(`updateEntryFields(${JSON.stringify(e.id)}, { status: 'pending' })`);
  return e;
}
const edit = (rt, id, text) => JSON.parse(rt.run(`JSON.stringify(applyEditCommand_(${JSON.stringify(id)}, ${JSON.stringify(text)}))`));
const row = (rt, id) => rt.rows("Entries").find((e) => e.id === id);

test("income -> 'type transfer': the receiving account becomes the To end, From stays empty", () => {
  const { rt, data } = freshApp();
  const e = pendingYapeReceived(rt, data);
  edit(rt, e.id, "type transfer");
  const after = row(rt, e.id);
  assert.equal(after.type, "transfer");
  assert.equal(after.to_payment_method_id, data.pms[3].id, "money landed in the account it was received at");
  assert.equal(after.payment_method_id, "", "the From end is not guessed");
});

test("'from none' clears the From end, 'to none' clears the To end; an unknown name still fails", () => {
  const { rt, data } = freshApp();
  const e = rt.api("createEntry", { type: "transfer", date: "2026-10-12", amount: 5, currency: "PEN", category_id: "", payment_method_id: data.pms[3].id, to_payment_method_id: data.pms[2].id, paid_by: "me" });
  const r1 = edit(rt, e.id, "from None");
  assert.doesNotMatch(r1.message || "", /Couldn't apply/);
  assert.equal(row(rt, e.id).payment_method_id, "");
  assert.equal(row(rt, e.id).to_payment_method_id, data.pms[2].id);
  edit(rt, e.id, "to none");
  assert.equal(row(rt, e.id).to_payment_method_id, "");
  assert.match(edit(rt, e.id, "from Nonexistent Bank").message, /I didn.t understand/);
});

test("the income-transfer move round-trips: transfer -> 'type income' receives at the To account", () => {
  const { rt, data } = freshApp();
  const e = pendingYapeReceived(rt, data);
  edit(rt, e.id, "type transfer");
  edit(rt, e.id, "type income");
  const after = row(rt, e.id);
  assert.equal(after.type, "income");
  assert.equal(after.payment_method_id, data.pms[3].id);
  assert.equal(after.to_payment_method_id, "");
});

test("an expense -> 'type transfer' still keeps its account as the From end", () => {
  const { rt, data } = freshApp();
  const e = rt.api("createEntry", { type: "expense", date: "2026-10-12", amount: 1, currency: "PEN", category_id: data.cats.find((c) => c.type === "expense").id, payment_method_id: data.pms[3].id, paid_by: "me" });
  rt.run(`updateEntryFields(${JSON.stringify(e.id)}, { status: 'pending' })`);
  edit(rt, e.id, "type transfer");
  const after = row(rt, e.id);
  assert.equal(after.payment_method_id, data.pms[3].id);
  assert.equal(after.to_payment_method_id || "", "");
});

test("a background check that finds the app busy saving is skipped quietly, and reported in plain words only after about an hour", () => {
  const { rt } = freshApp();
  linkTelegram(rt);
  rt.run(`
    pingWebApp_ = function () {};
    pollTelegramUpdates = function () {};
    scanStatementInbox_ = function () {};
    retryStatementInboxNudges_ = function () {};
    var __emails = 0;
    processEmails = function () { __emails++; return { created: 0, unparsed: 0, errors: 0, unparsedSubjects: [] }; };
    LockService.getScriptLock = function () {
      return { tryLock: function () { return false; }, waitLock: function () { throw new Error('Lock timeout'); }, releaseLock: function () {}, hasLock: function () { return false; } };
    };
  `);
  const sentText = () => rt.svc.fetchLog.map((f) => f.options.payload).join(" ");
  for (let i = 0; i < 3; i++) {
    rt.svc.props.set("HEAVY_STEPS_LAST_AT", "0");
    rt.run("runAutomation()");
  }
  assert.equal(rt.run("__emails"), 0, "the e-mail check stood down");
  assert.doesNotMatch(sentText(), /problem|Lock timeout/, "nothing is said for a busy moment");
  rt.svc.props.set("HEAVY_STEPS_LAST_AT", "0");
  rt.run("runAutomation()");
  assert.match(sentText(), /budgets: skipped for about an hour because the app stayed busy/);
  assert.doesNotMatch(sentText(), /Lock timeout/);
});
