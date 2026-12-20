// What a card or account really charged (owner, 2026-11-06; "Card currencies plan (DRAFT 2026-11-06).md", Part B revised).
// An entry's amount and currency are what the account was charged, so balances, reports, budgets and statements need no change.
// paid_amount / paid_currency say what was paid at the place (ARS on a USD card), and are optional.
// charge_pending = '1': only what was paid is known so far. The entry stays in that currency, counted as an estimate at its monthly rate,
// until the charge is filled in, it is kept as it is, or it is deleted. Nothing is blocked. Filled in by itself only for an Apple Pay
// payment whose bank e-mail fits the rate table (owner, 2026-12-04; ApplePay.gs).
var CHARGE_REMINDER_DAYS_ = 45;   // so a statement has time to show the charge first (owner, 2026-11-06)

function ensureEntriesChargeColumns_() {
  ['paid_amount', 'paid_currency', 'charge_pending', 'charge_told'].forEach(function (c) { ensureColumn_('Entries', c); });
}

function isChargePending_(e) {
  return !!e && e.status === 'confirmed' && e.type === 'expense' && String(e.charge_pending || '') === '1' && !isPracticeEntry_(e);
}

// A purchase paid from a card or account in a currency it does not charge in, with no charge known: it waits for the charge, as when the
// "+" form's "What did the card charge?" is left empty. Used when a waiting entry is confirmed (a bot's message, a bank e-mail in colones:
// Needs review's Confirm never asked; owner's Costa Rica trip, 2026-12-06) and by the one-time catch-up below.
function chargeShouldWait_(e, pm) {
  if (!e || e.type !== 'expense' || (e.paid_by && e.paid_by !== 'me') || !(Number(e.amount) > 0) || isPracticeEntry_(e)) return false;
  if (String(e.charge_pending || '') === '1' || Number(e.paid_amount) > 0 || e.paid_currency || e.refund_of) return false;
  return !!pm && applePayForeignOn_(String(e.currency || '').toUpperCase(), pm);
}
function markChargeWaitingOnConfirm_(e) {
  if (!e || !e.payment_method_id) return;
  var pm = getAllRows('Payment Methods').filter(function (p) { return String(p.id) === String(e.payment_method_id); })[0];
  if (!chargeShouldWait_(e, pm)) return;
  ensureEntriesChargeColumns_();
  updateRowFields_('Entries', e.id, { charge_pending: '1' });
}

// One-time catch-up on the owner's copy (owner's OK, 2026-12-06): the purchases of the last 30 days confirmed before the rule above
// join "Charges to fill in". Only the waiting mark is added; amount, currency and splits stay. One kept in its currency before cannot be
// told apart from one never asked about, so it may come back once ("Keep in …" again).
function healChargesWaitingRecent_() {
  var since = formatCalendarDate_(new Date(Date.now() - 30 * 86400000));
  var pms = rowsById_(getAllRows('Payment Methods'));
  var due = getAllRows('Entries').filter(function (e) {
    return e.status === 'confirmed' && String(e.date).slice(0, 10) >= since && chargeShouldWait_(e, pms[e.payment_method_id]);
  });
  if (!due.length) return 0;
  ensureEntriesChargeColumns_();
  due.forEach(function (e) { updateRowFields_('Entries', e.id, { charge_pending: '1' }); });
  return due.length;
}

// Whole days from a date (yyyy-MM-dd) to today.
function chargeDaysWaiting_(date, today) {
  return Math.round((new Date(today + 'T00:00:00Z') - new Date(String(date).slice(0, 10) + 'T00:00:00Z')) / 86400000);
}

// What Home's small card needs, from the entries the glance has already read.
function pendingChargesSummary_() {
  var today = formatCalendarDate_(new Date());
  var list = getAllRows('Entries').filter(isChargePending_);
  return { count: list.length, old: list.filter(function (e) { return chargeDaysWaiting_(e.date, today) >= CHARGE_REMINDER_DAYS_; }).length };
}

// The list behind the card, oldest first, with what the charge will probably be in (the account's own currencies).
function listPendingCharges() {
  var today = formatCalendarDate_(new Date());
  var pms = rowsById_(getAllRows('Payment Methods'));
  return getAllRows('Entries').filter(isChargePending_).sort(function (a, b) { return String(a.date) < String(b.date) ? -1 : 1; }).map(function (e) {
    var pm = pms[e.payment_method_id];
    return { id: e.id, date: e.date, description: e.description || '', category_id: e.category_id || '', amount: Number(e.amount), currency: e.currency,
      payment_method_id: e.payment_method_id || '', account: pm ? pm.nickname : '', old: chargeDaysWaiting_(e.date, today) >= CHARGE_REMINDER_DAYS_ };
  });
}

// The charge is known: amount and currency become it, and what was paid moves to the paid columns. A shared expense keeps the same
// proportions in the charged currency, and each friend's debt stays exactly what it was in what was paid (saveEntrySplits, Loans.gs).
// payload: { id, amount, currency }
function fillEntryCharge(payload) {
  var entry = getEntryById_(payload.id);
  if (!entry) throw new Error(tr_('err.entryNotFound'));
  var charge = Number(payload.amount), currency = String(payload.currency || '').trim().toUpperCase();
  if (!(charge > 0)) throw new Error(tr_('err.validAmount'));
  if (!/^[A-Z]{3}$/.test(currency)) throw new Error(tr_('err.currencyCode'));
  if (String(entry.charge_pending || '') !== '1') return entry;   // already done (a repeated save)
  var paid = Number(entry.amount);
  var splits = getAllRows('Entry Splits').filter(function (s) { return s.entry_id === entry.id; }).map(function (s) {
    return { friend_id: s.friend_id, amount: Math.round(Number(s.amount) * charge / paid * 1e6) / 1e6 };
  });
  ensureEntriesChargeColumns_();
  var updated = updateEntryFields(entry.id, { amount: charge, currency: currency, paid_amount: paid, paid_currency: entry.currency, charge_pending: '', charge_told: '' });
  if (splits.length) saveEntrySplits(entry.id, splits);
  return updated;
}

// "Keep in ARS": this purchase stays in what was paid and stops asking.
function keepEntryCharge(payload) {
  var entry = getEntryById_(payload.id);
  if (!entry) throw new Error(tr_('err.entryNotFound'));
  ensureEntriesChargeColumns_();
  return updateEntryFields(entry.id, { charge_pending: '', charge_told: '' });
}

// Units of `to` for one unit of `from` on that date, from the rate table; null when the table cannot tell.
function chargeExpectedRatio_(from, to, date) {
  var a = computeAmountPen(1, from, date), b = computeAmountPen(1, to, date);
  return a != null && b != null && b > 0 ? a / b : null;
}

// A bank e-mail waiting in Needs review that is the charge of a purchase left pending on the same card, 5 days apart at most:
// the review card asks "Is this the charge of …?" (owner, 2026-11-07). The best one only: one that fits the rate table, then the same day, then the closest rate.
function chargeMatchForReview_(pending, all) {
  if (pending.type !== 'expense' || !pending.payment_method_id || !(Number(pending.amount) > 0) || isPracticeReview_(pending)) return null;
  var day = function (d) { return Math.round(new Date(String(d).slice(0, 10) + 'T00:00:00Z') / 86400000); };
  var pd = day(pending.date), best = null;
  all.forEach(function (e) {
    if (!(isChargePending_(e) || applePayAwaitsCharge_(e)) || e.id === pending.id || e.payment_method_id !== pending.payment_method_id || e.currency === pending.currency) return;
    var dd = Math.abs(day(e.date) - pd);
    if (dd > STMT_CHARGE_WINDOW_DAYS) return;
    var expected = chargeExpectedRatio_(e.currency, pending.currency, e.date);
    var off = expected ? Math.abs(Number(pending.amount) / Number(e.amount) / expected - 1) : 1;
    var fits = off <= STMT_CHARGE_RATE_SLACK ? 1 : 0;   // fits the rate table first, then the same day, then the closest rate
    if (!best || fits > best.fits || (fits === best.fits && (dd < best.dd || (dd === best.dd && off < best.off)))) best = { e: e, dd: dd, off: off, fits: fits };
  });
  return best ? { entryId: best.e.id, description: best.e.description || '', amount: Number(best.e.amount), currency: best.e.currency, date: best.e.date } : null;
}

// "Yes, same purchase" on that card: the pending purchase gets this e-mail's amount as its charge, and the e-mail's own entry goes.
// payload: { pendingId, entryId }
function fillChargeFromReview(payload) {
  var pending = getEntryById_(payload.pendingId);
  if (!pending || pending.status !== 'pending') throw new Error(tr_('err.entryNotFound'));
  var entry = getEntryById_(payload.entryId);
  if (!entry || String(entry.charge_pending || '') !== '1') throw new Error(tr_('sa.notPendingCharge'));
  fillEntryCharge({ id: entry.id, amount: Math.abs(Number(pending.amount)), currency: pending.currency });
  // An Apple Pay payment that takes its bank e-mail's charge is joined with it, so the e-mail scan never reads it in again (ApplePay.gs).
  if (entry.source === 'shortcut' && String(entry[APPLE_PAY_COLUMN_] || '') === 'wait' && pending.source === 'email' && pending.external_id) {
    var joined = {};
    joined[APPLE_PAY_COLUMN_] = 'joined|' + pending.external_id;
    updateRowFields_('Entries', entry.id, joined);
  }
  discardEntryWithRepayments_(pending.id);
  return { done: true };
}

// One Telegram message per card, the day its purchases reach 45 days; never repeated.
function notifyOldPendingCharges_() {
  var today = formatCalendarDate_(new Date());
  var due = getAllRows('Entries').filter(function (e) {
    return isChargePending_(e) && !e.charge_told && chargeDaysWaiting_(e.date, today) >= CHARGE_REMINDER_DAYS_;
  });
  if (!due.length) return 0;
  var byAccount = {};
  due.forEach(function (e) { (byAccount[e.payment_method_id] = byAccount[e.payment_method_id] || []).push(e); });
  var pms = rowsById_(getAllRows('Payment Methods'));
  var sent = 0;
  Object.keys(byAccount).forEach(function (pmId) {
    var list = byAccount[pmId], pm = pms[pmId];
    var text = tr_(list.length === 1 ? 'charges.telegramOne' : 'charges.telegram', { n: list.length, days: CHARGE_REMINDER_DAYS_, account: pm ? pm.nickname : '' });
    if (!sendTelegramText_(text)) { HOURLY_STEP_RETRY_ = true; return; }   // no bot, or no answer: the next hourly run tries again (Triggers.gs)
    list.forEach(function (e) { updateRowFields_('Entries', e.id, { charge_told: '1' }); });
    sent++;
  });
  return sent;
}
