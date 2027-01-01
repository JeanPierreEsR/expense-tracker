// A reply to a card that is not understood gets one short answer (never the whole command list), and a reply naming someone who is
// not a friend gets "I don't know X" with a button that adds them and applies the reply (both bots, both languages). Made-up names.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const SECRET = "test-relay-secret-0123456789abcdef";
const OWNER = "51900000000";
const LIST_MARK = /Reply to edit:|category — |amount 45\.50|Responde para editar/;

// ---- Telegram ----
function tgSetup(lang) {
  const { rt, data } = freshApp({ entries: 300 });
  const chat = linkTelegram(rt);
  if (lang === "es") rt.run("setSetting_('language', 'es'); REQUEST_LANG_ = null;");
  const pending = data.entries.find((e) => e.status === "pending" && e.type === "expense");
  rt.run(`appendRowObject('Telegram Messages', { message_id: '700', entry_id: ${JSON.stringify(pending.id)}, created_at: 'x' });`);
  let n = 0;
  const logStart = () => rt.svc.fetchLog.length;
  const sends = (from) => rt.svc.fetchLog.slice(from).map((f) => { try { return JSON.parse(String(f.options.payload)); } catch (e) { return {}; } }).filter((p) => p.text);
  const reply = (text) => { const from = logStart(); rt.rawPost(JSON.stringify({ update_id: 5000 + (++n), message: { chat: { id: chat }, message_id: 800 + n, text, reply_to_message: { message_id: 700 } } })); return sends(from); };
  const tap = (d) => { const from = logStart(); rt.rawPost(JSON.stringify({ update_id: 5000 + (++n), callback_query: { id: "cb" + n, data: d, message: { chat: { id: chat }, message_id: 900 + n } } })); return sends(from); };
  const friends = () => rt.rows("Friends");
  return { rt, pending, reply, tap, friends, entry: () => rt.rows("Entries").find((e) => e.id === pending.id) };
}
const buttonOf = (p) => p.reply_markup && p.reply_markup.inline_keyboard[0][0];

test("Telegram: a reply that is not understood is one short line, in English and Spanish; help still lists everything", () => {
  for (const [lang, want, helpWord] of [["en", /^I didn't understand "category zzzz"\. Reply "help" to see everything you can write\.$/, "help"], ["es", /^No entendí "categoría zzzz"\. Responde "ayuda" para ver todo lo que puedes escribir\.$/, "ayuda"]]) {
    const { reply } = tgSetup(lang);
    const out = reply(lang === "es" ? "categoría zzzz" : "category zzzz");
    assert.match(out[0].text, want);
    assert.doesNotMatch(out[0].text, LIST_MARK);
    assert.ok(out[0].text.length < 120);
    const help = reply(helpWord);
    assert.ok(help[0].text.length > 300, "help is unchanged: the whole list");
  }
});

test("Telegram: a very long reply is shortened in the answer", () => {
  const { reply } = tgSetup("en");
  const out = reply("category " + "z".repeat(300));
  assert.ok(out[0].text.length < 200);
  assert.match(out[0].text, /…/);
});

test("Telegram: partly applied keeps what was applied, names the failed words and says help shows everything", () => {
  for (const lang of ["en", "es"]) {
    const { reply, entry } = tgSetup(lang);
    const out = reply(lang === "es" ? "monto 20, categoría zzzz" : "amount 20, category zzzz");
    assert.equal(Number(entry().amount), 20);
    const text = out[0].text;   // the answer; the card that follows keeps its own "Reply to edit" line, unchanged
    assert.match(text, lang === "es" ? /No pude aplicar: "categoría zzzz"\. Responde "ayuda"/ : /Couldn't apply: "category zzzz"\. Reply "help"/);
    assert.doesNotMatch(text, LIST_MARK);
  }
});

test("Telegram: an unknown friend gets the short answer and an Add button; the tap adds once and applies the reply", () => {
  for (const [lang, words] of [["en", "split equal Zoe"], ["es", "repartir igual Zoe"], ["en", "split Zoe"], ["es", "repartir Zoe"]]) {   // a name alone is an equal split
    const { rt, pending, reply, tap, friends, entry } = tgSetup(lang);
    const before = friends().length;
    const out = reply(words);
    assert.equal(out[0].text, lang === "es" ? 'No conozco a "Zoe". Revisa el nombre o agrégalo.' : 'I don\'t know "Zoe". Check the name, or add it.');
    const btn = buttonOf(out[0]);
    assert.equal(btn.text, lang === "es" ? "Agregar a Zoe" : "Add Zoe");
    assert.equal(friends().length, before, "nothing is created without the tap");
    const done = tap(btn.callback_data);
    assert.equal(friends().length, before + 1);
    assert.equal(friends().filter((f) => f.name === "Zoe").length, 1);
    assert.match(done[0].text, lang === "es" ? /Agregué a "Zoe"/ : /Added "Zoe"/);
    const zoe = friends().find((f) => f.name === "Zoe");
    assert.ok(rt.rows("Entry Splits").some((s) => s.entry_id === pending.id && s.friend_id === zoe.id), "the reply was applied");
    const again = tap(btn.callback_data);
    assert.equal(friends().filter((f) => f.name === "Zoe").length, 1, "a second tap creates nothing");
    assert.match(again[0].text, lang === "es" ? /ya se hizo/ : /already done/);
  }
});

test("Telegram: unknown names in paid by, repayment and loan get the button too", () => {
  for (const words of ["paid by Zoe", "repayment Zoe", "loan Zoe"]) {
    const { reply, tap, friends } = tgSetup("en");
    const out = reply(words);
    assert.equal(buttonOf(out[0]).text, "Add Zoe", words);
    tap(buttonOf(out[0]).callback_data);
    assert.equal(friends().filter((f) => f.name === "Zoe").length, 1, words);
  }
  const { reply, tap, entry, friends } = tgSetup("en");
  tap(buttonOf(reply("paid by Zoe")[0]).callback_data);
  assert.equal(entry().paid_by, friends().find((f) => f.name === "Zoe").id, "paid by applied after the add");
});

test("Telegram: several unknown names are offered one at a time", () => {
  const { reply, tap, friends } = tgSetup("en");
  const first = reply("split equal Zoe, Kira");
  assert.equal(buttonOf(first[0]).text, "Add Zoe");
  const next = tap(buttonOf(first[0]).callback_data);
  const second = next.find((p) => p.reply_markup);
  assert.equal(buttonOf(second).text, "Add Kira");
  assert.ok(friends().some((f) => f.name === "Zoe") && !friends().some((f) => f.name === "Kira"));
});

test("Telegram: not-a-name words, a long name and an ambiguous name get the short answer with no button", () => {
  const { rt, reply, friends } = tgSetup("en");
  rt.run("addFriend({ name: 'Ben Ray' }); addFriend({ name: 'Eva Ray' });");
  const before = friends().length;
  for (const words of ["split equal 5", "paid by one two three four five six", "paid by Ray", "split equal none"]) {
    const out = reply(words);
    assert.ok(!buttonOf(out[0]), words);
    assert.match(out[0].text, /^I didn't understand/, words);
  }
  assert.equal(friends().length, before);
});

test("Telegram: the button stops working when the entry is gone or the wait is a day old", () => {
  const a = tgSetup("en");
  const btn = buttonOf(a.reply("split equal Zoe")[0]);
  a.rt.run(`deleteEntryNow_(${JSON.stringify(a.pending.id)});`);
  const gone = a.tap(btn.callback_data);
  assert.match(gone[0].text, /discarded or deleted/);
  assert.ok(!a.friends().some((f) => f.name === "Zoe"));

  const b = tgSetup("en");
  const btn2 = buttonOf(b.reply("split equal Zoe")[0]);
  const key = "FADD_" + b.pending.id;
  const w = JSON.parse(b.rt.svc.props.get(key));
  w.at -= 25 * 3600 * 1000;
  b.rt.svc.props.set(key, JSON.stringify(w));
  assert.match(b.tap(btn2.callback_data)[0].text, /already done|too old/);
  assert.ok(!b.friends().some((f) => f.name === "Zoe"));
});

test("Telegram: a friend added meanwhile (near-identical name) is used, not duplicated, and it says so", () => {
  const { rt, pending, reply, tap, friends } = tgSetup("en");
  const btn = buttonOf(reply("split equal Zoé")[0]);
  rt.run("addFriend({ name: 'ZOE' });");
  const before = friends().length;
  const out = tap(btn.callback_data);
  assert.equal(friends().length, before);
  assert.match(out[0].text, /already there/);
  assert.ok(rt.rows("Entry Splits").some((s) => s.entry_id === pending.id));
});

// ---- WhatsApp ----
function waApp() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET);
  rt.svc.props.set("REVIEW_BOT", "whatsapp");
  rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00");
  const sent = [];
  let inId = 0;
  rt.state.fetchHandler = (url, opts) => {
    if (String(url).endsWith("/send")) { sent.push(JSON.parse(opts.payload).message); return { messages: [{ id: "wamid.out" + sent.length }] }; }
    return { ok: true };
  };
  const post = (msg) => {
    rt.ctx.__body = JSON.stringify({ whatsapp: Object.assign({ id: "wamid.in" + (++inId), from: OWNER }, msg), relay_secret: SECRET });
    return JSON.parse(rt.run("doPost({ postData: { contents: __body } }).getContent()"));
  };
  return {
    rt, sent,
    text: (t, extra) => post(Object.assign({ type: "text", text: t }, extra || {})),
    tap: (id, contextId) => post({ type: "interactive", reply_id: id, context_id: contextId }),
    entries: () => rt.rows("Entries").filter((e) => e.source === "whatsapp"),
    cardIdOf: (entryId) => rt.rows("Telegram Messages").filter((m) => m.entry_id === entryId && /^wamid\./.test(m.message_id)).pop().message_id,
    body: (m) => (m.text && m.text.body) || m.interactive.body.text
  };
}

test("WhatsApp: a reply not understood is one short line, in both languages", () => {
  for (const lang of ["en", "es"]) {
    const a = waApp();
    if (lang === "es") a.rt.run("setSetting_('language', 'es'); REQUEST_LANG_ = null;");
    a.text("25 almuerzo");
    const [e] = a.entries();
    a.sent.length = 0;
    a.text(lang === "es" ? "categoría zzzz" : "category zzzz", { context_id: a.cardIdOf(e.id) });
    const text = a.sent.map(a.body).join("\n");
    assert.match(text, lang === "es" ? /No entendí "categoría zzzz"\. Responde "ayuda"/ : /I didn't understand "category zzzz"\. Reply "help"/);
    assert.doesNotMatch(text, LIST_MARK);
  }
});

test("WhatsApp: an unknown friend gets a button of at most 20 characters; the tap adds once and applies the reply", () => {
  for (const [lang, name, titleStart] of [["en", "Zoe", "Add Zoe"], ["es", "Bartholomew Longname", "Agregar a "]]) {
    const a = waApp();
    if (lang === "es") a.rt.run("setSetting_('language', 'es'); REQUEST_LANG_ = null;");
    a.text("25 almuerzo");
    const [e] = a.entries();
    a.sent.length = 0;
    a.text((lang === "es" ? "repartir igual " : "split equal ") + name, { context_id: a.cardIdOf(e.id) });
    const m = a.sent[a.sent.length - 1];
    assert.match(a.body(m), lang === "es" ? /^No conozco a "Bartholomew Longname"/ : /^I don't know "Zoe"\. Check the name, or add it\.$/);
    const btn = m.interactive.action.buttons[0].reply;
    assert.ok(btn.title.length <= 20, btn.title);
    assert.ok(btn.title.startsWith(titleStart));
    const before = a.rt.rows("Friends").length;
    a.tap(btn.id, "wamid.out" + a.sent.length);
    assert.equal(a.rt.rows("Friends").length, before + 1);
    const friend = a.rt.rows("Friends").find((f) => f.name === name);
    assert.ok(friend);
    assert.ok(a.rt.rows("Entry Splits").some((s) => s.entry_id === e.id && s.friend_id === friend.id), "the reply was applied");
    a.tap(btn.id, "wamid.out" + a.sent.length);
    assert.equal(a.rt.rows("Friends").length, before + 1, "a second tap creates nothing");
    assert.match(a.body(a.sent[a.sent.length - 1]), lang === "es" ? /ya se hizo/ : /already done/);
  }
});
