// "Confirm all ready" safety fixes (security review, 2026-11-28; owner approved): a payment of an income saved as "Not received yet"
// is never confirmed as new income in bulk (bots and the app's confirm-many), the button confirms only what its offer counted and
// only once, an exchange's halves go together, Link all never links an entry put back in Needs review, long descriptions never push
// the question off, and the answer never offers "undo" it cannot keep. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const SECRET = "test-relay-secret-0123456789abcdef";

function waApp() {
  const { rt, data } = freshApp({ small: true });
  rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET);
  rt.svc.props.set("REVIEW_BOT", "whatsapp");
  rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00");
  const sent = [];
  let out = 0, inId = 0;
  rt.state.fetchHandler = (url, opts) => {
    if (String(url).endsWith("/send")) { sent.push(JSON.parse(opts.payload).message); return { messages: [{ id: "wamid.out" + (++out) }] }; }
    return { ok: true, result: { message_id: 1 } };
  };
  const post = (msg) => {
    rt.ctx.__body = JSON.stringify({ whatsapp: Object.assign({ id: "wamid.in" + (++inId), from: "51900000000", timestamp: Math.floor(Date.now() / 1000) }, msg), relay_secret: SECRET });
    return JSON.parse(rt.run("doPost({ postData: { contents: __body } }).getContent()"));
  };
  const text = (t) => post({ type: "text", text: t });
  const tap = (id, contextId) => post({ type: "interactive", reply_id: id, context_id: contextId });
  const entry = (id) => rt.rows("Entries").find((e) => e.id === id);
  const body = (m) => (m.text && m.text.body) || (m.interactive && m.interactive.body.text) || "";
  const last = () => body(sent[sent.length - 1]);
  const allButton = () => {
    const m = [...sent].reverse().find((x) => x.type === "interactive" && x.interactive.action.buttons && x.interactive.action.buttons.some((b) => /^waall:/.test(b.reply.id)));
    return m && m.interactive.action.buttons.find((b) => /^waall:/.test(b.reply.id));
  };
  rt.rows("Entries").filter((e) => e.status === "pending").forEach((e) => rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'status', 'confirmed')`));
  const cat = (type) => rt.rows("Categories").find((c) => c.type === type);
  const pm = data.pms.find((p) => p.type !== "investment").id;
  let n = 0;
  const add = (fields) => {
    const id = fields.id || "safe-" + (++n);
    rt.run(`appendRowObject('Entries', ${JSON.stringify(Object.assign({ id, type: "expense", date: today(), amount: 10 + n, currency: "PEN", category_id: cat("expense").id, description: "Taxi " + id, payment_method_id: pm, paid_by: "me", status: "pending", source: "email", created_at: "2026-11-01T10:00:" + String(10 + n).padStart(2, "0") }, fields))}); bumpVersion_('ENTRIES_VERSION');`);
    return id;
  };
  return { rt, sent, text, tap, entry, last, allButton, add, cat, pm, body };
}

// An income saved as "Not received yet" from a person (IncomeWaiting.gs), still owed 100.
function waitingIncome(a) {
  a.rt.api("getMeta");
  const person = a.rt.api("addPayor", { name: "Client Test" });
  a.rt.api("createEntry", { type: "income", date: "2026-10-05", amount: 100, currency: "PEN", category_id: "", description: "Design job", paid_by: person.id, payment_method_id: "", income_waiting: true });
  return person;
}

test("the payment of an income saved as 'Not received yet' is never confirmed as new income by Confirm all (words or button)", () => {
  const a = waApp();
  waitingIncome(a);
  const pay = a.add({ type: "income", amount: 100, category_id: a.cat("income").id, description: "Transfer received" });
  const t1 = a.add({}), t2 = a.add({});
  a.text("pendientes");
  const btn = a.allButton();
  assert.ok(btn);
  assert.match(a.sent.map(a.body).join("\n"), /2 of the 3 waiting are ready/);
  a.tap(btn.reply.id);
  assert.equal(a.entry(pay).status, "pending", "kept: its own card asks 'Income I was waiting for'");
  assert.equal(a.entry(t1).status, "confirmed");
  assert.equal(a.entry(t2).status, "confirmed");
  assert.match(a.last(), /1 is a payment you were expecting: confirm it on its own message/);
  a.text("confirm all");
  assert.equal(a.entry(pay).status, "pending");
  assert.match(a.last(), /Nothing is ready to confirm yet/);
  assert.match(a.last(), /a payment you were expecting/);
});

test("the app's confirm-many keeps it too, with the reason 'waiting'", () => {
  const a = waApp();
  waitingIncome(a);
  const pay = a.add({ type: "income", amount: 100, category_id: a.cat("income").id, description: "Transfer received" });
  const other = a.add({ type: "income", amount: 99, category_id: a.cat("income").id, description: "Other money" });
  const res = a.rt.api("confirmEntries", { items: [{ id: pay }, { id: other }] });
  assert.deepEqual(res.confirmed, [other]);
  assert.deepEqual(res.kept, [{ id: pay, reason: "waiting" }]);
  assert.equal(a.entry(pay).status, "pending");
});

test("the button confirms only what its offer counted, only once; an old or expired button confirms nothing", () => {
  const a = waApp();
  const t1 = a.add({}), t2 = a.add({});
  a.text("pendientes");
  const btn = a.allButton();
  assert.match(btn.reply.id, /^waall:k:[0-9a-f]{12}$/);
  const late = a.add({ created_at: "2026-11-01T10:00:00" });   // became ready after the offer, even if older
  a.tap(btn.reply.id);
  assert.equal(a.entry(t1).status, "confirmed");
  assert.equal(a.entry(t2).status, "confirmed");
  assert.equal(a.entry(late).status, "pending", "not in the offer");
  a.tap(btn.reply.id);
  assert.match(a.last(), /already confirmed with this button/);
  assert.equal(a.entry(late).status, "pending");
  a.add({});
  a.tap("waall:2026-11-01T10:00:59");   // a button from before the short code
  assert.match(a.last(), /old list/);
  a.text("pendientes");
  const again = a.allButton();
  a.rt.run(`CacheService.getScriptCache().remove('botca-' + ${JSON.stringify(again.reply.id.slice(8))})`);
  a.tap(again.reply.id);
  assert.match(a.last(), /old list/);
  assert.equal(a.entry(late).status, "pending");
});

test("an exchange is confirmed only with both halves ready; otherwise both stay waiting", () => {
  const a = waApp();
  const tr = a.cat("transfer").id;
  a.rt.run("ensureColumn_('Entries', 'exchange_pair'); ensureEntriesExchangeColumn_(); ensureEntriesToPaymentMethodColumn_();");
  const out1 = a.add({ type: "transfer", amount: 370, currency: "PEN", category_id: tr, to_payment_method_id: "", exchange_pair: "px-1", exchange: "1" });
  const in1 = a.add({ type: "transfer", amount: 100, currency: "USD", category_id: "", payment_method_id: "", to_payment_method_id: a.pm, exchange_pair: "px-1", exchange: "1" });
  const t1 = a.add({}), t2 = a.add({});
  a.text("confirm all");
  assert.equal(a.entry(out1).status, "pending", "its other half has no category");
  assert.equal(a.entry(in1).status, "pending");
  assert.equal(a.entry(t1).status, "confirmed");
  assert.match(a.last(), /1 half of a currency exchange whose other half needs a look/);
  a.rt.run(`setEntryField_(${JSON.stringify(in1)}, 'category_id', ${JSON.stringify(tr)})`);
  a.text("confirm all");
  assert.equal(a.entry(out1).status, "confirmed");
  assert.equal(a.entry(in1).status, "confirmed");
  assert.ok(t2);
});

test("long or multi-line descriptions are shortened in the list; the undo hint is never the part cut", () => {
  const a = waApp();
  const long = "COMPRA EN ESTABLECIMIENTO MUY LARGO SAC LIMA PERU\n• Fake line · PEN 1.00 " + "X".repeat(400);
  for (let i = 0; i < 12; i++) a.add({ description: long });
  a.text("confirm all");
  const answer = a.last();
  assert.match(answer, /Confirmed 12:/);
  assert.match(answer, /Write “undo” to put them all back in Needs review\.$/);
  assert.doesNotMatch(answer, /\n• Fake line/, "a line break in a description never makes a list line");
  answer.split("\n").filter((l) => l.startsWith("• ")).forEach((l) => assert.ok(l.length <= 70, l));
  assert.equal(a.rt.run("botListShort_('ab\\ncd  ef', 40)"), "ab cd ef");
  // The list gives way, the head and the question stay.
  a.rt.ctx.__lines = Array.from({ length: 10 }, (_, i) => "• line " + i + " " + "y".repeat(150));
  const fit = a.rt.run("botFitList_('Head', __lines, '\\n\\nQuestion?', 1024)");
  assert.ok(fit.length <= 1024);
  assert.match(fit, /^Head\n/);
  assert.match(fit, /Question\?$/);
  assert.match(fit, /…and \d+ more/);
});

test("a batch too big to keep for 'undo' says so instead of offering it", () => {
  const a = waApp();
  a.add({}); a.add({});
  a.rt.run("BOT_UNDO_CELL_MAX_ = 10");
  a.text("confirm all");
  assert.match(a.last(), /too big to put back with “undo”/);
  assert.doesNotMatch(a.last(), /Write “undo”/);
  a.text("deshacer");
  assert.doesNotMatch(a.last(), /waiting again/);
});

test("a typed split part reads its amount like every typed amount", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(rt.run("splitPartAmount_({ num: '45,50', pct: false }, { amount: 100 })"), 45.5);
  assert.equal(rt.run("splitPartAmount_({ num: '1,234', pct: false }, { amount: 2000 })"), 1234);
  assert.equal(rt.run("splitPartAmount_({ num: '12.5', pct: false }, { amount: 100 })"), 12.5);
  assert.equal(rt.run("splitPartAmount_({ num: '1,2,3', pct: false }, { amount: 100 })"), null);
});

// ---- the grouped Programmed-item question ----
const month = today().slice(0, 7);
function planWorld() {
  const channels = require("../harness/channels");
  const { linkTelegram } = require("./helpers");
  const { rt } = freshApp({ entries: 20 });
  rt.run(`appendRowObject('Categories', { id: 'cat-sal', name: 'PM salary', type: 'income', icon: '', color: '#ccc', parent_id: '' });`);
  rt.run(`deleteRowsWhere_('Entries', function () { return true; });`);
  rt.run(`deleteRowsWhere_('Recurring Expenses', function () { return true; });`);
  rt.run(`appendRowObject('Recurring Expenses', { id: 'rec-sal', description: 'Salary', category_id: 'cat-sal', amount: 9800, currency: 'PEN', frequency: 'monthly', day: 3, active: 'true', start_date: '${month}-01' });`);
  const world = channels.attach(rt);
  linkTelegram(rt, Number(world.TG_CHAT));
  rt.run(`appendRowObject('Entries', { id: 'pend-sal', type: 'income', date: '${month}-28', amount: 9800, currency: 'PEN', category_id: 'cat-sal', description: 'Pay Prueba', paid_by: 'me', status: 'pending', source: 'email', created_at: '${month}-28T10:00:00' });`);
  rt.run(`appendRowObject('Entries', { id: 'pend-x', type: 'income', date: '${month}-28', amount: 50, currency: 'PEN', category_id: 'cat-sal', description: 'Gift Prueba', paid_by: 'me', status: 'pending', source: 'email', created_at: '${month}-28T10:00:01' });`);
  const entry = (id) => JSON.parse(rt.run(`JSON.stringify(getEntryById_('${id}'))`));
  const lastBot = () => [...world.chat].reverse().find((c) => c.who === "bot");
  const ask = () => [...world.chat].reverse().find((c) => c.who === "bot" && (c.buttons || []).some((b) => /^palink:/.test(b.id)));
  return { rt, world, entry, lastBot, ask };
}

test("after 'deshacer', the old Link all links nothing (the entry is back in Needs review)", () => {
  const w = planWorld();
  w.world.telegramSend({ text: "confirmar todos" });
  const q = w.ask();
  assert.ok(q);
  const linkAll = q.buttons[0].id;
  const confirmedMsg = [...w.world.chat].reverse().find((c) => c.who === "bot" && /Confirmed 2/.test(c.text || ""));
  w.world.telegramSend({ text: "deshacer", to: confirmedMsg.id });
  assert.equal(w.entry("pend-sal").status, "pending");
  w.world.telegramSend({ tap: linkAll, to: q.id });
  assert.equal(w.entry("pend-sal").recurring_expense_id || "", "");
  assert.match(w.lastBot().text, /Nothing to link anymore/);
});

test("each grouped question is answered once: No, then Link all or One by one, changes nothing more", () => {
  const w = planWorld();
  w.world.telegramSend({ text: "confirm all" });
  const q = w.ask();
  const token = q.buttons[0].id.split(":")[1];
  w.world.telegramSend({ tap: "pano:" + token, to: q.id });
  assert.match(w.lastBot().text, /nothing was linked/);
  w.world.telegramSend({ tap: "palink:" + token, to: q.id });
  assert.match(w.lastBot().text, /already answered/);
  assert.equal(w.entry("pend-sal").recurring_expense_id || "", "");
  const before = w.world.chat.length;
  w.world.telegramSend({ tap: "paone:" + token, to: q.id });
  assert.ok(!w.world.chat.slice(before).some((c) => (c.buttons || []).some((b) => /^plink:/.test(b.id))), "no questions sent again");
});

test("the grouped question keeps its last line with very long names", () => {
  const w = planWorld();
  w.rt.run(`setEntryField_('pend-sal', 'description', ${JSON.stringify("PAGO DE HABERES ".repeat(30) + "\nline")})`);
  w.world.telegramSend({ text: "confirm all" });
  const q = w.ask();
  assert.match(q.text, /Link them\? Each then counts once in Projections, and the missing tags are added\.$/);
  assert.ok(q.text.split("\n").every((l) => l.length < 200));
});

// Re-check by the security tester (2026-11-28): three gaps left by the first fixes.
test("an income with no account that matches a waiting one is kept too, by the bots and confirmEntries", () => {
  const a = waApp();
  waitingIncome(a);
  const pay = a.add({ type: "income", amount: 100, category_id: a.cat("income").id, description: "Transfer received", payment_method_id: "" });
  const t1 = a.add({}), t2 = a.add({});
  a.text("confirm all");
  assert.equal(a.entry(pay).status, "pending", "would count the income twice");
  assert.equal(a.entry(t1).status, "confirmed");
  assert.equal(a.entry(t2).status, "confirmed");
  const res = a.rt.api("confirmEntries", { items: [{ id: pay }] });
  assert.deepEqual(res.kept, [{ id: pay, reason: "waiting" }]);
  const listed = a.rt.api("listPendingEntries").find((e) => e.id === pay);
  assert.ok(listed && listed.waiting_hold && !listed.waiting_match, "the app is told to keep it out of its bulk confirm");
});

test("a Confirm-all button with no code is an old list, never 'everything ready'", () => {
  const a = waApp();
  const t1 = a.add({}), t2 = a.add({});
  a.tap("waall:");
  assert.match(a.last(), /old list/);
  assert.equal(a.entry(t1).status, "pending");
  assert.equal(a.entry(t2).status, "pending");
});

test("confirmEntries keeps a lone half of a currency exchange; both halves together are confirmed", () => {
  const a = waApp();
  const tr = a.cat("transfer") ? a.cat("transfer").id : a.cat("expense").id;
  a.rt.run("ensureColumn_('Entries', 'exchange_pair'); ensureEntriesExchangeColumn_(); ensureEntriesToPaymentMethodColumn_();");
  const out1 = a.add({ type: "transfer", amount: 370, currency: "PEN", category_id: tr, exchange_pair: "xp-1", exchange: "1", to_payment_method_id: "" });
  const in1 = a.add({ type: "transfer", amount: 100, currency: "USD", category_id: tr, exchange_pair: "xp-1", exchange: "1", payment_method_id: "", to_payment_method_id: a.pm });
  const lone = a.rt.api("confirmEntries", { items: [{ id: out1 }] });
  assert.deepEqual(lone.confirmed, []);
  assert.deepEqual(lone.kept, [{ id: out1, reason: "exchangeHalf" }]);
  assert.equal(a.entry(out1).status, "pending");
  const both = a.rt.api("confirmEntries", { items: [{ id: out1 }, { id: in1 }] });
  assert.deepEqual(both.confirmed.sort(), [out1, in1].sort());
});
