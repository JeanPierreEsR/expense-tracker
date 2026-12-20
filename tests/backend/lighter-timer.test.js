// Idea 10 of the speed logs (owner's plan, 2026-12-20): each hourly step of the 15-minute run only when it has something to do, and a
// time budget so no run reaches Google's 6-minute cut (backend/Triggers.gs § Each hourly step). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const ALERTS = ["budgets", "trip budgets", "loan reminders"];
// Read in the script, not through a request: a request that is not a look (get…/list…) moves the change counter itself.
const lastRun = (rt) => { const runs = JSON.parse(rt.run("JSON.stringify(getAutomationTimings_())")); return runs[runs.length - 1]; };
const ran = (rt) => Object.keys(lastRun(rt).steps);
// The next hourly part of the run, as if an hour had gone by (the e-mail scan's own "a moment ago" guard cleared too).
function nextHour(rt) {
  rt.svc.props.set("HEAVY_STEPS_LAST_AT", "0");
  rt.svc.props.set("EMAIL_SCAN_LAST_AT", "0");
  rt.run("runAutomation()");
}
function app() {
  const { rt } = freshApp({ small: true });
  rt.run("runAutomation()");   // the first run does everything and writes each step down
  return rt;
}


test("an hour with no change runs none of the 'change' or 'daily' steps; e-mail, Telegram and the Monday message still run", () => {
  const rt = app();
  nextHour(rt);
  const steps = ran(rt);
  for (const s of [...ALERTS, "investment categories", "sheet tabs", "pending charges", "bot undo copies"]) assert.ok(!steps.includes(s), s + " skipped");
  for (const s of ["emails", "telegram", "health report", "friend check", "statement inbox"]) assert.ok(steps.includes(s), s + " ran");
  assert.ok(lastRun(rt).quiet.includes("budgets"), "the timings say which steps had nothing to do");
});

test("a change in the Sheet makes the 'change' steps run at the next hour; the 'daily' ones still wait for tomorrow", () => {
  const rt = app();
  rt.run(`(function () { var c = getAllRows('Categories').filter(function (c) { return c.type === 'expense'; })[0];
    appendRowObject('Entries', { id: 'e-light-1', type: 'expense', date: '2026-12-20', amount: 20, currency: 'PEN', category_id: c.id, status: 'confirmed', description: 'Prueba' }); })()`);
  nextHour(rt);
  const steps = ran(rt);
  for (const s of [...ALERTS, "investment categories", "sheet tabs"]) assert.ok(steps.includes(s), s + " ran after the change");
  assert.ok(!steps.includes("pending charges") && !steps.includes("bot undo copies"));
  nextHour(rt);
  assert.ok(!ran(rt).includes("budgets"), "and once done, the hour after is quiet again (its own writes do not count)");
});

test("once a day, in the first run from 7:00 on, every step runs even with no change", () => {
  const rt = app();
  const v = rt.svc.props.get("DATA_CHANGE_VERSION");
  const yesterday = { at: Date.now() - 20 * 3600 * 1000, day: "2000-01-01", v };
  const done = {};
  for (const s of [...ALERTS, "pending charges"]) done[s] = yesterday;
  rt.svc.props.set("HOURLY_STEPS_DONE", JSON.stringify(done));
  // 2026-12-21 05:30 and 08:30 in Lima (UTC-5); the change counter has not moved since the steps' last run.
  const early = Date.parse("2026-12-21T10:30:00Z"), morning = Date.parse("2026-12-21T13:30:00Z");
  assert.equal(rt.run(`hourlyStepDue_('loan reminders', 'change', ${early})`), false, "not before 7:00");
  assert.equal(rt.run(`hourlyStepDue_('pending charges', 'daily', ${early})`), false);
  assert.equal(rt.run(`hourlyStepDue_('loan reminders', 'change', ${morning})`), true, "the morning run");
  assert.equal(rt.run(`hourlyStepDue_('pending charges', 'daily', ${morning})`), true);
  // a 'daily' step is never set off by a change
  rt.svc.props.set("HOURLY_STEPS_DONE", JSON.stringify({ "pending charges": { at: 0, day: "2026-12-21", v: "an older counter" } }));
  assert.equal(rt.run(`hourlyStepDue_('pending charges', 'daily', ${morning})`), false);
  assert.equal(rt.run(`hourlyStepDue_('health report', 'always', ${early})`), true);
});

test("the app's own alert check counts: the timer then repeats none of the three", () => {
  const rt = app();
  rt.run(`(function () { var c = getAllRows('Categories').filter(function (c) { return c.type === 'income'; })[0];
    appendRowObject('Entries', { id: 'e-light-2', type: 'income', date: '2026-12-20', amount: 20, currency: 'PEN', category_id: c.id, status: 'confirmed', description: 'Prueba' }); })()`);   // income: no budget alert, so the check writes nothing
  rt.svc.props.set("ALERT_CHECK_LAST_AT", "0");
  rt.api("checkAlertsNow", { after_change: true });
  nextHour(rt);
  const steps = ran(rt);
  for (const s of ALERTS) assert.ok(!steps.includes(s), s + " not repeated");
  assert.ok(steps.includes("investment categories"), "a step the app does not run still runs after the change");
});

test("the keep-awake timer's hourly alert look skips when nothing changed", () => {
  const rt = app();
  rt.svc.props.set("ALERT_CHECK_LAST_AT", "0");
  const out = rt.run("JSON.stringify(checkAlertsGuarded_('timer'))");
  assert.deepEqual(JSON.parse(out), { ran: false, reason: "quiet" });
});

test("a Telegram reminder that could not be sent is tried again the next hour", () => {
  const rt = app();
  rt.run("notifyOldPendingCharges_ = function () { HOURLY_STEP_RETRY_ = true; return 0; };");
  rt.svc.props.set("HOURLY_STEPS_DONE", "{}");
  nextHour(rt);
  assert.ok(ran(rt).includes("pending charges"));
  assert.equal(JSON.parse(rt.svc.props.get("HOURLY_STEPS_DONE"))["pending charges"], undefined, "not written down as done");
  nextHour(rt);
  assert.ok(ran(rt).includes("pending charges"), "so it runs again");
});

test("a failing step is not written down as done", () => {
  const rt = app();
  rt.run("checkTripBudgets = function () { throw new Error('made-up failure'); };");
  rt.svc.props.set("HOURLY_STEPS_DONE", "{}");
  nextHour(rt);
  const done = JSON.parse(rt.svc.props.get("HOURLY_STEPS_DONE"));
  assert.ok(done["budgets"], "the others are");
  assert.equal(done["trip budgets"], undefined);
});

test("past the 4-minute budget a run starts no optional step: they wait for the very next run, e-mail and Telegram never wait", () => {
  const rt = app();
  rt.svc.props.set("HOURLY_STEPS_DONE", "{}");
  rt.run("RUN_BUDGET_MS_ = 0;");
  nextHour(rt);
  const run = lastRun(rt);
  for (const s of ["emails", "telegram"]) assert.ok(Object.keys(run.steps).includes(s), s + " ran");
  for (const s of ["budgets", "statement inbox", "sheet tabs tidy"]) assert.ok(run.deferred.includes(s), s + " deferred");
  assert.equal(rt.svc.props.get("HEAVY_STEPS_LAST_AT") ?? null, null, "the hourly part is due again at the next run, not in an hour");
  rt.run("RUN_BUDGET_MS_ = 4 * 60 * 1000;");
  rt.svc.props.set("EMAIL_SCAN_LAST_AT", "0");
  rt.run("runAutomation()");
  assert.ok(ran(rt).includes("budgets"), "the next run does them");
});

test("the Mac helper reads the step times (tools/timer-steps.py) without moving the change counter; a wrong key gets nothing", () => {
  const rt = app();
  rt.svc.props.set("HELPER_KEY", "h".repeat(32));
  const v = rt.svc.props.get("DATA_CHANGE_VERSION");
  const res = rt.rawPost(JSON.stringify({ helperKey: "h".repeat(32), action: "listAutomationTimings", payload: {} }));
  assert.equal(res.ok, true);
  assert.equal(typeof res.data[0].steps.emails, "number");
  assert.equal(rt.svc.props.get("DATA_CHANGE_VERSION"), v, "a look, not a change");
  assert.equal(rt.rawPost(JSON.stringify({ helperKey: "wrong", action: "listAutomationTimings", payload: {} })).ok, false);
});
