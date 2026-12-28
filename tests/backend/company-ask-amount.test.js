// A company copy's message that names a unit and has no amount ("depa 805 cemento") is asked about, and the next message that is only an
// amount completes it (owner's plan, 2026-12-25; CompanyBot.gs). It used to be saved with the unit's number as its amount. Made-up values.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const SECRET = "test-relay-secret-0123456789abcdef";
const ASK = { es: (w) => `¿Cuál es el monto de "${w}"? Envía solo el número, por ejemplo 5000. Todavía no guardé nada.`,
  en: (w) => `What is the amount of "${w}"? Send just the number, for example 5000. Nothing is saved yet.` };
const NEG = { en: "An amount can't be negative. Send it again without the minus sign.", es: "Un monto no puede ser negativo. Envíalo de nuevo sin el signo menos." };

// bot: telegram | whatsapp | capture (Telegram reviews, WhatsApp only adds: the reply is the relay's answer)
function app(bot, lang = "es", { company = true, sector = "construction", units = ["Depa 805", "Tienda 1", "300", "Brackets Ana"], tour = false } = {}) {
  const { rt } = freshApp({ small: true });
  rt.run(`setSetting_('language', '${lang}')`);
  if (company) {
    rt.svc.props.set("FEATURES", "base,gmail");
    rt.sheet("Categories").rows.length = 1;
    rt.run("ROWS_MEMO_ = null; seedCategories();");
    rt.run("setSetting_('company_copy', 'yes')");
    rt.api("saveCompanySetup", { sector, name: "Empresa Andina", projects: ["Obra Norte"] });
    rt.api("addProjectUnits", { project_id: rt.rows("Projects")[0].id, names: units });
    rt.api("addFriend", { name: "Ana Pérez", role: "client" });
  }
  const sent = [];   // { text, id }
  let n = 0, out = 0, lastReply = "";
  const mine = () => rt.rows("Entries").filter((e) => e.source === (bot === "telegram" ? "telegram" : "whatsapp"));
  const unit = (e) => { const u = rt.rows("Units").find((x) => x.id === e.unit_id); return u ? u.name : ""; };
  if (bot === "telegram") {
    const chat = linkTelegram(rt);
    const texts = () => rt.svc.fetchLog.filter((f) => /sendMessage/.test(f.url)).map((f) => JSON.parse(f.options.payload).text);
    const say = (text, o = {}) => rt.rawPost(JSON.stringify({ update_id: 7000 + (++n), message: { chat: { id: chat }, message_id: o.id || 800 + n, date: Math.floor(Date.now() / 1000), text,
      ...(o.replyTo ? { reply_to_message: { message_id: o.replyTo } } : {}) } }));
    return { rt, say, last: () => texts().pop(), texts, mine, unit, via: () => JSON.parse(rt.svc.props.get("BOT_AMOUNT_ASK")).via };
  }
  rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET);
  if (!tour) rt.svc.props.set("WA_LAST_IN", String(Date.now()));   // not this person's first message ever: no bot tour
  if (bot === "whatsapp") { rt.svc.props.set("REVIEW_BOT", "whatsapp"); rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00"); }
  rt.state.fetchHandler = (url, options) => {
    if (!String(url).endsWith("/send")) return { ok: true };
    const m = JSON.parse(options.payload).message;
    sent.push(m.type === "text" ? m.text.body : (m.interactive && m.interactive.body.text) || "");
    return { messages: [{ id: "wamid.o" + (++out) }] };
  };
  const say = (text, o = {}) => {
    const r = rt.rawPost(JSON.stringify({ whatsapp: { id: o.id || "wamid.i" + (++n), from: "51900000000", type: "text", text, ...(o.replyTo ? { context_id: o.replyTo } : {}) }, relay_secret: SECRET }));
    lastReply = JSON.stringify(r);
    if (bot === "capture") { const x = typeof r === "string" ? JSON.parse(r) : r; sent.push(String((x.data || x.result || x).reply || lastReply)); }
  };
  return { rt, say, last: () => sent[sent.length - 1], texts: () => sent, mine, unit, via: () => JSON.parse(rt.svc.props.get("BOT_AMOUNT_ASK")).via };
}
const BOTS = ["telegram", "whatsapp", "capture"];

test("a unit with no amount: it asks and saves nothing; the number completes the message", () => {
  for (const bot of BOTS) for (const lang of ["es", "en"]) {
    const a = app(bot, lang);
    let count = 0;
    for (const [text, answer, amount, currency, type, unit, words] of [
      ["depa 805 cemento", "5000", 5000, "PEN", "expense", "Depa 805", /^Cemento · Depa 805$/],
      ["depa 805", "4,500.50", 4500.5, "PEN", "expense", "Depa 805", /Depa 805/],
      ["depa 999 cemento", "5 mil", 5000, "PEN", "expense", "", /depa 999 cemento/i],
      ["depa 999", "$5000", 5000, "USD", "expense", "", /depa 999/i],
      ["ingreso depa 805 Pérez", "5000 soles", 5000, "PEN", "income", "Depa 805", /Ana Pérez/],
      ["tienda 1 pintura", "S/ 80", 80, "PEN", "expense", "Tienda 1", /Pintura/],
      ["depa 805 cemento USD", "70", 70, "USD", "expense", "Depa 805", /Cemento/],
      ["depa 805 cemento", "805", 805, "PEN", "expense", "Depa 805", /Cemento/],
      ["depa 999 cemento", "300", 300, "PEN", "expense", "", /depa 999 cemento/i],   // the answer is also a unit's number
      ["depa 805 cemento", "5 000", 5000, "PEN", "expense", "Depa 805", /Cemento/],
    ].slice(0, lang === "es" && bot === "telegram" ? 10 : 3)) {
      const label = [bot, lang, text, answer].join(" / ");
      a.say(text);
      assert.equal(a.last(), ASK[lang](text), label);
      assert.equal(a.mine().length, count, label + ": nothing saved");
      a.say(answer);
      assert.equal(a.mine().length, ++count, label + ": " + a.last());
      const e = a.mine().pop();
      assert.equal(Number(e.amount), amount, label);
      assert.equal(e.currency, currency, label);
      assert.equal(e.type, type, label);
      assert.equal(e.status, "pending", label);
      assert.equal(a.unit(e), unit, label);
      assert.match(e.description, words, label);
      assert.ok(!a.rt.svc.props.get("BOT_AMOUNT_ASK"), label + ": the question is closed");
    }
  }
});

test("'805 o 300?' is completed by one of its numbers; another number asks again", () => {
  for (const bot of BOTS) {
    const a = app(bot, "es", { units: ["805", "300"] });
    a.say("ingreso 805 300 Pérez");
    assert.match(a.last(), /¿Cuál es el monto: 805 o 300\?/);
    a.say("5000");
    assert.match(a.last(), /¿Cuál es el monto: 805 o 300\?/);
    assert.equal(a.mine().length, 0);
    a.say("300");
    const e = a.mine()[0];
    assert.equal(Number(e.amount), 300, bot);
    assert.equal(e.type, "income");
    assert.equal(a.unit(e), "805");
    assert.equal(a.mine().length, 1);
  }
});

test("a negative or impossible answer says why and the question stays open; another message is handled normally", () => {
  for (const bot of BOTS) for (const lang of ["es", "en"]) {
    const a = app(bot, lang);
    a.say("depa 805 cemento");
    for (const bad of ["-5000", "-$5000", "$ -5000", "- 5 mil", "−5000"]) { a.say(bad); assert.equal(a.last(), NEG[lang], bot + bad); }
    for (const bad of ["0", "12.3.4", "99999999999999"]) { a.say(bad); assert.match(a.last(), lang === "es" ? /Ese monto no parece correcto/ : /amount doesn't look right/, bad); }
    assert.equal(a.mine().length, 0);
    a.say("25 almuerzo");
    assert.equal(a.mine().length, 1);
    assert.equal(a.mine()[0].description, "Almuerzo");
    a.say("5000");
    assert.equal(a.mine().length, 2);
    assert.match(a.mine()[1].description, /Cemento · Depa 805/);
    a.say("70");
    assert.equal(a.mine().length, 3, "answered once: the next bare number is its own message");
    assert.ok(!/Cemento/.test(a.mine()[2].description));
  }
});

test("the comma words of the first message are kept", () => {
  for (const bot of BOTS) {
    const a = app(bot);
    a.say("depa 805 cemento, fecha 2026-01-15");
    assert.equal(a.last(), ASK.es("depa 805 cemento"));
    a.say("5000");
    assert.equal(a.mine()[0].date, "2026-01-15", bot);
    assert.equal(Number(a.mine()[0].amount), 5000);
  }
});

test("the question lasts 15 minutes, a newer one replaces it, undo closes it", () => {
  for (const bot of ["telegram", "whatsapp"]) {
    const a = app(bot);
    a.say("depa 805 cemento");
    a.say("depa 805 fierro");
    a.say("900");
    assert.equal(a.mine().length, 1);
    assert.match(a.mine()[0].description, /Fierro/);
    a.say("depa 805 cemento");
    const q = JSON.parse(a.rt.svc.props.get("BOT_AMOUNT_ASK"));
    a.rt.svc.props.set("BOT_AMOUNT_ASK", JSON.stringify({ ...q, at: Date.now() - 16 * 60000 }));
    a.say("5000");
    assert.ok(!/Cemento/.test(a.mine().pop().description), "too late: a message of its own");
    a.say("depa 805 cemento");
    a.say("deshacer");
    assert.ok(!a.rt.svc.props.get("BOT_AMOUNT_ASK"));
  }
});

test("a reply counts only to the question (or to the message it is about); a repeated delivery saves once", () => {
  for (const bot of ["telegram", "whatsapp"]) {
    const a = app(bot);
    const id = bot === "telegram" ? 5555 : "wamid.first";
    a.say("depa 805 cemento", { id });
    assert.ok(a.via(), "the question's own message is known");
    a.say("5000", { replyTo: a.via() });
    assert.equal(a.mine().length, 1, bot);
    a.say("depa 805 arena", { id: bot === "telegram" ? 5556 : "wamid.second" });
    a.say("60", { replyTo: bot === "telegram" ? 5556 : "wamid.second", id: bot === "telegram" ? 5600 : "wamid.ans" });
    assert.equal(a.mine().length, 2, bot);
    assert.match(a.mine()[1].description, /Arena/);
    a.say("60", { id: bot === "telegram" ? 5600 : "wamid.ans" });
    assert.equal(a.mine().length, 2, bot + ": the same answer delivered twice");
  }
});

test("the same unit in two projects: the project first, then the amount", () => {
  for (const bot of BOTS) {
    const a = app(bot);
    const b = a.rt.api("addProject", { company_id: a.rt.rows("Companies")[0].id, name: "Edificio Los Pinos" });
    a.rt.api("addProjectUnits", { project_id: (b.project || b).id, names: ["Depa 805"] });
    a.say("depa 805 cemento");
    assert.match(a.last(), /¿De qué proyecto es Depa 805\?/);
    a.say("depa 805 pinos cemento");
    assert.equal(a.last(), ASK.es("depa 805 pinos cemento"));
    a.say("5000");
    assert.equal(a.mine()[0].project_id, (b.project || b).id);
    assert.equal(a.mine()[0].description, "Cemento · Depa 805");
  }
});

test("a treatment with no digits asks too on a dental copy, when there is no transaction the words could be about", () => {
  for (const bot of BOTS) {
    const a = app(bot, "es", { sector: "dental" });
    a.say("ingreso Brackets Ana");
    assert.equal(a.last(), ASK.es("ingreso Brackets Ana"), bot);
    a.say("200");
    assert.equal(a.mine()[0].type, "income");
    assert.equal(a.unit(a.mine()[0]), "Brackets Ana");
  }
});

test("what has an amount is read as before; a personal copy never asks", () => {
  for (const bot of BOTS) {
    const a = app(bot);
    for (const [text, amount, currency] of [["805 cemento", 805, "PEN"], ["805", 805, "PEN"], ["depa 805 cemento 5000", 5000, "PEN"], ["depa $5000", 5000, "USD"], ["depa 5 mil", 5000, "PEN"],
      ["depa 5000 soles", 5000, "PEN"], ["depa 805 €5000", 5000, "EUR"], ["depa 999 805", 805, "PEN"], ["depa 805 300", 300, "PEN"], ["25 almuerzo", 25, "PEN"], ["5000", 5000, "PEN"]]) {
      const before = a.mine().length;
      a.say(text);
      assert.equal(a.mine().length, before + 1, bot + " " + text + ": " + a.last());
      assert.equal(Number(a.mine().pop().amount), amount, text);
      assert.equal(a.mine().pop().currency, currency, text);
    }
    const p = app(bot, "es", { company: false });
    p.say("depa 805 cemento");
    assert.equal(Number(p.mine()[0].amount), 805);
    p.say("5000");
    assert.equal(p.mine().length, 2);
    assert.ok(!p.rt.svc.props.get("BOT_AMOUNT_ASK"));
  }
});

test("a new person's bot tour waits for the amount, then goes on", () => {
  const a = app("whatsapp", "es", { tour: true });
  a.say("depa 805 cemento");
  assert.equal(a.last(), ASK.es("depa 805 cemento"), "only the question, no second message");
  a.say("-5000");
  a.say("-5000");
  assert.equal(a.last(), NEG.es, "not counted as a wrong answer of the tour");
  a.say("5000");
  assert.equal(a.mine().length, 1);
  assert.equal(Number(a.mine()[0].amount), 5000);
  assert.ok(!a.texts().some((t) => /Dejo el recorrido/.test(t)));
  assert.match(a.last(), /salir/, "the tour's next step");
});

test("an open 'send the new amount' question and this one: the latest wins", () => {
  const a = app("whatsapp");
  a.say("25 almuerzo");
  const id = a.mine()[0].id;
  a.rt.svc.props.set("WA_AWAIT", JSON.stringify({ entryId: id, word: "amount", at: Date.now() }));
  a.say("depa 805 cemento");
  a.say("5000");
  assert.equal(a.mine().length, 2);
  assert.equal(Number(a.mine()[0].amount), 25);
});

test("two amounts in a line about a unit are asked about, never the first one taken (testers 2.119.2)", () => {
  BOTS.forEach((label) => {
    const a = app(label, "es");
    a.say("depa 805 cemento 350 400");
    assert.match(a.last(), /¿Cuál es el monto: 350 o 400\?/, label);
    assert.equal(a.mine().length, 0, label + ": nothing saved yet");
    a.say("400");
    assert.equal(a.mine().length, 1, label);
    assert.equal(Number(a.mine()[0].amount), 400, label);
    assert.equal(a.unit(a.mine()[0]), "Depa 805", label);
  });
  // written as money, or the same number twice: no question
  const b = app("telegram", "es");
  b.say("depa 805 cemento 2 bolsas 400 soles");
  assert.equal(Number(b.mine()[0].amount), 400);
});
