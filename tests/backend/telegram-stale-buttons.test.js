// The 15-minute check takes the buttons off Telegram cards whose entry was confirmed or deleted in the app (TelegramButtons.gs). Made-up data.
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
    if (/editMessageReplyMarkup/.test(String(url))) { if (a.edit === "throw") throw new Error("offline"); return a.edit; }
    return { ok: true, result: true };
  };
  const calls = (method) => rt.svc.fetchLog.filter((f) => String(f.url).endsWith("/" + method)).map((f) => JSON.parse(f.options.payload));
  a.sent = () => calls("sendMessage").length;
  a.cleared = () => calls("editMessageReplyMarkup").map((c) => c.message_id);
  a.newCard = (text) => {
    rt.rawPost(JSON.stringify({ update_id: ++upd, message: { chat: { id: chat }, message_id: ++mid, date: Math.floor(Date.now() / 1000), text } }));
    const e = rt.rows("Entries").filter((x) => x.source === "telegram").pop();
    const card = Number(rt.rows("Telegram Messages").find((m) => m.entry_id === e.id).message_id);
    return { id: e.id, card };
  };
  a.tap = (data, messageId) => rt.rawPost(JSON.stringify({ update_id: ++upd, callback_query: { id: "cb" + upd, data, message: { chat: { id: chat }, message_id: messageId } } }));
  a.confirm = (id) => rt.run(`setEntryField_(${JSON.stringify(id)}, 'status', 'confirmed')`);
  a.check = () => rt.run("clearStaleCardButtons_()");
  a.listed = () => Object.keys(rt.run("PropertiesService.getScriptProperties().getProperties()")).filter((k) => k.startsWith("TG_CARD:")).map((k) => Number(k.slice(8)))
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
  a.rt.run("var realWa = reviewBotIsWhatsApp_; reviewBotIsWhatsApp_ = function () { return true; }; clearStaleCardButtons_(); reviewBotIsWhatsApp_ = realWa;");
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
