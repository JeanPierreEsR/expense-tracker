/**
 * "Confirm all ready" on the bots (owner, 2026-11-28: "accept pendings on bots"; plan approved the same day, no question first).
 * specs/review-telegram-email.md § Confirm all ready on the bots.
 *
 * After "pendientes" the bot offers one button, "Confirm all ready", when 2 or more waiting transactions are ready; writing
 * "confirmar todos" / "confirm all" does the same. Ready = what the app's Needs review → Edit → Confirm (n) sends: a category (an
 * investment: its platform), an amount, and no "looks like a duplicate" warning. Never a repayment waiting for its loans to be
 * chosen, never a practice's own entry. Each one is confirmed exactly as its card's Confirm would (the card's trip, both sides of a
 * currency exchange). The rest stay waiting and are named by reason. "deshacer" / "undo" puts them all back (BotUndo.gs, kind
 * confirmAll). At most BOT_CONFIRM_ALL_MAX_ per message, so one run stays well inside the time Google gives a request.
 */
var BOT_CONFIRM_ALL_MAX_ = 20;

function botConfirmAllWord_(text) {
  var t = String(text || '').trim().replace(/[.!¡\s]+$/, '').replace(/\s+/g, ' ');
  return /^\/?(?:confirmar|aceptar|confirm|accept)(?: (?:todos|todas|todo|all))(?: (?:los |las )?(?:listos|listas|ready))?$/i.test(t);
}

// The waiting entries, judged: { ready: [entry], kept: { reason: n }, total }. until: only entries created up to then (a button
// confirms only what its list could have shown, never a transaction that arrived after it).
function botReadyPending_(until) {
  var all = getAllRows('Entries');
  var groups = {};
  stmtCollapsePurchases_(all).forEach(function (o) { var k = twinGroupKey_(o); (groups[k] || (groups[k] = [])).push(o); });
  var out = { ready: [], kept: {}, total: 0 };
  var keep = function (r) { out.kept[r] = (out.kept[r] || 0) + 1; };
  all.filter(function (e) {
    return e.status === 'pending' && !isPracticeEntry_(e) && (!until || String(e.created_at) <= String(until));
  }).sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }).forEach(function (e) {
    out.total++;
    if (repayIntentOf_(e)) return keep('loans');
    if (e.type !== 'investment' && !e.category_id) return keep('needsCategory');
    if (e.type === 'investment' && !e.to_payment_method_id) return keep('needsPlatform');
    if (!(Math.abs(Number(e.amount)) > 0)) return keep('badAmount');
    if (findSameDayTwins_(e, groups[twinGroupKey_(e)] || []).length) return keep('duplicate');
    out.ready.push(e);
  });
  return out;
}

// The line and button "pendientes" adds, or null when fewer than 2 are ready (one ready transaction has its own Confirm).
function botConfirmAllOffer_(until) {
  var judged = botReadyPending_(until);
  if (judged.ready.length < 2) return null;
  return {
    text: tr_('botAll.offer', { n: Math.min(judged.ready.length, BOT_CONFIRM_ALL_MAX_), total: judged.total }),
    row: { id: 'waall:' + String(until || ''), title: tr_('botAll.button') }
  };
}

// The tap or the words. until: the list's newest transaction ('' for the words: everything ready now).
function botConfirmAll_(until, replyTo) {
  var judged = botReadyPending_(until);
  if (!judged.total) return botText_(tr_('whatsapp.nothingWaiting'), replyTo);
  if (!judged.ready.length) return botText_(tr_('botAll.none') + botConfirmAllKeptText_(judged.kept), replyTo);
  var batch = judged.ready.slice(0, BOT_CONFIRM_ALL_MAX_);
  var later = judged.ready.length - batch.length;
  var recording = botActionBegin_('confirmAll', batch.map(function (e) { return e.id; }), [replyTo]);
  try {
    var all = getAllRows('Entries');
    var done = {}, confirmed = [], failed = 0;
    batch.forEach(function (e) {
      if (done[e.id]) return;
      var now = getEntryById_(e.id);
      if (!now || now.status !== 'pending') return;
      try {
        var pair = pendingExchangePair_(now, all);   // a currency exchange's card is both sides: both are confirmed, as its Confirm does
        linkSuggestedTripOnTelegramConfirm_(e.id);
        confirmEntryWithLearning_(e.id);
        done[e.id] = true;
        if (pair) {
          var other = pair.out.id === e.id ? pair['in'] : pair.out;
          if (!done[other.id]) { confirmEntryWithLearning_(other.id); done[other.id] = true; }
        }
        confirmed.push(now);
      } catch (err) {
        failed++;
      }
    });
    if (recording) BOT_ACTION_.extra = { n: confirmed.length };
    var text = confirmed.length ? tr_('botAll.done', { n: confirmed.length }) + '\n' + botConfirmAllList_(confirmed) : tr_('botAll.none');
    if (failed) text += '\n' + tr_('botAll.failed', { n: failed });
    text += botConfirmAllKeptText_(judged.kept);
    if (later > 0) text += '\n\n' + tr_('botAll.later', { n: later });
    if (confirmed.length) text += '\n\n' + tr_('botAll.undoHint');
    botText_(text, replyTo);
  } finally {
    if (recording) botActionEnd_('confirmAll');
  }
}

// "• Lunch · PEN 25.00", the first 10, then "…and 3 more".
function botConfirmAllList_(entries) {
  var lines = entries.slice(0, 10).map(function (e) { return '• ' + botUndoWhat_(e); });
  if (entries.length > 10) lines.push(tr_('botAll.andMore', { n: entries.length - 10 }));
  return lines.join('\n');
}

// "\n\nStill waiting: 1 with no category yet, 1 that looks like a duplicate. Their messages keep their buttons."
function botConfirmAllKeptText_(kept) {
  var parts = [];
  ['needsCategory', 'needsPlatform', 'badAmount', 'duplicate', 'loans'].forEach(function (r) {
    if (kept[r]) parts.push(tr_('botAll.kept.' + r, { n: kept[r] }));
  });
  if (!parts.length) return '';
  return '\n\n' + tr_('botAll.stillWaiting', { list: parts.join(', ') });
}
