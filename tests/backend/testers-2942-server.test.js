// Server fixes after the full testers round on 2.94.2 (made-up names and values only):
//  - a hand edit in any tab of the Sheet moves the change counter, so the start's ready answers are not served stale;
//  - one or two letters typed in a bot never pick a longer name ("loan o 10" made a loan to Omar);
//  - a typed amount that is not a plain number ("1e12", "12abc") or is above the app's limit saves nothing and says so;
//  - saveEntryAllMany refuses the same entry twice in one batch and takes at most 5; a request id's remembered answer belongs
//    to its own action.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const SECRET = "test-relay-secret-0123456789abcdef";

// ---- M1: hand edits move the change counter ----

test("a cell typed by hand in any tab moves the change counter (simple onEdit)", () => {
  const { rt } = freshApp({ small: true });
  const counter = () => plain(rt.run("dataChangeVersion_()"));
  for (const tab of ["Entries", "Payment Methods", "Settings", "Loans"]) {
    const before = counter();
    rt.run(`onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName(${JSON.stringify(tab)}).getRange(2, 2) })`);
    assert.notEqual(counter(), before, tab + ": the counter moved");
  }
  // A log tab no ready answer reads is not a change.
  rt.run("SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Perf Reports') || SpreadsheetApp.getActiveSpreadsheet().insertSheet('Perf Reports')");
  const before = counter();
  rt.run("onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Perf Reports').getRange(2, 1) })");
  assert.equal(counter(), before);
  assert.doesNotThrow(() => rt.run("onEdit({})"));
});

test("after a hand edit the next start works its answer out again (no stored answer from before the edit)", () => {
  const { rt } = freshApp({ small: true });
  rt.api("getStartupBundle", { entriesLimit: 21 });
  rt.api("getStartupBundle", { entriesLimit: 21 });
  const post = () => {
    rt.ctx.__body = JSON.stringify({ accessCode: rt.ACCESS_CODE, action: "getStartupBundle", payload: { entriesLimit: 21 } });
    return JSON.parse(rt.run("doPost({ postData: { contents: __body } }).getContent()"));
  };
  const hit = (res) => (res.serverParts || []).some((p) => p[0] === "ready hit");
  assert.ok(hit(post()), "stored before the edit");
  rt.run("onEdit({ range: SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Entries').getRange(2, 3) })");
  assert.ok(!hit(post()), "worked out again after the hand edit");
});

test("a row added or removed by hand (on-change trigger) moves the counter; a format change does not; installed once", () => {
  const { rt } = freshApp({ small: true });
  const counter = () => plain(rt.run("dataChangeVersion_()"));
  let before = counter();
  rt.run("onSheetChange_({ changeType: 'REMOVE_ROW' })");
  assert.notEqual(counter(), before);
  before = counter();
  rt.run("onSheetChange_({ changeType: 'FORMAT' })");
  assert.equal(counter(), before);
  // A cell edit made through the Sheets API or an add-on reaches only this trigger (onEdit does not fire for it): it counts.
  rt.run("onSheetChange_({ changeType: 'EDIT' })");
  assert.notEqual(counter(), before);
  assert.doesNotThrow(() => rt.run("onSheetChange_(undefined)"));
  const count = () => plain(rt.run("ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'onSheetChange_'; }).length"));
  assert.equal(count(), 0);
  rt.api("getMeta", {});
  rt.api("getMeta", {});
  assert.equal(count(), 1);
});

// ---- M3: short names ----

test("one or two letters only match a name that is exactly that", () => {
  const { rt } = freshApp({ small: true });
  rt.ctx.__items = [{ name: "Omar Lin" }, { name: "Al" }, { name: "Olga Ruiz" }, { name: "Bea" }];
  const pick = (t) => plain(rt.run(`(function () { var r = pickByName_(__items, ${JSON.stringify(t)}, function (x) { return x.name; }); return r ? r.name : null; })()`));
  assert.equal(pick("o"), null);
  assert.equal(pick("om"), null);
  assert.equal(pick("al"), "Al");
  assert.equal(pick("oma"), "Omar Lin", "three letters still find the start of a name");
  assert.equal(pick("be"), null);
  assert.equal(pick("1"), null);
});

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
  const say = (text) => rt.rawPost(JSON.stringify({ whatsapp: { id: "wamid.i" + (++n), from: "51900000000", type: "text", text }, relay_secret: SECRET }));
  return { rt, say, sent };
}

test("'loan o 10' makes no loan to Omar: the entry waits and the bot asks which friend, with the friend list", () => {
  const wa = whatsappApp();
  const omar = wa.rt.api("addFriend", { name: "Omar Lin" });
  const before = wa.rt.rows("Loans").filter((l) => l.friend_id === omar.id).length;
  wa.say("loan o 10");
  assert.equal(wa.rt.rows("Loans").filter((l) => l.friend_id === omar.id).length, before, "no loan to Omar");
  const e = wa.rt.rows("Entries").filter((x) => x.source === "whatsapp").pop();
  assert.equal(e.status, "pending", "kept waiting");
  const ask = wa.sent.find((m) => /don't know a friend called|No conozco a ningún amigo/.test(m));
  assert.ok(ask, wa.sent.join("\n"));
  assert.ok(ask.includes("Omar Lin"), "the list offers the friends");
  assert.ok(ask.includes("wacv:" + e.id + ":l:"), "a tap makes the loan");
});

test("on Telegram too: 'loan o 10' asks which friend with buttons, and '1e12 cafe' says the amount looks wrong", () => {
  const { rt } = freshApp({ small: true });
  const chat = linkTelegram(rt);
  let n = 0;
  const say = (text) => rt.rawPost(JSON.stringify({ update_id: 7100 + (++n), message: { chat: { id: chat }, message_id: 900 + n, date: Math.floor(Date.now() / 1000), text } }));
  const sent = () => rt.svc.fetchLog.filter((f) => /sendMessage/.test(f.url)).map((f) => JSON.parse(f.options.payload));
  const loans = rt.rows("Loans").length;
  say("loan o 10");
  assert.equal(rt.rows("Loans").length, loans, "no loan");
  const ask = sent().find((m) => /don't know a friend called|No conozco a ningún amigo/.test(m.text));
  assert.ok(ask && ask.reply_markup && ask.reply_markup.inline_keyboard.length > 1, "a list of friends to tap");
  say("1e12 cafe");
  assert.ok(sent().some((m) => /doesn't look right|no parece correcto/.test(m.text)));
});

// ---- M4: typed amounts ----

test("a typed amount that is not a plain number, or above the limit, saves nothing and says so", () => {
  const { rt } = freshApp({ small: true });
  const before = rt.rows("Entries").length;
  let i = 0;
  const type = (text) => { rt.ctx.__p = { id: "odd-" + (++i), text }; return plain(rt.run("saveTypedEntry_({ id: __p.id, text: __p.text }, 'telegram')")); };
  for (const text of ["loan Zed 1e12", "1e12 cafe", "12abc lunch", "99999999999999999999 cafe", "cafe 2000000000000", "taxi 12.3.4", "taxi 1_000"]) {
    const r = type(text);
    assert.equal(r.saved, false, text);
    assert.match(r.reply, /doesn't look right|no parece correcto/, text);
  }
  assert.equal(rt.rows("Entries").length, before, "nothing saved");
  // Plain amounts still work, with a currency glued or before.
  for (const [text, amount, cur] of [["25 lunch", 25, null], ["10usd netflix", 10, "USD"], ["USD10 netflix", 10, "USD"], ["taxi a Miraflores 2 personas 15", 15, null], ["1,200.50 rent", 1200.5, null]]) {
    const r = type(text);
    assert.equal(r.saved, true, text);
    assert.equal(Number(r.entry.amount), amount, text);
    if (cur) assert.equal(r.entry.currency, cur, text);
  }
});

test("the 'amount' reply word reads the whole number: 'amount 1e12' is not applied", () => {
  const { rt } = freshApp({ small: true });
  rt.ctx.__p = { id: "amt-1", text: "25 lunch" };
  const r = plain(rt.run("saveTypedEntry_({ id: __p.id, text: __p.text }, 'telegram')"));
  const res = plain(rt.run(`applyEditCommand_(${JSON.stringify(r.entry.id)}, 'amount 1e12', { keepWaiting: true })`));
  assert.equal(res.failed, true, "not applied");
  assert.equal(Number(rt.rows("Entries").find((e) => e.id === r.entry.id).amount), 25);
  rt.run(`applyEditCommand_(${JSON.stringify(r.entry.id)}, 'amount 30.5', { keepWaiting: true })`);
  assert.equal(Number(rt.rows("Entries").find((e) => e.id === r.entry.id).amount), 30.5);
});

// ---- O16: saveEntryAllMany and the request-id answers ----

function pending(rt, description, amount) {
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const id = rt.api("createEntry", { type: "expense", date: "2026-03-01", amount, currency: "PEN", category_id: cat.id, description, status: "pending" });
  const entryId = (id && id.id) || id;
  return { id: entryId, cat: cat.id };
}

test("the same entry twice in one batch: the second is refused with its reason; more than 5 is refused", () => {
  const { rt } = freshApp({ small: true });
  const a = pending(rt, "Twice one", 18);
  const res = rt.api("saveEntryAllMany", { items: [
    { id: a.id, fields: { description: "Twice one", amount: 18, category_id: a.cat } },
    { id: a.id, fields: { description: "Twice one (changed)", amount: 20, category_id: a.cat } }
  ] });
  assert.deepEqual(res.results.map((r) => r.ok), [true, false]);
  assert.match(res.results[1].error, /twice|dos veces/);
  const many = Array.from({ length: 6 }, () => ({ id: a.id, fields: {} }));
  assert.throws(() => rt.api("saveEntryAllMany", { items: many }));
});

test("a request id reused by another action never gets the first action's answer", () => {
  const { rt } = freshApp({ small: true });
  const f1 = rt.api("addFriend", { name: "Reuse One", _requestId: "same-id-1" });
  const t = rt.api("addTrip", { name: "Reuse Trip", start_date: "2026-03-01", end_date: "2026-03-05", _requestId: "same-id-1" });
  assert.notDeepEqual(plain(t), plain(f1));
  assert.ok(rt.rows("Trips").some((x) => x.name === "Reuse Trip"), "the second action ran");
  const again = rt.api("addFriend", { name: "Reuse One", _requestId: "same-id-1" });
  assert.deepEqual(plain(again), plain(f1), "a real resend still gets its own answer");
  assert.equal(rt.rows("Friends").filter((x) => x.name === "Reuse One").length, 1);
});

test("a request id longer than 100 characters is refused before anything is saved", () => {
  const { rt } = freshApp({ small: true });
  const before = rt.rows("Friends").length;
  assert.throws(() => rt.api("addFriend", { name: "Long Id", _requestId: "x".repeat(300) }), /could not be read|no se pudo leer/);
  assert.equal(rt.rows("Friends").length, before);
  rt.api("addFriend", { name: "Short Id", _requestId: "11111111-2222-3333-4444-555555555555" });
  assert.ok(rt.rows("Friends").some((x) => x.name === "Short Id"));
});
