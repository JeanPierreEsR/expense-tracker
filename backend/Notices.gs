/**
 * Notices — the in-app place where alerts land (specs/review-telegram-email.md § Notices; plan 2 of "New-user complications").
 *
 * Budget crossings, trip budgets and overdue loans used to go ONLY to Telegram. A friend has no Telegram, so for them the alert
 * was computed every 15 minutes, never sent and never logged. Now every alert goes through deliverNotice_:
 *
 *   1. it is written to the `Notices` tab (what the Home "Alerts" card shows), and
 *   2. if a Telegram chat is linked, it is also sent there — the same text, as before. Later channels (WhatsApp) plug in at the
 *      same place.
 *
 * Contract with the callers (checkBudgets, checkTripBudgets, checkOverdueLoans): deliverNotice_ returns true when the alert
 * reached the person, so the caller writes its own alert-log row; false means "try again next cycle", exactly as when Telegram
 * was the only channel. A linked Telegram that refuses is false (retried; the in-app notice is not duplicated, see below). With
 * no Telegram linked, the in-app notice alone counts as delivered.
 *
 * One OPEN (unseen) notice per `key`: a second alert with the same key (the 50% and then the 80% of the same budget) updates the
 * open notice's text and time instead of adding a line, so the person always reads the latest figure. After they dismiss it, a
 * new alert with that key adds a new one. Text is stored already written, in the language of the moment.
 *
 * Tab `Notices`: id, created_at, kind ('budget' | 'trip' | 'loan'), key, text, seen ('' or 'yes'). Created on first use. Dismissed
 * notices are kept for 30 days, then removed whenever a notice is added. Not in STRUCTURE_SHEETS_ (no phone reload on a write).
 */

var NOTICE_COLUMNS_ = ['id', 'created_at', 'kind', 'key', 'text', 'seen'];
var NOTICE_KEEP_SEEN_DAYS_ = 30;
var NOTICE_MAX_SHOWN_ = 20;

// ---- Alerts only from now on ----
// When a copy that already exists is updated to this version, budgets may already be over a limit and loans already overdue. Alerting for
// all of that at once would be a burst of old news, so the FIRST run of each check on such a copy only writes those down as already
// alerted (the same log rows a real alert writes) and says nothing; from then on only new crossings alert. A fresh install and the test
// data are marked done at setup (markAlertBaselineDone_ in seedStarterData), as there is nothing old to hide. Script Property
// ALERTS_BASELINE_DONE = JSON {budgets, trips, loans}. A run that dies before finishing leaves its part unmarked, so the next run redoes
// it (writing the same log rows is harmless).
var ALERT_BASELINE_KEY_ = 'ALERTS_BASELINE_DONE';
var ALERT_BASELINE_PARTS_ = ['budgets', 'trips', 'loans'];

function alertBaselineRead_() {
  try {
    var done = JSON.parse(PropertiesService.getScriptProperties().getProperty(ALERT_BASELINE_KEY_) || '{}');
    return (done && typeof done === 'object') ? done : {};
  } catch (err) { return {}; }
}

function alertBaselinePending_(part) {
  return alertBaselineRead_()[part] !== true;
}

function markAlertBaselineDone_(part) {
  var done = alertBaselineRead_();
  (part ? [part] : ALERT_BASELINE_PARTS_).forEach(function (p) { done[p] = true; });
  PropertiesService.getScriptProperties().setProperty(ALERT_BASELINE_KEY_, JSON.stringify(done));
}

function ensureNoticesSheet_() {
  ensureStatementSheet_('Notices', NOTICE_COLUMNS_, ['id', 'created_at', 'key']);
}

// A bot token alone is not a linked chat: both are needed to send anything.
function telegramLinked_() {
  return !!(telegramCanSend_() && getOwnerTelegramChatId_());
}

// Returns true when the notice is stored (new, or an open one updated).
function addNotice_(kind, key, text) {
  ensureNoticesSheet_();
  var now = nowTimestamp_();
  var rows = getAllRows('Notices');
  var open = rows.filter(function (r) { return String(r.key) === String(key) && String(r.seen) !== 'yes'; })[0];
  if (open) return updateRowFields_('Notices', open.id, { text: text, created_at: now });
  appendRowObject('Notices', { id: Utilities.getUuid(), created_at: now, kind: kind, key: key, text: text, seen: '' });
  pruneNotices_(rows);
  return true;
}

function pruneNotices_(rows) {
  var cutoff = Utilities.formatDate(new Date(Date.now() - NOTICE_KEEP_SEEN_DAYS_ * 86400000), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss");
  if (!rows.some(function (r) { return String(r.seen) === 'yes' && String(r.created_at) < cutoff; })) return;
  deleteRowsWhere_('Notices', function (r) { return String(r.seen) === 'yes' && String(r.created_at) < cutoff; });
}

function deliverNotice_(kind, key, text) {
  var stored = false;
  try { stored = addNotice_(kind, key, text); } catch (err) { console.error('notice: ' + err); }
  if (!telegramLinked_()) return stored;
  // The first ones go at once (a refused send is not logged and is tried again next time, as before); from the third on they are
  // held for one summary message (shown in the app either way).
  if (NOTICE_BATCH_ && NOTICE_BATCH_.sent >= NOTICE_BATCH_MAX_SINGLE_) { NOTICE_BATCH_.held.push(text); return true; }
  var ok = sendTelegramText_(text);
  if (NOTICE_BATCH_ && ok) NOTICE_BATCH_.sent++;
  return ok;
}

// While the alert checks run together (checkAlertsGuarded_): 2 bot messages one by one, the rest as ONE more message at the end
// (testers, 2026-11-22: a first check sent 7 sirens in a row to an anxious person).
var NOTICE_BATCH_ = null;
var NOTICE_BATCH_MAX_SINGLE_ = 2;
function flushNoticeBatch_() {
  var texts = NOTICE_BATCH_ ? NOTICE_BATCH_.held : [];
  NOTICE_BATCH_ = null;
  if (!texts.length) return;
  if (texts.length === 1) { sendTelegramText_(texts[0]); return; }
  sendTelegramText_(tr_('notice.several', { n: texts.length }) + '\n\n' + texts.join('\n'));
}

// ---- An open alert follows what is true now (owner, 2026-11-06) ----
// The checks only ever ADDED notices, so one stayed after the spending was deleted or the loan repaid. Now each check also goes through the open
// notices of its kind: judge(row) answers '' to leave the notice alone, CLOSE_NOTICE_ when it is no longer true, or the text it should read now.
// A closed notice is marked seen, like a dismissed one, so a new crossing adds a new line. Telegram gets nothing here: a sent message cannot be
// taken back, and a correction is not a new alert. Reads nothing before a first notice exists.
var CLOSE_NOTICE_ = '__close__';
function syncOpenNotices_(kind, judge) {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Notices')) return;
  getAllRows('Notices').forEach(function (r) {
    if (String(r.kind) !== kind || String(r.seen) === 'yes') return;
    var verdict = judge(r);
    if (verdict === CLOSE_NOTICE_) updateRowFields_('Notices', r.id, { seen: 'yes' });
    else if (verdict && verdict !== String(r.text)) updateRowFields_('Notices', r.id, { text: verdict });
  });
}

// ---- Checking alerts when the app is used (and by the "open faster" timer) ----
// The three alert checks (budgets, trip budgets, overdue loans) used to run only inside the bank-e-mail job (runAutomation, about once an
// hour for these steps), which a copy gets only if its person took the bank-e-mail extra. Without it nothing ever looked, so a friend's Alerts
// card stayed empty. Now the app asks for a check when it is opened, brought back, pulled down, and a few seconds after a change that can cross
// an alert (checkAlertsNow), and the "open faster" timer (pingWebApp_) runs it at most every 50 minutes. No Google approval is needed: the
// checks only read and write the Sheet (and send to Telegram when linked). Each check takes the script lock itself and reads its own alert log
// inside it, so the timer, the app and a second phone can overlap without alerting twice. Script Property ALERT_CHECK_LAST_AT is written BEFORE
// the checks run, so two near-simultaneous callers do the work once. The checks are slow on a real Google Sheet (seconds, not milliseconds),
// hence the gaps; the app asks in the background and never waits for the answer to show itself.
var ALERT_CHECK_LAST_KEY_ = 'ALERT_CHECK_LAST_AT';
var ALERT_CHECK_APP_GAP_MS_ = 2 * 60 * 1000;      // opening, coming back, pulling down
var ALERT_CHECK_CHANGE_GAP_MS_ = 30 * 1000;       // a few seconds after the person saved something that can cross an alert: sooner, so it shows up fast
var ALERT_CHECK_TIMER_GAP_MS_ = 50 * 60 * 1000;   // the same rhythm as runAutomation's hourly steps (Triggers.gs heavyStepsDue_)

// source: 'app', 'change' (the app, right after a save) or 'timer'. Returns { ran: false, reason: 'recent' } or
// { ran: true, failed: <how many of the three threw> }; never throws.
// The timer's names for the three checks below (Triggers.gs runAutomationBody_).
var ALERT_STEP_NAMES_ = ['budgets', 'trip budgets', 'loan reminders'];
function checkAlertsGuarded_(source) {
  var props = PropertiesService.getScriptProperties();
  var gap = source === 'timer' ? ALERT_CHECK_TIMER_GAP_MS_ : source === 'change' ? ALERT_CHECK_CHANGE_GAP_MS_ : ALERT_CHECK_APP_GAP_MS_;
  var now = Date.now();
  var last = Number(props.getProperty(ALERT_CHECK_LAST_KEY_) || 0);
  if (last && now >= last && now - last < gap) return { ran: false, reason: 'recent' };
  // The keep-awake timer's hourly look (Triggers.gs pingWebAppBody_) skips when nothing changed since these checks last ran, and the
  // morning one was done (Triggers.gs hourlyStepDue_, idea 10 of the speed logs).
  if (source === 'timer' && !ALERT_STEP_NAMES_.some(function (n) { return hourlyStepDue_(n, 'change', now); })) return { ran: false, reason: 'quiet' };
  props.setProperty(ALERT_CHECK_LAST_KEY_, String(now));
  var failed = 0;
  NOTICE_BATCH_ = { sent: 0, held: [] };
  try {
    // One claim and one snapshot for the three checks (withAlertClaim_ below); a busy claim counts as three failed, as a held lock did.
    withAlertClaim_(function () {
      [checkBudgets, checkTripBudgets, checkOverdueLoans].forEach(function (check) {
        try { check(); } catch (err) { failed++; console.error('alert check: ' + err); }   // one failing check must not stop the others
      });
    });
  } catch (busyErr) {
    failed = 3;
    console.error('alert checks: ' + busyErr);
  } finally {
    try { flushNoticeBatch_(); } catch (err) { console.error('alert send: ' + err); }
  }
  // All three ran: the 15-minute timer need not repeat them until something changes again (Triggers.gs hourlyStepDue_).
  if (!failed) markHourlyStepsDone_(ALERT_STEP_NAMES_);
  return { ran: true, failed: failed };
}

// ---- One alert check at a time, without holding the app's lock (owner, 2026-11-28) ----
// The checks used to hold the script-wide lock for their whole run (10-20 s on a real Sheet, several times an hour: after every save,
// on opening, from the keep-awake ping). Every save that creates something waits for that lock (Api.gs routeActionOnce_), so saves
// queued behind them past the phone's 25 s, were resent, and landed minutes later (the owner's Performance log, 2026-11-28).
// Now the lock is held only for a moment: to set a claim marker that keeps two alert checks apart (stale after a run's 6 minutes,
// like the e-mail scan's) and to read a snapshot of the sheets the checks use, so a save is never seen half-written. The slow part
// (adding up, sending to Telegram, writing the alert logs) runs outside the lock. A sheet a check writes is read again after the
// write (getSheet drops its remembered rows). Waits up to ALERT_CLAIM_WAIT_MS_ for another check to finish, then is busy.
var ALERT_RUNNING_KEY_ = 'ALERT_CHECK_RUNNING_AT';
var ALERT_RUNNING_STALE_MS_ = 7 * 60 * 1000;
var ALERT_CLAIM_WAIT_MS_ = 30000;
var ALERT_CLAIM_HELD_ = false;
var ALERT_SNAPSHOT_SHEETS_ = ['Budgets', 'Budget History', 'Budget Alert Log', 'Categories', 'Entries', 'Entry Splits', 'Entry Tags',
  'Exchange Rates', 'Recurring Expenses', 'Recurring Skips', 'Recurring Expense Splits', 'Trips', 'Loans', 'Settlements', 'Friends',
  'Loan Alert Log', 'Notices', 'Settings'];

function withAlertClaim_(fn) {
  if (ALERT_CLAIM_HELD_) return fn();   // the three checks inside checkAlertsGuarded_'s one claim
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  var start = Date.now(), memoOwned = false;
  for (;;) {
    var ownsLock = !lock.hasLock();   // a caller up the stack may hold it: never release theirs
    if (ownsLock) waitLockOrBusy_(lock, Math.max(1000, ALERT_CLAIM_WAIT_MS_ - (Date.now() - start)));
    var claimed = false;
    try {
      var running = Number(props.getProperty(ALERT_RUNNING_KEY_) || 0);
      if (!running || Date.now() - running >= ALERT_RUNNING_STALE_MS_) {
        props.setProperty(ALERT_RUNNING_KEY_, String(Date.now()));
        claimed = true;
        if (!ROWS_MEMO_) { ROWS_MEMO_ = {}; memoOwned = true; }
        ALERT_SNAPSHOT_SHEETS_.forEach(function (name) {
          try { getAllRows(name); } catch (e) { /* a sheet this copy does not have yet */ }
        });
      }
    } finally {
      if (ownsLock) lock.releaseLock();
    }
    if (claimed) break;
    if (Date.now() - start >= ALERT_CLAIM_WAIT_MS_) {
      var busy = new Error(tr_('notice.busy'));
      busy.busy = true;
      throw busy;
    }
    Utilities.sleep(1000);
  }
  ALERT_CLAIM_HELD_ = true;
  try {
    return fn();
  } finally {
    ALERT_CLAIM_HELD_ = false;
    if (memoOwned) ROWS_MEMO_ = null;
    props.deleteProperty(ALERT_RUNNING_KEY_);
  }
}

// ---- What the app calls ----

// The app's "look at my alerts now" call: runs the checks (unless one ran a moment ago) and answers with the open notices, so the app needs
// one request instead of two. A failed check is never an error for the person. payload.after_change: the app asks right after a save.
function checkAlertsNow(payload) {
  var run = checkAlertsGuarded_(payload && payload.after_change === true ? 'change' : 'app');
  var out = listNotices();
  out.ran = run.ran;
  if (!run.ran) out.reason = run.reason;
  return out;
}

// Unseen notices, newest first. Reads nothing (and creates nothing) until a first notice exists.
// A budget alert left open since an earlier period still said "this month" (testers, 2026-12-29: one of three months ago). Once its
// period is over the words name it: "in September", "in 2025", "that week". `period` = 'YYYY-MM', 'YYYY' or a week's Monday.
function budgetNoticePeriodText_(text, period) {
  var today = Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd');
  var kind = /^\d{4}$/.test(period) ? 'Year' : /^\d{4}-\d{2}$/.test(period) ? 'Month' : /^\d{4}-\d{2}-\d{2}$/.test(period) ? 'Week' : '';
  if (!kind) return text;
  if (kind === 'Week' ? formatCalendarDate_(new Date(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, Number(period.slice(8)) + 7)) > today
    : today.indexOf(period) === 0) return text;
  // The alert may have been written in the other language: each one's own words are looked for.
  ['en', 'es'].some(function (lang) {
    var name = period;
    if (kind === 'Month') {
      name = tr_('bot.monthNames', null, lang).split(',')[Number(period.slice(5)) - 1];
      if (period.slice(0, 4) !== today.slice(0, 4)) name = tr_('bot.monthOfYear', { month: name, year: period.slice(0, 4) }, lang);
    }
    return [['bot.periodOf' + kind, 'bot.pastOf' + kind], ['bot.this' + kind, 'bot.past' + kind]].some(function (pair) {
      var now = tr_(pair[0], null, lang), at = text.lastIndexOf(now);
      if (at === -1) return false;
      text = text.slice(0, at) + tr_(pair[1], { period: name }, lang) + text.slice(at + now.length);
      return true;
    });
  });
  return text;
}

function listNotices() {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Notices')) return { notices: [] };
  var open = getAllRows('Notices').filter(function (r) { return String(r.seen) !== 'yes'; });
  open.sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
  return {
    // budget_id: a budget alert opens that budget when tapped (owner, 2026-12-07); its key is 'budget|<id>|<period>'.
    notices: open.slice(0, NOTICE_MAX_SHOWN_).map(function (r) {
      var out = { id: r.id, kind: r.kind, text: r.text, created_at: r.created_at };
      if (r.kind === 'budget' && /^budget\|/.test(String(r.key || ''))) {
        var parts = String(r.key).split('|');
        out.budget_id = parts[1];
        out.text = budgetNoticePeriodText_(String(r.text), String(parts[2] || ''));
      }
      return out;
    }),
    more: Math.max(0, open.length - NOTICE_MAX_SHOWN_)
  };
}

// payload: { ids: [...] } or { all: true }
function markNoticesSeen(payload) {
  payload = payload || {};
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Notices')) return { marked: 0 };
  var ids = {};
  (Array.isArray(payload.ids) ? payload.ids : []).forEach(function (id) { ids[String(id)] = true; });
  var marked = 0;
  getAllRows('Notices').forEach(function (r) {
    if (String(r.seen) === 'yes') return;
    if (payload.all === true || ids[String(r.id)]) { updateRowFields_('Notices', r.id, { seen: 'yes' }); marked++; }
  });
  return { marked: marked };
}
