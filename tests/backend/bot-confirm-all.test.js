// "Confirm all ready" on the bots (owner, 2026-11-28): after "pendientes" one button confirms every waiting transaction that is ready
// (a category, an amount, no duplicate warning); "confirmar todos" / "confirm all" does the same; the rest stay waiting, named by
// reason; "deshacer" puts them all back. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const SECRET = "test-relay-secret-0123456789abcdef";

function waApp() {
  const { rt } = freshApp({ small: true });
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
  const byDesc = (re) => rt.rows("Entries").filter((e) => e.source === "whatsapp" && re.test(e.description)).pop();
  const body = (m) => (m.text && m.text.body) || (m.interactive && m.interactive.body.text) || "";
  const last = () => body(sent[sent.length - 1]);
  const allButton = () => {
    const m = [...sent].reverse().find((x) => x.type === "interactive" && x.interactive.action.buttons && x.interactive.action.buttons.some((b) => /^waall:/.test(b.reply.id)));
    return m && m.interactive.action.buttons.find((b) => /^waall:/.test(b.reply.id));
  };
  const transport = rt.rows("Categories").find((c) => c.type === "expense" && c.name === "Transport");
  const giveCategory = (e) => tap(`wapick:${e.id}:category:${transport.id}`);
  // The made-up copy may already have waiting entries: they are put aside so each test sees only its own.
  rt.rows("Entries").filter((e) => e.status === "pending").forEach((e) => rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'status', 'confirmed')`));
  return { rt, sent, text, tap, entry, byDesc, last, allButton, giveCategory };
}

test("after 'pendientes' one button confirms only the ready ones; the rest stay waiting and are named; 'deshacer' puts them all back", () => {
  const a = waApp();
  a.text("18 taxi uno");
  a.text("19 taxi dos");
  a.text("25 almuerzo");
  const t1 = a.byDesc(/uno/i), t2 = a.byDesc(/dos/i), lunch = a.byDesc(/almuerzo/i);
  a.giveCategory(t1);
  a.giveCategory(t2);
  a.rt.run(`setEntryField_(${JSON.stringify(lunch.id)}, 'category_id', '')`);
  a.text("pendientes");
  const btn = a.allButton();
  assert.ok(btn, "the button is offered");
  assert.equal(btn.reply.title, a.rt.run("tr_('botAll.button')"));
  assert.ok(btn.reply.title.length <= 20, "fits a WhatsApp button");
  const offer = a.sent.map((m) => (m.interactive && m.interactive.body.text) || "").filter((t) => /2 of the 3 waiting are ready/.test(t)).pop();
  assert.ok(offer, "the offer line is sent");
  // It names the ready ones (owner, 2026-11-30), one per line, and not the one that stays waiting.
  assert.match(offer, /\n• .*uno · PEN/i);
  assert.match(offer, /\n• .*dos · PEN/i);
  assert.doesNotMatch(offer, /almuerzo/i);
  assert.ok(offer.length <= 1024, "fits a WhatsApp button message");

  a.tap(btn.reply.id);
  assert.equal(a.entry(t1.id).status, "confirmed");
  assert.equal(a.entry(t2.id).status, "confirmed");
  assert.equal(a.entry(lunch.id).status, "pending", "no category: stays waiting");
  const answer = a.last();
  assert.match(answer, /Confirmed 2:/);
  assert.match(answer, /1 with no category yet/);
  assert.match(answer, /undo/);

  a.text("deshacer");
  assert.equal(a.entry(t1.id).status, "pending");
  assert.equal(a.entry(t2.id).status, "pending");
  assert.match(a.last(), /2 transactions are waiting again/);
});

test("'confirmar todos' does the same without the list; nothing ready says so and changes nothing", () => {
  const a = waApp();
  a.text("25 almuerzo");
  const lunch = a.byDesc(/almuerzo/i);
  a.rt.run(`setEntryField_(${JSON.stringify(lunch.id)}, 'category_id', '')`);
  a.text("confirmar todos");
  assert.equal(a.entry(lunch.id).status, "pending");
  assert.match(a.last(), /Nothing is ready to confirm yet/);
  assert.equal(a.entry(lunch.id).description, lunch.description, "the words never became its description");
  a.giveCategory(lunch);
  a.text("Confirm all.");
  assert.equal(a.entry(lunch.id).status, "confirmed");
});

test("an old button never confirms a transaction that arrived after its list", () => {
  const a = waApp();
  a.text("18 taxi uno");
  a.text("19 taxi dos");
  a.giveCategory(a.byDesc(/uno/i));
  a.giveCategory(a.byDesc(/dos/i));
  a.text("pendientes");
  const btn = a.allButton();
  a.rt.run("Utilities.sleep(5)");
  a.text("20 taxi tres");
  const late = a.byDesc(/tres/i);
  a.rt.run(`setEntryField_(${JSON.stringify(late.id)}, 'created_at', '2999-12-31T00:00:00')`);
  a.giveCategory(late);
  a.tap(btn.reply.id);
  assert.equal(a.entry(a.byDesc(/uno/i).id).status, "confirmed");
  assert.equal(a.entry(late.id).status, "pending", "it came after the list");
});

test("the button is not offered for a single ready transaction (its own Confirm is enough)", () => {
  const a = waApp();
  a.text("18 taxi uno");
  a.giveCategory(a.byDesc(/uno/i));
  a.text("pendientes");
  assert.equal(a.allButton(), undefined);
});

test("Telegram: the same button and words", () => {
  const { rt } = freshApp({ small: true });
  const chat = linkTelegram(rt);
  rt.rows("Entries").filter((e) => e.status === "pending").forEach((e) => rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'status', 'confirmed')`));
  let mid = 1000, upd = 5000;
  rt.state.fetchHandler = (url) => (/sendMessage/.test(String(url)) ? { ok: true, result: { message_id: ++mid } } : { ok: true, result: true });
  const sent = () => rt.svc.fetchLog.filter((f) => String(f.url).endsWith("/sendMessage")).map((f) => JSON.parse(f.options.payload));
  const say = (text, replyTo) => rt.rawPost(JSON.stringify({ update_id: ++upd, message: Object.assign({ chat: { id: chat }, message_id: ++mid, date: Math.floor(Date.now() / 1000), text }, replyTo ? { reply_to_message: { message_id: replyTo } } : {}) }));
  const sentIds = [];
  rt.state.fetchHandler = (url, opts) => {
    if (!/sendMessage/.test(String(url))) return { ok: true, result: true };
    sentIds.push({ id: ++mid, text: JSON.parse(opts.payload).text });
    return { ok: true, result: { message_id: mid } };
  };
  const tap = (data, messageId) => rt.rawPost(JSON.stringify({ update_id: ++upd, callback_query: { id: "cb" + upd, data, message: { chat: { id: chat }, message_id: messageId } } }));
  const transport = rt.rows("Categories").find((c) => c.type === "expense" && c.name === "Transport");
  // A tiny Transport budget of its own, so the confirm always sets off an alert (the made-up data alone is under every budget early in
  // a month: this failed on 2026-12-01). Any budget already on Transport is removed first.
  rt.run(`deleteRowsWhere_('Budgets', function (b) { return String(b.category_id) === ${JSON.stringify(transport.id)}; });`);
  rt.api("addBudget", { category_id: transport.id, amount: 10, currency: "PEN", period_type: "monthly", start: "always" });
  say("18 taxi uno");
  say("19 taxi dos");
  const mine = rt.rows("Entries").filter((e) => e.source === "telegram" && e.status === "pending");
  assert.equal(mine.length, 2);
  mine.forEach((e) => rt.run(`setEntryField_(${JSON.stringify(e.id)}, 'category_id', ${JSON.stringify(transport.id)})`));
  say("pendientes");
  const offer = sent().reverse().find((m) => m.reply_markup && m.reply_markup.inline_keyboard.some((r) => /^waall:/.test(r[0].callback_data)));
  assert.ok(offer, "offered on Telegram too");
  const data = offer.reply_markup.inline_keyboard.find((r) => /^waall:/.test(r[0].callback_data))[0].callback_data;
  tap(data, 7777);
  mine.forEach((e) => assert.equal(rt.rows("Entries").find((x) => x.id === e.id).status, "confirmed"));
  const answer = sentIds.find((m) => /Confirmed 2:/.test(m.text));
  assert.ok(answer, "the answer lists them");
  // A budget alert came after the answer (the Transport budget above is exceeded): it is now the bot's last message, and a plain
  // "deshacer" still undoes what set it off.
  assert.ok(/(^|\n)(🚨|💡) /.test(sentIds[sentIds.length - 1].text), "an alert came last");
  say("deshacer");
  mine.forEach((e) => assert.equal(rt.rows("Entries").find((x) => x.id === e.id).status, "pending"));
});

test("the words are understood in both languages and never match a lone 'confirm'", () => {
  const { rt } = freshApp({ small: true });
  ["confirmar todos", "Confirmar todos los listos", "aceptar todos", "confirm all", "Accept all!", "confirm all ready"].forEach((t) =>
    assert.equal(rt.run(`botConfirmAllWord_(${JSON.stringify(t)})`), true, t));
  ["confirm", "confirmar", "todos", "confirm all of the lunch"].forEach((t) =>
    assert.equal(rt.run(`botConfirmAllWord_(${JSON.stringify(t)})`), false, t));
});

test("'pendings' (plural) lists the waiting transactions like 'pending', on both bots", () => {
  const a = waApp();
  a.text("18 taxi uno");
  const e = a.byDesc(/uno/i);
  ["pendings", "Pendings", "pending"].forEach((w) => {
    const before = a.sent.length;
    a.text(w);
    const cards = a.sent.slice(before).filter((m) => m.type === "interactive" && m.interactive.action.buttons && m.interactive.action.buttons.some((b) => b.reply.id === "confirm:" + e.id));
    assert.equal(cards.length, 1, w);
  });
  assert.equal(a.entry(e.id).description, e.description, "never taken as its new description");

  const { rt } = freshApp({ small: true });
  const chat = linkTelegram(rt);
  let mid = 1000;
  rt.state.fetchHandler = (url) => (/sendMessage/.test(String(url)) ? { ok: true, result: { message_id: ++mid } } : { ok: true, result: true });
  const waiting = rt.rows("Entries").filter((x) => x.status === "pending").length;
  rt.rawPost(JSON.stringify({ update_id: 9001, message: { chat: { id: chat }, message_id: ++mid, date: Math.floor(Date.now() / 1000), text: "pendings" } }));
  const cards = rt.svc.fetchLog.filter((f) => String(f.url).endsWith("/sendMessage")).map((f) => JSON.parse(f.options.payload))
    .filter((m) => m.reply_markup && m.reply_markup.inline_keyboard[0].some((b) => /^confirm:/.test(b.callback_data)));
  assert.equal(cards.length, Math.min(5, waiting));
});

// ---- the grouped Programmed-item question after Confirm all ready, and alerts that follow an action ----
const { today } = require("./helpers");
const month = today().slice(0, 7);
function planWorld() {
  const channels = require("../harness/channels");
  const { rt } = freshApp({ entries: 20 });
  rt.run(`appendRowObject('Categories', { id: 'cat-sal', name: 'PM salary', type: 'income', icon: '', color: '#ccc', parent_id: '' });`);
  rt.run(`appendRowObject('Categories', { id: 'cat-gift', name: 'PM gift', type: 'income', icon: '', color: '#ccc', parent_id: '' });`);
  rt.run(`deleteRowsWhere_('Entries', function () { return true; });`);
  rt.run(`deleteRowsWhere_('Recurring Expenses', function () { return true; });`);
  rt.run(`appendRowObject('Recurring Expenses', { id: 'rec-sal', description: 'Salary', category_id: 'cat-sal', amount: 9800, currency: 'PEN', frequency: 'monthly', day: 3, active: 'true', start_date: '${month}-01' });`);
  const world = channels.attach(rt);
  linkTelegram(rt, Number(world.TG_CHAT));
  const add = (id, cat, amount, desc) => rt.run(`appendRowObject('Entries', { id: '${id}', type: 'income', date: '${month}-28', amount: ${amount}, currency: 'PEN', category_id: '${cat}', description: '${desc}', paid_by: 'me', status: 'pending', source: 'email', created_at: '${month}-28T10:00:00' });`);
  add("pend-sal", "cat-sal", 9800, "Pay Prueba");
  add("pend-gift", "cat-gift", 50, "Gift Prueba");
  const entry = (id) => JSON.parse(rt.run(`JSON.stringify(getEntryById_('${id}'))`));
  const lastBot = () => [...world.chat].reverse().find((c) => c.who === "bot");
  return { rt, world, entry, lastBot };
}

test("after Confirm all ready: ONE question for the Programmed items they look like; Link all links them, and undo takes it back", () => {
  const w = planWorld();
  w.world.telegramSend({ text: "confirmar todos" });
  assert.equal(w.entry("pend-sal").status, "confirmed");
  assert.equal(w.entry("pend-gift").status, "confirmed");
  const ask = [...w.world.chat].reverse().find((c) => c.who === "bot" && (c.buttons || []).some((b) => /^palink:/.test(b.id)));
  assert.ok(ask, "the grouped question was sent");
  assert.match(ask.text, /1 of them looks like one of your Programmed items/);
  assert.match(ask.text, /Pay Prueba .*→ Salary/);
  assert.doesNotMatch(ask.text, /Gift Prueba/);
  assert.deepEqual(ask.buttons.map((b) => b.id.split(":")[0]), ["palink", "pano"], "One by one only from 4 matches");
  assert.ok(!w.world.chat.some((c) => (c.buttons || []).some((b) => /^plink:/.test(b.id))), "no single questions");

  const linkAll = ask.buttons[0].id;   // (a tap takes the buttons off the message)
  w.world.telegramSend({ tap: linkAll, to: ask.id });
  assert.equal(w.entry("pend-sal").recurring_expense_id, "rec-sal");
  const linkedMsg = w.lastBot();
  assert.match(linkedMsg.text, /Linked 1/);
  w.world.telegramSend({ tap: linkAll, to: ask.id });   // a second tap links nothing twice
  assert.match(w.lastBot().text, /already answered/);
  w.world.telegramSend({ text: "deshacer", to: linkedMsg.id });
  assert.equal(w.entry("pend-sal").recurring_expense_id || "", "");
  assert.equal(w.entry("pend-sal").status, "confirmed", "only the link is undone");
});

test("No changes nothing; One by one sends the usual questions (offered from 4 matches)", () => {
  const w = planWorld();
  w.world.telegramSend({ text: "confirm all" });
  const ask = [...w.world.chat].reverse().find((c) => c.who === "bot" && (c.buttons || []).some((b) => /^palink:/.test(b.id)));
  const token = ask.buttons[0].id.split(":")[1];
  w.world.telegramSend({ tap: "pano:" + token, to: ask.id });
  assert.equal(w.entry("pend-sal").recurring_expense_id || "", "");
  assert.match(w.lastBot().text, /nothing was linked/);
  // A question is answered once (security review, 2026-11-28): One by one is tried on a new question.
  const done = [...w.world.chat].reverse().find((c) => c.who === "bot" && /Confirmed 2/.test(c.text || ""));
  w.world.telegramSend({ text: "deshacer", to: done.id });
  w.world.telegramSend({ text: "confirm all" });
  const ask2 = [...w.world.chat].reverse().find((c) => c.who === "bot" && (c.buttons || []).some((b) => /^palink:/.test(b.id)));
  assert.notEqual(ask2.id, ask.id);
  w.world.telegramSend({ tap: "paone:" + ask2.buttons[0].id.split(":")[1], to: ask2.id });
  assert.ok(w.world.chat.some((c) => (c.buttons || []).some((b) => b.id === "plink:pend-sal")), "the single question");
});

test("amounts in the bots' short lists and in server messages always have thousands separators", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(rt.run("formatAmountText_(9800, 'PEN')"), "PEN 9,800.00");
  assert.equal(rt.run("formatAmountText_(1234567.5, 'USD')"), "USD 1,234,567.50");
  assert.equal(rt.run("formatAmountText_(12.5, 'PEN')"), "PEN 12.50");
  assert.equal(rt.run("botUndoWhat_({ description: 'Pay', amount: 9800, currency: 'PEN' })"), "Pay · PEN 9,800.00");
});
