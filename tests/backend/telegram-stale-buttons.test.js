// A Telegram card follows its transaction (TelegramButtons.gs): at the 15-minute check, and at once after a bot action. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

function tgApp() {
  const { rt } = freshApp({ small: true });
  const chat = linkTelegram(rt);
  let mid = 1000, upd = 5000;
  const a = { rt, chat, edit: { ok: true, result: true } };
  rt.state.fetchHandler = (url) => {
    if (/sendMessage/.test(String(url))) return { ok: true, result: { message_id: ++mid } };
    if (/editMessage/.test(String(url))) { if (a.edit === "throw") throw new Error("offline"); return a.edit; }
    return { ok: true, result: true };
  };
  const calls = (method) => rt.svc.fetchLog.filter((f) => String(f.url).endsWith("/" + method)).map((f) => JSON.parse(f.options.payload));
  a.sent = () => calls("sendMessage").length;
  // Edits that leave a card without buttons, and the texts written.
  a.cleared = () => rt.svc.fetchLog.filter((f) => /\/editMessage(Text|ReplyMarkup)$/.test(String(f.url))).map((f) => JSON.parse(f.options.payload))
    .filter((c) => !c.reply_markup || !c.reply_markup.inline_keyboard.length).map((c) => c.message_id);
  a.texts = (id) => calls("editMessageText").filter((c) => c.message_id === id);
  a.calls = calls;
  a.newCard = (text) => {
    rt.rawPost(JSON.stringify({ update_id: ++upd, message: { chat: { id: chat }, message_id: ++mid, date: Math.floor(Date.now() / 1000), text } }));
    const e = rt.rows("Entries").filter((x) => x.source === "telegram").pop();
    const card = Number(rt.rows("Telegram Messages").find((m) => m.entry_id === e.id).message_id);
    return { id: e.id, card };
  };
  a.say = (text, replyTo) => rt.rawPost(JSON.stringify({ update_id: ++upd, message: { chat: { id: chat }, message_id: ++mid, date: Math.floor(Date.now() / 1000), text, reply_to_message: { message_id: replyTo } } }));
  a.tap = (data, messageId) => rt.rawPost(JSON.stringify({ update_id: ++upd, callback_query: { id: "cb" + upd, data, message: { chat: { id: chat }, message_id: messageId } } }));
  a.confirm = (id) => rt.run(`setEntryField_(${JSON.stringify(id)}, 'status', 'confirmed')`);
  a.check = () => rt.run("updateTelegramCards_()");
  // The cards that still have buttons.
  a.listed = () => Object.entries(rt.run("PropertiesService.getScriptProperties().getProperties()")).filter(([k, v]) => k.startsWith("TG_CARD:") && (v[0] !== "{" || JSON.parse(v).b)).map(([k]) => Number(k.slice(8)))
    .filter((id) => id < 100000);   // the demo data has two cards of its own, picked up by the first run
  return a;
}

test("confirmed or deleted in the app: the buttons go, silently and once; a waiting card keeps them", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo"), two = a.newCard("30 taxi"), three = a.newCard("12 cafe");
  a.check();
  assert.deepEqual(a.cleared(), []);
  a.confirm(one.id);
  a.rt.run(`deleteEntry_(${JSON.stringify(two.id)})`);
  const before = a.sent();
  a.check();
  assert.deepEqual(a.cleared().sort(), [one.card, two.card].sort());
  assert.equal(a.sent(), before, "no message to the person");
  assert.deepEqual(a.listed(), [three.card]);
  a.check();
  assert.equal(a.cleared().length, 2);
  a.confirm(three.id);
  a.check();
  assert.ok(a.cleared().includes(three.card));
  assert.deepEqual(a.listed(), []);
});

test("Telegram out of reach or too busy: tried again next run; a message that is gone is dropped", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo");
  a.confirm(one.id);
  a.edit = "throw"; a.check();
  assert.deepEqual(a.listed(), [one.card]);
  a.edit = { ok: false, error_code: 429, description: "Too Many Requests: retry after 5" }; a.check();
  assert.deepEqual(a.listed(), [one.card]);
  a.edit = { ok: false, error_code: 400, description: "Bad Request: message to edit not found" }; a.check();
  assert.deepEqual(a.listed(), []);
});

test("Confirm tapped in Telegram takes the card off the list", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo");
  a.rt.run(`setEntryField_(${JSON.stringify(one.id)}, 'category_id', ${JSON.stringify(a.rt.rows("Categories").find((c) => c.type === "expense").id)})`);
  a.tap("confirm:" + one.id, one.card);
  assert.deepEqual(a.listed(), []);
});

test("first run: cards of the last 30 days, 20 a run, never the bot's later answers", () => {
  const a = tgApp();
  const now = new Date().toISOString(), old = new Date(Date.now() - 40 * 864e5).toISOString();
  a.rt.run(`(function () {
    for (var i = 0; i < 25; i++) appendRowObject('Telegram Messages', { message_id: String(100 + i), entry_id: 'gone-' + i, created_at: '${now}' });
    appendRowObject('Telegram Messages', { message_id: '200', entry_id: 'gone-0', created_at: '${now}' });
    appendRowObject('Telegram Messages', { message_id: '201', entry_id: 'gone-old', created_at: '${old}' });
  })()`);
  a.check();
  assert.deepEqual(a.cleared(), Array.from({ length: 20 }, (_, i) => 124 - i), "newest first");
  a.check();
  assert.deepEqual(a.cleared().sort((x, y) => x - y), Array.from({ length: 25 }, (_, i) => 100 + i));
  a.check();
  assert.equal(a.cleared().length, 25);
});

test("the 15-minute run does it; with WhatsApp as the review bot nothing is touched", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo");
  a.confirm(one.id);
  a.rt.run("var realWa = reviewBotIsWhatsApp_; reviewBotIsWhatsApp_ = function () { return true; }; updateTelegramCards_(); reviewBotIsWhatsApp_ = realWa;");
  assert.deepEqual(a.cleared(), []);
  a.rt.run("runAutomation()");
  assert.ok(a.cleared().includes(one.card));
});

test("the step stops when its time is up; the rest goes next run", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo"), two = a.newCard("30 taxi");
  a.confirm(one.id); a.confirm(two.id);
  a.rt.run("var realMs = TG_CARDS_RUN_MS_; TG_CARDS_RUN_MS_ = 0;");
  a.check();
  assert.deepEqual(a.cleared(), []);
  a.rt.run("TG_CARDS_RUN_MS_ = realMs;");
  a.check();
  assert.deepEqual(a.cleared(), [two.card, one.card]);
});

const set = (a, id, field, value) => a.rt.run(`setEntryField_(${JSON.stringify(id)}, ${JSON.stringify(field)}, ${JSON.stringify(value)})`);
const expense = (a) => a.rt.rows("Categories").find((c) => c.type === "expense").id;

test("changed in the app while it waits: the same message shows the new amount, with its buttons; once", () => {
  const a = tgApp(), one = a.newCard("25 almuerzo");
  a.check(); assert.equal(a.texts(one.card).length, 0, "nothing changed yet");
  const sent = a.sent();
  set(a, one.id, "amount", 1234.5); a.check(); a.check();
  const t = a.texts(one.card);
  assert.equal(t.length, 1); assert.match(t[0].text, /1,234\.50/); assert.match(JSON.stringify(t[0].reply_markup), /confirm:/);
  assert.deepEqual(a.listed(), [one.card]); assert.equal(a.sent(), sent);
});

test("confirmed in the app, then edited, then deleted: the message says each", () => {
  const a = tgApp(), one = a.newCard("25 almuerzo");
  const last = () => a.texts(one.card).pop();
  a.confirm(one.id); a.check();
  assert.match(last().text, /Confirmed|Confirmado/); assert.equal(last().reply_markup, undefined);
  set(a, one.id, "amount", 31); a.check();
  assert.match(last().text, /31\.00/); assert.match(last().text, /Confirmed|Confirmado/);
  a.rt.run(`deleteEntry_(${JSON.stringify(one.id)})`); a.check();
  assert.match(last().text, /31\.00: no longer in your entries/);
  const n = a.texts(one.card).length; a.newCard("9 pan"); a.check(); assert.equal(a.texts(one.card).length, n);
});

test("in Telegram: confirm, discard, delete and undo show at once, without the 15-minute run", () => {
  const a = tgApp(), first = a.newCard("5 agua"), one = a.newCard("25 almuerzo"), two = a.newCard("30 taxi");
  a.tap("discard:" + first.id, first.card);   // the demo data's first Discard adds a column to Settlements, which that one copy cannot hold
  set(a, one.id, "category_id", expense(a));
  a.tap("confirm:" + one.id, one.card);
  assert.match(a.texts(one.card).pop().text, /Confirmed|Confirmado/);
  a.tap("discard:" + two.id, two.card);
  assert.match(a.texts(two.card).pop().text, /30\.00: discarded/);
  a.check(); assert.match(a.texts(two.card).pop().text, /discarded/, "the later run does not reword it");
  a.say("undo", two.card);
  assert.ok(a.rt.rows("Entries").some((e) => e.id === two.id), "it is back");
  assert.doesNotMatch(a.texts(two.card).pop().text, /discarded/);
});

test("a day going by, or another app language, edits nothing; a card from before keeps its text", () => {
  const a = tgApp(), one = a.newCard("25 almuerzo"), old = a.newCard("30 taxi");
  a.rt.run(`PropertiesService.getScriptProperties().setProperty('TG_CARD:${old.card}', ${JSON.stringify(old.id)})`);
  const e = a.rt.rows("Entries").find((x) => x.id === one.id);
  assert.equal(a.rt.run(`cardPrint_('x\\n' + tr_('bot.today') + ' · y', { date: '${e.date}' }) === cardPrint_('x\\n' + botDate_('${e.date}') + ' · y', { date: '${e.date}' })`), true);
  a.rt.run("setLanguage({ lang: 'es' })"); a.newCard("9 pan"); a.check();
  assert.equal(a.texts(one.card).length + a.texts(old.card).length, 0);
  set(a, old.id, "amount", 40); a.check();
  assert.match(a.texts(old.card).pop().text, /40\.00/);
});

test("a card without buttons is followed for 30 days; a waiting one for as long as it waits", () => {
  const a = tgApp(), one = a.newCard("25 almuerzo"), two = a.newCard("30 taxi");
  a.confirm(one.id); a.check();
  a.rt.run(`['${one.card}', '${two.card}'].forEach(function (id) { var c = cardOf_(id); c.t = Date.now() - 31 * 864e5; saveCard_(id, c); })`);
  a.newCard("9 pan"); a.check();
  assert.equal(a.rt.run(`cardOf_('${one.card}')`), null); assert.ok(a.rt.run(`!!cardOf_('${two.card}')`));
});

// ---- Part 2 (owner, 2026-12-29): a reply changes the transaction's own message; the bot answers with one short line that quotes it ----
const last = (a) => a.calls("sendMessage").pop();
const amountOf = (a, id) => Number(a.rt.rows("Entries").find((e) => e.id === id).amount);

test("a reply changes the message itself: no second card, one short line that quotes it, buttons kept while it waits", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo"), before = a.sent();
  a.rt.run(`setEntryField_(${JSON.stringify(one.id)}, 'category_id', '')`);
  a.say("amount 31", one.card);
  assert.equal(a.sent(), before + 1);
  assert.equal(last(a).reply_to_message_id, one.card);
  assert.ok(last(a).text.length < 160 && !/Reply to edit/.test(last(a).text), last(a).text);
  const now = a.texts(one.card).pop();
  assert.match(now.text, /31\.00/);
  assert.ok(now.reply_markup.inline_keyboard.length);
  assert.deepEqual(a.listed(), [one.card]);
});

test("a reply to that short line, or a plain message after it, is about the same transaction and changes the same message", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo");
  a.rt.run(`setEntryField_(${JSON.stringify(one.id)}, 'category_id', '')`);
  a.say("amount 31", one.card);
  const line = a.rt.rows("Telegram Messages").filter((m) => m.entry_id === one.id).pop().message_id;
  assert.notEqual(Number(line), one.card);
  a.say("amount 32", Number(line));
  assert.equal(amountOf(a, one.id), 32);
  assert.match(a.texts(one.card).pop().text, /32\.00/);
  a.rt.svc.props.set("TG_LAST_OUT", String(line));   // (the demo budgets' alerts came after it)
  a.rt.rawPost(JSON.stringify({ update_id: 99001, message: { chat: { id: a.chat }, message_id: 99001, date: Math.floor(Date.now() / 1000), text: "amount 33" } }));
  assert.equal(amountOf(a, one.id), 33);
  assert.match(a.texts(one.card).pop().text, /33\.00/);
});

test("a reply that completes it says Confirmed and takes the buttons off; 'undo' puts the text back and sends the card again", () => {
  const a = tgApp();
  a.say("amount 26", a.newCard("20 pan").card);   // (the demo data's first bot edit adds a column, and is never kept for undo)
  const one = a.newCard("25 almuerzo"), cat = a.rt.rows("Categories").find((c) => c.type === "expense" && c.status !== "hidden");
  a.say("category " + cat.name + ", amount 40", one.card);
  assert.equal(a.rt.rows("Entries").find((e) => e.id === one.id).status, "confirmed");
  assert.match(a.calls("sendMessage").filter((c) => c.reply_to_message_id === one.card).pop().text, /Confirmed/);   // (budget alerts come after it)
  assert.ok(!a.listed().includes(one.card));
  const line = a.rt.rows("Telegram Messages").filter((m) => m.entry_id === one.id).pop().message_id;
  a.say("undo", Number(line));
  assert.equal(amountOf(a, one.id), 25);
  assert.match(a.texts(one.card).pop().text, /25\.00/);
  assert.ok(a.calls("sendMessage").slice(-4).some((c) => /25\.00/.test(c.text) && c.reply_markup), "waiting again: the card an undo sends has the buttons");
});

test("Telegram refuses the edit, or the message is gone: a fresh card, as before", () => {
  for (const edit of ["throw", { ok: false, error_code: 400, description: "Bad Request: message to edit not found" }, { ok: false, error_code: 429, description: "Too Many Requests" }]) {
    const a = tgApp();
    const one = a.newCard("25 almuerzo");
    a.rt.run(`setEntryField_(${JSON.stringify(one.id)}, 'category_id', '')`);
    a.edit = edit;
    a.say("amount 31", one.card);
    assert.match(last(a).text, /31\.00/);
    assert.ok(last(a).reply_markup, "the fresh card can be confirmed");
  }
});

test("words it cannot read change nothing on the message; both languages have the new line", () => {
  const a = tgApp();
  const one = a.newCard("25 almuerzo"), edits = a.texts(one.card).length;
  a.say("amount banana", one.card);
  assert.equal(amountOf(a, one.id), 25);
  assert.equal(a.texts(one.card).length, edits);
  const t = a.rt.run("({ en: BACKEND_STRINGS_['bot.confirmAbove'].en, es: BACKEND_STRINGS_['bot.confirmAbove'].es })");
  assert.ok(t.en && t.es);
});
