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
