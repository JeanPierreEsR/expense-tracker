// A typed "loan <friend> <amount>" is a loan, not a purchase; and "loan <friend>, account X" as a reply converts without a
// "needs a category" note (owner, 2026-12-02, WhatsApp). Made-up values.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const SECRET = "test-relay-secret-0123456789abcdef";

function whatsappApp() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET);
  rt.svc.props.set("REVIEW_BOT", "whatsapp");
  rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00");
  let out = 0, n = 0;
  const sent = [];
  rt.state.fetchHandler = (url, opts) => {
    if (String(url).endsWith("/send")) { try { sent.push(JSON.stringify(JSON.parse(opts.payload).message)); } catch (e) { /* */ } return { messages: [{ id: "wamid.o" + (++out) }] }; }
    return { ok: true };
  };
  const say = (text, context) => rt.rawPost(JSON.stringify({ whatsapp: Object.assign({ id: "wamid.i" + (++n), from: "51900000000", type: "text", text }, context ? { context_id: context } : {}), relay_secret: SECRET }));
  return { rt, say, sent };
}

const friendOf = (rt) => rt.rows("Friends").find((f) => !f.trip_id && f.name);
const loansFor = (rt, friendId) => rt.rows("Loans").filter((l) => l.friend_id === friendId);

test("'loan <friend> 36.6' typed on its own becomes a loan the friend owes, with no waiting expense", () => {
  const wa = whatsappApp();
  const f = friendOf(wa.rt);
  const before = loansFor(wa.rt, f.id).length;
  wa.say(`loan ${f.name} 36.6`);
  const loans = loansFor(wa.rt, f.id);
  assert.equal(loans.length, before + 1, "one new loan");
  const l = loans[loans.length - 1];
  assert.equal(Number(l.amount), 36.6);
  assert.equal(l.direction, "they_owe_me");
  assert.ok(!wa.rt.rows("Entries").some((e) => e.source === "whatsapp" && e.status === "pending" && e.type === "expense"), "no waiting expense left");
  assert.ok(wa.sent.some((m) => /owes you|te debe/.test(m)), "the reply says who owes");
  assert.ok(!wa.sent.some((m) => /needs a category|necesita una categor/.test(m)), "never asks for a category");
});

test("'préstamo de <friend> 50' is money the friend lent me", () => {
  const wa = whatsappApp();
  const f = friendOf(wa.rt);
  wa.say(`préstamo de ${f.name} 50`);
  const l = loansFor(wa.rt, f.id).pop();
  assert.equal(Number(l.amount), 50);
  assert.equal(l.direction, "i_owe_them");
});

test("an unknown name keeps the waiting entry and says so", () => {
  const wa = whatsappApp();
  wa.say("loan Nobody Atall 20");
  const e = wa.rt.rows("Entries").filter((x) => x.source === "whatsapp").pop();
  assert.equal(e.status, "pending");
  assert.ok(wa.sent.some((m) => /Nobody Atall/.test(m)));
});

test("a reply 'loan <friend>, account X' converts without a 'needs a category' note", () => {
  const wa = whatsappApp();
  const f = friendOf(wa.rt);
  const acc = wa.rt.rows("Payment Methods").find((p) => p.type !== "investment" && String(p.hidden || "") !== "yes");
  wa.say("36.6 something");
  const e = wa.rt.rows("Entries").filter((x) => x.source === "whatsapp").pop();
  wa.rt.rows("Entries");
  const card = wa.rt.rows("Telegram Messages").filter((m) => m.entry_id === e.id).pop().message_id;
  const sentBefore = wa.sent.length;
  wa.say(`loan ${f.name}, account ${acc.nickname}`, card);
  const replies = wa.sent.slice(sentBefore);
  assert.ok(replies.some((m) => /owes you|te debe/.test(m)), replies.join("\n"));
  assert.ok(!replies.some((m) => /needs a category|necesita una categor/.test(m)), replies.join("\n"));
  assert.equal(loansFor(wa.rt, f.id).pop().payment_method_id || acc.id, acc.id);
});
