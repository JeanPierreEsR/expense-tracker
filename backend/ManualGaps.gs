/**
 * "Not captured automatically" (More → Not captured automatically).
 *
 * Works out which KINDS of money movement still reach the app by hand — typed in, sent as a receipt photo, or found only
 * when a bank statement was read — so the person knows what to add themselves and the owner can see where a workaround
 * is worth building. Computed on demand from Entries and Statement Lines; nothing is stored and nothing leaves the copy.
 *
 * The result is a short list of fixed kinds (GAP_KINDS_) with a count and the last date seen. Friends' copies get only
 * that; the owner's copy also gets totals per currency and the share of entries that were manual.
 */

var GAP_WINDOW_DAYS_ = 90;

// The kinds, in the order shown. The wording for each (name + tip) lives in docs/strings.js as gaps.kind.<key> / gaps.tip.<key>.
var GAP_KINDS_ = ['plin_out_whatsapp', 'yape_in', 'plin_in', 'yape_out', 'plin_out', 'cash', 'friend_paid', 'no_email_bank', 'other_manual'];

function gapIsoToday_() {
  return Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd');
}

function gapIsoDaysAgo_(n) {
  var p = gapIsoToday_().split('-');
  var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]) - n * 86400000);
  return d.toISOString().slice(0, 10);
}

/**
 * Pure: which kind one item is. item = { source: 'manual' | 'photo' | 'statement', direction: 'in' | 'out', text,
 * pmType, bankName, paidByFriend }; ctx = { emailBanks: [bank names that have a parsing rule] }.
 */
function gapClassify_(item, ctx) {
  var text = String(item.text || '').toLowerCase();
  var incoming = item.direction === 'in';
  var yape = /yape/.test(text);
  var plin = /plin/.test(text);
  if (item.source === 'photo') {
    // Receipt photos exist for exactly these cases (PhotoCapture.gs): Plin from WhatsApp, Yape in/out without an email.
    if (plin) return incoming ? 'plin_in' : 'plin_out_whatsapp';
    if (yape) return incoming ? 'yape_in' : 'yape_out';
  }
  if (yape) return incoming ? 'yape_in' : 'yape_out';
  if (plin) return incoming ? 'plin_in' : 'plin_out';
  if (item.pmType === 'cash') return 'cash';
  if (item.paidByFriend) return 'friend_paid';
  var bank = String(item.bankName || '').toLowerCase();
  var covered = ((ctx && ctx.emailBanks) || []).some(function (b) { return String(b).toLowerCase() === bank; });
  if (bank && !covered) return 'no_email_bank';
  return 'other_manual';
}

// How necessary adding one thing by hand was (owner, 2026-11-03: "optional if an e-mail was capturing it, mandatory if not"):
//   must     - no e-mail can bring it (cash, a friend paid, money received, a bank the app cannot read, a Yape under S/ 10, ...)
//   check    - an e-mail exists for it but none of that kind has reached THIS person (the bank's alert may be off): needed for now
//   optional - e-mails of that kind ARE reaching this person, so adding it by hand was not needed
// Judged only from the bank's rules and the days e-mails really arrived (ctx.coverage = bankCoverage_(), ctx.bankSeen = bankMailSeenMap_());
// without ctx.coverage nothing is claimed (need stays undefined). A line a statement revealed was by definition NOT captured, so never optional.
var GAP_NEED_ORDER_ = ['must', 'check', 'optional'];

function gapCoverageOf_(ctx, bank) {
  var cov = ctx && ctx.coverage, want = String(bank || '').toLowerCase();
  if (!cov || !want) return null;
  var name = Object.keys(cov).filter(function (b) { return b.toLowerCase() === want; })[0];
  return name ? { bank: name, cov: cov[name] } : null;
}

// 'optional' / 'check' for a kind the bank's rules read; null when no rule reads it.
function gapKindState_(ctx, bank, kind) {
  var c = gapCoverageOf_(ctx, bank);
  if (!c) return null;
  var k = c.cov.kinds.filter(function (x) { return x.key === kind; })[0];
  return k ? (k.seen ? 'optional' : 'check') : null;
}

/** Pure: 'must' | 'check' | 'optional' for one item already classified as `key`; undefined when ctx carries no coverage. */
function gapNeed_(item, key, ctx) {
  if (!ctx || !ctx.coverage) return undefined;
  var need = 'must';
  var bank = item.bankName;
  if (key === 'yape_in') need = (gapKindState_(ctx, bank, 'yape_in') || 'must');
  else if (key === 'yape_out') need = (item.currency === 'PEN' || !item.currency) && Math.abs(Number(item.amount) || 0) < 10 ? 'must' : (gapKindState_(ctx, 'Yape', 'yape_out') || 'must');   // Yape e-mails start at S/ 10
  else if (key === 'plin_out') need = (gapKindState_(ctx, bank, 'plin_out') || 'must');
  else if (key === 'other_manual' && item.direction !== 'in') {
    var c = gapCoverageOf_(ctx, bank);
    if (c) need = (ctx.bankSeen && Object.keys(ctx.bankSeen).some(function (b) { return b.toLowerCase() === c.bank.toLowerCase() && ctx.bankSeen[b]; })) ? 'optional' : 'check';
  }
  if (item.source === 'statement' && need === 'optional') need = 'check';
  return need;
}

/**
 * Pure: items -> [{ key, need?, count, last, totals?, items? }]: GAP_KINDS_ order (and, when ctx carries coverage, grouped by need:
 * must, check, optional), only what occurred. withItems = true adds the newest `itemsMax` (default 20) things of each group.
 */
function gapSummarize_(items, ctx, withTotals, withItems, itemsMax) {
  var by = {};
  items.forEach(function (it) {
    var key = gapClassify_(it, ctx);
    var need = gapNeed_(it, key, ctx);
    var gid = (need || '') + '|' + key;
    var g = by[gid] || (by[gid] = { key: key, need: need, count: 0, last: '', totals: {}, list: [] });
    g.count++;
    if (it.date && it.date > g.last) g.last = it.date;
    if (withTotals && it.currency) g.totals[it.currency] = Math.round(((g.totals[it.currency] || 0) + Math.abs(Number(it.amount) || 0)) * 100) / 100;
    if (withItems) g.list.push({ date: it.date || '', description: String(it.text || ''), amount: Math.abs(Number(it.amount) || 0), currency: it.currency || '', direction: it.direction, source: it.source });
  });
  var needs = (ctx && ctx.coverage) ? GAP_NEED_ORDER_ : [undefined];
  var out = [];
  needs.forEach(function (need) {
    GAP_KINDS_.forEach(function (k) {
      var g = by[(need || '') + '|' + k];
      if (!g) return;
      var o = { key: g.key, count: g.count, last: g.last };
      if (need) o.need = need;
      if (withTotals) o.totals = g.totals;
      if (withItems) o.items = g.list.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).slice(0, itemsMax || 20);
      out.push(o);
    });
  });
  return out;
}

function getManualGaps(payload) {
  var owner = !isFriendCopy_();
  var from = gapIsoDaysAgo_(GAP_WINDOW_DAYS_);
  var pms = {};
  var banks = {};
  getAllRows('Banks').forEach(function (b) { banks[String(b.id)] = String(b.name || ''); });
  getAllRows('Payment Methods').forEach(function (pm) {
    pms[String(pm.id)] = { id: String(pm.id), type: String(pm.type || ''), bankName: banks[String(pm.bank_id)] || '' };
  });
  var pmByKey = {};
  getAllRows('Payment Methods').forEach(function (pm) {
    [pm.nickname, pm.id].forEach(function (k) { if (k !== '' && k != null) pmByKey[String(k).trim().toLowerCase()] = pms[String(pm.id)]; });
  });

  var items = [];
  var totalEntries = 0;
  var manualEntries = 0;
  getAllRows('Entries').forEach(function (e) {
    var date = String(e.date || '');
    if (date < from || (e.type !== 'expense' && e.type !== 'income')) return;
    totalEntries++;
    if (e.source !== 'manual' && e.source !== 'photo') return;
    manualEntries++;
    var pm = pms[String(e.payment_method_id)] || {};
    items.push({
      source: e.source, direction: e.type === 'income' ? 'in' : 'out', text: e.description, date: date,
      amount: e.amount, currency: e.currency, pmType: pm.type || '', bankName: pm.bankName || '',
      paidByFriend: e.type === 'expense' && !!e.paid_by && String(e.paid_by) !== 'me'
    });
  });

  // Lines only a bank statement revealed (the statement reader added them: purchases, income, refunds not in the app).
  ensureStatementLinesSheet_();
  getAllRows('Statement Lines').forEach(function (l) {
    if (l.outcome !== 'added') return;
    var date = String(l.date || '');
    if (date < from) return;
    var pm = pmByKey[String(l.account_key || '').trim().toLowerCase()] || {};
    items.push({
      source: 'statement', direction: Number(l.amount) > 0 ? 'in' : 'out', text: l.description, date: date,
      amount: l.amount, currency: l.currency, pmType: pm.type || '', bankName: pm.bankName || '', paidByFriend: false
    });
  });

  var info = getEmailInfo_();
  var ctx = { emailBanks: info.banks, coverage: info.coverage, bankSeen: info.seen };
  var unread = listUnreadEmails_(from);
  var out = { windowDays: GAP_WINDOW_DAYS_, kinds: gapSummarize_(items, ctx, owner, true, 20), owner: owner, unread: unread.shown, unreadHidden: unread.hidden };
  out.coverage = info.coverage;   // the Bank emails screen draws both of its views from this one answer
  out.seen = info.seen;
  if (owner) out.manualShare = { manual: manualEntries, total: totalEntries };
  out.reasons = gapReasons_();
  return out;
}

// ---- "Why didn't an email come?" (owner, 2026-11-05) ----
// The person says why a kind they added by hand had no e-mail. Kept in Settings `gap_reasons` = JSON {kind: {reason, note, at}}; the phone
// uses it to name and place the group, and sends the same answer to the owner (reportFeedback, kind 'email_gap') so every case is collected.
var GAP_REASONS_ = ['whatsapp', 'alert_off', 'under_min', 'dont_know', 'other'];
var GAP_REASON_KINDS_ = ['yape_in', 'yape_out', 'plin_out', 'other_manual'];   // the kinds whose reason the app cannot know by itself
var GAP_REASON_NOTE_MAX_ = 300;

function gapReasons_() {
  try {
    var map = JSON.parse(String(getSettingsMap().gap_reasons || '{}'));
    return (map && typeof map === 'object') ? map : {};
  } catch (err) { return {}; }
}

function saveGapReason(p) {
  p = p || {};
  var kind = String(p.kind || ''), reason = String(p.reason || '');
  if (GAP_REASON_KINDS_.indexOf(kind) === -1) throw new Error(tr_('err.gapReasonBad'));
  var map = gapReasons_();
  if (!reason) { delete map[kind]; }   // "change my answer": back to unanswered
  else {
    if (GAP_REASONS_.indexOf(reason) === -1 || (reason === 'whatsapp' && kind !== 'plin_out')) throw new Error(tr_('err.gapReasonBad'));
    var note = reason === 'other' ? feedbackScrub_(p.note).substring(0, GAP_REASON_NOTE_MAX_) : '';
    if (reason === 'other' && !note) throw new Error(tr_('err.gapReasonNote'));
    map[kind] = { reason: reason, note: note, at: Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd') };
  }
  setSetting_('gap_reasons', JSON.stringify(map));
  return { reasons: map };
}

// ---- Bank emails the app could not read (tab "Unread Emails") ----
// One row per (sender, subject shape, kind) with a running count, never one per email: no amounts and no body text; the greeted name and the person's own names are removed, but other names in a subject (a payee) may remain (the screen says so).
// kind 'no_rule' = a known bank sender whose email matches none of our rules; 'unreadable' = a rule matched but the fields
// could not be read (the bank probably changed its wording).

var UNREAD_COLUMNS_ = ['id', 'sender', 'subject', 'kind', 'count', 'first_seen', 'last_seen'];
// Off during the one-off back-check, which re-reads old mail and would count it twice.
var UNREAD_LOGGING_ = true;

// Added 2026-12-15 (owner): `hidden_at` = the day the person hid the row ("Hide" on the screen; cleared when a new e-mail of that wording
// arrives, owner's choice A); `checked` = the rules (unreadRulesSignature_) the row's newest e-mail was last tried with; `covered` = 'yes'
// when that try found a rule that reads it (recheckUnreadRows_).
var UNREAD_EXTRA_COLUMNS_ = ['hidden_at', 'checked', 'covered'];

function ensureUnreadEmailsSheet_() {
  ensureStatementSheet_('Unread Emails', UNREAD_COLUMNS_.concat(UNREAD_EXTRA_COLUMNS_), ['id', 'first_seen', 'last_seen', 'hidden_at']);
  UNREAD_EXTRA_COLUMNS_.forEach(function (c) { ensureColumn_('Unread Emails', c); });   // a tab made before 2026-12-15
}

// "Realizaste un consumo 123" -> "realizaste un consumo #": the wording of the email, without the numbers that vary, and without the
// person's name (2026-12-06: Banco Falabella's "Rosa has realizado una transferencia" kept a first name, and the screen promises none).
// The names dropped: the one the e-mail greets ("¡Hola, Eva Ram*!", when the body is given) and the person's own names (My names).
function unreadSubjectShape_(subject, body) {
  var names = unreadNamesFor_(body);
  var fold = function (w) { return String(w).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, ''); };
  var words = unreadDropLeadingName_(subject).split(/\s+/).filter(function (w) { return !names[fold(w)]; });
  return words.join(' ').replace(/^[\s,;:.!¡-]+/, '').toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 60);
}

// Pure: a subject that opens by naming the person before "has <done>" ("Rosa has realizado una transferencia", Banco Falabella; owner,
// 2026-12-15: a forwarded one kept the name because its greeting is in capitals and the name is not one of My names) loses that opening.
// Only one or two words, and only before "has"/"haz" + a past participle, so "Hola" or a subject that starts with the verb is left alone.
// Everyday words that may stand there instead of a name ("Ya has realizado…", "Hoy has recibido…") are never dropped.
var UNREAD_NOT_NAMES_ = { ya: 1, hoy: 1, tu: 1, su: 1, mi: 1, el: 1, la: 1, los: 1, las: 1, se: 1, te: 1, que: 1, usted: 1, cliente: 1, tarjeta: 1, cuenta: 1, aun: 1, nunca: 1, recien: 1 };
function unreadDropLeadingName_(subject) {
  var text = String(subject || '');
  var m = text.match(/^\s*([A-Za-zÁÉÍÓÚÑáéíóúñü]+)(?:\s+([A-Za-zÁÉÍÓÚÑáéíóúñü]+))?\s*,?\s+(?=ha[sz]\s+[a-záéíóúñ]+(?:ado|ido)\b)/i);
  if (!m) return text;
  var fold = function (w) { return String(w || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); };
  if (UNREAD_NOT_NAMES_[fold(m[1])] || (m[2] && UNREAD_NOT_NAMES_[fold(m[2])])) return text;
  return text.slice(m[0].length);
}

// Pure-ish: the words (3+ letters, accents and case folded) of the greeted name and of the person's own names.
function unreadNamesFor_(body) {
  var out = {};
  var add = function (text) {
    String(text || '').split(/\s+/).forEach(function (w) {
      var f = w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '');
      if (f.length >= 3) out[f] = true;
    });
  };
  // A capitalised name right after "Hola" / "Estimado(a)" (case matters: "Hola, aquí tienes…" greets nobody).
  // A name in capitals counts too ("Hola, ROSA Lopez", Banco Falabella, 2026-12-15).
  var m = String(body || '').slice(0, 3000).match(/(?:Hola|HOLA|Estimad[oa])\s*,?\s+([A-ZÁÉÍÓÚÑ](?:[a-záéíóúñü]+|[A-ZÁÉÍÓÚÑ]+)(?:\s+[A-ZÁÉÍÓÚÑ](?:[a-záéíóúñü]+|[A-ZÁÉÍÓÚÑ]+))?)/);
  if (m) add(m[1]);
  try { ownerNamesList_().forEach(add); } catch (e) { /* no Settings (a test, a fresh copy): the greeting is enough */ }
  return out;
}

// Bank e-mails that are not a payment, so "couldn't read" would mislead (owner, 2026-11-05): a statement the Statements inbox already reads
// (STATEMENT_LINK_SENDERS_, StatementInbox.gs: SIP's AhorraMás "movimientos") and plain notices listed here. Matched on the subject's wording.
var UNREAD_NOT_PAYMENTS_ = [
  { sender: 'notificaciones@notificacionesbcp.com.pe', subject: /configuraci[oó]n de clave/i },   // "your password was set" notice
  // Amazon's tracking e-mails other than "Shipped …" ("Out for delivery", "Delivered"…, owner 2026-12-09): no charge, only the package's way.
  // A "Shipped" one that could not be read is still listed (the rule in EmailParser.gs reads those). \W* skips Amazon's hidden direction marks.
  { sender: 'shipment-tracking@amazon.com', subject: /^(?!\W*shipped\b)/i }
];

/** Pure: true when an e-mail of this sender and subject is not a payment the app should have read. */
function unreadIsNotPayment_(sender, subject) {
  var from = String(sender || '').toLowerCase(), subj = String(subject || '');
  var statement = (typeof STATEMENT_LINK_SENDERS_ !== 'undefined' ? STATEMENT_LINK_SENDERS_ : []).some(function (spec) {
    return spec.address === from && spec.subject.test(subj);
  });
  // An account statement e-mailed by a bank the Statements inbox watches (2026-11-20): the inbox takes its PDF; it is not a payment.
  var mailed = /estado de cuenta/i.test(subj) && (typeof STATEMENT_SENDERS_ !== 'undefined' ? STATEMENT_SENDERS_ : []).some(function (s) {
    return s.address === from;
  });
  return statement || mailed || UNREAD_NOT_PAYMENTS_.some(function (n) { return n.sender === from && n.subject.test(subj); });
}

function logUnreadEmail_(sender, subject, kind, dateStr, message) {
  if (!UNREAD_LOGGING_) return;
  if (unreadIsNotPayment_(sender, subject)) return;
  try {
    ensureUnreadEmailsSheet_();
    var shape = unreadSubjectShape_(subject, message && message.getPlainBody ? message.getPlainBody() : '');
    var id = [String(sender).toLowerCase(), shape, kind].join('|');
    var row = getAllRows('Unread Emails').filter(function (r) { return String(r.id) === id; })[0];
    if (row) {
      // A new e-mail of this wording that still no rule reads: the row shows again even if it was hidden or found covered (owner, 2026-12-15:
      // it may be a payment the app missed).
      updateRowFields_('Unread Emails', id, { count: Number(row.count || 0) + 1, last_seen: dateStr, hidden_at: '', checked: '', covered: '' });
    } else {
      appendRowObject('Unread Emails', { id: id, sender: String(sender).toLowerCase(), subject: shape, kind: kind, count: 1, first_seen: dateStr, last_seen: dateStr });
      unreadNoteNew_(String(sender).toLowerCase(), shape, kind, message);   // a wording never seen before: the bot says so (UnreadNotice.gs)
    }
  } catch (err) {
    console.error('logUnreadEmail_: ' + err);   // a logging problem must never stop the email run
  }
}

/**
 * A "no rule" row whose wording a rule now reads (or ignores on purpose) is old news: its e-mails were logged before that rule existed
 * (owner, 2026-11-22: the SIP CTS and Interbank "pago recurrente" rows stayed listed after their rules shipped). Only the subject is
 * known (lower-case, digits as #), so a rule that needs words from the body never hides a row. An "unreadable" row stays: there a rule
 * matched and still could not read the e-mail.
 */
function unreadNowCovered_(row, rules) {
  if (String(row.kind) !== 'no_rule') return false;
  var sender = String(row.sender || '').toLowerCase(), subject = String(row.subject || '');
  return rules.some(function (r) {
    if (r.sender !== sender) return false;
    try { return !!r.match(subject, ''); } catch (e) { return false; }
  });
}

// Returns { shown, hidden }: the rows to list, and the ones the person hid (the screen offers to show them again).
function listUnreadEmails_(fromIso) {
  ensureUnreadEmailsSheet_();
  var rules = emailRules_();
  var rows = getAllRows('Unread Emails')
    .filter(function (r) { return String(r.last_seen) >= fromIso && !unreadIsNotPayment_(r.sender, r.subject); })   // rows logged before the list above
    .filter(function (r) { return !unreadNowCovered_(r, rules) && String(r.covered) !== 'yes'; });
  return {
    shown: unreadRowsOut_(rows.filter(function (r) { return !r.hidden_at; })),
    hidden: unreadRowsOut_(rows.filter(function (r) { return !!r.hidden_at; }))
  };
}

function unreadRowsOut_(rows) {
  return rows
    // Every sender + wording + kind is a row (owner's request, 2026-10-29), grouped by sender, the most frequent wording first.
    .sort(function (a, b) { return String(a.sender).localeCompare(String(b.sender)) || Number(b.count) - Number(a.count); })
    .slice(0, 200)
    // A row logged before unreadDropLeadingName_ (2026-12-15) still has the name stored: it is dropped here too ("Send this to JP" finds
    // its e-mails by the new wording, which unreadSubjectShape_ now gives them).
    .map(function (r) {
      return { id: String(r.id), sender: String(r.sender), subject: unreadDropLeadingName_(String(r.subject)), kind: String(r.kind), count: Number(r.count), last: String(r.last_seen) };
    });
}

/** "Hide" / "Show again" on a row of "Bank emails I couldn't read" (owner, 2026-12-15). p = { id, hidden }. */
function hideUnreadEmail(p) {
  p = p || {};
  ensureUnreadEmailsSheet_();
  var id = String(p.id || '');
  var row = getAllRows('Unread Emails').filter(function (r) { return String(r.id) === id; })[0];
  if (!row) throw new Error(tr_('err.unreadRowGone'));
  updateRowFields_('Unread Emails', id, { hidden_at: p.hidden === false ? '' : Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd') });
  return { ok: true };
}

// ---- Rows a rule now reads, found by opening the e-mail (owner, 2026-12-15) ----
// unreadNowCovered_ knows only the subject, so a "no rule" row whose rule also needs words from the BODY stayed listed after that rule was
// built (Banco Falabella's transfer: the rule came the same day, hours after the e-mail). At the end of a normal e-mail check, such a row's
// newest e-mail (the bank's own, or one forwarded to this Gmail) is opened once and tried with the current rules: if one reads it, or ignores
// it on purpose, the row is no longer listed. A row is tried again only when the rules change; a new e-mail of that wording undoes it.
var UNREAD_RECHECK_MAX_ = 5;   // rows tried per e-mail check: each costs one or two Gmail searches

function unreadRulesSignature_(rules) {
  var text = rules.map(function (r) { return (r.packId || '') + ':' + (r.label || '') + ':' + (r.sender || ''); }).join('|');
  var h = 0;
  for (var i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
  return rules.length + '-' + (h >>> 0).toString(36);
}

function recheckUnreadRows_() {
  if (!UNREAD_LOGGING_) return;
  ensureUnreadEmailsSheet_();
  var rules = emailRules_();
  var sig = unreadRulesSignature_(rules);
  var from = Utilities.formatDate(new Date(Date.now() - GAP_WINDOW_DAYS_ * 86400000), personTz_(), 'yyyy-MM-dd');
  getAllRows('Unread Emails').filter(function (r) {
    return String(r.kind) === 'no_rule' && !r.hidden_at && String(r.covered) !== 'yes' && String(r.checked) !== sig
      && String(r.last_seen) >= from && !unreadIsNotPayment_(r.sender, r.subject) && !unreadNowCovered_(r, rules);
  }).slice(0, UNREAD_RECHECK_MAX_).forEach(function (r) {
    var covered = false;
    try {
      var sender = String(r.sender).toLowerCase();
      var mail = unreadNewestEmailOf_(sender, String(r.subject));
      if (mail) {
        var read = readEmailWithRules_(sender, mail.subject, mail.body);
        covered = !!(read.rule && (read.rule.skip || read.rule.exchange || read.fields));
      }
    } catch (err) {
      console.error('recheckUnreadRows_: ' + err);
      return;   // Gmail failed: tried again at the next check
    }
    updateRowFields_('Unread Emails', String(r.id), { checked: sig, covered: covered ? 'yes' : '' });
  });
}

// The newest e-mail (last 180 days) from `sender` whose subject has the row's wording: the bank's own, or one forwarded to this Gmail.
// { subject, body } or null.
function unreadNewestEmailOf_(sender, shape) {
  var same = function (subject, body) {
    var lower = String(subject || '').toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 60);
    var now = unreadSubjectShape_(subject, body);
    return now === shape || lower === shape || now === unreadDropLeadingName_(shape);
  };
  // The row's words narrow the search (never digits, # or punctuation); Gmail ignores word order.
  var words = shape.split(/\s+/).map(function (w) { return w.replace(/[^a-záéíóúñü]/gi, ''); }).filter(function (w) { return w.length >= 3; }).slice(0, 4);
  var subj = words.length ? ' subject:(' + words.join(' ') + ')' : '';
  var found = [];
  gmailSearchMessages_('from:' + sender + ' newer_than:180d' + subj, { max: 20 }).forEach(function (m) {
    if (same(m.getSubject(), m.getPlainBody())) found.push({ date: m.getDate(), subject: m.getSubject(), body: m.getPlainBody() });
  });
  gmailSearchMessages_('newer_than:180d -from:(' + sender + ') {"' + sender + '"}' + subj, { max: 20 }).forEach(function (m) {
    forwardUnwrapMessage_(m, [sender]).forEach(function (o) {
      if (o.sender === sender && same(o.subject, o.body)) found.push({ date: o.date || m.getDate(), subject: o.subject, body: o.body });
    });
  });
  found.sort(function (a, b) { return new Date(b.date) - new Date(a.date); });
  return found[0] || null;
}
