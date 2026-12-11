// A purchase typed to the bot can be undone; an amount glued to other signs ("(~85)") right after a message about a transaction
// asks "new purchase or description?"; the signs that only belonged to the amount leave the description (owner, 2026-12-11; plan
// "Bot: undo for typed purchases, ask before guessing, clean descriptions"). All values are made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const SECRET = "test-relay-secret-0123456789abcdef";
const OWNER = "51900000000";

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
  // The demo data's budget alerts, sent once now (see the Telegram tests); and the Settlements column a real copy already has (the
  // first confirm adds it, which changes every loan's rows: too big a copy to keep for "deshacer").
  rt.run("botAlertsAfter_(false); ensureSettlementsGapColumn_();");
  sent.length = 0;
  const post = (msg) => {
    rt.ctx.__body = JSON.stringify({ whatsapp: Object.assign({ id: "wamid.in" + (++inId), from: OWNER }, msg), relay_secret: SECRET });
    return JSON.parse(rt.run("doPost({ postData: { contents: __body } }).getContent()"));
  };
  const body = (m) => (m.text && m.text.body) || (m.interactive && m.interactive.body.text) || "";
  return {
    rt, sent,
    text: (t, extra) => post(Object.assign({ type: "text", text: t }, extra || {})),
    tap: (id, contextId) => post({ type: "interactive", reply_id: id, context_id: contextId }),
    waEntries: () => rt.rows("Entries").filter((e) => e.source === "whatsapp"),
    entry: (id) => rt.rows("Entries").find((x) => x.id === id),
    cardIdOf: (entryId) => rt.rows("Telegram Messages").filter((m) => m.entry_id === entryId && /^wamid\./.test(m.message_id)).pop().message_id,
    lastId: () => "wamid.out" + sent.length,
    lastBody: () => body(sent[sent.length - 1]),
    lastButtons: () => (sent[sent.length - 1].interactive.action.buttons || []).map((b) => b.reply),
    bodies: () => sent.map(body)
  };
}

const tr = (rt, key, args) => rt.run(`tr_(${JSON.stringify(key)}, ${JSON.stringify(args || {})})`);
const deletedCopies = (rt) => (rt.run("!!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Deleted Entries')") ? rt.rows("Deleted Entries") : []);
const expenseCat = (rt) => rt.rows("Categories").find((c) => c.type === "expense" && String(c.hidden) !== "true" && c.name);

// ---- Part A: undo a typed purchase ----

test("WhatsApp: 'deshacer' right after a typed purchase removes it and keeps it 30 days in Recently deleted", () => {
  const a = waApp();
  a.text("25 almuerzo");
  const e = a.waEntries().pop();
  assert.ok(e, "saved");
  a.text("deshacer");
  assert.equal(a.entry(e.id), undefined, "removed");
  assert.equal(a.lastBody(), tr(a.rt, "botUndo.new", { what: "Almuerzo · PEN 25.00" }));
  assert.ok(deletedCopies(a.rt).some((r) => r.entry_id === e.id), "in Recently deleted");
  a.text("deshacer");
  assert.equal(a.lastBody(), tr(a.rt, "botUndo.already"), "a second undo stops");
});

test("WhatsApp: 'undo' replying to the card of a purchase confirmed by its keywords removes it", () => {
  const a = waApp();
  const cat = expenseCat(a.rt);
  a.text(`30 taxi, category ${cat.name}`);
  const e = a.waEntries().pop();
  assert.equal(a.entry(e.id).status, "confirmed");
  a.text("undo", { context_id: a.cardIdOf(e.id) });
  assert.equal(a.entry(e.id), undefined);
});

test("a typed purchase changed in the app since is not removed", () => {
  const a = waApp();
  a.text("25 almuerzo");
  const e = a.waEntries().pop();
  a.rt.run(`updateRowFields_('Entries', ${JSON.stringify(e.id)}, { amount: 26 });`);
  a.text("deshacer");
  assert.ok(a.entry(e.id), "still there");
  assert.equal(Number(a.entry(e.id).amount), 26);
});

test("a typed loan: 'deshacer' removes the loan and its entries, and nothing goes to Recently deleted", () => {
  const a = waApp();
  const f = a.rt.rows("Friends").find((x) => !x.trip_id && x.name);
  const loansBefore = a.rt.rows("Loans").length, entriesBefore = a.rt.rows("Entries").length;
  a.text(`loan ${f.name} 36.6`);
  assert.equal(a.rt.rows("Loans").length, loansBefore + 1, "made");
  a.text("deshacer");
  assert.equal(a.rt.rows("Loans").length, loansBefore, "the loan is gone");
  assert.equal(a.rt.rows("Entries").length, entriesBefore, "its entries are gone");
  assert.equal(deletedCopies(a.rt).length, 0);
  assert.equal(a.lastBody(), tr(a.rt, "botUndo.newLoan", { friend: f.name }));
});

test("Telegram: 'undo' right after a typed purchase removes it", () => {
  const { rt } = freshApp({ small: true });
  const chat = linkTelegram(rt);
  let mid = 100;
  rt.state.fetchHandler = () => ({ ok: true, result: { message_id: ++mid } });
  rt.run("botAlertsAfter_(false); ensureSettlementsGapColumn_();");   // demo alerts sent once now; a column real copies have
  let n = 0;
  const say = (text) => rt.rawPost(JSON.stringify({ update_id: 8000 + (++n), message: { chat: { id: chat }, message_id: 900 + n, text, date: Math.floor(Date.now() / 1000) } }));
  say("18 taxi");
  const e = rt.rows("Entries").filter((x) => x.source === "telegram").pop();
  assert.ok(e);
  say("undo");
  assert.equal(rt.rows("Entries").find((x) => x.id === e.id), undefined);
});

// ---- Part C: clean descriptions ----

test("the signs that only belonged to the amount leave the description", () => {
  const { rt } = freshApp({ small: true });
  const read = (t) => rt.run(`typedReadLine_(${JSON.stringify(t)}, 'PEN')`);
  assert.equal(read("resto del regalo + flores (~85)").description, "Resto del regalo + flores");
  assert.equal(read("resto del regalo + flores (~85)").amount, 85);
  assert.equal(read("taxi aeropuerto ~45").description, "Taxi aeropuerto");
  assert.equal(read("cena (aprox. 120)").description, "Cena");
  assert.equal(read("regalo (~85 en efectivo)").description, "Regalo (en efectivo)");
  assert.equal(read("menu 2x1 pizza S/ 35").description, "Menu 2x1 pizza");
  assert.equal(read("almuerzo con Ana 40").glued, undefined, "a clear amount is not a guess");
  assert.equal(read("25 almuerzo").glued, undefined);
  assert.equal(read("cena (aprox. 120)").glued, true);
});

// ---- Part B: ask instead of guessing ----

function afterCard(a) {
  a.text("25 almuerzo");
  return a.waEntries().pop();
}

test("WhatsApp: a glued amount right after a card asks; nothing is saved until a tap", () => {
  const a = waApp();
  const e = afterCard(a);
  const count = a.waEntries().length;
  a.text("resto del regalo (~85), category shopping");
  assert.equal(a.waEntries().length, count, "nothing saved yet");
  assert.equal(a.lastBody(), tr(a.rt, "botGlued.ask", { amount: "PEN 85.00", what: "Almuerzo · PEN 25.00" }));
  assert.deepEqual(a.lastButtons().map((b) => b.title), [tr(a.rt, "botGlued.new"), tr(a.rt, "botGlued.desc")]);
  assert.equal(a.entry(e.id).description, "Almuerzo", "the card's transaction is untouched");
});

test("'Description': the message goes to that transaction as reply words, its number kept as written", () => {
  const a = waApp();
  const cat = expenseCat(a.rt);
  const e = afterCard(a);
  const count = a.waEntries().length;
  a.text(`resto del regalo (~85), category ${cat.name}`);
  const desc = a.lastButtons().find((b) => b.id.startsWith("gldesc:")).id;
  a.tap(desc, a.lastId());
  assert.equal(a.waEntries().length, count, "no new purchase");
  assert.equal(a.entry(e.id).description, "resto del regalo (~85)");
  assert.equal(a.entry(e.id).category_id, cat.id);
  assert.equal(Number(a.entry(e.id).amount), 25, "its amount is not changed");
});

test("'New purchase': saved as a new purchase with a clean description, and 'deshacer' removes it", () => {
  const a = waApp();
  const e = afterCard(a);
  a.text("resto del regalo (~85)");
  a.tap(a.lastButtons().find((b) => b.id.startsWith("glnew:")).id, a.lastId());
  const n = a.waEntries().pop();
  assert.notEqual(n.id, e.id);
  assert.equal(Number(n.amount), 85);
  assert.equal(n.description, "Resto del regalo");
  a.text("deshacer");
  assert.equal(a.entry(n.id), undefined);
  assert.ok(a.entry(e.id), "the earlier one stays");
});

test("a clear amount after a card is a new purchase, without asking (the wider option is not built)", () => {
  const a = waApp();
  afterCard(a);
  const count = a.waEntries().length;
  a.text("almuerzo con Ana 40");
  assert.equal(a.waEntries().length, count + 1);
  assert.ok(!a.bodies().some((b) => b === tr(a.rt, "botGlued.ask", { amount: "PEN 40.00", what: "Almuerzo · PEN 25.00" })));
});

test("a glued amount with no transaction before it is a new purchase, as before", () => {
  const a = waApp();
  a.text("help");
  a.text("cena (aprox. 120)");
  const n = a.waEntries().pop();
  assert.equal(Number(n.amount), 120);
  assert.equal(n.description, "Cena");
});

test("a tap after 15 minutes: 'expired', nothing saved", () => {
  const a = waApp();
  afterCard(a);
  const count = a.waEntries().length;
  a.text("resto del regalo (~85)");
  const id = a.lastButtons()[0].id;
  const q = JSON.parse(a.rt.svc.props.get("BOT_GLUED_ASK"));
  q.at = Date.now() - 16 * 60000;
  a.rt.svc.props.set("BOT_GLUED_ASK", JSON.stringify(q));
  a.tap(id, a.lastId());
  assert.equal(a.lastBody(), tr(a.rt, "botGlued.expired"));
  assert.equal(a.waEntries().length, count);
});

test("an open 'send the new amount' is folded into the same message; a bare number replying to it answers it", () => {
  const a = waApp();
  const e = afterCard(a);
  a.tap(`wafield:${e.id}:amount`);
  a.text("resto del regalo (~85)");
  const ask = a.lastId();
  assert.equal(a.lastBody(), tr(a.rt, "botGlued.ask", { amount: "PEN 85.00", what: "Almuerzo · PEN 25.00" }) + "\n\n" +
    tr(a.rt, "botGlued.stillNeeds.amount", { what: "Almuerzo · PEN 25.00" }));
  a.tap(a.lastButtons().find((b) => b.id.startsWith("gldesc:")).id, ask);
  assert.equal(a.entry(e.id).description, "resto del regalo (~85)");
  a.text("31", { context_id: ask });
  assert.equal(Number(a.entry(e.id).amount), 31, "the amount question was still open");
});

test("Telegram: the same question, and 'New purchase' saves it", () => {
  const { rt } = freshApp({ small: true });
  const chat = linkTelegram(rt);
  let mid = 100;
  rt.state.fetchHandler = () => ({ ok: true, result: { message_id: ++mid } });
  rt.run("botAlertsAfter_(false); ensureSettlementsGapColumn_();");   // demo alerts sent once now; a column real copies have
  let n = 0;
  const say = (text) => rt.rawPost(JSON.stringify({ update_id: 8100 + (++n), message: { chat: { id: chat }, message_id: 900 + n, text, date: Math.floor(Date.now() / 1000) } }));
  const tg = () => rt.rows("Entries").filter((x) => x.source === "telegram");
  say("25 almuerzo");
  const count = tg().length;
  say("resto del regalo (~85)");
  assert.equal(tg().length, count, "asked, nothing saved");
  const last = rt.svc.fetchLog[rt.svc.fetchLog.length - 1].options.payload;
  const ask = typeof last === "string" ? JSON.parse(last) : last;
  const markup = typeof ask.reply_markup === "string" ? JSON.parse(ask.reply_markup) : ask.reply_markup;
  assert.equal(ask.text, tr(rt, "botGlued.ask", { amount: "PEN 85.00", what: "Almuerzo · PEN 25.00" }));
  const buttons = markup.inline_keyboard.map((r) => r[0].callback_data);
  assert.ok(buttons[0].startsWith("glnew:") && buttons[1].startsWith("gldesc:"));
  rt.rawPost(JSON.stringify({ update_id: 8199, callback_query: { id: "cb1", data: buttons[0], message: { chat: { id: chat }, message_id: mid } } }));
  assert.equal(tg().length, count + 1);
  assert.equal(Number(tg().pop().amount), 85);
});
