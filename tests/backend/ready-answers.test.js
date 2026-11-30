// Ready answers for the start (ReadyAnswers.gs, faster start step C part 2): the bundle is kept, zipped, under a label made of the
// change counter, a fingerprint of the code, the day, the language and what the phone asked for. Same label = the stored answer.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const post = (rt, action, payload) => {
  rt.ctx.__body = JSON.stringify({ accessCode: rt.ACCESS_CODE, action, payload: payload || {} });
  return JSON.parse(rt.run("doPost({ postData: { contents: __body } }).getContent()"));
};
const labels = (res) => (res.serverParts || []).map((p) => p[0]);

function warm() {
  const { rt } = freshApp();
  rt.api("getStartupBundle", { entriesLimit: 21 });   // first start: one-time set-up (heals) changes the Sheet, so it is not stored
  rt.api("getStartupBundle", { entriesLimit: 21 });   // second: worked out and stored
  return rt;
}

test("a start with nothing changed gets the stored answer, identical to a fresh one", () => {
  const rt = warm();
  const stored = post(rt, "getStartupBundle", { entriesLimit: 21 });
  assert.ok(labels(stored).includes("ready hit"), labels(stored).join(", "));
  const fresh = post(rt, "getStartupBundle", { entriesLimit: 21, fresh: true });
  assert.ok(!labels(fresh).includes("ready hit"));
  assert.deepEqual(stored.data, fresh.data);
});

test("after a save the next start works it out again and shows the change", () => {
  const rt = warm();
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const today = plain(rt.run("Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd')"));
  rt.api("createEntry", { type: "expense", date: today, amount: 7.77, currency: "PEN", category_id: cat.id, description: "Listo prueba" });
  const res = post(rt, "getStartupBundle", { entriesLimit: 21 });
  assert.ok(!labels(res).includes("ready hit"), "not the stored one");
  assert.ok(JSON.stringify(res.data.entries).includes("Listo prueba"));
  assert.ok(labels(post(rt, "getStartupBundle", { entriesLimit: 21 })).includes("ready hit"), "and the next start is ready again");
});

test("a ready start still warns when bank e-mails have not been checked for 6 hours (worked out from the clock)", () => {
  const rt = warm();
  const key = plain(rt.run("EMAIL_HEALTH_KEY_"));
  rt.svc.props.set(key, JSON.stringify({ lastOk: Date.now() - 7 * 3600 * 1000, lastAttempt: Date.now() - 7 * 3600 * 1000, fails: 0 }));
  const res = post(rt, "getStartupBundle", { entriesLimit: 21 });
  assert.ok(labels(res).includes("ready hit"), "served ready");
  assert.equal(res.data.meta.emailInfo.health.problem, "stale");
});

test("a different request, language or code gets its own label", () => {
  const rt = warm();
  const base = plain(rt.run("readyAnswerLabel_('bundle', { entriesLimit: 21 })"));
  assert.equal(plain(rt.run("readyAnswerLabel_('bundle', { entriesLimit: 21, tz: 'Europe/Madrid', fresh: true })")), base, "tz and fresh are not part of it");
  assert.notEqual(plain(rt.run("readyAnswerLabel_('bundle', { entriesLimit: 51 })")), base);
  assert.notEqual(plain(rt.run("REQUEST_LANG_ = currentLang_() === 'es' ? 'en' : 'es'; readyAnswerLabel_('bundle', { entriesLimit: 21 })")), base);
  rt.run("REQUEST_LANG_ = null");
  rt.run("var __newCode = function () { return 'a deploy'; }; READY_CODE_STAMP_ = null;");
  assert.notEqual(plain(rt.run("readyAnswerLabel_('bundle', { entriesLimit: 21 })")), base, "new code, new label");
});

test("the first start of a copy changes the Sheet (one-time set-up): it is worked out but not stored", () => {
  const { rt } = freshApp();
  rt.api("getStartupBundle", { entriesLimit: 21 });
  assert.ok(!labels(post(rt, "getStartupBundle", { entriesLimit: 21 })).includes("ready hit"));
  assert.ok(labels(post(rt, "getStartupBundle", { entriesLimit: 21 })).includes("ready hit"));
});

test("an answer worked out while the counter moved is not stored", () => {
  const rt = warm();
  rt.run("var __l = readyAnswerLabel_('bundle', { x: 1 }); noteDataChange_(); readyAnswerPut_(__l, { a: 1 }, 'bundle', { x: 1 });");
  assert.equal(plain(rt.run("readyAnswerGet_(__l)")), null);
});

test("a damaged stored answer is ignored and the start works it out", () => {
  const rt = warm();
  const label = plain(rt.run("readyAnswerLabel_('bundle', { entriesLimit: 21 })"));
  rt.run(`CacheService.getScriptCache().put(${JSON.stringify(label + ":0")}, "not-base64!")`);
  const res = post(rt, "getStartupBundle", { entriesLimit: 21 });
  assert.equal(res.ok, true);
  assert.ok(!labels(res).includes("ready hit"));
  assert.ok(res.data.meta && res.data.meta.categories.length > 0);
});

test("a big answer is stored in parts and read back whole", () => {
  const rt = warm();
  rt.run("var __big = { s: (function () { var a = []; for (var i = 0; i < 40000; i++) a.push(Math.random().toString(36)); return a.join(''); })() };"
    + "var __lb = readyAnswerLabel_('bundle', { big: 1 }); readyAnswerPut_(__lb, __big, 'bundle', { big: 1 });");
  assert.ok(Number(plain(rt.run("CacheService.getScriptCache().get(__lb)"))) > 1, "more than one part");
  assert.equal(plain(rt.run("readyAnswerGet_(__lb).s === __big.s")), true);
});

// ---- Part 3: the Home cards, Needs review and Home's expected payments; the timer prepares them after a change ----
const START3 = [["getHomeGlance", {}], ["listPendingEntries", {}], ["listExpectedPayments", { scope: "home", today: "2026-11-28" }]];
function warm3() {
  const { rt } = freshApp();
  rt.run("setSetting_('business_features', 'yes')");
  for (let i = 0; i < 2; i++) START3.forEach(([a, p]) => post(rt, a, p));
  return rt;
}

test("the Home cards, Needs review and Home's expected payments are served ready too, identical to fresh ones", () => {
  const rt = warm3();
  START3.forEach(([a, p]) => {
    const stored = post(rt, a, p);
    assert.ok(labels(stored).includes("ready hit"), a + ": " + labels(stored).join(", "));
    assert.deepEqual(stored.data, post(rt, a, Object.assign({ fresh: true }, p)).data, a);
  });
});

test("a project's expected payments are never kept ready (only Home's card is)", () => {
  const rt = warm3();
  const a = post(rt, "listExpectedPayments", { scope: "all" });
  const b = post(rt, "listExpectedPayments", { scope: "all" });
  assert.ok(!labels(a).includes("ready hit") && !labels(b).includes("ready hit"));
});

test("after new bank e-mails the timer prepares the answers, so the next start is ready and shows them", () => {
  const rt = warm3();
  post(rt, "getStartupBundle", { entriesLimit: 21 });
  rt.run("runAutomation()");
  rt.svc.gmail.addEmail({ from: "servicioalcliente@netinterbank.com.pe", subject: "Constancia de Pago Plin",
    body: "Monto y moneda: S/ 13.00\nDestinatario: Ana Prueba\nCuenta cargo\nCuenta Simple\nSoles\n000 0000000123\nCódigo de operación: RA1313" });
  rt.svc.props.delete("EMAIL_SCAN_LAST_AT");
  rt.run("runAutomation()");
  const pending = post(rt, "listPendingEntries", {});
  assert.ok(labels(pending).includes("ready hit"), "prepared by the timer");
  assert.ok(JSON.stringify(pending.data).includes("13"), "and it has the new e-mail");
  assert.ok(labels(post(rt, "getStartupBundle", { entriesLimit: 21 })).includes("ready hit"));
  assert.ok(labels(post(rt, "getHomeGlance", {})).includes("ready hit"));
});

test("a quiet timer run prepares nothing", () => {
  const rt = warm3();
  rt.run("runAutomation()");
  rt.run("var __made = 0; var __p = prepareReadyAnswers_; prepareReadyAnswers_ = function () { __made++; return __p(); };");
  rt.run("runAutomation()");
  assert.equal(plain(rt.run("__made")), 0);
});

// Balances (speed check, 2026-11-29): Overview's card and one account's movements are ready answers too.
function warmBalances() {
  const rt = warm();
  const pm = rt.rows("Payment Methods").find((p) => p.type !== "investment" && p.type !== "cash");
  rt.api("setPaymentMethodOpeningBalance", { id: pm.id, balances: [{ currency: "PEN", amount: 500, date: "2025-01-01" }] });
  rt.api("listPaymentMethodBalances", {});   // worked out and stored
  return { rt, pm };
}

test("balances with nothing changed come from the stored answer, identical to a fresh one", () => {
  const { rt, pm } = warmBalances();
  const stored = post(rt, "listPaymentMethodBalances", {});
  assert.ok(labels(stored).includes("ready hit"), labels(stored).join(", "));
  const fresh = post(rt, "listPaymentMethodBalances", { fresh: true });
  assert.ok(!labels(fresh).includes("ready hit"));
  assert.deepEqual(stored.data, fresh.data);
  rt.api("getPaymentMethodMovements", { paymentMethodId: pm.id });
  const mv = post(rt, "getPaymentMethodMovements", { paymentMethodId: pm.id });
  assert.ok(labels(mv).includes("ready hit"));
  assert.deepEqual(mv.data, post(rt, "getPaymentMethodMovements", { paymentMethodId: pm.id, fresh: true }).data);
});

test("a new entry on the account changes the next balance (not the stored one)", () => {
  const { rt, pm } = warmBalances();
  const before = post(rt, "listPaymentMethodBalances", {}).data.find((r) => r.id === pm.id).balances[0].amount;
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const today = plain(rt.run("Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd')"));
  rt.api("createEntry", { type: "expense", date: today, amount: 7.77, currency: "PEN", category_id: cat.id, payment_method_id: pm.id, paid_by: "me", description: "Saldo prueba" });
  const res = post(rt, "listPaymentMethodBalances", {});
  assert.ok(!labels(res).includes("ready hit"));
  assert.equal(Math.round((before - res.data.find((r) => r.id === pm.id).balances[0].amount) * 100) / 100, 7.77);
});

test("the timer prepares the balances the phone last asked for", () => {
  const { rt } = warmBalances();
  rt.run("noteDataChange_()");   // as if a timer run had read new bank e-mails
  assert.ok(plain(rt.run("prepareReadyAnswers_()")) >= 1);
  assert.ok(labels(post(rt, "listPaymentMethodBalances", {})).includes("ready hit"));
});
