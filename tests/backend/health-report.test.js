// The owner's weekly health message and the timer-time warning (backend/HealthReport.gs, reportRowsSince_ in PerfReports.gs).
// Made-up ids, names and numbers only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// Monday 2026-12-21, 10:00 in Lima (UTC-5).
const MONDAY_10 = Date.parse("2026-12-21T15:00:00Z");
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

const OWNER = "0f8c1c5e-0000-4a2b-9c3d-000000000000";
const ANA = "0f8c1c5e-1111-4a2b-9c3d-aaaaaaaaaaaa";
const LUIS = "0f8c1c5e-2222-4a2b-9c3d-bbbbbbbbbbbb";
const OLD = "0f8c1c5e-3333-4a2b-9c3d-cccccccccccc";

// Rows written straight into the two tabs, in arrival order (as the real report doors do).
function putRows(rt, tab, rows) {
  const ensure = tab === "Perf Reports" ? "ensurePerfReportsSheet_()" : "ensureBetaEventsSheet_()";
  rt.run(`(function (rows) { var sh = ${ensure}; sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows); })(${JSON.stringify(rows)})`);
}
// received_at, install_id, label, seq, at, kind, action, total_ms, server_ms, cold, attempts, ok, app_version, device
const perfRow = (ms, install, label, { ok = "yes", attempts = 1, app = "2.96.0", action = "saveEntryAll", device = "iPhone (home screen)" } = {}) =>
  [iso(ms), install, label, 1, iso(ms), "call", action, 900, 400, "no", attempts, ok, app, device];
// received_at, install_id, label, seq, at, kind, name, detail, n, app_version, device
const betaRow = (ms, install, label, kind, name, detail, n = 1) =>
  [iso(ms), install, label, 1, iso(ms), kind, name, detail, n, "2.96.0", "iPhone (home screen)"];

function appWithWeek() {
  const { rt } = freshApp({ small: true });
  const t = MONDAY_10 - 3 * DAY;
  putRows(rt, "Perf Reports", [
    perfRow(MONDAY_10 - 40 * DAY, OLD, "jp1", { app: "0.21.0" }),           // an old test phone: left out
    perfRow(MONDAY_10 - 20 * DAY, LUIS, "Luis", { app: "2.69.3" }),          // quiet this week
    perfRow(t, OWNER, "Owner", { app: "2026-12-18T10:00:00Z" }),
    perfRow(t + 1000, OWNER, "Owner", { ok: "no", app: "2026-12-18T10:00:00Z" }),
    perfRow(t + 2000, OWNER, "Owner", { ok: "no", attempts: 2, app: "2026-12-18T10:00:00Z" }),
    perfRow(t + 3000, ANA, "Ana"),
    perfRow(t + 4000, ANA, "Ana", { ok: "no", attempts: 3 }),
  ]);
  putRows(rt, "Beta Events", [
    betaRow(t, OWNER, "Owner", "error", "saveEntryAll", "network"),          // no connection: not counted
    betaRow(t + 1, OWNER, "Owner", "error", "saveEntryAll", "network"),
    betaRow(t + 2, ANA, "Ana", "queue", "edited", "bcp"),
    betaRow(t + 3, ANA, "Ana", "queue_edit", "account", "bcp"),
    betaRow(t + 4, ANA, "Ana", "queue", "discarded", "bcp"),
    betaRow(t + 5, ANA, "Ana", "queue", "edited", "interbank"),
    betaRow(t + 6, ANA, "Ana", "queue_edit", "description", "interbank"),
    betaRow(t + 7, ANA, "Ana", "queue", "edited", "no_account"),
  ]);
  return rt;
}

const report = (rt, now = MONDAY_10) => rt.run(`buildHealthReport_(${now})`);

test("reportRowsSince_ reads only the newest rows, oldest first, across chunks, and changes nothing", () => {
  const rt = appWithWeek();
  const before = JSON.stringify(rt.run("ensurePerfReportsSheet_().getDataRange().getValues()"));
  rt.run("REPORT_READ_CHUNK_ = 2");
  const out = rt.run(`reportRowsSince_(PERF_REPORTS_SHEET_, PERF_REPORT_HEADERS_, ${JSON.stringify(iso(MONDAY_10 - 7 * DAY))})`);
  assert.equal(out.total, 7);
  assert.deepEqual(JSON.parse(JSON.stringify(out.rows.map((r) => r.label))), ["Owner", "Owner", "Owner", "Ana", "Ana"]);
  assert.equal(JSON.stringify(rt.run("ensurePerfReportsSheet_().getDataRange().getValues()")), before);
});

test("a missing report tab reads as empty", () => {
  const { rt } = freshApp({ small: true });
  const out = rt.run(`reportRowsSince_('Beta Events', BETA_HEADERS_, '2026-01-01T00:00:00Z')`);
  assert.deepEqual([out.rows.length, out.total], [0, 0]);
  assert.ok(!rt.svc.ss.getSheetByName("Beta Events"), "reading never creates the tab");
});

test("the weekly message: phones, failures without no-connection, Needs review per bank, tab rows", () => {
  const rt = appWithWeek();
  const text = report(rt);
  assert.match(text, /Weekly health, 2026-12-14 to 2026-12-20/);
  assert.match(text, /- You: 3 calls, 0 failed \(not counting no-connection\), 1 needed a retry\n/);
  assert.match(text, /- Ana: 2 calls, 1 failed \(not counting no-connection\), 1 needed a retry · 2\.96\.0/);
  assert.match(text, /- Luis: no report for 20 days \(last 2026-12-01, 2\.69\.3\)/);
  assert.doesNotMatch(text, /jp1/, "a phone silent for over 30 days is left out");
  assert.match(text, /- BCP: 2 handled \(discarded: 1\), most changed: account/);
  assert.match(text, /- Interbank: 1 handled \(discarded: 0\), most changed: description/);
  assert.match(text, /- Bank with no account in the app: 1 handled \(discarded: 0\)\n/);
  assert.match(text, /"Perf Reports" tab: 7 rows \(room for years at this pace\)/);
  assert.match(text, /not measured yet/);
});

test("the weekly message in Spanish", () => {
  const rt = appWithWeek();
  rt.run("REQUEST_LANG_ = 'es'");
  const text = report(rt);
  assert.match(text, /Salud de la semana, del 2026-12-14 al 2026-12-20/);
  assert.match(text, /- Tú: 3 llamadas, 0 fallidas/);
  assert.match(text, /- Luis: sin reportes desde hace 20 días/);
  assert.match(text, /- BCP: 2 atendidos \(descartados: 1\), lo más cambiado: cuenta/);
  assert.doesNotMatch(text, /health\./, "no text key left untranslated");
});

test("counts have thousands separators", () => {
  const { rt } = freshApp({ small: true });
  const t = MONDAY_10 - DAY;
  putRows(rt, "Perf Reports", Array.from({ length: 1200 }, (_, i) => perfRow(t + i, ANA, "Ana")));
  assert.match(report(rt), /- Ana: 1,200 calls/);
});

test("a week with no reports says so", () => {
  const { rt } = freshApp({ small: true });
  assert.match(report(rt), /No phone sent a report this week\./);
});

test("timer time: a run adds its time; a run cut off at 6 minutes is counted on the next start", () => {
  const { rt } = freshApp({ small: true });
  const t = MONDAY_10 - DAY;
  rt.run(`timerStart_('automation', ${t}); timerEnd_('automation', ${t + 30000});`);
  rt.run(`timerStart_('ping', ${t}); timerEnd_('ping', ${t + 5000});`);
  rt.run(`timerStart_('automation', ${t + 15 * MIN});`);          // never ends: Google cut it off
  rt.run(`timerStart_('automation', ${t + 30 * MIN}); timerEnd_('automation', ${t + 30 * MIN + 10000});`);
  const days = rt.run(`timerDays_(${MONDAY_10})`);
  assert.deepEqual(JSON.parse(JSON.stringify(days["2026-12-20"])), { ms: 30000 + 5000 + 6 * MIN + 10000, runs: 4, cut: 1 });
});

test("timer time keeps 8 days", () => {
  const { rt } = freshApp({ small: true });
  for (let d = 12; d >= 1; d--) rt.run(`timerStart_('ping', ${MONDAY_10 - d * DAY}); timerEnd_('ping', ${MONDAY_10 - d * DAY + 1000});`);
  assert.equal(Object.keys(rt.run(`timerDays_(${MONDAY_10})`)).length, 8);
});

test("the weekly message shows the timer days measured", () => {
  const rt = appWithWeek();
  for (let d = 1; d <= 2; d++) rt.run(`timerStart_('automation', ${MONDAY_10 - d * DAY}); timerEnd_('automation', ${MONDAY_10 - d * DAY + (d * 50) * MIN});`);
  rt.run(`AUTOMATION_TIMINGS_KEY_; PropertiesService.getScriptProperties().setProperty('AUTOMATION_TIMINGS', JSON.stringify([{ steps: { emails: 4000, budgets: 90000 } }]))`);
  const text = report(rt);
  assert.match(text, /Google timer time: 75 min a day on average \(2 days measured; a free account gets 90\)/);
  assert.match(text, /Worst day: 2026-12-19, 100 min\n/);
  assert.match(text, /Runs cut off at 6 minutes \(or stuck\): none in the week/);
  assert.match(text, /Slowest step lately: "budgets", 90 s a run/);
});

const telegramTexts = (rt) => rt.svc.fetchLog.filter((f) => /sendMessage/.test(f.url)).map((f) => JSON.parse(f.options.payload).text);

test("the weekly message counts the runs cut off, with the day that had most", () => {
  const rt = appWithWeek();
  const cutAt = (t) => rt.run(`timerStart_('automation', ${t}); timerStart_('automation', ${t + 15 * MIN}); timerEnd_('automation', ${t + 16 * MIN});`);
  cutAt(MONDAY_10 - 3 * DAY);
  cutAt(MONDAY_10 - 2 * DAY); cutAt(MONDAY_10 - 2 * DAY + HOUR);
  assert.match(report(rt), /Runs cut off at 6 minutes \(or stuck\): 3 in the week, most on 2026-12-19 \(2\)/);
  rt.run(`REQUEST_LANG_ = 'es'`);
  assert.match(report(rt), /Ejecuciones cortadas a los 6 minutos \(o colgadas\): 3 en la semana, la mayoría el 2026-12-19 \(2\)/);
});

test("the warning goes once a day, only past 240 minutes, never on a friend's copy", () => {
  const { rt } = freshApp({ small: true });
  linkTelegram(rt);
  const start = MONDAY_10 - 5 * HOUR;
  rt.run(`timerStart_('automation', ${start}); timerEnd_('automation', ${start + 239 * MIN});`);
  assert.equal(rt.run(`timerTimeWarnIfDue_(${MONDAY_10})`).skipped, "under");
  rt.run(`timerStart_('ping', ${start}); timerEnd_('ping', ${start + 2 * MIN});`);
  assert.equal(rt.run(`timerTimeWarnIfDue_(${MONDAY_10})`).sent, true);
  assert.equal(rt.run(`timerTimeWarnIfDue_(${MONDAY_10 + HOUR})`).skipped, "warned");
  const texts = telegramTexts(rt);
  assert.equal(texts.length, 1);
  assert.match(texts[0], /Google timer time today: 241 min, past the 240-minute warning line/);

  const friend = freshApp({ small: true }).rt;
  linkTelegram(friend);
  friend.svc.props.set("FEATURES", "keepawake");
  friend.run(`timerStart_('automation', ${start}); timerEnd_('automation', ${start + 250 * MIN});`);
  assert.equal(friend.run(`timerTimeWarnIfDue_(${MONDAY_10})`).skipped, "friend");
});

test("the weekly message goes Monday from 9:00, once; a failed send is tried again", () => {
  const rt = appWithWeek();
  linkTelegram(rt);
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10 - 2 * HOUR})`).skipped, "not due", "8:00 is too early");
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10 - DAY})`).skipped, "not due", "Sunday");
  rt.state.fetchHandler = () => ({ ok: false, description: "down" });
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10})`).sent, false);
  rt.state.fetchHandler = null;
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10 + HOUR})`).sent, true);
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10 + 2 * HOUR})`).skipped, "not due", "once a week");
  assert.equal(telegramTexts(rt).filter((t) => /Weekly health/.test(t)).length, 2, "the failed try and the one that went");
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10 + 7 * DAY})`).sent, true, "next Monday");
});

test("no weekly message on a friend's copy or without Telegram", () => {
  const rt = appWithWeek();
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10})`).skipped, "no telegram");
  rt.svc.props.set("FEATURES", "keepawake");
  linkTelegram(rt);
  assert.equal(rt.run(`healthReportIfDue_(${MONDAY_10})`).skipped, "not due");
});

test("the timers record their own time, and a failing health step never stops the automation", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`
    processEmails = function () { return null; };
    pollTelegramUpdates = function () {};
    healthReportIfDue_ = function () { throw new Error('boom'); };
    timerTimeWarnIfDue_ = function () { throw new Error('boom'); };
    UrlFetchApp.fetch = function () { return { getResponseCode: function () { return 200; }, getContentText: function () { return '{}'; } }; };
  `);
  rt.run("runAutomation()");
  rt.run("pingWebApp_()");
  const days = rt.run(`timerDays_(Date.now())`);
  const total = Object.values(days).reduce((a, d) => a + d.runs, 0);
  assert.equal(total, 2, "one automation run + one ping run (the ping inside the automation is not counted twice)");
  assert.equal(rt.svc.props.get("TIMER_TIME:automation").includes('"open"'), false, "the run's start note is cleared at its end");
});

// ---- Where new people stop installing (idea 7) ----
const PEDRO = "0f8c1c5e-4444-4a2b-9c3d-dddddddddddd";
const SOFIA = "0f8c1c5e-5555-4a2b-9c3d-eeeeeeeeeeee";
const steps = (ms, install, label, names) => names.map((n, i) => betaRow(ms + i * 1000, install, label, "setup", n, "", i * 30));

test("the installer part: started, finished, where the others stopped and which box failed", () => {
  const { rt } = freshApp({ small: true });
  const t = MONDAY_10 - 10 * DAY;
  putRows(rt, "Beta Events", [   // in arrival order, as the real tab
    ...steps(MONDAY_10 - 40 * DAY, OLD, "jp1", ["tapped", "sheet_created"]),   // older than 4 weeks: not in this part
    ...steps(t, PEDRO, "Pedro", ["tapped", "sheet_created", "app_created", "sent_to_google", "back_from_google", "approved", "ready"]),
    ...steps(t + HOUR, SOFIA, "Sofia", ["tapped", "sheet_created", "app_created", "sent_to_google", "help_card_shown"]),
    betaRow(t + 2 * HOUR, SOFIA, "Sofia", "setup", "step_failed", "approve"),
    betaRow(t + 2 * HOUR + 1, SOFIA, "Sofia", "setup", "step_failed", "approve"),
    betaRow(t + 2 * HOUR + 2, SOFIA, "Sofia", "setup", "step_failed", "made-up-box"),
  ]);
  const text = report(rt);
  assert.match(text, /Installer, last 4 weeks: 2 started, 1 finished\n- Stopped after “sent to Google”: 1\n- A step failed \(“approve”\): 2\n- A step failed \(“other”\): 1/);
  assert.doesNotMatch(text, /Installer since the start/, "the all-time part only on a month's first Monday");
  assert.doesNotMatch(text, /Sofia|Pedro/, "counts only, no names");
  rt.run("REQUEST_LANG_ = 'es'");
  const es = report(rt);
  assert.match(es, /Instalador, últimas 4 semanas: 2 empezaron, 1 terminaron\n- Se quedaron después de “enviado a Google”: 1\n- Falló un paso \(“aprobar”\): 2/);
  assert.doesNotMatch(es, /health\./);
});

test("no installer use in 4 weeks: no installer part; the first Monday of a month adds the count since the start", () => {
  const { rt } = freshApp({ small: true });
  const FIRST_MONDAY = Date.parse("2027-01-04T15:00:00Z");
  putRows(rt, "Beta Events", steps(FIRST_MONDAY - 60 * DAY, PEDRO, "Pedro", ["tapped", "sheet_created", "app_created"]));
  assert.doesNotMatch(report(rt), /Installer/);
  const text = report(rt, FIRST_MONDAY);
  assert.doesNotMatch(text, /Installer, last 4 weeks/);
  assert.match(text, /Installer since the start: 1 started, 0 finished\n- Stopped after “app created”: 1/);
});
