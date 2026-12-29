/**
 * Scheduled automation: reads Gmail for new transactions and checks
 * Telegram for replies/button-taps, on one combined timer.
 */

function runAutomation() {
  // Keep-warm ping, folded in here (2026-09-27) so it starts working the
  // moment this file is pushed, with no menu click needed — see
  // pingWebApp_'s own comment below for what/why. This trigger (IF
  // already enabled via menu item 12) already runs every 15 minutes, so
  // this rides along for free; the dedicated 5-minute ping (menu item 19)
  // is still there too, for finer-grained warming when it's convenient to
  // turn on. If automatic scanning was never enabled, this line never
  // runs either — check via menu item 12/13's wording, or the Apps
  // Script project's Triggers page, to confirm one of the two is active.
  AUTOMATION_RUN_ = { at: new Date().toISOString(), t0: Date.now(), steps: {} };
  HOURLY_DONE_NOW_ = null;
  timerStart_('automation');   // Google's daily timer time (HealthReport.gs)
  try {
    runAutomationBody_();
  } finally {
    timerEnd_('automation');
  }
}

function runAutomationBody_() {
  var changesAtStart = DATA_CHANGE_SEQ_;   // ready answers are prepared at the end only if this run changed something
  runAutomationStep_('ping', [], pingWebApp_);
  var failures = [];
  // Each ability that needs an optional Google approval runs only if it was given (Features.gs).
  // The scan is skipped when the app (or an earlier run) scanned a moment ago — see scanEmailsGuarded_.
  var scan = featureOn_('gmail') ? runAutomationStep_('emails', failures, function () { return scanEmailsGuarded_('timer'); }) : null;
  var emailResults = scan && scan.ran ? scan.results : null;
  runAutomationStep_('telegram', failures, pollTelegramUpdates);
  runAutomationStep_('whatsapp', failures, whatsappNudgeIfDue_);   // "keep it open" message (WhatsAppBot.gs)
  runAutomationStep_('apple pay waiting', failures, applePaySaveWaitingNow_);   // payments that came while the app was busy (ApplePay.gs)
  // The slower housekeeping (budget alerts, trip budgets, loan reminders, investment categories) takes 15-25 s a run and
  // changes little within 15 minutes, so it runs about once an hour; e-mail, Telegram and the statement inbox stay every run.
  // Inside the hourly part each step also asks whether anything it depends on changed since it last ran (hourlyStepDue_); and once a
  // run has used RUN_BUDGET_MS_ the remaining steps wait for the next run instead of starting (idea 10 of the speed logs, 2026-12-20).
  if (heavyStepsDue_()) {
    hourlyStep_('budgets', 'change', failures, checkBudgets);
    hourlyStep_('trip budgets', 'change', failures, checkTripBudgets);
    hourlyStep_('loan reminders', 'change', failures, checkOverdueLoans);
    hourlyStep_('pending charges', 'daily', failures, notifyOldPendingCharges_);
    hourlyStep_('investment categories', 'change', failures, backfillInvestmentCategories_);
    hourlyStep_('bot undo copies', 'daily', failures, purgeOldBotActionsIfAny_);   // kept 30 days even when the bot goes quiet (BotUndo.gs)
    hourlyStep_('sheet tabs', 'change', failures, placeNewSheetTabs_);   // a tab the app added goes into its group (SheetTabs.gs)
    hourlyStep_('health report', 'always', [], healthReportIfDue_);   // Monday's message to the owner (HealthReport.gs); never an alert
    hourlyStep_('friend check', 'always', [], friendCheckIfDue_);     // morning note when a friend's phone had trouble (HealthReport.gs)
  }
  runAutomationStep_('timer time', [], timerTimeWarnIfDue_);   // the owner's warning near Google's daily limit (HealthReport.gs)
  if (!runOverBudget_('telegram buttons')) runAutomationStep_('telegram buttons', [], updateTelegramCards_);   // cards whose entry changed, was confirmed or deleted (TelegramButtons.gs); never an alert
  if (!runOverBudget_('statement inbox')) {
    if (featureOn_('gmail')) runAutomationStep_('statement inbox', failures, function () { scanStatementInbox_(); retryStatementInboxNudges_(); });
    else runAutomationStep_('statement inbox', failures, retryStatementInboxNudges_);
  }
  if (!runOverBudget_('sheet tabs tidy')) runAutomationStep_('sheet tabs tidy', failures, tidySheetTabsInBackground_);   // the one-time tidy, a minute a run until done (SheetTabs.gs)

  if (emailResults && (emailResults.unparsed || emailResults.errors)) {
    failures.push('emails: ' + emailResults.unparsed + ' could not be read'
      + (emailResults.errors ? ', ' + emailResults.errors + ' errored (will retry)' : '')
      + (emailResults.unparsedSubjects.length ? ' — e.g. "' + emailResults.unparsedSubjects[0] + '"' : ''));
  }
  // The answers the phone asks for at its next start, prepared now when this run changed something (new bank e-mails...), so that
  // start is fast (ReadyAnswers.gs). A quiet run leaves the stored ones as they are.
  if (DATA_CHANGE_SEQ_ !== changesAtStart && !runOverBudget_('ready answers')) runAutomationStep_('ready answers', [], prepareReadyAnswers_);
  recordHourlyStepsDone_();   // after everything this run wrote, so its own changes never make a step "due" again
  recordAutomationTimings_();
  if (failures.length) alertAutomationFailures_(failures);
  else PropertiesService.getScriptProperties().setProperty('LAST_AUTOMATION_OK', new Date().toISOString());
}

// ---- The hourly part of the timer ----
// True when the heavy steps should run now: the last time they ran was HEAVY_STEPS_GAP_MS_ ago or more (or never). The gap is a
// little under an hour so the 15-minute timer's small start-time jitter never pushes it to every 75 minutes. The time is noted
// BEFORE they run, so a crash or a failure waits for the next hour instead of repeating every 15 minutes (failures are reported).
var HEAVY_STEPS_LAST_KEY_ = 'HEAVY_STEPS_LAST_AT';
var HEAVY_STEPS_GAP_MS_ = 50 * 60 * 1000;
function heavyStepsDue_() {
  var props = PropertiesService.getScriptProperties();
  var last = Number(props.getProperty(HEAVY_STEPS_LAST_KEY_) || 0);
  if (last && Date.now() - last < HEAVY_STEPS_GAP_MS_) return false;
  props.setProperty(HEAVY_STEPS_LAST_KEY_, String(Date.now()));
  return true;
}

// ---- Each hourly step only when it has something to do (idea 10 of the speed logs, owner's plan 2026-12-20) ----
// The hourly part took 60-361 s a run and Google cut about 5 runs a day at 6 minutes, though most hours nothing had changed. Kinds:
//   'change'  runs when the Sheet changed since the step last ran (the change counter, DataVersion.gs: its value is written down
//             with the step and compared, never its time), and once a day in the morning anyway (dates move on: a loan falls overdue);
//   'daily'   once a day, in the first hourly run from HOURLY_MORNING_HOUR_ on in the person's time zone (old pending charges, old bot
//             undo copies): what they look for only changes with the date;
//   'always'  every hourly run (the Monday message and the friend check, which decide for themselves and read almost nothing).
// A step is written down as done only when it ran without failing (a failure, a busy app or an unsent Telegram message is tried again
// next hour), and all at the END of the run, so what this run itself wrote never counts as a change. The app's own alert checks after
// a save or on opening (Notices.gs checkAlertsGuarded_) write budgets, trip budgets and loan reminders down as done too: the timer then
// repeats none of them.
var HOURLY_STEPS_DONE_KEY_ = 'HOURLY_STEPS_DONE';
var HOURLY_MORNING_HOUR_ = 7;
var HOURLY_DONE_NOW_ = null;   // the steps this run finished, written down by recordHourlyStepsDone_
var HOURLY_STEP_RETRY_ = false;   // a step sets it when part of its work must be tried again next hour (a Telegram message not sent)
var RUN_BUDGET_MS_ = 4 * 60 * 1000;   // after 4 minutes a run starts no more optional steps: 2 minutes spare before Google's 6

function hourlyStepsDone_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(HOURLY_STEPS_DONE_KEY_) || '{}'); } catch (e) { return {}; }
}
// The change counter as it stands now (DataVersion.gs): a step whose counter differs from the one written down with it has work to do.
function dataChangeNow_() {
  return PropertiesService.getScriptProperties().getProperty(DATA_CHANGE_KEY_) || '';
}
function hourlyStepDue_(name, kind, nowMs) {
  if (kind === 'always') return true;
  var done = hourlyStepsDone_()[name];
  if (!done) return true;
  var now = nowMs || Date.now(), tz = personTz_();
  var today = Utilities.formatDate(new Date(now), tz, 'yyyy-MM-dd');
  var morning = Number(Utilities.formatDate(new Date(now), tz, 'HH')) >= HOURLY_MORNING_HOUR_;
  if (done.day !== today && morning) return true;
  return kind === 'change' && (!done.v || done.v !== dataChangeNow_());
}
function hourlyStep_(name, kind, failures, fn) {
  if (!hourlyStepDue_(name, kind)) { if (AUTOMATION_RUN_) (AUTOMATION_RUN_.quiet = AUTOMATION_RUN_.quiet || []).push(name); return null; }
  if (runOverBudget_(name)) { PropertiesService.getScriptProperties().deleteProperty(HEAVY_STEPS_LAST_KEY_); return null; }   // next run, not next hour
  var failedBefore = failures.length, ok = false;
  HOURLY_STEP_RETRY_ = false;
  var out = runAutomationStep_(name, failures, function () { var r = fn(); ok = true; return r; });
  if (ok && failures.length === failedBefore && !HOURLY_STEP_RETRY_) (HOURLY_DONE_NOW_ = HOURLY_DONE_NOW_ || []).push(name);
  return out;
}
// Marks steps done at this moment (the end of a timer run, or the end of the app's alert check).
function markHourlyStepsDone_(names) {
  if (!names || !names.length) return;
  try {
    var props = PropertiesService.getScriptProperties(), done = hourlyStepsDone_(), now = Date.now(), v = dataChangeNow_();
    var day = Utilities.formatDate(new Date(now), personTz_(), 'yyyy-MM-dd');
    names.forEach(function (n) { done[n] = { at: now, day: day, v: v }; });
    props.setProperty(HOURLY_STEPS_DONE_KEY_, JSON.stringify(done));
  } catch (err) { console.error('hourly steps done: ' + err); }
}
function recordHourlyStepsDone_() {
  var names = HOURLY_DONE_NOW_;
  HOURLY_DONE_NOW_ = null;
  markHourlyStepsDone_(names);
}
// True (and noted in the run's timings) when the run has already used its time budget: the step waits for the next run.
function runOverBudget_(name) {
  if (!AUTOMATION_RUN_ || Date.now() - AUTOMATION_RUN_.t0 < RUN_BUDGET_MS_) return false;
  (AUTOMATION_RUN_.deferred = AUTOMATION_RUN_.deferred || []).push(name);
  return true;
}

// ---- How long each part of a run takes (read with the owner-only route admin_automationTimings) ----
// A run is often 20-160 s and once hit the 6-minute limit; this says which step is slow. The last 24 runs are kept in one
// Script Property (small: step name -> milliseconds), and each run is also written to the log.
var AUTOMATION_RUN_ = null;
var AUTOMATION_TIMINGS_KEY_ = 'AUTOMATION_TIMINGS';
function recordAutomationTimings_() {
  var run = AUTOMATION_RUN_;
  AUTOMATION_RUN_ = null;
  if (!run) return;
  try {
    run.total = Date.now() - run.t0;
    delete run.t0;
    Logger.log('automation timings: ' + JSON.stringify(run));
    var props = PropertiesService.getScriptProperties();
    var list = [];
    try { list = JSON.parse(props.getProperty(AUTOMATION_TIMINGS_KEY_) || '[]'); } catch (e) { list = []; }
    list.push(run);
    props.setProperty(AUTOMATION_TIMINGS_KEY_, JSON.stringify(list.slice(-24)));
  } catch (err) {
    console.error('automation timings: ' + err);   // never let measuring break a run
  }
}
function getAutomationTimings_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(AUTOMATION_TIMINGS_KEY_) || '[]'); } catch (e) { return []; }
}

// ---- Checking e-mail when the app is opened (and by the timer) ----
// The timer looks every 15 minutes, so a new bank e-mail could wait that long. The app now also asks for a check each time
// it is opened or brought back (checkEmailsNow), at most one per minute. The scan does NOT hold the script-wide lock while it
// reads mail (that would block people's saves for up to a minute): a short claim marker keeps two scans apart instead, and
// processEmails itself never writes the same e-mail twice (external_id).
var EMAIL_SCAN_RUNNING_KEY_ = 'EMAIL_SCAN_RUNNING_AT';
var EMAIL_SCAN_LAST_KEY_ = 'EMAIL_SCAN_LAST_AT';
var EMAIL_SCAN_APP_GAP_MS_ = 60 * 1000;      // the app may ask again after a minute
var EMAIL_SCAN_TIMER_GAP_MS_ = 120 * 1000;   // the timer skips if anything scanned in the last 2 minutes (saves its run time)
var EMAIL_SCAN_STALE_MS_ = 7 * 60 * 1000;    // a marker older than a run's 6-minute limit is a crashed scan

// source: 'app' or 'timer'. Returns { ran: false, reason: 'off'|'recent'|'busy' } or { ran: true, results }.
function scanEmailsGuarded_(source) {
  if (!featureOn_('gmail')) return { ran: false, reason: 'off' };
  var props = PropertiesService.getScriptProperties();
  var gap = source === 'app' ? EMAIL_SCAN_APP_GAP_MS_ : EMAIL_SCAN_TIMER_GAP_MS_;
  var lock = LockService.getScriptLock();
  // Someone saving at this very moment holds the lock: skip this round quietly (the next check is at most 15 minutes away),
  // never an error. A raw "lock timeout" used to reach the person as a scary Telegram warning (2026-11-24).
  if (!lock.tryLock(10000)) return { ran: false, reason: 'busy' };
  try {
    var now = Date.now();
    var running = Number(props.getProperty(EMAIL_SCAN_RUNNING_KEY_) || 0);
    if (running && now - running < EMAIL_SCAN_STALE_MS_) return { ran: false, reason: 'busy' };
    if (now - Number(props.getProperty(EMAIL_SCAN_LAST_KEY_) || 0) < gap) return { ran: false, reason: 'recent' };
    // A claim marker still there after a run's 6 minutes means the last scan was cut off before it could write anything down.
    if (running) recordEmailScanFailed_('time');
    props.setProperty(EMAIL_SCAN_RUNNING_KEY_, String(now));
  } finally {
    lock.releaseLock();
  }
  var sourceBefore = CHANGE_SOURCE_, batchingBefore = CHANGE_BATCHING_;
  CHANGE_SOURCE_ = 'email';   // the change log says these came from a bank e-mail (ChangeLog.gs)
  CHANGE_BATCHING_ = true;
  try {
    var results = processEmails();
    // Once per copy, after a new pack rule arrived: its older e-mails, read now (MailCatchup.gs). Never breaks the scan.
    try { runMailCatchups_(results); } catch (catchupErr) { console.error('runMailCatchups_: ' + catchupErr); }
    try { sendUnreadNotices_(); } catch (noticeErr) { console.error('sendUnreadNotices_: ' + noticeErr); }   // UnreadNotice.gs
    props.setProperty(EMAIL_SCAN_LAST_KEY_, String(Date.now()));
    recordEmailScanDone_(results);   // EmailHealth.gs: what the app shows as "last checked" and warns from
    return { ran: true, results: results };
  } catch (err) {
    recordEmailScanFailed_(err);
    throw err;
  } finally {
    props.deleteProperty(EMAIL_SCAN_RUNNING_KEY_);
    flushChangeLog_();
    CHANGE_SOURCE_ = sourceBefore;
    CHANGE_BATCHING_ = batchingBefore;
  }
}

// The app's "look for new bank e-mails now" call. Never an error for the person: a skipped check just says why.
// It always carries `health` (EmailHealth.gs) so the app can refresh "last checked" and its warning with what just happened.
function checkEmailsNow() {
  var scan;
  try {
    scan = scanEmailsGuarded_('app');
  } catch (err) {
    return { ran: false, reason: 'failed', health: emailHealthForApp_(true) };   // already recorded; never an error for the person
  }
  if (scan.ran) return { ran: true, created: scan.results.created || 0, health: emailHealthForApp_(true), outlook: outlookForApp_() };
  var skipped = { ran: false, reason: scan.reason };
  if (scan.reason !== 'off') { skipped.health = emailHealthForApp_(true); skipped.outlook = outlookForApp_(); }   // e-mail reading off: there is nothing to report
  return skipped;
}

// Runs one automation step so a failure in it can't stop the later ones.
// Failures are collected and reported (see alertAutomationFailures_)
// instead of vanishing into the Apps Script log.
function runAutomationStep_(name, failures, fn) {
  var t0 = Date.now();
  try {
    var out = fn();
    clearAutomationBusy_(name);
    return out;
  } catch (e) {
    console.error('automation step "' + name + '": ' + e);
    if (e && e.busy) noteAutomationBusy_(name, failures);   // the app was busy saving: a skip, not a failure
    else failures.push(name + ': ' + (e && e.message ? e.message : e));
    return null;
  } finally {
    if (AUTOMATION_RUN_) AUTOMATION_RUN_.steps[name] = Date.now() - t0;
  }
}

// Takes the script-wide lock, or throws an error marked `busy` (in plain words) when someone else held it the whole time.
// Never Google's own "lock timeout" text: that comes in the language of the phone that sent the request, not the app's (owner, 2026-12-03:
// French on an iPhone set to French, the app in English).
// The 15-minute run treats such an error as "skip this round", not as a failure (runAutomationStep_).
function waitLockOrBusy_(lock, ms) {
  // How long this request waited for another save to finish: shown as "lock wait" in the Performance log when it is more than a blink
  // (speed audit 2026-12-16, finding 2: a save that took 45 s on Google with only ~4 s of reading).
  var t0 = Date.now(), got = lock.tryLock(ms), waited = Date.now() - t0;
  if (waited >= 50 && typeof perfPart_ === 'function') perfPart_('lock wait', waited);
  if (got) return;
  var err = new Error(tr_('notice.busy'));
  err.busy = true;
  err.code = 'busy';   // the app recognises it by this code in any language: it waits and sends the save again (app.js, callApi)
  throw err;
}

// A step skipped because the app was busy is said nothing about, unless it keeps happening: after
// AUTOMATION_BUSY_ALERT_RUNS_ skips in a row (about an hour), it is reported in plain words. Any run of the step that is not
// skipped starts the count again.
var AUTOMATION_BUSY_KEY_ = 'AUTOMATION_BUSY_STREAK';
var AUTOMATION_BUSY_ALERT_RUNS_ = 4;
function noteAutomationBusy_(name, failures) {
  var props = PropertiesService.getScriptProperties();
  var streak = {};
  try { streak = JSON.parse(props.getProperty(AUTOMATION_BUSY_KEY_) || '{}'); } catch (e) { streak = {}; }
  streak[name] = (streak[name] || 0) + 1;
  props.setProperty(AUTOMATION_BUSY_KEY_, JSON.stringify(streak));
  if (streak[name] >= AUTOMATION_BUSY_ALERT_RUNS_) failures.push(tr_('notice.busyLong', { step: name }));
}
function clearAutomationBusy_(name) {
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty(AUTOMATION_BUSY_KEY_);
  if (!raw || raw.indexOf('"' + name + '"') === -1) return;
  var streak = {};
  try { streak = JSON.parse(raw); } catch (e) { streak = {}; }
  delete streak[name];
  props.setProperty(AUTOMATION_BUSY_KEY_, JSON.stringify(streak));
}

// Tells the owner on Telegram, at most once every 6 hours so a problem
// that persists doesn't send a message every 15 minutes.
function alertAutomationFailures_(failures) {
  var props = PropertiesService.getScriptProperties();
  var last = Number(props.getProperty('LAST_AUTOMATION_ALERT') || 0);
  if (Date.now() - last < 6 * 3600 * 1000) return;
  props.setProperty('LAST_AUTOMATION_ALERT', String(Date.now()));
  var lastOk = props.getProperty('LAST_AUTOMATION_OK');
  var lastDate = lastOk ? new Date(lastOk) : null;
  var last = lastDate && !isNaN(lastDate.getTime()) ? Utilities.formatDate(lastDate, personTz_(), 'yyyy-MM-dd HH:mm') : tr_('notice.unknown');
  try {
    sendTelegramText_(tr_('notice.autoProblem', { list: failures.join('\n• '), last: last }));
  } catch (e) { console.error('automation alert failed: ' + e); }
}

function enableAutomaticScanning() {
  removeAutomationTriggers_();
  ScriptApp.newTrigger('runAutomation')
    .timeBased()
    .everyMinutes(15)
    .create();
  SpreadsheetApp.getUi().alert('Automatic scanning enabled — checking every 15 minutes.');
}

function disableAutomaticScanning() {
  removeAutomationTriggers_();
  SpreadsheetApp.getUi().alert('Automatic scanning disabled.');
}

function removeAutomationTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runAutomation') {
      ScriptApp.deleteTrigger(t);
    }
  });
}

// ---- Keep-warm ping ----
// The app is used only a few times a day with idle gaps between — real
// measurement (More → Performance log, see CHANGELOG.md § Architecture,
// "Performance instrumentation") showed doPost runs on a freshly-started
// script instance on essentially every single real request, adding
// several extra seconds on top of the actual work every time the owner
// opens the app. runAutomation (above) does NOT help with this — it's a
// time-driven trigger, a different execution path from the Web App's
// HTTP-served doPost, so it never touches that container. This instead
// makes an actual HTTP call to the same live Web App URL the phone calls,
// which is the only way to influence that specific execution path. A
// `ping` request is answered before the access-code check (see doPost in
// Api.gs) — instant, and needs no secret here. Best-effort only: whether
// Apps Script actually reuses the resulting warm instance for the next
// real request isn't documented or guaranteed, so this is judged by the
// performance log's "cold" count over time, not assumed to fully work.
function pingWebApp_() {
  // Counted as its own timer run only when the 5-minute timer started it (inside runAutomation it is part of that run's time).
  if (AUTOMATION_RUN_) return pingWebAppBody_();
  timerStart_('ping');
  try {
    return pingWebAppBody_();
  } finally {
    timerEnd_('ping');
  }
}

function pingWebAppBody_() {
  var url = getWebAppUrl_();
  if (!url || !featureOn_('keepawake')) return;   // not known yet / not approved: nothing to ping
  try {
    UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'text/plain',
      payload: JSON.stringify({ ping: true }),
      muteHttpExceptions: true
    });
  } catch (err) {
    // Best-effort — a failed ping just means the next real request pays
    // the usual cold-start cost, same as before this existed.
  }
  // This timer is the one most copies have (the "open faster" extra), so it also looks at the alerts (Notices.gs § Checking alerts when the
  // app is used), at most about once an hour. Inside runAutomation (which has its own hourly alert steps) and on a copy where that job runs,
  // it stays out so nothing is checked twice.
  if (!AUTOMATION_RUN_ && !featureOn_('gmail')) {
    try { checkAlertsGuarded_('timer'); } catch (err) { console.error('ping alerts: ' + err); }
  }
}

function enableKeepWarmPing() {
  removeKeepWarmPingTriggers_();
  ScriptApp.newTrigger('pingWebApp_')
    .timeBased()
    .everyMinutes(5)
    .create();
  alertIfUiAvailable_('Keep-warm ping enabled — pinging the app every 5 minutes.');
}

function disableKeepWarmPing() {
  removeKeepWarmPingTriggers_();
  alertIfUiAvailable_('Keep-warm ping disabled.');
}

// SpreadsheetApp.getUi() only works when a menu item was clicked from the
// open Sheet — running the same function directly from the Apps Script
// editor's ▶ Run button (a valid way to trigger it, and the one that
// surfaces the one-time permission prompt) has no UI to alert, and throws
// if asked for one. The trigger itself is already created/removed by the
// time this runs either way, so a run from the editor still works — this
// just avoids that call showing as a confusing error in the execution log.
function alertIfUiAvailable_(message) {
  try {
    SpreadsheetApp.getUi().alert(message);
  } catch (err) {
    Logger.log(message);
  }
}

function removeKeepWarmPingTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'pingWebApp_') {
      ScriptApp.deleteTrigger(t);
    }
  });
}

function runAutomationNow() {
  var results = featureOn_('gmail') ? processEmails() : { created: 0, skipped: 0, duplicates: 0 };
  pollTelegramUpdates();
  var budgetResults = checkBudgets();
  var loanResults = checkOverdueLoans();
  SpreadsheetApp.getUi().alert(
    'Done. Created ' + results.created + ', skipped ' + results.skipped +
    ', duplicates ' + results.duplicates + '. Budget alerts sent: ' + budgetResults.alertsSent +
    '. Overdue loan alerts sent: ' + loanResults.alertsSent + '.'
  );
}
