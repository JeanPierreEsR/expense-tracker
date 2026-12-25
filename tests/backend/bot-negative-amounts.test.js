// A negative amount typed to a bot is refused in plain words and nothing is saved (owner's plan, 2026-12-25): "-5 taxi" used to become a
// PEN 5.00 purchase without a word about the minus. TypedEntry.gs typedNegative_, Telegram.gs applyEditCommand_, CompanyBot.gs. Made-up values.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const SECRET = "test-relay-secret-0123456789abcdef";
const plain = (v) => JSON.parse(JSON.stringify(v));
const LONG = { en: 'An amount can\'t be negative. Send it again without the minus sign. If you received the money, start with "income".',
  es: 'Un monto no puede ser negativo. Envíalo de nuevo sin el signo menos. Si recibiste el dinero, empieza con "ingreso".' };
const SHORT = { en: "An amount can't be negative. Send it again without the minus sign.", es: "Un monto no puede ser negativo. Envíalo de nuevo sin el signo menos." };

function telegramApp(lang = "en") {
  const { rt } = freshApp({ small: true });
  rt.run(`setSetting_('language', '${lang}')`);
  const chat = linkTelegram(rt);
  let n = 0;
  const say = (text) => rt.rawPost(JSON.stringify({ update_id: 7000 + (++n), message: { chat: { id: chat }, message_id: 800 + n, date: Math.floor(Date.now() / 1000), text } }));
  const sent = () => rt.svc.fetchLog.filter((f) => /sendMessage/.test(f.url)).map((f) => JSON.parse(f.options.payload).text);
  return { rt, say, last: () => sent().pop(), sent, mine: () => rt.rows("Entries").filter((e) => e.source === "telegram") };
}
function whatsappApp(lang = "en") {
  const { rt } = freshApp({ small: true });
  rt.run(`setSetting_('language', '${lang}')`);
  rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET);
  rt.svc.props.set("REVIEW_BOT", "whatsapp");
  rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00");
  let out = 0, n = 0;
  const sent = [];
  rt.state.fetchHandler = (url, options) => {
    if (!String(url).endsWith("/send")) return { ok: true };
    const m = JSON.parse(options.payload).message;
    sent.push(m.type === "text" ? m.text.body : (m.interactive && m.interactive.body.text) || "");
    return { messages: [{ id: "wamid.o" + (++out) }] };
  };
  const post = (m) => rt.rawPost(JSON.stringify({ whatsapp: { id: "wamid.i" + (++n), from: "51900000000", ...m }, relay_secret: SECRET }));
  return { rt, say: (text) => post({ type: "text", text }), tap: (id) => post({ type: "interactive", reply_id: id, reply_title: "x" }),
    last: () => sent[sent.length - 1], sent, mine: () => rt.rows("Entries").filter((e) => e.source === "whatsapp") };
}

const REFUSED = ["-5 taxi", "−5 taxi", "–5 taxi", "S/ -5 taxi", "-S/ 5 taxi", "-S/5 taxi", "USD -5 taxi", "-US$ 5 taxi", "taxi -5", "taxi S/ -5", "-5", "-1,234.50 taxi",
  "ingreso -5 sueldo", "income -5 salary", "loan Ana -20", "-5 taxi, category transport"];

test("a negative amount is refused on both bots, in both languages, and nothing is saved", () => {
  for (const lang of ["en", "es"]) {
    for (const app of [telegramApp(lang), whatsappApp(lang)]) {
      // With nothing before it, and right after a card (where a glued amount used to ask "new purchase or description?").
      app.say("-5 taxi");
      assert.equal(app.last(), LONG[lang]);
      app.say("25 lunch");
      assert.equal(app.mine().length, 1);
      const before = plain(app.mine()[0]);
      for (const m of REFUSED) {
        app.say(m);
        assert.equal(app.last(), LONG[lang], m);
        assert.equal(app.mine().length, 1, m);
      }
      assert.deepEqual(plain(app.mine()[0]), before, "the entry before it is untouched");
    }
  }
});

test("a dash that is not a minus stays as it was", () => {
  const { rt } = freshApp({ small: true });
  const read = (t) => plain(rt.run(`typedReadLine_(${JSON.stringify(t)}, 'PEN')`));
  for (const [t, amount] of [["taxi - 5", 5], ["- 5 taxi", 5], ["taxi — 5", 5], ["2-5 pizza", 2], ["covid-19 test 40", 40], ["mesa -2 almuerzo 40", 40], ["25 lunch", 25], ["+5 refund", 5], ["(~85)", 85]]) {
    const r = read(t);
    assert.equal(r && r.amount, amount, t);
    assert.ok(!r.negative, t);
  }
  assert.ok(!(read("gift -20% off") || {}).negative, "a percentage is not an amount");
});

test("'amount -7' says why and leaves the entry alone; with other words the rest is applied and the entry waits", () => {
  for (const lang of ["en", "es"]) {
    const a = telegramApp(lang);
    a.say("25 lunch");
    a.say(lang === "es" ? "monto -7" : "amount -7");
    assert.equal(a.last(), SHORT[lang]);
    assert.equal(Number(a.mine()[0].amount), 25);
    a.say("26 dinner, amount -8");
    const e = a.mine().pop();
    assert.equal(Number(e.amount), 26);
    assert.equal(e.status, "pending");
    assert.equal(a.last(), SHORT[lang]);
    a.say("27 snack, category restaurants, amount -8");
    const f = a.mine().pop();
    assert.equal(f.status, "pending");
    assert.ok(a.last().includes(SHORT[lang]), a.last());
    assert.ok(!a.last().includes("-8"), "said once, not listed again");
    // Never folded into a description.
    a.say("28 tea, description Green tea, amount -9");
    assert.equal(a.mine().pop().description, "Green tea");
  }
});

test("with a named account and category too, a negative purchase is not confirmed", () => {
  const a = telegramApp();
  const acc = a.rt.rows("Payment Methods").find((p) => p.type !== "investment" && String(p.hidden || "") !== "yes");
  a.say(`-5 taxi, account ${acc.nickname}, category transport`);
  assert.equal(a.mine().length, 0);
});

test("the open 'send the new amount' question: -7 says why, and stays open for 7", () => {
  const a = whatsappApp();
  a.say("25 lunch");
  const id = a.mine()[0].id;
  a.tap(`wafield:${id}:amount`);
  for (const t of ["-7", "- 7", "S/ -7"]) {
    a.say(t);
    assert.equal(a.last(), SHORT.en, t);
    assert.equal(Number(a.mine()[0].amount), 25);
  }
  a.say("7");
  assert.equal(Number(a.mine()[0].amount), 7);
  assert.equal(a.mine().length, 1);
});

test("a company copy refuses it too; a basement unit's number is not an amount", () => {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  rt.run("ROWS_MEMO_ = null; seedCategories();");
  rt.run("setSetting_('company_copy', 'yes')");
  rt.run("setSetting_('language', 'es')");
  rt.api("saveCompanySetup", { sector: "construction", name: "Constructora Andina", projects: ["Obra Norte"] });
  rt.api("addProjectUnits", { project_id: rt.rows("Projects")[0].id, names: ["Depa 805"] });
  const say = (text) => { rt.ctx.__p = JSON.stringify({ id: "m" + Math.random(), text, timestamp: Math.floor(Date.now() / 1000) }); return plain(rt.run("newTypedEntry_(JSON.parse(__p), 'whatsapp')")); };
  for (const t of ["depa 805 -5000", "805 -5000", "-5000 depa 805", "ingreso -5000 depa 805", "depa 805 -$5000", "depa 805 -$ 5000", "depa 805 $ -5000", "depa 805 -5 mil", "depa 805 -5k", "-5 taxi"]) {
    const r = say(t);
    assert.equal(r.saved, false, t);
    assert.equal(r.reply, LONG.es, t);
  }
  // A unit that is not registered yet: its number is still a unit's, never the amount.
  for (const t of ["depa 999 -5000", "-$5000 depa 999", "dpto 999 -5 mil", "ingreso -5000 depa 999"]) {
    const r = say(t);
    assert.equal(r.saved, false, t);
    assert.equal(r.reply, LONG.es, t);
  }
  const ok = say("sótano -1 5000 cemento");
  assert.equal(ok.saved, true);
  assert.equal(Number(ok.entry.amount), 5000);
});
