/**
 * Uber: the receipt and the bank's e-mails for one ride are ONE entry (owner, 2026-12-28).
 *
 * Uber's receipt says the price of the ride (soles); the card's bank says what the card was charged (dollars, for some cards). The entry keeps
 * the charge as its amount and the ride's price as "Listed price" (paid_amount / paid_currency, Charges.gs). In one currency there is one price.
 *
 * The bank writes when the ride is ASKED for, with an estimate (a hold), and again when it ENDS if the final price is different. Both are the
 * same money. The receipt proves it: its first line is the minute the ride was asked for (= the first notice), and the line under the card is the
 * minute it was paid (= the second notice). So:
 *   - both notices waiting: one entry stays, with the final charge; the hold goes;
 *   - the first one already confirmed: it is never changed by itself. The second waits and asks "Is this the final price of ...?";
 *   - no receipt, or nothing that proves it: both stay waiting. Two real rides are never joined on a guess (Needs review may ask).
 * The e-mails may come in any order; one check reads the banks' first and Uber's last (uniqueSenders_).
 *
 * Entries.uber_ride (JSON): r = 'bank' | 'receipt' | 'joined'; t = minute of the bank's (first) notice, n = the name it gave; s / p = minute
 * asked for / paid, amt / cur = the receipt's total; w = '1' while a different final charge may still come; of = the confirmed entry this one
 * may be the final price of; ids = other e-mails already inside this entry (never read in again).
 * Abroad (2026-12-29) the receipt shows that place's clock and the bank its own, so the e-mails' own times are kept too: m = when the bank's
 * notice was sent; rm = when the receipt was sent (it leaves the minute the ride is paid) and z = rm less the ride's length on the receipt, which is
 * the moment it was asked for, in any time zone. l = the ride's distance and time, as written.
 */
var UBER_RIDE_COLUMN_ = 'uber_ride';
var UBER_SENDER_ = 'noreply@uber.com';
var UBER_SINCE_PROPERTY_ = 'UBER_RECEIPTS_SINCE';
var UBER_START_MINUTES_ = 2, UBER_PAID_MINUTES_ = 3;
var UBER_MAIL_LAG_MINUTES_ = 10;     // a notice read before this existed kept only its e-mail's time, a little after the charge
var UBER_ASK_MINUTES_ = 12 * 60;     // Needs review asks about a receipt and a notice at most this far apart
var UBER_FINAL_SLACK_ = 0.30;
var UBER_MAIL_START_MINUTES_ = 5;    // abroad: how long after the ride was asked for the bank's e-mail may leave
var UBER_TIP_DAYS_ = 35;             // a receipt sent again (a tip, a corrected price) at most this long after the first
var UBER_RATE_SLACK_ = 0.10;         // same as Apple Pay's (ApplePay.gs)

// ---- Reading the receipt ----

// "PEN 16.10", "53,90 PEN", "S/ 10.00": { amount, currency }, or null when it is not one plain amount in a known currency.
function uberMoney_(text) {
  var info = applePayAmountInfo_(text);
  if (!(info.number > 0) || info.odd) return null;
  var cur = applePayCurrency_(text, [], homeCurrency_());
  return cur.sure ? { amount: info.number, currency: cur.currency } : null;
}

// The first clock time in a text as minutes of the day ("19:10", "5:15 PM", "7:10 p. m."), or null.
function uberClock_(text) {
  var m = String(text || '').match(/(?:^|[^\d:])([01]?\d|2[0-3])[:h]([0-5]\d)(?::[0-5]\d)?(?:[\s\u00a0\u202f]*([ap])\.?[\s\u00a0\u202f]?m\b)?/i);
  if (!m) return null;
  var h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  return h * 60 + Number(m[2]);
}

// "Voici le récapitulatif des frais": in some places (New York) Uber first sends the trip's summary, "This is not a payment receipt", and the
// receipt once the card is charged. A summary never says how it was paid; it says so in words, or it also lacks the ride's length.
function uberIsSummary_(body) {
  var text = String(body || '').replace(/[ \t\u00a0\u202f|*]+/g, ' ');
  if (/(?:^|\n) ?(?:paiements?|payments?|pagos?|formas? de pago) ?:? ?(?:\n|$)/i.test(text) || /[•·xX]{2,} ?\d{4}\b/.test(text)) return false;
  return /n['’]est pas un re[çc]u|not a (?:payment )?receipt|no es un recibo/i.test(text) || !/\d (?:km|kil[oó]m|mi\b|miles|millas)/i.test(text);
}

// The rule's extract (EmailParser.gs). French, Spanish and English receipts have the same layout: when, Total, how it was paid, the ride.
function uberReceiptFields_(body) {
  var text = String(body || '').replace(/\|/g, ' ').replace(/[ \t\u00a0\u202f]+/g, ' ').replace(/ *\n */g, '\n');
  var total = /(?:^|\n)\*?Total:?\*?\s+([^\n]+)/i.exec(text);
  // Only the amount itself: an older receipt has the date on the same line ("PEN 10.00 January 1, 2026").
  var said = total ? /^[^\d\n]{0,6}\d[\d.,' ]*(?:[A-Z]{3}\b|[€₡$£])?/.exec(total[1]) : null;
  var money = said ? uberMoney_(said[0]) : null;
  if (!money) return null;
  var card = /[•*·xX]{2,}\s*(\d{4})\b/.exec(text.slice(total.index));
  var afterCard = card ? text.slice(total.index + card.index + card[0].length) : '';
  // Paid at: the date line right under the card, never the ride's own times further down.
  var paid = /(?:^|\n)\s*\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4},? ([^\n]+)/.exec(afterCard.slice(0, 160));
  var length = /(\d[\d.,]*) (?:km|kil[oó]m|mi)[^\n]*/i.exec(text);
  var start = uberClock_(text.slice(0, total.index));
  // The ride's own date, as printed ("1 janv. 2026"): only compared with another receipt's, never read as a day.
  var day = /\d{1,2} (?:de )?[^\s\d]{3,12} (?:de )?20\d\d|[^\s\d]{3,12} \d{1,2},? 20\d\d/.exec(text.slice(0, total.index + total[0].length));
  return {
    type: 'expense', amount: money.amount, currency: money.currency,
    description: 'Uber', merchant: 'Uber', defaultCategory: 'Transport',
    last4: card ? card[1] : null,
    uber: { start: start, paid: paid ? uberClock_(paid[1]) : null, length: length ? length[0] : '', day: day ? day[0].toLowerCase() : '' }
  };
}

// ---- Minutes ----

// 'yyyy-MM-ddTHH:mm…' (the person's own clock) as a count of minutes, and back.
function uberMin_(local) {
  if (local instanceof Date) local = Utilities.formatDate(local, personTz_(), "yyyy-MM-dd'T'HH:mm:ss");
  var m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(String(local || ''));
  return m ? Date.parse(m[1] + 'T' + m[2] + ':' + m[3] + ':00Z') / 60000 : null;
}
function uberLocal_(min) { return min === null ? '' : new Date(min * 60000).toISOString().slice(0, 16); }
// The last time the clock showed `clock` before the e-mail was sent.
function uberBefore_(clock, mailMin) {
  if (clock === null || clock === undefined || mailMin === null) return null;
  var day = Math.floor(mailMin / 1440) * 1440, at = day + clock;
  return at > mailMin + 5 ? at - 1440 : at;
}
function uberNear_(a, b, minutes) { return a !== null && b !== null && Math.abs(a - b) <= minutes; }

// ---- What an e-mail is ----

// Uber rides only: Uber Eats is a restaurant.
function uberNamed_(text) { return /(^|[^a-z])uber/i.test(String(text || '')) && !/eats/i.test(String(text || '')); }
// "UBER PEN(DING)": the bank's name for the hold, never for a final charge.
function uberIsHoldName_(name) { return /uber\W*pen/i.test(String(name || '')); }

// { r, t | s, p, amt, cur, … } for Uber's receipt or a bank's e-mail for an Uber ride, else null.
function uberRideOf_(rule, fields, body, createdAt) {
  if (!rule || !fields || fields.type !== 'expense' || fields.exchangeLeg) return null;
  var mail = uberMin_(createdAt);
  if (rule.uberReceipt) {
    var u = fields.uber, timed = u.start !== null && u.paid !== null && mail !== null;
    return { r: 'receipt', s: uberLocal_(uberBefore_(u.start, mail)), p: uberLocal_(uberBefore_(u.paid, mail)), amt: fields.amount, cur: fields.currency,
      rm: uberLocal_(mail), z: timed ? uberLocal_(mail - (u.paid - u.start + 1440) % 1440) : '', l: u.length || '', d: u.day || '' };
  }
  if (!rule.bank || rule.cardIsDestination || !uberNamed_(fields.merchant || fields.description)) return null;
  // The bank says the charge's own time ("a las 19:10:05 horas", "Hora: 09:15 AM"); the e-mail can come later.
  var said = /(?:a las|hora:?)[\s*]*(\d{1,2}:\d{2}[^\n]{0,8})/i.exec(String(body || ''));
  var at = said ? uberBefore_(uberClock_(said[1]), mail) : null;
  return { r: 'bank', t: uberLocal_(at === null ? mail : at), m: uberLocal_(mail), n: String(fields.merchant || fields.description || '').slice(0, 60) };
}

// Receipts sent before this copy could read them are left alone: their rides are already in, from the bank's e-mail.
function uberReceiptsSince_() {
  var props = PropertiesService.getScriptProperties(), since = props.getProperty(UBER_SINCE_PROPERTY_);
  if (!since) { since = String(Date.now()); props.setProperty(UBER_SINCE_PROPERTY_, since); }
  return Number(since);
}

function uberNote_(e) {
  try { var n = JSON.parse(e[UBER_RIDE_COLUMN_] || ''); return n && n.r ? n : null; } catch (err) { return null; }
}
// Every e-mail inside this entry besides its own external_id (the scan counts them as read).
function uberRideIds_(e) { var n = e[UBER_RIDE_COLUMN_] ? uberNote_(e) : null; return (n && n.ids) || []; }

// The entries a ride can be: Uber's, from e-mails, waiting or confirmed. A purchase divided in parts (PurchaseParts.gs) is left alone.
function uberRows_(all) {
  var out = [];
  all.forEach(function (e) {
    if (e.type !== 'expense' || e.source !== 'email' || (e.status !== 'pending' && e.status !== 'confirmed')) return;
    var note = e[UBER_RIDE_COLUMN_] ? uberNote_(e) : null;
    if (!note) {
      if (!uberNamed_(e.merchant)) return;
      note = { r: 'bank', t: uberLocal_(uberMin_(e.created_at)), n: e.merchant, old: 1 };
    }
    if (purchaseIdOf_(e)) return;
    out.push({ e: e, n: note, t: uberMin_(note.t), s: uberMin_(note.s), p: uberMin_(note.p), amount: Math.abs(Number(e.amount)), pm: String(e.payment_method_id || '') });
  });
  return out;
}
function uberSameCard_(a, b) { return !a || !b || String(a) === String(b); }
function uberSameAmount_(a, b) { return Math.abs(Number(a) - Number(b)) < 0.005; }

// A charge and a ride's price that can be the same money: equal in one currency, within 10% of the rate table in two.
function uberFits_(charge, chargeCur, price, priceCur, date) {
  if (chargeCur === priceCur) return uberSameAmount_(charge, price);
  var ratio = chargeExpectedRatio_(priceCur, chargeCur, date);
  return !!ratio && Math.abs(charge / price / ratio - 1) <= UBER_RATE_SLACK_;
}

// The same for a final charge already proved by its minute, card and name (the hold is known): only a price far off says no, so a rate table that is
// out of date, or has no rate yet, does not leave the ride twice.
function uberNotFar_(charge, chargeCur, price, priceCur, date) {
  var ratio = chargeExpectedRatio_(priceCur, chargeCur, date);
  return !ratio || Math.abs(charge / price / ratio - 1) <= UBER_FINAL_SLACK_;
}

// The first notice of a ride asked for at `start`. Abroad the receipt shows that place's clock and the bank its own: whole hours apart is then
// the same minute, when the price fits too.
function uberIsStart_(noticeMin, start, old, abroad) {
  if (noticeMin === null || start === null) return false;
  var gap = noticeMin - start;
  if (old) return gap >= -1 && gap <= UBER_MAIL_LAG_MINUTES_;
  if (Math.abs(gap) <= UBER_START_MINUTES_) return true;
  return !!abroad && Math.abs(gap) <= 14 * 60 && Math.abs(gap - Math.round(gap / 60) * 60) <= UBER_START_MINUTES_;
}

// The same abroad, by when the e-mails left: no clock on them is compared, so no time zone matters. Only for a ride priced in foreign money.
function uberMailIsStart_(noticeSent, ride) {
  var z = uberMin_(ride.z), m = uberMin_(noticeSent);
  return ride.cur !== homeCurrency_() && z !== null && m !== null && m - z >= -1 && m - z <= UBER_MAIL_START_MINUTES_;
}
function uberMailIsPaid_(noticeSent, ride) {
  return ride.cur !== homeCurrency_() && uberNear_(uberMin_(noticeSent), uberMin_(ride.rm), UBER_PAID_MINUTES_);
}

// ---- Joining ----

// ctx: { ride, amount, currency, date, externalId, pmId, categoryId }. True = this e-mail is now inside an entry that was already there.
// False = it makes its own waiting entry, which carries ctx.ride (and what it was found to belong to).
function joinUberRide_(ctx) {
  ensureColumn_('Entries', UBER_RIDE_COLUMN_);
  ensureColumn_('Entries', EMAIL_PAIR_COLUMN_);
  var rows = uberRows_(getAllRows('Entries')).filter(function (x) { return uberSameCard_(x.pm, ctx.pmId); });
  return ctx.ride.r === 'receipt' ? uberReceiptJoins_(ctx, rows) : uberNoticeJoins_(ctx, rows);
}

function uberReceiptJoins_(ctx, rows) {
  if (uberSameRideAgain_(ctx, rows)) return true;
  if (ctx.ride.of) return false;
  var ride = ctx.ride, start = uberMin_(ride.s), paid = uberMin_(ride.p);
  var notices = rows.filter(function (x) { return x.n.r === 'bank' && !x.n.of; });
  var gap = function (x) { return uberMailIsStart_(x.n.m, ride) ? Math.abs(uberMin_(x.n.m) - uberMin_(ride.z)) : Math.abs(x.t - start); };
  var first = notices.filter(function (x) {
    var here = uberIsStart_(x.t, start, x.n.old, false) || uberMailIsStart_(x.n.m, ride);
    return here || (ride.cur !== homeCurrency_() && !x.n.old && uberIsStart_(x.t, start, false, true) && uberFits_(x.amount, x.e.currency, ride.amt, ride.cur, ctx.date));
  }).sort(function (a, b) { return gap(a) - gap(b); })[0] || null;
  var firstIsAll = first && first.e.currency === ride.cur && uberSameAmount_(first.amount, ride.amt);
  var last = firstIsAll ? null : notices.filter(function (x) {
    if (x === first || uberIsHoldName_(x.n.n) ||
      !(uberNear_(x.t, paid, x.n.old ? UBER_MAIL_LAG_MINUTES_ : UBER_PAID_MINUTES_) || uberMailIsPaid_(x.n.m, ride))) return false;
    if (first && !uberSameCard_(first.pm, x.pm)) return false;
    if (x.e.currency === ride.cur) return uberSameAmount_(x.amount, ride.amt);
    // In another currency the price only fits roughly: the hold must be there too, under another name.
    return !!first && first.e.currency === x.e.currency && uberOtherName_(first.n.n, x.n.n) && uberNotFar_(x.amount, x.e.currency, ride.amt, ride.cur, ctx.date);
  })[0] || null;

  if (!first && !last) return false;
  if (!first || !last) {
    var only = first || last;
    if (only.e.currency !== ride.cur || uberSameAmount_(only.amount, ride.amt)) { uberTake_(only, ctx, { w: only.e.currency !== ride.cur && only === first ? '1' : '' }); return true; }
    // One currency, another price: the notice was the hold, and the receipt has the final price.
    if (only.e.status === 'pending') { uberTake_(only, ctx, { amount: ride.amt, currency: ride.cur, w: '1' }); return true; }
    ride.of = only.e.id;
    return false;
  }
  if (first.e.status === 'pending' && last.e.status === 'pending') {
    if (!uberRemove_(last)) return false;
    uberTake_(first, ctx, { amount: last.amount, currency: last.e.currency, ids: uberIdsOf_(last) });
  } else if (first.e.status === 'pending') {
    if (!uberRemove_(first)) return false;
    uberTake_(last, ctx, { ids: uberIdsOf_(first), t: first.n.t });
  } else if (last.e.status === 'pending' && uberSameAmount_(first.amount, last.amount) && first.e.currency === last.e.currency) {
    if (!uberRemove_(last)) return false;
    uberTake_(first, ctx, { ids: uberIdsOf_(last) });
  } else {
    uberTake_(last, ctx, last.e.status === 'pending' ? { of: first.e.id } : {});   // the first is confirmed: Needs review asks
  }
  return true;
}

// Another receipt of a ride whose receipt is already in (a tip or a corrected price: the same ride with another total). The newest receipt's total
// counts, whichever was read first. A waiting entry takes it; a confirmed one is never changed by itself: this receipt waits and asks (ride.of).
function uberSameRideAgain_(ctx, rows) {
  var ride = ctx.ride;
  // A tip can come days later: its e-mail's day is then another one, but the date printed, the start's clock and the length are the ride's own.
  var later = function (x) {
    return !!ride.d && x.n.d === ride.d && !!ride.l && x.n.l === ride.l && !!x.n.s && x.n.s.slice(11) === ride.s.slice(11) && uberNear_(x.s, uberMin_(ride.s), UBER_TIP_DAYS_ * 1440);
  };
  var same = rows.filter(function (x) {
    return x.n.r !== 'bank' && !!ride.s && x.n.cur === ride.cur && ((x.n.s === ride.s && (x.n.l === undefined || x.n.l === ride.l)) || later(x));
  }).sort(function (a, b) { return (a.e.status === 'pending' ? 0 : 1) - (b.e.status === 'pending' ? 0 : 1); })[0];
  if (!same) return false;
  if (same.n.s !== ride.s) { ride.s = same.n.s; ride.p = same.n.p; ride.z = same.n.z || ''; }   // it stays on the day it was taken
  var newer = !same.n.rm || uberMin_(ride.rm) > uberMin_(same.n.rm), charged = same.e.currency === ride.cur;
  if (!newer || uberSameAmount_(same.n.amt, ride.amt) || (same.e.status !== 'pending' && !charged)) { uberAbsorb_(same, ctx, null, {}); return true; }
  if (same.e.status !== 'pending') {
    if (uberSameAmount_(same.amount, ride.amt)) { uberAbsorb_(same, ctx, null, {}); return true; }
    ride.of = same.e.id;
    return false;
  }
  uberAbsorb_(same, ctx, charged ? { amount: ride.amt, currency: ride.cur } : null, { amt: ride.amt, p: ride.p, rm: ride.rm, w: same.n.r === 'joined' ? '1' : '' });
  if (!charged) updateRowFields_('Entries', same.e.id, { paid_amount: ride.amt, paid_currency: ride.cur });   // the bank's own e-mail says what the card was charged
  return true;
}

function uberNoticeJoins_(ctx, rows) {
  var ride = ctx.ride, at = uberMin_(ride.t), hold = uberIsHoldName_(ride.n);
  // A receipt that came before any notice of its ride.
  var alone = rows.filter(function (x) {
    if (x.n.r !== 'receipt') return false;
    var fits = uberFits_(ctx.amount, ctx.currency, x.n.amt, x.n.cur, ctx.date);
    if (!x.n.of && uberIsStart_(at, x.s, false, x.n.cur !== homeCurrency_() && fits)) return true;
    if (!x.n.of && uberMailIsStart_(ride.m, x.n)) return true;
    // By the minute it was paid only when its first notice is known (x.n.of): else it may be the next ride, asked for that same minute.
    return !hold && !!x.n.of && ctx.currency === x.n.cur && fits && uberNear_(at, x.p, UBER_PAID_MINUTES_);
  })[0];
  if (alone) {
    var same = ctx.currency === alone.n.cur;
    var isStart = uberIsStart_(at, alone.s, false, alone.n.cur !== homeCurrency_()) || uberMailIsStart_(ride.m, alone.n);
    uberAbsorb_(alone, ctx, same ? null : { amount: ctx.amount, currency: ctx.currency, paid: alone.n.amt, paidCur: alone.n.cur },
      { r: 'joined', t: ride.t, n: ride.n, w: isStart && (!same || !uberSameAmount_(ctx.amount, alone.n.amt)) ? '1' : '' });
    return true;
  }
  // The final charge of a ride whose receipt already joined its hold.
  var held = hold ? null : rows.filter(function (x) {
    if (x.n.r !== 'joined' || x.n.w !== '1' || x.e.currency !== ctx.currency) return false;
    if (!uberNear_(at, x.p, UBER_PAID_MINUTES_) && !uberMailIsPaid_(ride.m, x.n)) return false;
    if (ctx.currency === x.n.cur) return uberSameAmount_(ctx.amount, x.n.amt);
    return uberOtherName_(x.n.n, ride.n) && uberNotFar_(ctx.amount, ctx.currency, x.n.amt, x.n.cur, ctx.date);
  })[0];
  if (!held) return false;
  if (held.e.status === 'pending' || uberSameAmount_(held.amount, ctx.amount)) {
    uberAbsorb_(held, ctx, uberSameAmount_(held.amount, ctx.amount) ? null : { amount: ctx.amount, currency: ctx.currency }, { w: '' });
    return true;
  }
  ride.of = held.e.id; ride.s = held.n.s; ride.p = held.n.p; ride.amt = held.n.amt; ride.cur = held.n.cur; ride.rm = held.n.rm; ride.l = held.n.l; ride.d = held.n.d;
  return false;
}

function uberOtherName_(a, b) { return normalizeMerchant_(a) !== normalizeMerchant_(b); }
// Two e-mails' entries that are surely two rides, whatever their price: asked for (or charged) at different minutes. The hold and the final
// charge of one ride are not: they are minutes apart too. False = nothing proves it.
function uberTwoRides_(a, b) {
  var x = a[UBER_RIDE_COLUMN_] ? uberNote_(a) : null, y = b[UBER_RIDE_COLUMN_] ? uberNote_(b) : null;
  if (!x || !y || x.of === b.id || y.of === a.id) return false;
  if (x.s && y.s) return !uberNear_(uberMin_(x.s), uberMin_(y.s), UBER_START_MINUTES_);
  if (!x.t || !y.t || uberIsHoldName_(x.n) !== uberIsHoldName_(y.n)) return false;
  return !uberNear_(uberMin_(x.t), uberMin_(y.t), UBER_START_MINUTES_);
}
function uberIdsOf_(x) { return [x.e.external_id].concat(uberRideIds_(x.e)).filter(Boolean).map(String); }

// The receipt goes into a notice's entry. A waiting one also takes the shop's name and category; a confirmed one only what it lacks.
function uberTake_(x, ctx, opts) {
  var ride = ctx.ride, note = x.n, pending = x.e.status === 'pending';
  var next = { r: 'joined', t: opts.t || note.t, n: note.n, s: ride.s, p: ride.p, amt: ride.amt, cur: ride.cur, w: opts.w || '',
    m: note.m, rm: ride.rm, z: ride.z, l: ride.l, d: ride.d, ids: uberRideIds_(x.e).concat([ctx.externalId], opts.ids || []) };
  if (opts.of) next.of = opts.of;
  var cur = opts.currency || x.e.currency;
  if (pending && (cur !== x.e.currency || (opts.amount && !uberSameAmount_(opts.amount, x.amount)))) botAmountChanged_(x.e.id);
  uberSetCharge_(x.e, { amount: opts.amount || x.amount, currency: cur, paid: cur === ride.cur ? null : ride.amt, paidCur: ride.cur });
  var change = {};
  change[UBER_RIDE_COLUMN_] = JSON.stringify(next);
  change[EMAIL_PAIR_COLUMN_] = 'uber|joined|' + ctx.externalId;
  if (pending) { change.description = 'Uber'; change.merchant = 'uber'; }
  if (ctx.categoryId && (pending || !x.e.category_id)) change.category_id = ctx.categoryId;
  if (!x.pm && ctx.pmId) change.payment_method_id = ctx.pmId;
  updateRowFields_('Entries', x.e.id, change);
}

// A bank's e-mail goes into an entry that already has the receipt.
function uberAbsorb_(x, ctx, charge, noteChange) {
  if (charge) {
    if (x.e.status === 'pending' && (charge.currency !== x.e.currency || !uberSameAmount_(charge.amount, x.amount))) botAmountChanged_(x.e.id);
    uberSetCharge_(x.e, charge);
  }
  var next = JSON.parse(JSON.stringify(x.n));
  Object.keys(noteChange).forEach(function (k) { next[k] = noteChange[k]; });
  next.ids = (next.ids || []).concat([ctx.externalId]);
  var change = {};
  change[UBER_RIDE_COLUMN_] = JSON.stringify(next);
  if (ctx.pmId && (!x.pm || x.e.status === 'pending')) change.payment_method_id = ctx.pmId;
  updateRowFields_('Entries', x.e.id, change);
}

// The entry's charge (and the ride's price beside it, when it is in another currency). A shared entry keeps its proportions.
function uberSetCharge_(e, c) {
  var before = Math.abs(Number(e.amount)), change = {};
  if (!uberSameAmount_(before, c.amount)) change.amount = c.amount;
  if (e.currency !== c.currency) change.currency = c.currency;
  if (c.paid && !String(e.paid_amount || '')) { change.paid_amount = c.paid; change.paid_currency = c.paidCur; }
  if (!Object.keys(change).length) return;
  ensureEntriesChargeColumns_();
  if (String(e.charge_pending || '') === '1') { change.charge_pending = ''; change.charge_told = ''; }
  var splits = getAllRows('Entry Splits').filter(function (s) { return s.entry_id === e.id; }).map(function (s) {
    return { friend_id: s.friend_id, amount: Math.round(Number(s.amount) * c.amount / before * 1e6) / 1e6 };
  });
  // Only the ride's price beside it: a friend's debt follows it now, not at the next edit; one already repaid (any part) is left as it is.
  if (change.amount === undefined && change.currency === undefined && (!splits.length || settledEntryLoans_(e.id).length)) { updateRowFields_('Entries', e.id, change); return; }
  var owedBefore = splits.length ? uberDebts_(e.id) : [];
  updateEntryFields(e.id, change);
  if (!splits.length) return;
  saveEntrySplits(e.id, splits);
  uberTellDebtCurrency_(e, owedBefore);
}

function uberDebts_(entryId) {
  return getAllRows('Loans').filter(function (l) { return l.origin === 'entry' && l.entry_id === entryId; })
    .map(function (l) { return { friend_id: String(l.friend_id), amount: Number(l.amount), currency: String(l.currency) }; });
}
// A shared ride whose debt is now in another currency (the receipt gives the ride's price, and a friend owes what the ride cost): nobody
// tapped anything, so an alert says it (testers, 2026-12-29).
function uberTellDebtCurrency_(e, before) {
  try {
    var after = uberDebts_(e.id), friends = rowsById_(getAllRows('Friends'));
    before.forEach(function (b) {
      var now = after.filter(function (a) { return a.friend_id === b.friend_id; })[0];
      if (!now || now.currency === b.currency) return;
      var name = (friends[b.friend_id] || {}).name || '';
      deliverNotice_('uber', 'uber|' + e.id + '|' + b.friend_id, tr_('notice.uberDebt', { friend: name, date: botDate_(e.date),
        now: formatAmountText_(now.amount, now.currency), before: formatAmountText_(b.amount, b.currency) }));
    });
  } catch (err) { console.error('uberTellDebtCurrency_: ' + err); }
}

// The other notice of the same ride leaves Needs review. False (and nothing changes) when something hangs from it.
function uberRemove_(x) {
  if (x.e.status !== 'pending') return false;
  var cards = [];
  try { cards = telegramCardIdsFor_(x.e.id); } catch (err) { /* no bot */ }
  try { discardEntryWithRepayments_(x.e.id); } catch (err) { console.error('uberRemove_: ' + err); return false; }
  if (cards.length) retireTelegramCards_(cards, tr_('bot.cardJoinedUber', { what: moneyFmtCur_(x.amount, x.e.currency) }));
  return true;
}
function moneyFmtCur_(amount, currency) { return currency + ' ' + moneyFmt_(amount); }

// ---- Needs review ----

// The question on a waiting Uber entry's card, or null: { kind, entryId, description, amount, currency, date }.
//   'final': this is the final price of a ride whose first notice is already confirmed.
//   'same': a receipt and a bank's e-mail whose times prove nothing, but whose price fits.
function uberRideMatch_(entry, rows) {
  if (!entry || entry.status !== 'pending' || !entry[UBER_RIDE_COLUMN_]) return null;
  var me = rows.filter(function (x) { return x.e.id === entry.id; })[0];
  if (!me) return null;
  var say = function (kind, x) { return { kind: kind, entryId: x.e.id, description: x.e.description || '', amount: Number(x.e.amount), currency: x.e.currency, date: x.e.date }; };
  if (me.n.of) {
    var held = rows.filter(function (x) { return x.e.id === me.n.of; })[0];
    return held && !uberSaidNo_(me, held) ? say('final', held) : null;
  }
  if (me.n.r === 'joined') return null;
  var want = me.n.r === 'receipt' ? 'bank' : 'receipt', best = null, bestGap = null;
  rows.forEach(function (x) {
    if (x.n.r !== want || x.n.of || !uberSameCard_(x.pm, me.pm) || uberSaidNo_(me, x)) return;
    if (want === 'receipt' && x.e.status === 'pending') return;   // asked once, on the receipt's own card
    var r = want === 'receipt' ? x : me, b = want === 'receipt' ? me : x;
    var gap = Math.abs(b.t - (r.s === null ? uberMin_(r.e.created_at) : r.s));
    if (gap > UBER_ASK_MINUTES_ || !uberFits_(b.amount, b.e.currency, r.n.amt, r.n.cur, r.e.date)) return;
    if (bestGap === null || gap < bestGap) { best = x; bestGap = gap; }
  });
  return best ? say('same', best) : null;
}

// "Another ride" was answered about these two (the note's `no`): not asked again, here or in the app.
function uberSaidNo_(a, b) { return (a.n.no || []).indexOf(String(b.e.id)) !== -1 || (b.n.no || []).indexOf(String(a.e.id)) !== -1; }

// ---- The question on the bots (owner, 2026-12-29): two buttons where Confirm would be ----
function uberAsks_(entry) {
  return entry && entry.status === 'pending' && entry[UBER_RIDE_COLUMN_] ? uberRideMatch_(entry, uberRows_(getAllRows('Entries'))) : null;
}
function uberAskText_(ride) {
  return tr_(ride.kind === 'final' ? 'bot.uberFinal' : 'bot.uberSame', { cur: ride.currency, amount: moneyFmt_(ride.amount) });
}
// The start of the other ride's id travels too: an old message never joins a ride it did not show (64 characters at most on Telegram).
function uberAskButtons_(entryId, ride) {
  var tail = entryId + ':' + String(ride.entryId).slice(0, 8);
  return { inline_keyboard: [[
    { text: tr_('bot.uberSameButton'), callback_data: 'ubersame:' + tail },
    { text: tr_('bot.uberOtherButton'), callback_data: 'uberother:' + tail }
  ]] };
}
function uberAnswerTap_(cb, action, entryId, otherStart) {
  var chat = cb.message.chat.id, msgId = cb.message.message_id, onCard = !!cardOf_(msgId);
  var say = function (text) { return telegramApi_('sendMessage', { chat_id: chat, text: text, reply_to_message_id: msgId, allow_sending_without_reply: true }); };
  var entry = getEntryById_(entryId), ride = uberAsks_(entry), again = null;
  if (!entry || entry.status !== 'pending') say(tr_(entry ? 'bot.alreadyConfirmed' : 'bot.uberAnswered'));
  else if (!ride || String(ride.entryId).slice(0, 8) !== String(otherStart || '')) { say(tr_('whatsapp.optionGone')); again = entryId; }
  else if (action === 'uberother') {
    withScriptLockOnce_(function () {
      var note = uberNote_(getEntryById_(entryId)), change = {};
      note.no = (note.no || []).concat([String(ride.entryId)]);
      change[UBER_RIDE_COLUMN_] = JSON.stringify(note);
      updateRowFields_('Entries', entryId, change);
    });
    say(tr_('bot.uberKept'));
    again = entryId;
  } else {
    var cards = telegramCardIdsFor_(entryId), what = moneyFmtCur_(Math.abs(Number(entry.amount)), entry.currency);
    var recording = botActionBegin_('ride', [entryId, ride.entryId], [msgId]);   // "deshacer" brings both back (BotUndo.gs)
    try {
      withScriptLockOnce_(function () { joinUberRides({ pendingId: entryId, entryId: ride.entryId }); });
      var kept = getEntryById_(ride.entryId);
      say(tr_(kept.status === 'pending' ? 'bot.uberJoinedWaiting' : 'bot.uberJoined', { amount: formatAmountText_(kept.amount, kept.currency) }));
      tgFollow_(kept.id);
      if (kept.status === 'pending') again = kept.id;
      retireTelegramCards_(cards, tr_('bot.cardJoinedUber', { what: what }));
    } catch (err) {
      say(tr_('bot.notDiscarded', { error: err.message }));
    }
    if (recording) botActionEnd_('ride');
  }
  if (!onCard) removeCardButtons_(chat, msgId);   // the question under an old card; a card itself is brought up to date (tgFollowNow_)
  if (again && botIsWa_()) sendTelegramEntryNotification_(getEntryById_(again));   // WhatsApp: its buttons again, on a new message
  telegramApi_('answerCallbackQuery', { callback_query_id: cb.id });
}

// "Yes, same ride" on that card. payload: { pendingId, entryId }. The other entry takes this one's charge and price, and this one goes.
function joinUberRides(payload) {
  var all = getAllRows('Entries'), rows = uberRows_(all);
  var me = rows.filter(function (x) { return x.e.id === String(payload.pendingId); })[0];
  if (!me || me.e.status !== 'pending') throw new Error(tr_('err.entryNotFound'));
  var match = uberRideMatch_(me.e, rows);
  var other = match && match.entryId === String(payload.entryId) ? rows.filter(function (x) { return x.e.id === match.entryId; })[0] : null;
  if (!other) throw new Error(tr_('uber.changed'));
  var receipt = me.n.amt ? me : other.n.amt ? other : null;
  var bank = match.kind === 'final' ? me : (me.n.r === 'bank' ? me : other);
  var charge = { amount: bank.amount, currency: bank.e.currency };
  if (receipt && receipt.n.cur !== charge.currency) { charge.paid = receipt.n.amt; charge.paidCur = receipt.n.cur; }
  if (match.kind === 'final' && other.e.currency !== charge.currency) throw new Error(tr_('uber.changed'));
  ensureColumn_('Entries', EMAIL_PAIR_COLUMN_);
  discardEntryWithRepayments_(me.e.id);   // first: refused (something hangs from it) = nothing changed
  uberSetCharge_(other.e, charge);
  var next = { r: 'joined', t: other.n.t || me.n.t || '', n: other.n.n || me.n.n || '', s: (receipt && receipt.n.s) || '', p: (receipt && receipt.n.p) || '',
    amt: receipt ? receipt.n.amt : '', cur: receipt ? receipt.n.cur : '', w: '', rm: receipt ? receipt.n.rm : '', l: receipt ? receipt.n.l : '', d: receipt ? receipt.n.d : '',
    ids: uberRideIds_(other.e).concat(uberIdsOf_(me)) };
  var change = {};
  change[UBER_RIDE_COLUMN_] = JSON.stringify(next);
  change[EMAIL_PAIR_COLUMN_] = 'uber|joined|' + String(me.e.external_id || '');
  if (!other.pm && me.pm) change.payment_method_id = me.pm;
  if (!other.e.category_id && me.e.category_id) change.category_id = me.e.category_id;
  if (other.e.status === 'pending') { change.description = 'Uber'; change.merchant = 'uber'; }
  updateRowFields_('Entries', other.e.id, change);
  return { done: true };
}
