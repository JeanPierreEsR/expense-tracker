/**
 * "Confirm all ready" on the bots (owner, 2026-11-28: "accept pendings on bots"; plan approved the same day, no question first).
 * specs/review-telegram-email.md § Confirm all ready on the bots.
 *
 * After "pendientes" the bot offers one button, "Confirm all ready", when 2 or more waiting transactions are ready; writing
 * "confirmar todos" / "confirm all" does the same. Ready = what the app's Needs review → Edit → Confirm (n) sends: a category (an
 * investment: its platform), an amount, and no "looks like a duplicate" warning. Never a repayment waiting for its loans to be
 * chosen, never a practice's own entry, never the payment of an income saved as "Not received yet" (its card asks), never one half of
 * a currency exchange whose other half is not ready. Each one is confirmed exactly as its card's Confirm would (the card's trip, both
 * sides of a currency exchange). The rest stay waiting and are named by reason. "deshacer" / "undo" puts them all back (BotUndo.gs,
 * kind confirmAll). At most BOT_CONFIRM_ALL_MAX_ per message, so one run stays well inside the time Google gives a request.
 * The button confirms only the transactions its offer counted (a short code, 6 hours, once); the words mean everything ready now.
 *
 * Then ONE question for the Programmed items they look like (owner, 2026-11-28), instead of a single Confirm's "Is this your Salary
 * for August?" and "Add its tags?" for each: Link all / No (+ One by one from BOT_PLAN_ONE_BY_ONE_FROM_ matches). Worked out again
 * on the tap, so an old question never links something that changed; "deshacer" takes the links and tags back off (kind linkAll).
 */
var BOT_CONFIRM_ALL_MAX_ = 20;
var BOT_LIST_DESC_MAX_ = 40;   // a description in the bots' lists (security review, 2026-11-28: a long one pushed the question off a WhatsApp button)

function botConfirmAllWord_(text) {
  var t = String(text || '').trim().replace(/[.!¡\s]+$/, '').replace(/\s+/g, ' ');
  return /^\/?(?:confirmar|aceptar|confirm|accept)(?: (?:todos|todas|todo|all))(?: (?:los |las )?(?:listos|listas|ready))?$/i.test(t);
}

// The waiting entries, judged: { ready: [entry], kept: { reason: n }, total, pairOf: { id: partnerId } }. until: only entries created up
// to then (what a "pendientes" list could have shown).
function botReadyPending_(until) {
  var all = getAllRows('Entries');
  var groups = {};
  stmtCollapsePurchases_(all).forEach(function (o) { var k = twinGroupKey_(o); (groups[k] || (groups[k] = [])).push(o); });
  var out = { ready: [], kept: {}, total: 0, pairOf: {} };
  var keep = function (r) { out.kept[r] = (out.kept[r] || 0) + 1; };
  var waiting = null, toPay = null;
  all.filter(function (e) {
    return e.status === 'pending' && !isPracticeEntry_(e) && (!until || String(e.created_at) <= String(until));
  }).sort(function (a, b) { return String(a.created_at).localeCompare(String(b.created_at)); }).forEach(function (e) {
    out.total++;
    if (repayIntentOf_(e)) return keep('loans');
    if (e.type !== 'investment' && !e.category_id) return keep('needsCategory');
    if (e.type === 'investment' && !e.to_payment_method_id) return keep('needsPlatform');
    if (!(Math.abs(Number(e.amount)) > 0)) return keep('badAmount');
    if (extraAsks_(e)) return keep('extraAsk');   // its own message's Confirm asks first (CompanyCopy.gs)
    if (findSameDayTwins_(e, groups[twinGroupKey_(e)] || []).length) return keep('duplicate');
    if (e[UBER_RIDE_COLUMN_] && uberRideMatch_(e, uberRows_(all))) return keep('duplicate');   // may be a ride already here (UberRides.gs)
    // An Apple Pay payment whose amount or currency is to check (ApplePay.gs, owner 2026-11-29): only on its own message.
    if (String(e[APPLE_PAY_COLUMN_] || '') === 'check') return keep('applePayCheck');
    // The payment of an income saved as "Not received yet" (IncomeWaiting.gs): confirmed as new income it would count twice
    // (security review, 2026-11-28). Its own card asks "Income I was waiting for".
    if (e.type === 'income') {
      if (waiting === null) waiting = listWaitingIncome_();
      if (waitingHoldForBulk_(e, waiting)) return keep('waiting');
    }
    if (loanPayHold_(e, toPay = toPay || loanPayListForBulk_())) return keep('loanPay');   // a payment to a partner or lender (LoanPayments.gs)
    out.ready.push(e);
  });
  // A currency exchange: both halves ready, or neither is confirmed (its card's Confirm confirms the two together).
  var readyIds = {};
  out.ready.forEach(function (e) { readyIds[e.id] = true; });
  out.ready = out.ready.filter(function (e) {
    var pair = pendingExchangePair_(e, all);
    if (!pair) return true;
    var other = pair.out.id === e.id ? pair['in'] : pair.out;
    if (readyIds[other.id]) { out.pairOf[e.id] = other.id; return true; }
    keep('exchange');
    return false;
  });
  return out;
}

// Up to BOT_CONFIRM_ALL_MAX_ of the ready entries, oldest first, the two halves of an exchange always together.
function botReadyBatch_(judged) {
  var byId = {}, taken = {}, batch = [];
  judged.ready.forEach(function (e) { byId[e.id] = e; });
  judged.ready.forEach(function (e) {
    if (taken[e.id] || batch.length >= BOT_CONFIRM_ALL_MAX_) return;
    taken[e.id] = true;
    batch.push(e);
    var other = judged.pairOf[e.id];
    if (other && byId[other] && !taken[other]) { taken[other] = true; batch.push(byId[other]); }
  });
  return batch;
}

// The line and button "pendientes" adds, or null when fewer than 2 are ready (one ready transaction has its own Confirm). The button
// carries a short code for EXACTLY the transactions this line counts (security review, 2026-11-28: an old button confirmed what became
// ready later, and pages never opened); the code lasts 6 hours and works once. The line names them, one under the other (owner,
// 2026-11-30: "it should state which transactions they are"); before: what the caller says first (its "N more waiting"). The whole
// message fits a WhatsApp button message: list lines give way, never the sentence (botFitList_).
function botConfirmAllOffer_(until, before) {
  var judged = botReadyPending_(until);
  if (judged.ready.length < 2) return null;
  var batch = botReadyBatch_(judged);
  var token = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  CacheService.getScriptCache().put('botca-' + token, JSON.stringify(batch.map(function (e) { return e.id; })), 21600);
  return {
    text: botFitList_((before || '') + tr_('botAll.offer', { n: batch.length, total: judged.total }),
      batch.map(function (e) { return '• ' + botListWhat_(e); }), '', botIsWa_() ? 1024 : 4096),
    row: { id: 'waall:k:' + token, title: tr_('botAll.button') }
  };
}

// A short code kept in the script cache, used once: its value before (null = expired, 'used' = already used), and it is marked used.
// Under the script lock, so two quick taps never both pass.
function botTakeCode_(key) {
  var cache = CacheService.getScriptCache();
  var lock = LockService.getScriptLock(), owns = false;
  try {
    if (!lock.hasLock()) { waitLockOrBusy_(lock, 20000); owns = true; }   // plain words, never Google's own error (Triggers.gs)
    var raw = cache.get(key);
    if (raw && raw !== 'used') cache.put(key, 'used', 21600);
    return raw;
  } finally {
    if (owns) { try { lock.releaseLock(); } catch (e) { /* already released */ } }
  }
}

// The tap (arg = the button's "k:<token>") or the words (arg = '': everything ready right now).
function botConfirmAll_(arg, replyTo) {
  return withScriptLockOnce_(function () { return botConfirmAllNow_(arg, replyTo); });   // one turn: busy leaves the button unused
}
function botConfirmAllNow_(arg, replyTo) {
  var only = null;
  if (arg) {
    var m = /^k:([0-9a-f]{12})$/.exec(String(arg));
    var raw = m ? botTakeCode_('botca-' + m[1]) : null;   // a button from before the short code named a date and never ran out: old
    if (raw === 'used') return botText_(tr_('botAll.used'), replyTo);
    if (!raw) return botText_(tr_('botAll.old'), replyTo);
    only = {};
    try { (JSON.parse(raw) || []).forEach(function (id) { only[String(id)] = true; }); } catch (err) { /* nothing then */ }
  }
  var judged = botReadyPending_('');
  if (only) {
    // Only what the offer counted, still waiting and still ready; an exchange half whose other half dropped out stays waiting.
    judged.ready = judged.ready.filter(function (e) { return only[e.id]; });
    var inSet = {};
    judged.ready.forEach(function (e) { inSet[e.id] = true; });
    judged.ready = judged.ready.filter(function (e) {
      if (!judged.pairOf[e.id] || inSet[judged.pairOf[e.id]]) return true;
      judged.kept.exchange = (judged.kept.exchange || 0) + 1;
      return false;
    });
  }
  if (!judged.total) return botText_(tr_('whatsapp.nothingWaiting'), replyTo);
  if (!judged.ready.length) return botText_(tr_('botAll.none') + botConfirmAllKeptText_(judged.kept), replyTo);
  var batch = botReadyBatch_(judged);
  var inBatch = {};
  batch.forEach(function (e) { inBatch[e.id] = true; });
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
        var other = pair ? (pair.out.id === e.id ? pair['in'] : pair.out) : null;
        if (other && !inBatch[other.id]) return;      // only both halves together (botReadyBatch_ keeps them so)
        linkSuggestedTripOnTelegramConfirm_(e.id);
        confirmEntryWithLearning_(e.id);
        done[e.id] = true;
        tgFollow_(e.id);
        if (other && !done[other.id]) { confirmEntryWithLearning_(other.id); done[other.id] = true; }
        confirmed.push(now);
      } catch (err) {
        failed++;
      }
    });
    if (recording) BOT_ACTION_.extra = { n: confirmed.length };
    var head = confirmed.length ? tr_('botAll.done', { n: confirmed.length }) : tr_('botAll.none');
    var tail = '';
    if (failed) tail += '\n' + tr_('botAll.failed', { n: failed });
    tail += botConfirmAllKeptText_(judged.kept);
    if (later > 0) tail += '\n\n' + tr_('botAll.later', { n: later });
    // "write undo" only when it can be kept for that (a very big batch cannot): otherwise said plainly.
    if (confirmed.length) tail += '\n\n' + tr_(recording && botActionMeasure_() === 'ok' ? 'botAll.undoHint' : 'botAll.noUndo');
    botText_(botFitList_(head, confirmed.map(function (e) { return '• ' + botListWhat_(e); }), tail, 4096), replyTo);
    if (confirmed.length) botPlanAskAll_(confirmed.map(function (e) { return e.id; }), replyTo);
  } finally {
    if (recording) botActionEnd_('confirmAll');
  }
}

// A text as the bots' lists show it: one line (a line break in a bank description could pass for a line of the list), at most
// max characters (BOT_LIST_DESC_MAX_), ending in "…" when cut.
function botListShort_(text, max) {
  var s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();   // \s takes line breaks (\r \n and the Unicode ones) too
  max = max || BOT_LIST_DESC_MAX_;
  return s.length > max ? s.slice(0, max - 1).trim() + '…' : s;
}
// "Lunch · PEN 25.00" in a list.
function botListWhat_(e) {
  return botListShort_(e.description || tr_('bot.noDescription')) + ' · ' + formatAmountText_(e.amount, e.currency);
}

// head + the lines (the first 10, then "…and 3 more") + tail, at most max characters: list lines are dropped, never the head or the
// tail (the question, the undo hint).
function botFitList_(head, lines, tail, max) {
  var build = function (k) {
    var list = lines.slice(0, k);
    if (lines.length > k) list.push(tr_('botAll.andMore', { n: lines.length - k }));
    return head + (list.length ? '\n' + list.join('\n') : '') + tail;
  };
  var shown = Math.min(lines.length, 10);
  var text = build(shown);
  while (text.length > max && shown > 0) text = build(--shown);
  return text;
}

// "\n\nStill waiting: 1 with no category yet, 1 that looks like a duplicate. Their messages keep their buttons."
function botConfirmAllKeptText_(kept) {
  var parts = [];
  ['needsCategory', 'needsPlatform', 'badAmount', 'extraAsk', 'duplicate', 'loans', 'waiting', 'applePayCheck', 'exchange'].forEach(function (r) {
    if (kept[r]) parts.push(tr_('botAll.kept.' + r, { n: kept[r] }));
  });
  if (!parts.length) return '';
  return '\n\n' + tr_('botAll.stillWaiting', { list: parts.join(', ') });
}

// ---- the grouped Programmed-item question ----
var BOT_PLAN_ONE_BY_ONE_FROM_ = 4;

// [{ id, what, plan?, ask? }] for the confirmed entries that look like a Programmed item's payment. A second entry for the same item
// and month is left out (only one payment counts for a month).
function botPlanMatches_(ids) {
  var asks = {};
  try { programmedTagAsk_(ids).forEach(function (a) { asks[a.entry_id] = a; }); } catch (err) { /* only a question */ }
  var lists = planMatchLists_(), all = getAllRows('Entries'), used = {}, out = [];
  ids.forEach(function (id) {
    var e = getEntryById_(id);
    if (!e || e.status !== 'confirmed') return;
    var plan = null;
    try { plan = planMatchFor_(e, all, lists); } catch (err) { plan = null; }
    if (plan) {
      var key = plan.recurring_id + '|' + plan.month;
      if (used[key]) plan = null; else used[key] = true;
    }
    var ask = asks[id] || null;
    if (plan || ask) out.push({ id: id, what: botListWhat_(e), plan: plan, ask: ask });
  });
  return out;
}

function botPlanAskAll_(ids, replyTo) {
  var matches = botPlanMatches_(ids);
  if (!matches.length) return;
  var lines = matches.map(function (m) {
    var tags = m.ask ? botListShort_(telegramTagNames_(m.ask.tag_ids)) : '';
    if (m.plan) return tr_('botAll.planLine', { what: m.what, name: botListShort_(m.plan.description), month: botMonthLabel_(m.plan.month) }) + (tags ? tr_('botAll.planTags', { tags: tags }) : '');
    return tr_('botAll.tagsLine', { what: m.what, item: botListShort_(m.ask.item), tags: tags });
  });
  var token = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  CacheService.getScriptCache().put('botpl-' + token, JSON.stringify(matches.map(function (m) { return m.id; })), 21600);
  var rows = [{ id: 'palink:' + token, title: tr_('botAll.linkAll') }, { id: 'pano:' + token, title: tr_('botAll.linkNo') }];
  if (matches.length >= BOT_PLAN_ONE_BY_ONE_FROM_) rows.splice(1, 0, { id: 'paone:' + token, title: tr_('botAll.oneByOne') });
  // WhatsApp's buttons hold 1,024 characters: the list gives way, the question at the end never does.
  var text = botFitList_(tr_('botAll.planHead', { n: matches.length }), lines, '\n\n' + tr_('botAll.planQ'), botIsWa_() ? 1024 : 4096);
  botChoices_(text, rows, replyTo, true);
}

// A tap on the grouped question (both bots). action: palink | paone | pano. Each question is answered once (any of its buttons),
// and only entries still confirmed are linked or asked about (security review, 2026-11-28: after "deshacer" put them back in Needs
// review, Link all still linked them).
function botPlanAllTap_(action, token, p) {
  var raw = botTakeCode_('botpl-' + token);
  if (raw === 'used') return botText_(tr_('botAll.planAnswered'), p.id);
  if (action === 'pano') return botText_(tr_('botAll.linkKept'), p.id);
  var ids = [];
  try { ids = JSON.parse(raw || '[]') || []; } catch (err) { ids = []; }
  if (!ids.length) return botText_(tr_('botAll.planExpired'), p.id);
  var byId = getEntriesByIds_(ids);
  ids = ids.filter(function (id) { var e = byId[String(id)]; return !!e && e.status === 'confirmed'; });
  if (!ids.length) return botText_(tr_('botAll.linkNothing'), p.id);
  if (action === 'paone') {
    var chat = botIsWa_() ? WA_CHAT_ID_ : getOwnerTelegramChatId_();
    ids.forEach(function (id) { sendTelegramPlanAsk_(chat, id, p.id); sendTelegramTagAsk_(chat, id, p.id); });
    return;
  }
  botRecorded_('linkAll', ids, [p.id], function () {
    var linked = 0, tagged = 0;
    ids.forEach(function (id) {
      try {
        var plan = planMatchFor_(getEntryById_(id));   // today's data: an item paid meanwhile is not linked again
        if (plan) { var res = linkEntryToRecurring({ entryId: id, recurringExpenseId: plan.recurring_id, month: plan.month }); linked++; if (res && res.tagsAdded && res.tagsAdded.length) tagged++; }
      } catch (err) { /* the others still link */ }
    });
    try {
      programmedTagAsk_(ids).forEach(function (a) { if (addTagsToEntry_(a.entry_id, a.tag_ids).length) tagged++; });
    } catch (err) { /* tags are only an extra */ }
    var parts = [];
    if (linked) parts.push(tr_('botAll.linked', { n: linked }));
    if (tagged) parts.push(tr_('botAll.tagged', { n: tagged }));
    if (!parts.length) return botText_(tr_('botAll.linkNothing'), p.id);
    botText_(parts.join(' ') + '\n' + tr_(botActionMeasure_() === 'ok' ? 'botAll.linkUndo' : 'botAll.linkNoUndo'), p.id);
  });
}
