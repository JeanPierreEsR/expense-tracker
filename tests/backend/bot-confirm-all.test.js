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
  assert.match(a.sent.map((m) => (m.interactive && m.interactive.body.text) || "").join("\n"), /2 of the 3 waiting are ready/);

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
  say("deshacer", answer.id);   // a budget alert may come after the answer: replying to it is the sure way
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
