// One repayment that paid company AND personal loans (company copies; owner, 2026-12-25): its extra always waits in Needs review, starting on
// Personal, and saving it as Personal is asked first (extraAsks_, CompanyCopy.gs). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const ym = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 2); return d.toISOString().slice(0, 7); })();
const day = (n) => `${ym}-${String(n).padStart(2, "0")}`;
const lastDay = (() => { const [y, m] = ym.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); })();
const period = { startDate: day(1), endDate: lastDay };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.005, `${msg || ""}: ${a} vs ${b}`);

function copy(currency = "PEN", { companies = 1, companyCopy = true } = {}) {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  ["Entries", "Loans", "Settlements", "Entry Splits", "Budgets", "Recurring Expenses"].forEach((t) => { rt.sheet(t).rows.length = 1; });
  if (companyCopy) {
    rt.run("setSetting_('company_copy', 'yes')");
    rt.api("saveCompanySetup", { sector: "dental", name: "Consultorio Demo", projects: ["Sede Uno", "Sede Dos"] });
    if (companies > 1) rt.api("addCompany", { name: "Otra Empresa" });
  }
  const a = { rt, currency };
  a.pm = rt.rows("Payment Methods")[0].id;
  a.friend = rt.api("addFriend", { name: "Cliente Prueba" }).id;
  a.co = companyCopy ? rt.rows("Companies")[0].id : "";
  [a.p1, a.p2] = companyCopy ? rt.rows("Projects").map((p) => p.id) : ["", ""];
  a.cat = (type) => rt.rows("Categories").find((c) => c.type === type && c.hidden !== "yes").id;
  a.entry = (id) => rt.rows("Entries").find((e) => e.id === id);
  a.link = (id) => { const e = a.entry(id); return [e.company_id || "", e.project_id || ""]; };
  a.loanOf = (entryId) => rt.rows("Loans").find((l) => l.entry_id === entryId);
  rt.api("setPaymentMethodOpeningBalance", { id: a.pm, balances: [{ currency: "PEN", amount: 5000, date: day(1) }, { currency: "USD", amount: 5000, date: day(1) }] });
  // A purchase of 200 shared half with the client (they owe 100), or paid by them (the person owes 100).
  let n = 1;
  a.owed = (link, more = {}) => {
    const e = rt.api("saveEntryAll", { kind: "create", fields: Object.assign({ type: "expense", date: day(++n), amount: 200, currency, category_id: a.cat("expense"), description: "Compra " + n,
      payment_method_id: a.pm, paid_by: "me", company_id: "", project_id: "" }, link, more), splits: [{ friend_id: a.friend, amount: 100 }] });
    return e.id;
  };
  a.iOwe = (link) => a.owed(link, { paid_by: a.friend, payment_method_id: "" });
  a.repay = (amount, more = {}) => rt.api("recordRepayment", Object.assign({ friend_id: a.friend, direction: "they_owe_me", amount, currency, date: day(20), payment_method_id: a.pm }, more));
  a.company = { company_id: a.co, project_id: "" };
  a.inP1 = { company_id: a.co, project_id: a.p1 };
  a.inP2 = { company_id: a.co, project_id: a.p2 };
  a.balance = () => { const rows = rt.api("getAccountantPackage", { month: ym }).files.find((f) => f.kind === "balances").text; return rows; };
  return a;
}
const PERSONAL = ["", ""];
const ASK = /covered company and personal debts/;

for (const cur of ["PEN", "USD"]) {
  // Two debts of 100, one the company's and one personal, paid with 230: 30 too much.
  const mixed = (more = {}, opts) => {
    const a = copy(cur, opts);
    a.owed(a.inP1); a.owed({});
    a.id = a.repay(230, more.pick ? { overpay_category_id: a.cat("income") } : {}).overpayment_entry.id;
    a.save = (fields, extra) => a.rt.api("saveEntryAll", Object.assign({ kind: "confirm", id: a.id, fields: Object.assign({ category_id: a.cat("income") }, fields) }, extra));
    return a;
  };
  const isAsking = (a, id, msg) => {
    const e = a.entry(id);
    assert.equal(e.status, "pending", msg); assert.deepEqual(a.link(id), PERSONAL, msg); assert.equal(e.extra_ask, "1", msg);
  };

  test(`${cur}: it waits even with a category picked, keeps that category, and starts on Personal`, () => {
    for (const pick of [false, true]) {
      const a = mixed({ pick });
      isAsking(a, a.id);
      const e = a.entry(a.id);
      near(Number(e.amount), 30);
      assert.equal(e.category_id || "", pick ? a.cat("income") : "");
      const card = a.rt.run("listPendingEntries()").find((x) => x.id === a.id);
      assert.equal(card.personal_kept, "1"); assert.equal(card.extra_ask, "1");
    }
  });

  test(`${cur}: Personal is saved only after the yes; the company with no question; a project too`, () => {
    let a = mixed({ pick: true });
    assert.throws(() => a.save({ company_id: "", project_id: "" }), ASK);
    assert.throws(() => a.rt.api("confirmEntry", { id: a.id, personal: true }), ASK);
    isAsking(a, a.id, "refused: still waiting");
    a.save({ company_id: "", project_id: "" }, { personal_yes: true });
    assert.equal(a.entry(a.id).status, "confirmed"); assert.deepEqual(a.link(a.id), PERSONAL);
    a = mixed();
    a.save(a.company);
    assert.equal(a.entry(a.id).status, "confirmed"); assert.deepEqual(a.link(a.id), [a.co, ""]);
    a = mixed();
    a.save(a.inP2);
    assert.deepEqual(a.link(a.id), [a.co, a.p2]);
    a = mixed();   // several in one call: refused on its own
    const many = a.rt.api("saveEntryAllMany", { items: [{ id: a.id, fields: { category_id: a.cat("income"), company_id: "", project_id: "" } }] }).results[0];
    assert.equal(many.ok, false); assert.match(many.error, ASK);
  });

  test(`${cur}: the older "pick a category" step keeps the category and leaves it waiting`, () => {
    const a = mixed();
    a.rt.api("recordOverpaymentIncome", { friend_id: a.friend, amount: 30, currency: cur, date: day(20), payment_method_id: a.pm, category_id: a.cat("income") });
    isAsking(a, a.id);
    assert.equal(a.entry(a.id).category_id, a.cat("income"));
    assert.equal(a.rt.rows("Entries").filter((e) => e.type === "income").length, 1, "no second one");
  });

  test(`${cur}: confirming several at once leaves it waiting, in the app and on the bots; with the company picked it goes`, () => {
    const a = mixed({ pick: true });
    const other = a.rt.api("createEntry", { type: "expense", date: day(21), amount: 12, currency: cur, category_id: a.cat("expense"), description: "Taxi", payment_method_id: a.pm }).id;
    a.rt.run(`updateEntryFields('${other}', { status: 'pending' })`);
    const res = a.rt.api("confirmEntries", { items: [{ id: a.id }, { id: other }] });
    assert.deepEqual(JSON.parse(JSON.stringify([res.confirmed, res.kept])), [[other], [{ id: a.id, reason: "extraAsk" }]]);
    // the app's own rule (docs/app.js reviewIssue_), run as it is written there
    const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../../docs/app.js"), "utf8").match(/function reviewIssue_\(entry\) \{[\s\S]*?\n\}\n/)[0];
    const issue = new Function(src + "; return reviewIssue_;")();
    const listed = a.rt.run("listPendingEntries()").find((x) => x.id === a.id);
    assert.equal(issue(listed), "extraAsk"); assert.equal(issue(Object.assign({}, listed, { company_id: a.co })), "");
    const judged = a.rt.run("botReadyPending_('')");
    assert.equal(judged.ready.length, 0); assert.equal(judged.kept.extraAsk, 1);
    assert.match(a.rt.run("botConfirmAllKeptText_({ extraAsk: 1 })"), /company and personal debts/);
    isAsking(a, a.id);
    a.rt.run(`updateEntryFields('${a.id}', { company_id: '${a.co}', project_id: '' })`);
    assert.deepEqual(JSON.parse(JSON.stringify(a.rt.api("confirmEntries", { items: [{ id: a.id }] }).confirmed)), [a.id]);
    assert.deepEqual(a.link(a.id), [a.co, ""]);
  });

  test(`${cur}: the company pays back too much: the same`, () => {
    const a = copy(cur);
    a.iOwe(a.inP1); a.iOwe({});
    const id = a.repay(230, { direction: "i_owe_them", overpay_category_id: a.cat("expense") }).overpayment_entry.id;
    isAsking(a, id);
    assert.equal(a.entry(id).type, "expense"); assert.equal(a.entry(id).category_id, a.cat("expense"));
    assert.throws(() => a.rt.api("confirmEntry", { id, personal: true }), ASK);
    a.rt.api("confirmEntry", { id, personal: true, personal_yes: true });
    assert.equal(a.entry(id).status, "confirmed"); assert.deepEqual(a.link(id), PERSONAL);
  });

  test(`${cur}: an income not received yet (the company's) and a personal debt paid together: asked`, () => {
    const a = copy(cur);
    a.rt.api("createEntry", { type: "income", date: day(3), amount: 300, currency: cur, category_id: a.cat("income"), description: "Tratamiento", paid_by: a.friend, income_waiting: true });
    a.owed({});
    isAsking(a, a.repay(450).overpayment_entry.id);
  });

  // A repayment of one loan (30 too much), later changed to pay `ids`.
  const oneThen = (link, pick) => {
    const a = copy(cur);
    a.c = a.loanOf(a.owed(a.inP1)).id; a.p = a.loanOf(a.owed({})).id;
    a.repay(130, { allocations: [{ loan_id: link === "c" ? a.c : a.p, amount: 100 }], limit: true, overpay_category_id: pick ? a.cat("income") : undefined });
    a.gap = () => a.rt.rows("Settlements").find((s) => s.gap_entry_id);
    a.id = a.gap().gap_entry_id;
    a.move = (ids, amount, more) => a.rt.api("reassignRepayment", Object.assign({ id: a.gap() ? a.gap().id : a.rt.rows("Settlements")[0].id, loan_ids: ids, limit: true, amount }, more));
    return a;
  };

  test(`${cur}: a repayment changed later to cover both: back to Needs review as Personal, with its category; and out of it again`, () => {
    for (const from of ["c", "p"]) {
      const a = oneThen(from, true);
      assert.equal(a.entry(a.id).status, "confirmed");
      a.move([a.c, a.p], 230);
      isAsking(a, a.id, from); assert.equal(a.entry(a.id).category_id, a.cat("income"));
      a.move([a.c, a.p], 240, { overpay_category_id: a.cat("income") });   // changed again, with a category: still asked
      isAsking(a, a.id, from); near(Number(a.entry(a.id).amount), 40);
      a.move([a.c], 130);
      assert.deepEqual(a.link(a.id), [a.co, a.p1], "only the company's"); assert.equal(a.entry(a.id).extra_ask, "");
      a.move([a.c, a.p], 230);
      a.move([a.p], 130);
      assert.deepEqual(a.link(a.id), PERSONAL); assert.equal(a.entry(a.id).extra_ask, "", "only personal: nothing to ask");
      a.rt.api("confirmEntry", { id: a.id });
      assert.deepEqual(a.link(a.id), PERSONAL);
    }
    const b = oneThen("c");   // no extra before: the change makes it
    b.move([b.c], 100);
    b.move([b.c, b.p], 230, { overpay_category_id: b.cat("income") });
    isAsking(b, b.gap().gap_entry_id); assert.equal(b.entry(b.gap().gap_entry_id).category_id, b.cat("income"));
  });

  test(`${cur}: one part of a repayment moved to another loan: the extra follows too`, () => {
    const a = copy(cur);
    const c1 = a.loanOf(a.owed(a.inP1)).id, c2 = a.loanOf(a.owed(a.inP1)).id, p = a.loanOf(a.owed({})).id;
    const id = a.repay(230, { allocations: [{ loan_id: c1, amount: 100 }, { loan_id: c2, amount: 100 }], limit: true, overpay_category_id: a.cat("income") }).overpayment_entry.id;
    assert.deepEqual(a.link(id), [a.co, a.p1]);
    const st = a.rt.rows("Settlements").find((s) => s.loan_id === c2);
    a.rt.api("updateSettlement", { id: st.id, amount: 100, date: st.date, payment_method_id: a.pm, loan_id: p });
    isAsking(a, id);
  });

  test(`${cur}: a choice already made is kept, and not asked again`, () => {
    // personal, said so on the question
    let a = oneThen("c"); a.move([a.c, a.p], 230);
    a.rt.api("saveEntryAll", { kind: "confirm", id: a.id, fields: { category_id: a.cat("income"), company_id: "", project_id: "" }, personal_yes: true });
    a.move([a.c, a.p], 235);
    assert.equal(a.entry(a.id).status, "confirmed"); near(Number(a.entry(a.id).amount), 35);
    a.move([a.c], 130);
    assert.deepEqual(a.link(a.id), PERSONAL); assert.equal(a.entry(a.id).status, "confirmed");
    // the company, picked on the card
    a = oneThen("p"); a.move([a.c, a.p], 230);
    a.rt.api("saveEntryAll", { kind: "confirm", id: a.id, fields: { category_id: a.cat("income"), company_id: a.co, project_id: "" } });
    a.move([a.c, a.p], 235); a.move([a.p], 130);
    assert.deepEqual(a.link(a.id), [a.co, ""]); assert.equal(a.entry(a.id).status, "confirmed");
    // a company extra made Personal by hand, before the repayment covered both
    a = oneThen("c", true);
    a.rt.api("updateEntry", { id: a.id, fields: { company_id: "", project_id: "" } });
    a.move([a.c, a.p], 230);
    assert.equal(a.entry(a.id).status, "confirmed"); assert.deepEqual(a.link(a.id), PERSONAL);
    // answered, then the extra grows because a debt got smaller: waiting again, but not asked again
    a = copy(cur);
    const buy = a.owed(a.inP1); a.owed({});
    const id = a.repay(230).overpayment_entry.id;
    a.rt.api("saveEntryAll", { kind: "confirm", id, fields: { category_id: a.cat("income"), company_id: "", project_id: "" }, personal_yes: true });
    a.rt.api("saveEntryAll", { kind: "update", id: buy, fields: { amount: 180 }, splits: [{ friend_id: a.friend, amount: 80 }] });
    assert.equal(a.entry(id).status, "pending"); near(Number(a.entry(id).amount), 50);
    a.rt.api("confirmEntry", { id });
    assert.deepEqual(a.link(id), PERSONAL);
  });

  test(`${cur}: a debt that got smaller after one payment of both: its extra is asked about`, () => {
    const a = copy(cur);
    const buy = a.owed(a.inP1); a.owed({});
    a.repay(200);
    a.rt.api("saveEntryAll", { kind: "update", id: buy, fields: { amount: 160 }, splits: [{ friend_id: a.friend, amount: 60 }] });
    isAsking(a, a.rt.rows("Settlements").find((s) => s.gap_entry_id).gap_entry_id);
  });

  test(`${cur}: an extra saved under the first version (the company's) is not touched`, () => {
    for (const pending of [false, true]) {
      const a = mixed({ pick: true });
      a.rt.run(`updateEntryFields('${a.id}', { status: '${pending ? "pending" : "confirmed"}', company_id: '${a.co}', personal_kept: '', extra_ask: '' })`);
      const st = a.rt.rows("Settlements").find((s) => s.gap_entry_id === a.id);
      a.rt.api("reassignRepayment", { id: st.id, loan_ids: a.rt.rows("Loans").map((l) => l.id), limit: true, amount: 240 });
      assert.deepEqual(a.link(a.id), [a.co, ""]); assert.equal(a.entry(a.id).status, pending ? "pending" : "confirmed");
      if (pending) { a.rt.api("confirmEntry", { id: a.id }); assert.deepEqual(a.link(a.id), [a.co, ""], "no question"); }
    }
  });

  test(`${cur}: only company, only personal, two companies, owner's and friends' copies: as before, saved at once with a category`, () => {
    const pick = (a) => ({ overpay_category_id: a.cat("income") });
    const plain = (a, id, link) => { assert.equal(a.entry(id).status, "confirmed"); assert.deepEqual(a.link(id), link); assert.equal(a.rt.sheet("Entries").rows[0].includes("extra_ask"), false); };
    let a = copy(cur); a.owed(a.inP1); a.owed(a.inP1); plain(a, a.repay(230, pick(a)).overpayment_entry.id, [a.co, a.p1]);
    a = copy(cur); a.owed({}); a.owed({}); plain(a, a.repay(230, pick(a)).overpayment_entry.id, PERSONAL);
    a = copy(cur, { companies: 2 }); a.owed(a.company); a.owed({ company_id: a.rt.rows("Companies")[1].id }); plain(a, a.repay(230, pick(a)).overpayment_entry.id, PERSONAL);
    a = copy(cur, { companyCopy: false }); a.owed({}); a.owed({}); plain(a, a.repay(230, pick(a)).overpayment_entry.id, PERSONAL);
  });

  test(`${cur}: two companies on the copy, one of them and a personal debt: asked too`, () => {
    const a = mixed({ pick: true }, { companies: 2 });
    isAsking(a, a.id);
    assert.throws(() => a.save({ company_id: "", project_id: "" }), ASK);
    a.save({ company_id: "", project_id: "" }, { personal_yes: true });
    assert.deepEqual(a.link(a.id), PERSONAL);
  });

  // ---- the bots ----
  const SECRET = "test-relay-secret-0123456789abcdef", CHAT = "777";
  const bot = (kind, lang, pick = true) => {
    const a = mixed({ pick });
    const sent = []; let n = 100;
    a.rt.run(`setSetting_('language', '${lang}')`);
    if (kind === "whatsapp") { a.rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET); a.rt.svc.props.set("REVIEW_BOT", "whatsapp"); a.rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00"); }
    else { a.rt.svc.props.set("TELEGRAM_BOT_TOKEN", "test"); a.rt.svc.props.set("TELEGRAM_CHAT_ID", CHAT); }
    a.rt.state.fetchHandler = (url, opts) => {
      const p = opts && opts.payload ? (typeof opts.payload === "string" ? JSON.parse(opts.payload) : opts.payload) : {};
      if (kind === "whatsapp") {
        if (!String(url).endsWith("/send")) return { ok: true };
        const m = p.message, i = m.interactive;
        sent.push({ text: (m.text && m.text.body) || (i && i.body.text) || "", buttons: i && i.action.buttons ? i.action.buttons.map((b) => [b.reply.id, b.reply.title]) : [], id: "wamid.out" + (++n) });
        return { messages: [{ id: "wamid.out" + n }] };
      }
      if (/sendMessage$/.test(url)) {
        const mk = typeof p.reply_markup === "string" ? JSON.parse(p.reply_markup) : p.reply_markup;
        sent.push({ text: p.text, buttons: mk && mk.inline_keyboard ? mk.inline_keyboard.flat().map((b) => [b.callback_data, b.text]) : [], id: ++n });
        return { ok: true, result: { message_id: n } };
      }
      return { ok: true, result: true };
    };
    const wa = (msg) => { a.rt.ctx.__body = JSON.stringify({ whatsapp: Object.assign({ id: "wamid.in" + (++n), from: "51900000000" }, msg), relay_secret: SECRET }); a.rt.run("doPost({ postData: { contents: __body } }).getContent()"); };
    a.sent = sent;
    a.tap = (data, id) => {
      if (kind === "whatsapp") return wa({ type: "interactive", reply_id: data, context_id: String(id) });
      a.rt.ctx.__cb = { id: "cb", data, message: { chat: { id: CHAT }, message_id: id } }; a.rt.run("handleTelegramCallback_(__cb)");
    };
    a.say = (text, id) => {
      if (kind === "whatsapp") return wa({ type: "text", text, context_id: id ? String(id) : undefined });
      a.rt.ctx.__m = { chat: { id: CHAT }, message_id: ++n, text, date: 1, reply_to_message: id ? { message_id: id } : undefined }; a.rt.run("handleTelegramMessage_(__m)");
    };
    if (kind === "whatsapp") a.say("help");   // the 24-hour window opens with the person's own message
    a.rt.run(`sendTelegramEntryNotification_(getEntryById_('${a.id}'), '')`);
    a.cardId = sent[sent.length - 1].id;
    a.question = () => sent.find((m) => m.buttons.some((b) => b[0] === "xpers:" + a.id));
    return a;
  };
  const words = {
    en: { ask: `This payment covered company and personal debts. Save the extra of ${cur} 30.00 as personal?`, yes: "Yes, it's personal", no: "Change it", cat: "category " },
    es: { ask: `Este pago cubrió deudas de la empresa y personales. ¿Guardar el extra de ${cur} 30.00 como personal?`, yes: "Sí, es personal", no: "Cambiarlo", cat: "categoría " }
  };
  for (const kind of ["telegram", "whatsapp"]) for (const lang of ["en", "es"]) {
    test(`${cur}: ${kind} in ${lang}: Confirm asks first; "Change it" leaves it waiting; "Yes" saves it; undo puts it back`, () => {
      const w = words[lang];
      const a = bot(kind, lang);
      a.tap("confirm:" + a.id, a.cardId);
      isAsking(a, a.id);
      const q = a.question();
      assert.equal(q.text, w.ask);
      assert.deepEqual(q.buttons, [["xpers:" + a.id, w.yes], ["xpersno:" + a.id, w.no]]);
      a.tap("xpersno:" + a.id, q.id);
      isAsking(a, a.id);
      a.tap("xpers:" + a.id, q.id);
      assert.equal(a.entry(a.id).status, "confirmed"); assert.deepEqual(a.link(a.id), PERSONAL);
      a.say(lang === "es" ? "deshacer" : "undo", q.id);
      isAsking(a, a.id, "undone: asked again");
    });
    test(`${cur}: ${kind} in ${lang}: a reply in words that would confirm it asks too; an old question does nothing`, () => {
      const w = words[lang];
      const a = bot(kind, lang, false);
      a.say(w.cat + a.rt.rows("Categories").find((c) => c.id === a.cat("income")).name, a.cardId);
      isAsking(a, a.id);
      assert.equal(a.entry(a.id).category_id, a.cat("income"));
      const q = a.question();
      assert.equal(q.text, w.ask);
      a.rt.run(`updateEntryFields('${a.id}', { company_id: '${a.co}', project_id: '' })`);   // the company picked in the app meanwhile
      a.tap("xpers:" + a.id, q.id);
      assert.equal(a.entry(a.id).status, "pending"); assert.deepEqual(a.link(a.id), [a.co, ""]);
      a.tap("confirm:" + a.id, a.cardId);
      assert.equal(a.entry(a.id).status, "confirmed"); assert.deepEqual(a.link(a.id), [a.co, ""]);
    });
  }
}
