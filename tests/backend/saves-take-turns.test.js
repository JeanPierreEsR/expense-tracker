// Saves take turns, and a save cut off halfway is finished by its repeat (2026-12-30). Google runs several requests at once (two phones,
// the app and a bot, the e-mail check), and can stop one in the middle. Here a second run of the same backend, with its own memory,
// works on the same pretend Sheet at every step of the first one; and a save is stopped at every write, then sent again with the same
// ids, as the phone does. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"), path = require("path"), vm = require("vm"), crypto = require("crypto");
const { createRuntime, ACCESS_CODE } = require("../harness/gas-runtime");
const { seedData } = require("../harness/seed");
const { linkTelegram, bcpEmail } = require("./helpers");

const BACKEND = process.env.BACKEND_DIR || path.join(__dirname, "..", "..", "backend");
const DAY = "2026-12-02";
const uuid = () => crypto.randomUUID();
const copy = (v) => (v instanceof Date ? new Date(v.getTime()) : v);
const code = fs.readdirSync(BACKEND).filter((f) => f.endsWith(".gs")).sort().map((f) => new vm.Script(fs.readFileSync(path.join(BACKEND, f), "utf8"), { filename: f }));

// ---- one lock for every run, and a hook on each read / write of a sheet ----
let holder = null, hook = null;
const lockOf = (who) => ({ getScriptLock: () => ({
  tryLock() { if (holder !== null && holder !== who) return false; holder = who; return true; },
  waitLock() { if (!this.tryLock()) throw new Error("Lock timeout"); },
  hasLock: () => holder === who, releaseLock() { if (holder === who) holder = null; } }) });
function hookSheets(proto) {
  if (proto.hooked) return;
  proto.hooked = true;
  const fire = (sheet, write) => { const h = hook; if (h && !sheet.appending) h(sheet.name, write); };
  ["_read", "_write", "deleteRows", "deleteRow"].forEach((name) => {
    const real = proto[name];
    proto[name] = function (...a) { fire(this, name !== "_read"); return real.apply(this, a); };
  });
  const append = proto.appendRow;   // one step at Google: the row's place is chosen as it lands
  proto.appendRow = function (v) { fire(this, true); this.appending = true; try { return append.call(this, v); } finally { this.appending = false; } };
}

// ---- one made-up Sheet, copied for every run ----
const base = (() => {
  const rt = createRuntime();
  seedData(rt, { entries: 60, months: 3, friends: 3, loans: 8, recurring: 2 });
  const cat = rt.rows("Categories").find((c) => c.type === "expense").id, pms = rt.rows("Payment Methods").filter((p) => p.type === "debit");
  const shared = new Set(rt.rows("Entry Splits").map((s) => s.entry_id).concat(rt.rows("Loans").map((l) => l.entry_id)));
  const all = rt.rows("Entries").filter((e) => e.type === "expense" && !shared.has(e.id));
  const waiting = all.filter((e) => e.status === "pending").slice(-3);
  waiting.forEach((e) => rt.api("updateEntry", { id: e.id, fields: { category_id: cat, payment_method_id: pms[0].id } }));
  const loan = rt.rows("Loans").find((l) => l.status === "outstanding" && l.direction === "they_owe_me" && l.currency === "PEN" && l.origin === "entry");
  const money = rt.api("createEntry", { type: "income", date: DAY, amount: 25, currency: "PEN", description: "Made-up money in", status: "pending", payment_method_id: pms[0].id });
  const out = rt.api("createEntry", { type: "expense", date: DAY, amount: 45, currency: "PEN", description: "Made-up money out", category_id: cat, payment_method_id: pms[0].id });
  const split = rt.api("saveEntryAll", { kind: "create", fields: { type: "expense", date: DAY, amount: 60, currency: "PEN", description: "Made-up shared", paid_by: "me", category_id: cat, payment_method_id: pms[0].id }, splits: [{ friend_id: loan.friend_id, amount: 20 }] });
  const ids = { cat, pm: pms[0].id, pm2: pms[1].id, x: waiting.map((e) => e.id), early: all.find((e) => e.status === "confirmed").id, loan: loan.id, friend: loan.friend_id,
    money: money.id, out: out.id, split: rt.rows("Entries").find((e) => e.description === "Made-up shared").id };
  assert.ok(split && ids.x.length === 3 && ids.pm2);
  const sheets = [...rt.svc.ss.sheets].map(([n, s]) => ({ n, rows: s.rows, textCols: [...s.textCols], lastCol: s.lastCol, frozen: s.frozen }));
  return { ids, sheets, props: [...rt.svc.props.entries()], known: new Set(JSON.stringify(sheets).match(/[0-9a-f-]{36}/g)) };
})();
const I = base.ids;

function world() {
  const rt = createRuntime(), ss = rt.svc.ss;
  base.sheets.forEach((s) => { const sh = ss.getSheetByName(s.n) || ss.insertSheet(s.n); Object.assign(sh, { rows: s.rows.map((r) => r.map(copy)), textCols: new Set(s.textCols), lastCol: s.lastCol, frozen: s.frozen }); });
  rt.svc.props.clear(); base.props.forEach(([k, v]) => rt.svc.props.set(k, v)); rt.svc.cache.clear();
  linkTelegram(rt);
  rt.sent = [];
  rt.state.fetchHandler = (url, o) => { if (/sendMessage/.test(url)) rt.sent.push(String((o && o.payload) || "")); return { ok: true, result: /getUpdates/.test(url) ? [] : { message_id: 1 } }; };
  ss.memoProbe = null;   // (the stale-memory alarm judges one run's memory; here two runs write)
  holder = null; hook = null;
  hookSheets(ss.getSheetByName("Entries").constructor.prototype);
  rt.ctx.LockService = lockOf("first");
  rt.other = () => {   // a second run: the same Sheet, its own memory
    const ctx = vm.createContext({ console, Date, JSON, Math, Number, String, Object, Array, Error, RegExp, parseInt, parseFloat, isNaN, ...rt.svc, LockService: lockOf("other") });
    code.forEach((s) => s.runInContext(ctx));
    return ctx;
  };
  return rt;
}
const post = (ctx, body) => { ctx.__b = JSON.stringify(body); return JSON.parse(vm.runInContext("doPost({ postData: { contents: __b } }).getContent()", ctx)); };
const save = (action, payload) => (ctx) => post(ctx, { accessCode: ACCESS_CODE, action, payload });
const tap = (what, id) => (ctx) => post(ctx, { update_id: crypto.randomInt(1e9), callback_query: { id: "cb", data: what + ":" + id, message: { chat: { id: 555 }, message_id: 1 } } });
const timer = (ctx) => { vm.runInContext("runAutomation()", ctx); return { ok: true }; };

// What the money tabs hold: made-up new ids and times left out, a blank cell the same as no column.
function state(rt) {
  return ["Entries", "Entry Splits", "Entry Tags", "Loans", "Settlements", "Loan Installments"].map((t) => {
    const sh = rt.svc.ss.getSheetByName(t), [head, ...rows] = sh ? sh.rows : [[]];
    return [t].concat(rows.filter((r) => r.some((v) => v !== "")).map((r) => JSON.stringify(Object.fromEntries(head.map((h, i) => [h, r[i]]).filter(([h, v]) => v !== "" && v !== undefined && !/_at$/.test(h))))
      .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, (id) => (base.known.has(id) ? id : "new"))).sort()).join("\n");
  }).join("\n\n");
}

// `b` runs whole at each step of `a`. The Sheet must end as if they had gone one after the other (or `b` was told "busy" and did nothing).
function atOnce(a, b, prep) {
  const start = () => { const rt = world(); if (prep) prep(rt); return rt; };
  const ends = [[a, b], [b, a], [a]].map((order) => { const rt = start(); order.forEach((f, i) => { const r = f(i ? rt.other() : rt.ctx); if (order.length > 1 || i === 0) assert.ok(r, "ran"); }); return state(rt); });
  let steps = 0;
  { const rt = start(); hook = () => steps++; a(rt.ctx); hook = null; }
  assert.ok(steps > 3);
  const wrong = [];
  for (let n = 1; n <= steps; n++) {
    const rt = start(), other = rt.other();
    let k = 0, waited = false;
    hook = () => { if (++k !== n) return; const h = hook; hook = null; waited = holder === "first"; b(other); hook = h; };
    a(rt.ctx); hook = null;
    const end = state(rt);
    if (end !== ends[0] && end !== ends[1] && !(waited && end === ends[2])) wrong.push(n);
    assert.equal(holder, null, "the turn is given back (step " + n + ")");
  }
  assert.deepEqual(wrong, [], "steps of " + steps + " that left a wrong Sheet");
}

const del = (id) => save("deleteEntries", { ids: [id] }), discard = (id) => save("discardEntry", { id });
const confirm = (id) => save("saveEntryAll", { _requestId: uuid(), kind: "confirm", id, fields: { category_id: I.cat } });
const edit = (id) => save("updateEntry", { id, fields: { description: "Edited", amount: 77 } });
const bulk = save("confirmEntries", { items: I.x.map((id) => ({ id })) });
const repay = () => save("recordRepayment", { _requestId: uuid(), client_id: uuid(), friend_id: I.friend, direction: "they_owe_me", amount: 15, currency: "PEN", date: DAY, payment_method_id: I.pm });
const forgive = () => save("forgiveLoan", { client_id: uuid(), id: I.loan, category_id: I.cat, date: DAY });
const mail = (rt) => { rt.svc.props.set("FEATURES", "gmail,keepawake"); bcpEmail(rt, { amount: "33.30", merchant: "Made-up Cafe", op: "C-1" }); };

[
  ["confirm / delete an earlier entry", confirm(I.x[2]), del(I.early)],
  ["edit / delete an earlier entry", edit(I.x[2]), del(I.early)],
  ["edit / discard an earlier entry", edit(I.x[2]), discard(I.early)],
  ["discard / discard an earlier entry", discard(I.x[2]), discard(I.early)],
  ["delete / discard", del(I.early), discard(I.x[2])],
  ["confirm many / delete an earlier entry", bulk, del(I.early)],
  ["confirm many / discard on Telegram", bulk, tap("discard", I.x[1])],
  ["discard on Telegram / delete an earlier entry", tap("discard", I.x[2]), del(I.early)],
  ["the same discard twice", discard(I.x[2]), discard(I.x[2])],
  ["forgive / repay", forgive(), repay()],
  ["repay / forgive", repay(), forgive()]
].forEach(([name, a, b]) => test("two saves at once: " + name, () => atOnce(a, b)));
test("a save during the bank e-mail check never lands on another entry", () => atOnce(timer, del(I.early), mail));

// ---- cut off at every write, then sent again ----
function cutOff(a, prep) {
  const ready = () => { const rt = world(); if (prep) { prep(rt); rt.ctx = rt.other(); } return rt; };
  let clean, writes = 0;
  { const rt = ready(); hook = (s, w) => { if (w) writes++; }; const r = a(rt.ctx); hook = null; assert.ok(r.ok, r.error); clean = state(rt); }
  assert.ok(writes > 1);
  const wrong = [];
  // "one": that write fails and the save goes on to its own clean-up; "all": Google stops the run there.
  for (const all of [false, true]) for (let n = 1; n <= writes; n++) {
    const rt = ready(); let k = 0, dead = false;
    hook = (s, w) => { if (dead) throw new Error("stopped"); if (w && ++k === n) { dead = all; throw new Error("stopped at " + s); } };
    a(rt.ctx); hook = null; holder = null;   // (Google gives the lock back when a run ends)
    const r = a(rt.other());
    if (!r.ok || state(rt) !== clean) wrong.push((all ? "all" : "one") + " from write " + n + (r.ok ? "" : ": " + r.error));
  }
  assert.deepEqual(wrong, []);
}
const once = (action, p) => save(action, Object.assign({ _requestId: uuid() }, p));
const sides = { date: DAY, out: { payment_method_id: I.pm, amount: 370, currency: "PEN" }, in: { payment_method_id: I.pm2, amount: 100, currency: "USD" } };
const conv = (p) => Object.assign({ friend_id: I.friend, direction: "they_owe_me", currency: "PEN", date: DAY, payment_method_id: I.pm }, p);
[
  ["a currency exchange", once("recordCurrencyExchange", { client_id: uuid(), ...sides })],
  ["a currency exchange made from a waiting entry", once("recordCurrencyExchange", { ...sides, out: { payment_method_id: I.pm, amount: 77, currency: "PEN" }, pending_entry_id: I.x[0], pending_leg: "out" })],
  ["forgiving a whole loan", forgive()],
  ["forgiving part of a loan", save("forgiveLoan", { client_id: uuid(), id: I.loan, amount: 5, category_id: I.cat, date: DAY })],
  ["a bank loan", once("saveBankLoan", { friend_name: "Made-up Bank", amount: 200, currency: "PEN", date: "2026-01-05", payment_method_id: I.pm, description: "Made-up loan",
    installments: [{ due_date: "2026-02-05", principal: 100, interest: 10, fees: 2 }, { due_date: "2026-03-05", principal: 100, interest: 7, fees: 2 }] })],
  ["a new loan", once("addLoan", conv({ client_id: uuid(), amount: 30 }))],
  ["a repayment over several loans", once("recordRepayment", conv({ client_id: uuid(), amount: 90 }))],
  ["a repayment of more than was owed", once("recordRepayment", conv({ client_id: uuid(), amount: 5000, overpay_category_id: "" }))],
  ["an entry turned into a loan", once("convertEntryToLoan", conv({ entry_id: I.out, amount: 45 }))],
  ["a shared expense turned into a loan", once("convertEntryToLoan", conv({ entry_id: I.split, amount: 60 }))],
  ["money that arrived turned into a repayment", once("convertEntryToRepayment", conv({ entry_id: I.money, amount: 25, overpay_pending_ok: true }))]
].forEach(([name, a]) => test("cut off halfway, sent again: " + name + " ends as if nothing had happened", () => cutOff(a)));

// Deletes (2026-12-30): the debt goes first and the entry last, so the same delete sent again finds what is left.
const owedBy = (rt) => rt.rows("Loans").find((l) => l.entry_id === I.split);
const paid = (amount) => (rt) => rt.api("recordRepayment", { friend_id: I.friend, direction: "they_owe_me", amount, currency: "PEN", date: DAY, payment_method_id: I.pm, allocations: [{ loan_id: owedBy(rt).id, amount }] });
const forgave = (amount) => (rt) => rt.api("forgiveLoan", { id: owedBy(rt).id, amount, category_id: I.cat, date: DAY });
const both = (rt) => { paid(12)(rt); forgave(8)(rt); };
let repaymentId = "";
const delRepayment = (ctx) => save("deleteRepayment", { id: repaymentId })(ctx);
const remember = (f) => (rt) => { f(rt); repaymentId = rt.rows("Settlements").find((s) => s.loan_id === owedBy(rt).id).id; };
[
  ["a shared expense", discard(I.split)],
  ["a shared expense partly forgiven", discard(I.split), forgave(8)],
  ["a shared expense repaid, repayment kept", save("discardEntry", { id: I.split, repayments: "keep" }), paid(20)],
  ["a shared expense repaid, repayment cancelled", save("discardEntry", { id: I.split, repayments: "cancel" }), paid(20)],
  ["a shared expense repaid and forgiven, kept", save("discardEntry", { id: I.split, repayments: "keep" }), both],
  ["a shared expense repaid and forgiven, cancelled", save("discardEntry", { id: I.split, repayments: "cancel" }), both],
  ["several at once, one of them shared", once("deleteEntries", { ids: [I.split, I.early] })],
  ["a repayment", delRepayment, remember(paid(20))],
  ["a repayment, the rest forgiven", delRepayment, remember(both)]
].forEach(([name, a, prep]) => test("a delete cut off halfway, sent again: " + name, () => cutOff(a, prep)));

test("turning an entry into a loan never leaves the money in neither place, wherever it stops", () => {
  const a = once("convertEntryToLoan", conv({ entry_id: I.out, amount: 45 }));
  for (let n = 1; ; n++) {
    const rt = world(); let k = 0, dead = false;
    hook = (s, w) => { if (dead) throw new Error("stopped"); if (w && ++k === n) { dead = true; throw new Error("stopped"); } };
    a(rt.ctx); hook = null; holder = null;
    if (!dead) { assert.ok(n > 3); break; }
    assert.ok(rt.rows("Entries").some((e) => e.id === I.out) || rt.rows("Loans").some((l) => Number(l.amount) === 45), "stopped at write " + n);
  }
});

// ---- the turn itself ----
test("another save has the turn: the app is told busy, a bot says so in plain words, and nothing changes", () => {
  const rt = world(), before = state(rt);
  holder = "someone";
  const r = edit(I.x[0])(rt.ctx);
  assert.equal(r.code, "busy");
  ["confirm", "discard"].forEach((what) => {
    rt.sent.length = 0;
    tap(what, I.x[0])(rt.ctx);
    assert.equal(rt.sent.length, 1, what);
    assert.match(rt.sent[0], /busy with another change|ocupada con otro cambio/);
  });
  assert.equal(state(rt), before);
  assert.equal(holder, "someone", "the other save keeps its turn");
  holder = null;
  assert.ok(edit(I.x[0])(rt.ctx).ok);
  tap("confirm", I.x[0])(rt.ctx);
  assert.equal(rt.rows("Entries").find((e) => e.id === I.x[0]).status, "confirmed");
  assert.equal(holder, null);
});

test("a save that fails gives the turn back", () => {
  const rt = world();
  assert.ok(!save("forgiveLoan", { id: "nothing" })(rt.ctx).ok);
  assert.equal(holder, null);
});

test("looking and slow outside work never hold the turn; every other action does, a new one included", () => {
  const rt = world(), takes = (a) => rt.run("takesTurn_(" + JSON.stringify(a) + ")");
  ["listEntries", "getMeta", "checkEmailsNow", "checkAlertsNow", "previewEntriesDelete", "analyzeStatements", "outlookConnectCheck", "admin_runAutomation", "admin_processEmailsBack"].forEach((a) => assert.equal(takes(a), false, a));
  ["updateEntry", "discardEntry", "confirmEntries", "deleteEntries", "forgiveLoan", "updateSettlement", "deleteTrips", "saveRecurringExpenseSplits", "admin_applyStatementActions", "somethingNew"].forEach((a) => assert.equal(takes(a), true, a));
});

test("rows deleted by hand in the Sheet in the middle of a delete: the chosen entry goes, never the one below", () => {
  const victims = { deleteEntries: del(I.x[1]), discardEntry: discard(I.x[1]) };
  Object.entries(victims).forEach(([name, a]) => {
    const rt = world(), before = rt.rows("Entries").map((e) => e.id);
    const col = rt.sheet("Entries").rows[0].indexOf("id");
    // Someone removes an earlier row right before the last look at the ids, the one made just before the row goes.
    let reads = 0, total = 0;
    { const probe = world(); hook = (s, w) => { if (s === "Entries" && !w && !total) reads++; else if (s === "Entries" && w) total = reads; }; a(probe.ctx); hook = null; }
    const rt2 = world(), sh2 = rt2.sheet("Entries"); let k = 0;
    hook = (s, w) => { if (s === "Entries" && !w && ++k === total) sh2.rows.splice(sh2.rows.findIndex((r) => r[col] === I.early), 1); };
    a(rt2.ctx); hook = null;
    assert.deepEqual(rt2.rows("Entries").map((e) => e.id), before.filter((id) => id !== I.early && id !== I.x[1]), name);
  });
});

test("confirming several looks up where the entries sit once, not once per entry", () => {
  const reads = (howMany) => {
    const rt = world(), ids = [];
    for (let i = 0; i < howMany; i++) ids.push(rt.api("createEntry", { type: "expense", date: DAY, amount: 10 + i, currency: "PEN", description: "Waiting " + i, category_id: I.cat, paid_by: "me", payment_method_id: I.pm }).id);
    rt.run(JSON.stringify(ids) + ".forEach(function (id) { setEntryField_(id, 'status', 'pending'); })");
    let n = 0;
    hook = (s, w) => { if (s === "Entries" && !w) n++; };
    const r = save("confirmEntries", { items: ids.map((id) => ({ id })) })(rt.ctx); hook = null;
    assert.equal(r.data.confirmed.length, howMany);
    ids.forEach((id) => assert.equal(rt.rows("Entries").find((e) => e.id === id).status, "confirmed"));
    return n;
  };
  assert.equal(reads(12), reads(4));
});
