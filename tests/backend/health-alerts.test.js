// Step 2 of the health messages (backend/HealthReport.gs): "a friend may need a hand" every morning, and "slower than the week
// before" in the Monday message. Made-up ids, names and numbers only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Monday 2026-12-21, 10:00 in Lima (UTC-5). "Yesterday" there is Sunday 2026-12-20.
const MONDAY_10 = Date.parse("2026-12-21T15:00:00Z");
const SUNDAY_NOON = Date.parse("2026-12-20T17:00:00Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const OWNER = "0f8c1c5e-0000-4a2b-9c3d-000000000000";
const ANA = "0f8c1c5e-1111-4a2b-9c3d-aaaaaaaaaaaa";
const LUIS = "0f8c1c5e-2222-4a2b-9c3d-bbbbbbbbbbbb";
const OLD = "0f8c1c5e-3333-4a2b-9c3d-cccccccccccc";

function putRows(rt, tab, rows) {
  if (!rows.length) return;
  const ensure = tab === "Perf Reports" ? "ensurePerfReportsSheet_()" : "ensureBetaEventsSheet_()";
  rt.run(`(function (rows) { var sh = ${ensure}; sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows); })(${JSON.stringify(rows)})`);
}
// received_at, install_id, label, seq, at, kind, action, total_ms, server_ms, cold, attempts, ok, app_version, device
const perfRow = (ms, install, label, { ok = "yes", attempts = 1, app = "2.96.0", action = "saveEntryAll", total = 900, server = 400 } = {}) =>
  [iso(ms), install, label, 1, iso(ms), "call", action, total, server, "no", attempts, ok, app, "iPhone (home screen)"];
const betaRow = (ms, install, label, kind, name, detail) =>
  [iso(ms), install, label, 1, iso(ms), kind, name, detail, 1, "2.96.0", "iPhone (home screen)"];
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const telegramTexts = (rt) => rt.svc.fetchLog.filter((f) => /sendMessage/.test(f.url)).map((f) => JSON.parse(f.options.payload).text);

function app() {
  const { rt } = freshApp({ small: true });
  linkTelegram(rt);
  return rt;
}
const check = (rt, now = MONDAY_10) => rt.run(`friendCheckIfDue_(${now})`);
const noBaseline = (rt) => rt.svc.props.set("FRIEND_QUIET_TOLD", "{}");   // as if the first run already happened

// ---- A friend may need a hand ----

test("3 real failures in a day are reported; no-connection failures and the owner's phone are not", () => {
  const rt = app();
  noBaseline(rt);
  putRows(rt, "Perf Reports", [
    ...times(3, (i) => perfRow(SUNDAY_NOON + i * MIN, ANA, "Ana", { ok: "no", action: i ? "saveEntryAll" : "recordRepayment" })),
    ...times(4, (i) => perfRow(SUNDAY_NOON + i * MIN, LUIS, "Luis", { ok: "no" })),
    ...times(9, (i) => perfRow(SUNDAY_NOON + i * MIN, OWNER, "Owner", { ok: "no" })),
  ]);
  // Luis: 2 of his 4 failures were "no connection" -> 2 real ones, under the line.
  putRows(rt, "Beta Events", times(2, (i) => betaRow(SUNDAY_NOON + i, LUIS, "Luis", "error", "saveEntryAll", "network")));
  assert.equal(check(rt).sent, true);
  const texts = telegramTexts(rt);
  assert.equal(texts.length, 1);
  assert.match(texts[0], /A friend may need a hand \(yesterday\)/);
  assert.match(texts[0], /- Ana: 3 calls failed \(not counting no connection\), on 2\.96\.0: saveEntryAll 2, recordRepayment 1/);
  assert.doesNotMatch(texts[0], /Luis|Owner|You/);
});

test("failures from the day before yesterday are not yesterday's", () => {
  const rt = app();
  noBaseline(rt);
  putRows(rt, "Perf Reports", times(5, (i) => perfRow(SUNDAY_NOON - DAY + i * MIN, ANA, "Ana", { ok: "no" })));
  assert.equal(check(rt).skipped, "nothing");
  assert.equal(telegramTexts(rt).length, 0);
});

test("5 calls needing 3 or more tries are reported", () => {
  const rt = app();
  noBaseline(rt);
  putRows(rt, "Perf Reports", [
    ...times(5, (i) => perfRow(SUNDAY_NOON + i * MIN, ANA, "Ana", { attempts: 3 })),
    ...times(9, (i) => perfRow(SUNDAY_NOON + i * MIN, LUIS, "Luis", { attempts: 2 })),
  ]);
  check(rt);
  const text = telegramTexts(rt)[0];
  assert.match(text, /- Ana: 5 calls needed 3 or more tries, on 2\.96\.0/);
  assert.doesNotMatch(text, /Luis/);
});

test("once a day, from 9:00; a failed send is tried again", () => {
  const rt = app();
  noBaseline(rt);
  putRows(rt, "Perf Reports", times(3, (i) => perfRow(SUNDAY_NOON + i * MIN, ANA, "Ana", { ok: "no" })));
  assert.equal(check(rt, MONDAY_10 - 2 * HOUR).skipped, "not due");                    // 8:00 in Lima
  rt.state.fetchHandler = () => ({ code: 500, body: "{}" });
  assert.equal(check(rt).sent, false);
  rt.state.fetchHandler = null;
  assert.equal(check(rt, MONDAY_10 + HOUR).sent, true);
  assert.equal(check(rt, MONDAY_10 + 2 * HOUR).skipped, "not due");
  assert.equal(telegramTexts(rt).length, 2);   // the refused try and the one that went
});

test("a quiet phone is told once per quiet spell, between 14 and 30 days", () => {
  const rt = app();
  noBaseline(rt);
  putRows(rt, "Perf Reports", [
    perfRow(MONDAY_10 - 40 * DAY, OLD, "jp1"),                     // rows arrive in time order, as in the real tab
    perfRow(MONDAY_10 - 15 * DAY, ANA, "Ana", { app: "2.69.3" }),
    perfRow(MONDAY_10 - 10 * DAY, LUIS, "Luis"),
  ]);
  check(rt);
  assert.match(telegramTexts(rt)[0], /- Ana: has not opened the app for 15 days \(last 2026-12-06, 2\.69\.3\)/);
  assert.doesNotMatch(telegramTexts(rt)[0], /Luis|jp1/);
  assert.equal(check(rt, MONDAY_10 + DAY).skipped, "nothing");               // already told
  // Ana comes back, then goes quiet again 14 days later: told again.
  putRows(rt, "Perf Reports", [perfRow(MONDAY_10 + 2 * DAY, ANA, "Ana", { app: "2.106.0" })]);
  assert.equal(check(rt, MONDAY_10 + 3 * DAY).skipped, "nothing");
  check(rt, MONDAY_10 + 16 * DAY);
  const texts = telegramTexts(rt);
  assert.equal(texts.length, 2);
  assert.match(texts[1], /- Ana: has not opened the app for 14 days \(last 2026-12-23, 2\.106\.0\)/);
});

test("the first run notes phones already quiet without messaging them, but still reports trouble", () => {
  const rt = app();
  putRows(rt, "Perf Reports", [
    perfRow(MONDAY_10 - 24 * DAY, LUIS, "Luis"),
    ...times(3, (i) => perfRow(SUNDAY_NOON + i * MIN, ANA, "Ana", { ok: "no" })),
  ]);
  check(rt);
  const texts = telegramTexts(rt);
  assert.equal(texts.length, 1);
  assert.match(texts[0], /Ana: 3 calls failed/);
  assert.doesNotMatch(texts[0], /Luis/);
  assert.equal(check(rt, MONDAY_10 + DAY).skipped, "nothing");               // Luis stays noted
});

test("the first run with only quiet phones sends nothing and remembers them", () => {
  const rt = app();
  putRows(rt, "Perf Reports", [perfRow(MONDAY_10 - 24 * DAY, LUIS, "Luis")]);
  assert.equal(check(rt).skipped, "nothing");
  assert.ok(JSON.parse(rt.svc.props.get("FRIEND_QUIET_TOLD"))[LUIS]);
});

test("the morning message in Spanish", () => {
  const rt = app();
  noBaseline(rt);
  rt.run("REQUEST_LANG_ = 'es'");
  putRows(rt, "Perf Reports", times(3, (i) => perfRow(SUNDAY_NOON + i * MIN, ANA, "Ana", { ok: "no" })));
  check(rt);
  assert.match(telegramTexts(rt)[0], /Quizás un amigo necesite ayuda \(ayer\)\n- Ana: 3 llamadas fallaron \(sin contar falta de conexión\), en 2\.96\.0: saveEntryAll 3/);
});

test("no friend check on a friend's copy or without Telegram", () => {
  const friend = app();
  friend.svc.props.set("FEATURES", "keepawake");
  assert.equal(friend.run(`friendCheckIfDue_(${MONDAY_10})`).skipped, "not due");
  const { rt } = freshApp({ small: true });
  assert.equal(rt.run(`friendCheckIfDue_(${MONDAY_10})`).skipped, "no telegram");
});

// ---- Slower than the week before ----

// 30 calls of `action` in each week, with the given phone waits (ms).
const weeks = (action, before, now, { n = 30, serverBefore = 400, serverNow = 400, appBefore = "2.105.0", appNow = "2.106.0" } = {}) => [
  ...times(n, (i) => perfRow(MONDAY_10 - 13 * DAY + i * MIN, ANA, "Ana", { action, total: before, server: serverBefore, app: appBefore })),
  ...times(n, (i) => perfRow(MONDAY_10 - 6 * DAY + i * MIN, ANA, "Ana", { action, total: now, server: serverNow, app: appNow })),
];
const report = (rt) => rt.run(`buildHealthReport_(${MONDAY_10})`);

test("an action 30% and half a second slower is listed, with the server time and the releases in between", () => {
  const rt = app();
  putRows(rt, "Perf Reports", [
    ...weeks("getEntries", 2000, 2800, { serverBefore: 900, serverNow: 1500 }),
    ...weeks("saveEntryAll", 2000, 2400),                          // +20%: not enough
    ...weeks("getBudgets", 1000, 1400),                            // +40% but only 0.4 s: not enough
  ]);
  const text = report(rt);
  assert.match(text, /Slower than the week before \(typical phone wait\)\n- getEntries: 2\.8 s, was 2\.0 s \(\+40%\), 30 calls; server 1\.5 s, was 0\.9 s\nReleases in between: 2\.106\.0/);
  assert.doesNotMatch(text, /saveEntryAll:|getBudgets:/);
});

test("fewer than 30 calls a week, or failed calls, never make a line", () => {
  const rt = app();
  putRows(rt, "Perf Reports", [
    ...weeks("getEntries", 2000, 4000, { n: 29 }),
    ...times(30, (i) => perfRow(MONDAY_10 - 13 * DAY + i * MIN, ANA, "Ana", { action: "getLoans", total: 1000 })),
    ...times(30, (i) => perfRow(MONDAY_10 - 6 * DAY + i * MIN, ANA, "Ana", { action: "getLoans", total: 9000, ok: "no" })),
  ]);
  assert.doesNotMatch(report(rt), /Slower than/);
});

test("at most 5 lines, the biggest change first; Spanish too", () => {
  const rt = app();
  const rows = [];
  for (let k = 1; k <= 7; k++) rows.push(...weeks("action" + k, 1000, 1000 + k * 1000));
  putRows(rt, "Perf Reports", rows);
  const text = report(rt);
  const lines = text.split("\n").filter((l) => /^- action\d:/.test(l));
  assert.deepEqual(lines.map((l) => l.slice(2, 9)), ["action7", "action6", "action5", "action4", "action3"]);
  rt.run("REQUEST_LANG_ = 'es'");
  assert.match(report(rt), /Más lento que la semana anterior \(espera típica en el celular\)\n- action7: 8\.0 s, antes 1\.0 s \(\+700%\), 30 llamadas; servidor 0\.4 s, antes 0\.4 s/);
});

test("the morning check runs inside the automation, and its failure never stops it", () => {
  const rt = app();
  rt.run("friendCheckIfDue_ = function () { throw new Error('boom'); }");
  rt.run("runAutomation()");
  assert.ok(true);
});
