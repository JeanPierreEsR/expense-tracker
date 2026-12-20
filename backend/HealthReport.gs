/**
 * The owner's weekly health message and the warning near Google's daily timer limit (ideas from the speed logs, step 1,
 * owner 2026-12-19; specs/review-telegram-email.md § Weekly health message).
 *
 * Two parts, both on the OWNER's copy only (a friend's copy has no Telegram, and its timer time is its own Google account's):
 *   - Timer time: the two timers (the 15-minute automation and the 5-minute keep-warm ping) note when they start and add their run
 *     time to a small daily counter in a Script Property (never in the Sheet). A run Google cuts off at 6 minutes never reaches its
 *     end, so the next run finds its start note and counts it as 6 minutes and one cut-off. 8 days are kept. A free Google account
 *     gets 90 minutes of timer time a day by Google's published table, but the owner's copy runs well above it without failing; past
 *     TIMER_WARN_MIN_ in a day the owner gets one Telegram warning that day. A run that hangs and fails later (8 minutes) leaves its
 *     start note too, so it is counted as a cut-off as well.
 *   - Every Monday after 9:00 (the person's time zone) one Telegram message about the 7 days before: timer time, each phone that
 *     reports (calls, failures leaving out "no connection", retries, release, or how long it has been quiet), what was done in Needs
 *     review per bank, and how full the two report tabs are. Built only from what is already collected: "Perf Reports" and
 *     "Beta Events" are read, never changed (reportRowsSince_, PerfReports.gs).
 * Nothing here may break the automation: every part is a runAutomationStep_ with its own catch, and a message that could not be sent
 * is tried again at the next run.
 */

var TIMER_TIME_KEY_ = 'TIMER_TIME:';           // + 'automation' | 'ping'
var TIMER_CUT_MS_ = 6 * 60 * 1000;             // Google stops a run at 6 minutes
var TIMER_KEEP_DAYS_ = 8;
var TIMER_LIMIT_MIN_ = 90;                     // a free Google account's daily timer time (Google's published quota)
var TIMER_WARN_MIN_ = 240;                     // owner's choice 2026-12-19: ~20% above the worst day seen (202 min); the copy has
                                               // run at 142-202 min a day with no daily-limit failure, so 90 is not what stops it
var TIMER_WARNED_KEY_ = 'TIMER_WARNED_DAY';
var HEALTH_REPORT_WEEK_KEY_ = 'HEALTH_REPORT_WEEK';
var HEALTH_REPORT_HOUR_ = 9;
var HEALTH_QUIET_DAYS_ = 30;                   // a phone silent longer than this (an old test phone) is left out
var HEALTH_BANKS_MAX_ = 6;

// ---- Timer time ----

function timerDay_(ms) {
  return Utilities.formatDate(new Date(ms), personTz_(), 'yyyy-MM-dd');
}

function timerRead_(fn) {
  try {
    var v = JSON.parse(PropertiesService.getScriptProperties().getProperty(TIMER_TIME_KEY_ + fn) || '{}');
    if (!v || typeof v !== 'object') v = {};
    if (!v.days || typeof v.days !== 'object') v.days = {};
    return v;
  } catch (e) { return { days: {} }; }
}

function timerWrite_(fn, v) {
  var keep = Object.keys(v.days).sort().slice(-TIMER_KEEP_DAYS_);
  var days = {};
  keep.forEach(function (d) { days[d] = v.days[d]; });
  v.days = days;
  PropertiesService.getScriptProperties().setProperty(TIMER_TIME_KEY_ + fn, JSON.stringify(v));
}

function timerAdd_(v, startMs, ms, cut) {
  var d = timerDay_(startMs);
  var day = v.days[d] || (v.days[d] = { ms: 0, runs: 0, cut: 0 });
  day.ms += Math.max(0, ms);
  day.runs++;
  if (cut) day.cut++;
}

// A timer run starts. A start note still there from an earlier run means that run never finished: Google cut it off.
function timerStart_(fn, nowMs) {
  try {
    var now = nowMs || Date.now();
    var v = timerRead_(fn);
    if (v.open && now - v.open >= TIMER_CUT_MS_) timerAdd_(v, v.open, TIMER_CUT_MS_, true);
    v.open = now;
    timerWrite_(fn, v);
  } catch (e) { console.error('timer time: ' + e); }   // measuring must never stop a run
}

function timerEnd_(fn, nowMs) {
  try {
    var now = nowMs || Date.now();
    var v = timerRead_(fn);
    if (!v.open) return;
    timerAdd_(v, v.open, now - v.open, false);
    delete v.open;
    timerWrite_(fn, v);
  } catch (e) { console.error('timer time: ' + e); }
}

// { 'yyyy-MM-dd': { ms, runs, cut } } with both timers added together. A run still going counts up to now.
function timerDays_(nowMs) {
  var out = {};
  ['automation', 'ping'].forEach(function (fn) {
    var v = timerRead_(fn);
    Object.keys(v.days).forEach(function (d) {
      var o = out[d] || (out[d] = { ms: 0, runs: 0, cut: 0 });
      o.ms += Number(v.days[d].ms) || 0;
      o.runs += Number(v.days[d].runs) || 0;
      o.cut += Number(v.days[d].cut) || 0;
    });
    if (v.open && nowMs > v.open) {
      var d = timerDay_(v.open);
      var o = out[d] || (out[d] = { ms: 0, runs: 0, cut: 0 });
      o.ms += Math.min(nowMs - v.open, TIMER_CUT_MS_);
    }
  });
  return out;
}

// The automation step that took longest on average over the runs kept (Triggers.gs, last 24 runs), or ''.
function slowestTimerStep_() {
  var sum = {}, n = {};
  getAutomationTimings_().forEach(function (run) {
    Object.keys((run && run.steps) || {}).forEach(function (s) {
      sum[s] = (sum[s] || 0) + (Number(run.steps[s]) || 0);
      n[s] = (n[s] || 0) + 1;
    });
  });
  var best = '', bestMs = 0;
  Object.keys(sum).forEach(function (s) {
    var avg = sum[s] / n[s];
    if (avg > bestMs) { best = s; bestMs = avg; }
  });
  return best ? { step: best, seconds: Math.round(bestMs / 1000) } : null;
}

function minutes_(ms) { return Math.round(ms / 60000); }

// The warning: once a day, when today's timer time passes TIMER_WARN_MIN_. Returns { sent } or { skipped }.
function timerTimeWarnIfDue_(nowMs) {
  if (isFriendCopy_()) return { skipped: 'friend' };
  var now = nowMs || Date.now();
  var today = timerDay_(now);
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(TIMER_WARNED_KEY_) === today) return { skipped: 'warned' };
  var day = timerDays_(now)[today];
  if (!day || day.ms < TIMER_WARN_MIN_ * 60000) return { skipped: 'under' };
  if (!getOwnerTelegramChatId_()) return { skipped: 'no telegram' };
  var slow = slowestTimerStep_();
  var text = tr_('health.timerWarn', { min: minutes_(day.ms), warn: TIMER_WARN_MIN_, limit: TIMER_LIMIT_MIN_ })
    + (slow ? '\n' + tr_('health.timerSlowest', { step: slow.step, s: slow.seconds }) : '');
  var sent = false;
  try { sent = sendTelegramText_(text); } catch (e) { console.error('timer warning: ' + e); }
  if (sent) props.setProperty(TIMER_WARNED_KEY_, today);
  return { sent: sent };
}

// ---- The weekly message ----

function healthReportDue_(nowMs) {
  if (isFriendCopy_()) return false;
  var tz = personTz_();
  var d = new Date(nowMs);
  var day = Utilities.formatDate(d, tz, 'yyyy-MM-dd').split('-');
  if (new Date(Date.UTC(Number(day[0]), Number(day[1]) - 1, Number(day[2]))).getUTCDay() !== 1) return false;   // Monday there
  if (Number(Utilities.formatDate(d, tz, 'HH')) < HEALTH_REPORT_HOUR_) return false;
  return PropertiesService.getScriptProperties().getProperty(HEALTH_REPORT_WEEK_KEY_) !== timerDay_(nowMs);
}

// The hourly step. Returns { sent } or { skipped }.
function healthReportIfDue_(nowMs) {
  var now = nowMs || Date.now();
  if (!healthReportDue_(now)) return { skipped: 'not due' };
  if (!getOwnerTelegramChatId_()) return { skipped: 'no telegram' };
  var sent = false;
  try { sent = sendTelegramText_(buildHealthReport_(now)); } catch (e) { console.error('health report: ' + e); }
  if (sent) PropertiesService.getScriptProperties().setProperty(HEALTH_REPORT_WEEK_KEY_, timerDay_(now));
  return { sent: sent };
}

function healthIso_(ms) { return perfIso_(ms); }

// A bank code from Beta Events ("bcp", "banco_falabella", or a place such as "no_account") -> what the owner reads.
function healthBankName_(slug) {
  if (BETA_QUEUE_PLACES_.hasOwnProperty(slug)) return tr_('health.place.' + slug);
  var known = bankCatalogNames_().concat(BANK_NAMES);
  for (var i = 0; i < known.length; i++) if (betaSlug_(known[i]) === slug) return bankShortName_(known[i]);
  return slug;
}

// The whole message as text, for the 7 days before `nowMs`. Pure reading: nothing is written anywhere.
function buildHealthReport_(nowMs) {
  var DAY = 86400000;
  var since7 = healthIso_(nowMs - 7 * DAY), since28 = healthIso_(nowMs - 28 * DAY);
  var perf = reportRowsSince_(PERF_REPORTS_SHEET_, PERF_REPORT_HEADERS_, healthIso_(nowMs - (HEALTH_QUIET_DAYS_ + 1) * DAY));
  var beta = reportRowsSince_(BETA_SHEET_, BETA_HEADERS_, since28);
  var lines = [tr_('health.title', { from: timerDay_(nowMs - 7 * DAY), to: timerDay_(nowMs - DAY) })];

  // Timer time: the 7 days before today that were measured.
  lines.push('');
  var days = timerDays_(nowMs), today = timerDay_(nowMs), first = timerDay_(nowMs - 7 * DAY);
  var measured = Object.keys(days).filter(function (d) { return d >= first && d < today; }).sort();
  if (!measured.length) {
    lines.push(tr_('health.timerNone'));
  } else {
    var total = 0, cut = 0, worst = measured[0], mostCut = measured[0];
    measured.forEach(function (d) {
      total += days[d].ms; cut += days[d].cut;
      if (days[d].ms > days[worst].ms) worst = d;
      if (days[d].cut > days[mostCut].cut) mostCut = d;
    });
    lines.push(tr_('health.timerAvg', { min: minutes_(total / measured.length), limit: TIMER_LIMIT_MIN_, n: measured.length }));
    lines.push(tr_('health.timerWorst', { day: worst, min: minutes_(days[worst].ms) }));
    // Runs Google stopped at 6 minutes (or that hung and failed): the problem that really happens, unlike the daily limit.
    lines.push(cut ? tr_('health.timerCuts', { n: cut, day: mostCut, most: days[mostCut].cut }) : tr_('health.timerCutsNone'));
    var slow = slowestTimerStep_();
    if (slow) lines.push(tr_('health.timerSlowest', { step: slow.step, s: slow.seconds }));
  }

  // Phones.
  var phones = {};
  perf.rows.forEach(function (r) {
    var id = String(r.install_id);
    if (!id) return;
    var p = phones[id] || (phones[id] = { label: '', device: '', lastAt: '', app: '', calls: 0, failed: 0, retries: 0 });
    var at = String(r.at);
    if (at >= p.lastAt) { p.lastAt = at; p.label = String(r.label).trim(); p.device = String(r.device).trim(); if (String(r.app_version)) p.app = String(r.app_version); }
    if (at < since7 || String(r.kind) !== 'call') return;
    p.calls++;
    if (String(r.ok) === 'no') p.failed++;
    if (Number(r.attempts) > 1) p.retries++;
  });
  // A failed call whose phone also sent its reason (Beta Events, "network" = no connection) is not counted: offline is not a problem.
  var offline = {};
  beta.rows.forEach(function (r) {
    if (String(r.at) < since7 || String(r.kind) !== 'error' || String(r.detail) !== 'network') return;
    offline[String(r.install_id)] = (offline[String(r.install_id)] || 0) + 1;
  });
  var ids = Object.keys(phones).sort(function (a, b) {
    var oa = phones[a].label.toLowerCase() === 'owner' ? 0 : 1, ob = phones[b].label.toLowerCase() === 'owner' ? 0 : 1;
    return oa - ob || (phones[a].label < phones[b].label ? -1 : phones[a].label > phones[b].label ? 1 : 0);
  });
  var nameCount = {};
  ids.forEach(function (id) { var l = phones[id].label; nameCount[l] = (nameCount[l] || 0) + 1; });
  lines.push('');
  lines.push(tr_('health.phones'));
  var anyPhone = false;
  ids.forEach(function (id) {
    var p = phones[id];
    var name = p.label.toLowerCase() === 'owner' ? tr_('health.you') : p.label === '(no name)' ? tr_('health.noName') : p.label;
    if (nameCount[p.label] > 1) name += ' (' + p.device + ')';
    var release = /^\d+\.\d+\.\d+$/.test(p.app) ? p.app : '';
    anyPhone = true;
    if (p.calls) {
      var failed = Math.max(0, p.failed - (offline[id] || 0));
      lines.push(tr_(release ? 'health.phoneLine' : 'health.phoneLineNoRelease',
        { name: name, calls: healthInt_(p.calls), failed: healthInt_(failed), retries: healthInt_(p.retries), release: release }));
    } else {
      var quiet = Math.floor((nowMs - Date.parse(p.lastAt)) / DAY);
      lines.push(tr_('health.phoneQuiet', { name: name, n: quiet, last: p.lastAt.substring(0, 10), release: release || '?' }));
    }
  });
  if (!anyPhone) lines.push(tr_('health.noReports'));

  // Slower than the week before (idea 8).
  var slower = healthSlowerLines_(perf.rows, nowMs);
  if (slower.length) { lines.push(''); lines = lines.concat(slower); }

  // Needs review, per bank.
  var banks = {};
  beta.rows.forEach(function (r) {
    if (String(r.at) < since7) return;
    var kind = String(r.kind);
    if (kind !== 'queue' && kind !== 'queue_edit') return;
    var b = banks[String(r.detail)] || (banks[String(r.detail)] = { handled: 0, discarded: 0, fields: {} });
    if (kind === 'queue') {
      b.handled++;
      if (String(r.name) === 'discarded') b.discarded++;
    } else {
      b.fields[String(r.name)] = (b.fields[String(r.name)] || 0) + 1;
    }
  });
  var slugs = Object.keys(banks).filter(function (s) { return banks[s].handled; })
    .sort(function (a, b) { return banks[b].handled - banks[a].handled || (a < b ? -1 : 1); });
  if (slugs.length) {
    lines.push('');
    lines.push(tr_('health.review'));
    slugs.slice(0, HEALTH_BANKS_MAX_).forEach(function (s) {
      var b = banks[s], top = '', topN = 0;
      Object.keys(b.fields).sort().forEach(function (f) { if (b.fields[f] > topN) { top = f; topN = b.fields[f]; } });
      lines.push(tr_('health.reviewLine', { bank: healthBankName_(s), n: b.handled, discarded: b.discarded })
        + (top ? tr_('health.reviewTop', { field: tr_('health.field.' + top) }) : ''));
    });
  }

  // The installer (idea 7): how far new people got, last 4 weeks; on the first Monday of a month, since the start too.
  var setup = healthInstallerLines_(beta.rows, since28, 'health.setupRecent');
  if (setup.length) { lines.push(''); lines = lines.concat(setup); }
  if (Number(Utilities.formatDate(new Date(nowMs), personTz_(), 'dd')) <= 7) {
    var ever = healthInstallerLines_(reportRowsSince_(BETA_SHEET_, BETA_HEADERS_, '').rows, '', 'health.setupEver');
    if (ever.length) { lines.push(''); lines = lines.concat(ever); }
  }

  // How full the two tabs are, and how many weeks of room at the last 4 weeks' pace.
  lines.push('');
  [[PERF_REPORTS_SHEET_, perf, PERF_MAX_ROWS_], [BETA_SHEET_, beta, BETA_MAX_ROWS_]].forEach(function (t) {
    var recent = t[1].rows.filter(function (r) { return String(r.received_at) >= since28; }).length;
    var perWeek = recent / 4;
    var room = perWeek > 0 ? Math.floor(Math.max(0, t[2] - t[1].total) / perWeek) : 0;
    var key = perWeek <= 0 ? 'health.tabRows' : room > 520 ? 'health.tabRoomPlenty' : 'health.tabRoom';
    lines.push(tr_(key, { tab: t[0], rows: healthInt_(t[1].total), n: room }));
  });
  return lines.join('\n');
}

// ---- Where new people stop installing (idea 7 of the speed logs, owner 2026-12-20) ----
// The installer page reports each step it reaches (Beta Events, kind "setup"; BetaEvents.gs BETA_SETUP_NAMES_), once per install, and up
// to 5 "step_failed" rows naming the box that failed. Per install: started = it tapped the first button, finished = it reached "ready";
// one that did not finish counts under the furthest step it reached. Side notes (help card, Google setting card) are not steps.
var SETUP_ORDER_ = ['tapped', 'sheet_created', 'app_created', 'sent_to_google', 'back_from_google', 'approved', 'ready'];
var SETUP_BOXES_ = { create: 1, approve: 1, extras: 1, update: 1, remove: 1 };
function healthInstallerLines_(rows, sinceIso, titleKey) {
  var installs = {}, fails = {}, anyFail = false;
  rows.forEach(function (r) {
    if (String(r.kind) !== 'setup' || String(r.at) < sinceIso) return;
    var name = String(r.name), id = String(r.install_id);
    if (name === 'step_failed') {
      var box = SETUP_BOXES_.hasOwnProperty(String(r.detail)) ? String(r.detail) : 'other';
      fails[box] = (fails[box] || 0) + 1;
      anyFail = true;
      return;
    }
    var step = SETUP_ORDER_.indexOf(name);
    if (step < 0) return;
    var i = installs[id] || (installs[id] = { furthest: -1, tapped: false });
    if (step > i.furthest) i.furthest = step;
    if (name === 'tapped') i.tapped = true;
  });
  var started = 0, finished = 0, stopped = {};
  Object.keys(installs).forEach(function (id) {
    var i = installs[id];
    if (i.tapped) started++;
    if (i.furthest === SETUP_ORDER_.length - 1) { finished++; return; }
    var at = SETUP_ORDER_[i.furthest];
    stopped[at] = (stopped[at] || 0) + 1;
  });
  if (!started && !Object.keys(installs).length && !anyFail) return [];
  var lines = [tr_(titleKey, { started: started, finished: finished })];
  SETUP_ORDER_.forEach(function (step) {
    if (stopped[step]) lines.push(tr_('health.setupStopped', { step: tr_('health.setupStep.' + step), n: stopped[step] }));
  });
  Object.keys(fails).sort(function (a, b) { return fails[b] - fails[a] || (a < b ? -1 : 1); }).forEach(function (box) {
    lines.push(tr_('health.setupFailed', { box: tr_('health.setupBox.' + box), n: fails[box] }));
  });
  return lines;
}

// 35449 -> "35,449" (every number a person reads has thousands separators, CLAUDE.md § 3).
function healthInt_(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// ---- Slower than the week before (idea 8, owner 2026-12-19) ----

var SLOWER_MIN_CALLS_ = 30;        // calls of one action in EACH week, all phones together
var SLOWER_MIN_RATIO_ = 1.3;       // at least 30% slower...
var SLOWER_MIN_MS_ = 500;          // ...and at least half a second more
var SLOWER_MAX_LINES_ = 5;

function healthMedian_(xs) {
  if (!xs.length) return 0;
  var a = xs.slice().sort(function (x, y) { return x - y; });
  var m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function healthSeconds_(ms) { return (Math.round(ms / 100) / 10).toFixed(1); }

function healthReleaseCmp_(a, b) {
  var x = a.split('.'), y = b.split('.');
  for (var i = 0; i < 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) - Number(y[i]);
  return 0;
}

// Lines for the Monday message: each common action whose typical phone wait (median, successful calls) this week is clearly
// above the week before. Empty when nothing got slower.
function healthSlowerLines_(rows, nowMs) {
  var DAY = 86400000;
  var start = healthIso_(nowMs - 7 * DAY), before = healthIso_(nowMs - 14 * DAY), end = healthIso_(nowMs);
  var acts = {}, relNow = {}, relBefore = {};
  rows.forEach(function (r) {
    if (String(r.kind) !== 'call' || String(r.ok) === 'no') return;
    var at = String(r.at);
    if (at < before || at >= end) return;
    var total = Number(r.total_ms);
    if (!(total >= 0) || String(r.total_ms) === '') return;
    var w = at >= start ? 'now' : 'before';
    var app = String(r.app_version);
    if (/^\d+\.\d+\.\d+$/.test(app)) (w === 'now' ? relNow : relBefore)[app] = 1;
    var a = acts[String(r.action)] || (acts[String(r.action)] = { now: [], before: [], sNow: [], sBefore: [] });
    a[w].push(total);
    var server = Number(r.server_ms);
    if (String(r.server_ms) !== '' && server >= 0) a[w === 'now' ? 'sNow' : 'sBefore'].push(server);
  });
  var found = [];
  Object.keys(acts).forEach(function (name) {
    var a = acts[name];
    if (a.now.length < SLOWER_MIN_CALLS_ || a.before.length < SLOWER_MIN_CALLS_) return;
    var m1 = healthMedian_(a.now), m0 = healthMedian_(a.before);
    if (m1 < m0 * SLOWER_MIN_RATIO_ || m1 - m0 < SLOWER_MIN_MS_) return;
    found.push({ name: name, m1: m1, m0: m0, pct: m0 > 0 ? Math.round((m1 / m0 - 1) * 100) : 0, calls: a.now.length,
      s1: healthMedian_(a.sNow), s0: healthMedian_(a.sBefore), hasServer: a.sNow.length > 0 && a.sBefore.length > 0 });
  });
  if (!found.length) return [];
  found.sort(function (x, y) { return (y.m1 - y.m0) - (x.m1 - x.m0) || (x.name < y.name ? -1 : 1); });
  var lines = [tr_('health.slowerTitle')];
  found.slice(0, SLOWER_MAX_LINES_).forEach(function (f) {
    lines.push(tr_('health.slowerLine', { action: f.name, now: healthSeconds_(f.m1), before: healthSeconds_(f.m0),
      pct: f.pct, calls: healthInt_(f.calls) })
      + (f.hasServer ? tr_('health.slowerServer', { now: healthSeconds_(f.s1), before: healthSeconds_(f.s0) }) : ''));
  });
  var newer = Object.keys(relNow).filter(function (v) { return !relBefore[v]; }).sort(healthReleaseCmp_);
  if (newer.length) lines.push(tr_('health.slowerReleases', { list: newer.join(', ') }));
  return lines;
}

// ---- A friend may need a hand (idea 6, owner 2026-12-19) ----
// Every morning from 9:00 (the person's time zone), one Telegram message about YESTERDAY, only when a friend's phone had trouble:
// failed calls (leaving out "no connection"), calls that needed many tries, or a phone that has gone quiet. The owner's own phone
// is left out (its Performance log shows it, and its offline failures would message every day).

var FRIEND_CHECK_DAY_KEY_ = 'FRIEND_CHECK_DAY';
var FRIEND_QUIET_TOLD_KEY_ = 'FRIEND_QUIET_TOLD';    // { install_id: last report time already told about }
var FRIEND_CHECK_HOUR_ = 9;
var FRIEND_FAILED_MIN_ = 3;          // failed calls in a day, not counting no connection
var FRIEND_TRIES_MIN_ = 5;           // calls in a day that needed...
var FRIEND_TRIES_EACH_ = 3;          // ...this many tries or more
var FRIEND_QUIET_DAYS_ = 14;

function friendCheckDue_(nowMs) {
  if (isFriendCopy_()) return false;
  if (Number(Utilities.formatDate(new Date(nowMs), personTz_(), 'HH')) < FRIEND_CHECK_HOUR_) return false;
  return PropertiesService.getScriptProperties().getProperty(FRIEND_CHECK_DAY_KEY_) !== timerDay_(nowMs);
}

// The text for the morning after, or '' when nothing is wrong. `told` (quiet phones already messaged) is updated in place.
function buildFriendCheck_(nowMs, told) {
  var DAY = 86400000;
  var yesterday = timerDay_(nowMs - DAY);
  var perf = reportRowsSince_(PERF_REPORTS_SHEET_, PERF_REPORT_HEADERS_, healthIso_(nowMs - (HEALTH_QUIET_DAYS_ + 2) * DAY));
  var beta = reportRowsSince_(BETA_SHEET_, BETA_HEADERS_, healthIso_(nowMs - 3 * DAY));
  var phones = {};
  perf.rows.forEach(function (r) {
    var id = String(r.install_id);
    if (!id) return;
    var p = phones[id] || (phones[id] = { label: '', device: '', lastAt: '', app: '', failed: {}, tries: 0 });
    var at = String(r.at);
    if (at >= p.lastAt) { p.lastAt = at; p.label = String(r.label).trim(); p.device = String(r.device).trim(); if (String(r.app_version)) p.app = String(r.app_version); }
    if (String(r.kind) !== 'call' || timerDay_(Date.parse(at)) !== yesterday) return;
    if (String(r.ok) === 'no') p.failed[String(r.action)] = (p.failed[String(r.action)] || 0) + 1;
    if (Number(r.attempts) >= FRIEND_TRIES_EACH_) p.tries++;
  });
  beta.rows.forEach(function (r) {   // a failure the phone said was "no connection" is not trouble
    var p = phones[String(r.install_id)];
    if (!p || String(r.kind) !== 'error' || String(r.detail) !== 'network') return;
    if (timerDay_(Date.parse(String(r.at))) !== yesterday) return;
    var a = String(r.name);
    if (p.failed[a]) p.failed[a]--;
  });
  var ids = Object.keys(phones).filter(function (id) { return phones[id].label.toLowerCase() !== 'owner'; })
    .sort(function (a, b) { return phones[a].label < phones[b].label ? -1 : phones[a].label > phones[b].label ? 1 : 0; });
  var nameCount = {};
  ids.forEach(function (id) { var l = phones[id].label; nameCount[l] = (nameCount[l] || 0) + 1; });
  var lines = [];
  ids.forEach(function (id) {
    var p = phones[id];
    var name = p.label === '(no name)' ? tr_('health.noName') : p.label;
    if (nameCount[p.label] > 1) name += ' (' + p.device + ')';
    var release = /^\d+\.\d+\.\d+$/.test(p.app) ? p.app : '?';
    var failedActs = Object.keys(p.failed).filter(function (a) { return p.failed[a] > 0; })
      .sort(function (a, b) { return p.failed[b] - p.failed[a] || (a < b ? -1 : 1); });
    var failed = failedActs.reduce(function (n, a) { return n + p.failed[a]; }, 0);
    if (failed >= FRIEND_FAILED_MIN_) {
      lines.push(tr_('friendCheck.failed', { name: name, n: failed, release: release,
        list: failedActs.map(function (a) { return a + ' ' + p.failed[a]; }).join(', ') }));
    }
    if (p.tries >= FRIEND_TRIES_MIN_) lines.push(tr_('friendCheck.tries', { name: name, n: p.tries, k: FRIEND_TRIES_EACH_, release: release }));
    var quiet = Math.floor((nowMs - Date.parse(p.lastAt)) / DAY);
    if (quiet >= FRIEND_QUIET_DAYS_ && quiet <= HEALTH_QUIET_DAYS_ && told[id] !== p.lastAt) {
      lines.push(tr_('friendCheck.quiet', { name: name, n: quiet, last: p.lastAt.substring(0, 10), release: release }));
      told[id] = p.lastAt;
    }
    if (quiet < FRIEND_QUIET_DAYS_ && told[id]) delete told[id];   // back again: a later quiet spell is told again
  });
  return lines.length ? [tr_('friendCheck.title')].concat(lines).join('\n') : '';
}

// The hourly step. Returns { sent } or { skipped }. The first run ever only notes the phones already quiet (they are not news).
function friendCheckIfDue_(nowMs) {
  var now = nowMs || Date.now();
  if (!friendCheckDue_(now)) return { skipped: 'not due' };
  if (!getOwnerTelegramChatId_()) return { skipped: 'no telegram' };
  var props = PropertiesService.getScriptProperties();
  var raw = props.getProperty(FRIEND_QUIET_TOLD_KEY_);
  var first = raw === null;
  var told = {};
  try { told = raw ? JSON.parse(raw) : {}; } catch (e) { told = {}; }
  var text = buildFriendCheck_(now, told);
  if (first) {
    // Baseline: the build above noted every phone already quiet in `told`; build again with those noted, so only the other
    // signs are sent.
    var again = {};
    Object.keys(told).forEach(function (k) { again[k] = told[k]; });
    text = buildFriendCheck_(now, again);
  }
  var sent = true;
  if (text) {
    sent = false;
    try { sent = sendTelegramText_(text); } catch (e) { console.error('friend check: ' + e); }
  }
  if (sent) {
    props.setProperty(FRIEND_QUIET_TOLD_KEY_, JSON.stringify(told));
    props.setProperty(FRIEND_CHECK_DAY_KEY_, timerDay_(now));
  }
  return text ? { sent: sent } : { skipped: 'nothing' };
}
