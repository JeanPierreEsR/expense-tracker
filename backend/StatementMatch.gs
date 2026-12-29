/**
 * Matches bank-statement lines against the entries already in the app, and
 * pairs the lines that are really one transfer between two of the owner's
 * own accounts. Pure logic — no Sheet/Apps Script calls — so it can be run
 * and tested anywhere; Statements.gs feeds it real data.
 *
 * A statement line's `amount` is its effect on the account (money in +,
 * out or card charge −), always in `currency`.
 */

// SIP's CTS statement (2026-11-20): SIP's "Abono semestral CTS" e-mail arrives about a week after the deposit, and people record the
// deposit on the e-mail's day (the owner: 6 Nov on the statement, 13 Nov in the app), so its lines look 8 days either way.
var STMT_WINDOW_DAYS = { savings: 2, visa: 5, diners: 5, sipcts: 8 };
var STMT_PAIR_WINDOW_DAYS = 3;
var STMT_CHARGE_WINDOW_DAYS = 5;      // a statement line fills a pending charge 5 days before or after the purchase (owner, 2026-11-07)
var STMT_CHARGE_RATE_SLACK = 0.10;    // a pair whose rate is within 10% of the rate table is clear enough to be filled in by default
// The bank's small transaction tax (ITF) is real money leaving the account
// and must be recorded for a balance to match to the cent. Anything labeled
// "ITF" but larger than this is a mislabeled transfer, not the tax.
var STMT_FEE_MAX = 5;
// Words a bank uses for money moving between accounts (own or otherwise).
// The English ones are a card being paid (testers, 2026-12-29); a bare "PAYMENT" is not enough: it is also in purchases' names.
var STMT_TRANSFER_HINT = /TRANSF|PAGO|DINERS|I-BANC|INTERBANK|BPI|AHORRA|TARJ|CUENTAS|\bTC\b|\bSIP\b|\bPAYMENT\b[\s,.*-]*(RECEIVED|THANK)|THANK YOU FOR YOUR PAYMENT|CREDIT CARD PAYMENT|\bC(AR|R)D\s+AUTO-?PAY|AUTO-?PAY\s+PAYMENT/i;

// Money arriving on a credit card that the bank prints with its payments (Interbank's "Pagos realizados" lists refunds there too)
// is the card being paid only when its wording says so; "DIDI DRIVE" there is money back from a purchase (owner, 2026-12-11).
var STMT_CARD_PAYMENT_HINT = /ABONO|CARGO|D[EÉ]BITO|DEP[OÓ]SITO|EFECTIVO|CANCELACI/i;
function stmtCardCreditIsRefund_(pm, source, l, r) {
  return !!(pm && pm.type === 'credit' && source !== 'app' && l.amount > 0 && l.section === 'payments' && r.guess === 'payment'
    && !r.pairedWith && !l.transferMark && !stmtLooksLikeTransfer_(l.description) && !STMT_CARD_PAYMENT_HINT.test(String(l.description || '')));
}

var STMT_DISCOUNT_WINDOW_DAYS = 3;   // owner, 2026-11-10
var STMT_DISCOUNT_MAX = 0.15;        // the card charged at most 15% less than recorded: pre-filled (owner, 2026-11-10)
var STMT_DISCOUNT_SUGGEST_MAX = 0.30;   // over 15% and up to 30% less: only suggested, never ticked, after every other method (owner, 2026-11-11)
var STMT_HIGHER_SUGGEST_MAX = 0.10;    // up to 10% MORE than recorded (a tip, a final fare, a fee): only suggested, never ticked (owner, 2026-11-11)
// Words that say nothing about WHICH shop: never enough on their own to pair a discounted charge with a purchase.
var STMT_COMMON_WORDS_ = { pago: 1, pagos: 1, compra: 1, compras: 1, consumo: 1, lima: 1, peru: 1, per: 1, sac: 1, saa: 1, eirl: 1,
  srl: 1, cia: 1, compania: 1, company: 1, tienda: 1, tiendas: 1, store: 1, shop: 1, online: 1, app: 1, web: 1, www: 1, com: 1,
  ibk: 1, bcp: 1, sip: 1, plin: 1, yape: 1, transf: 1, transferencia: 1, the: 1, and: 1, del: 1, los: 1, las: 1, por: 1, con: 1,
  san: 1, santa: 1, miraflores: 1, isidro: 1, surco: 1, borja: 1, mall: 1, plaza: 1, centro: 1, food: 1, drive: 1 };
// One company under several names (owner, 2026-11-11: an "iCloud" purchase in the app is "Apple" on the card): each name also counts
// as the company's, so the two still share a word. Only for pairing a charge with a purchase; never shown.
var STMT_SAME_COMPANY_ = { icloud: 'apple', itunes: 'apple', appstore: 'apple', youtube: 'google', gmail: 'google' };
function stmtDistinctWords_(text) {
  var words = stmtWords_(String(text || '').replace(/app\s+store/gi, 'appstore'))
    .filter(function (w) { return !STMT_COMMON_WORDS_[w] && !/^\d+$/.test(w); });
  words.slice().forEach(function (w) { var c = STMT_SAME_COMPANY_[w]; if (c && words.indexOf(c) === -1) words.push(c); });
  return words;
}

function stmtDayNumber_(iso) {
  var p = String(iso).split('-');
  return Math.round(Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000);
}

function stmtWords_(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (w) { return w.length >= 3; });
}

/**
 * Entries bucketed by day, so a statement line only looks at the entries within a few days of it instead of at every entry
 * (a file with thousands of lines against a Sheet with thousands of entries was tens of millions of comparisons: 43 s of
 * computing on a 6,900-line Spendee export). `near(day, window)` gives the positions in `entries` of every entry whose day is
 * within `window` days of `day`, in the entries' own order — so ties resolve exactly as when every entry was visited — and an
 * entry whose date cannot be read is always included (it used to pass the date test too).
 */
function stmtEntryDayIndex_(entries) {
  var days = [], byDay = {}, unreadable = [];
  entries.forEach(function (e, i) {
    var d = stmtDayNumber_(e.date);
    days.push(d);
    if (d !== d) { unreadable.push(i); return; }   // NaN
    (byDay[d] || (byDay[d] = [])).push(i);
  });
  return {
    days: days,
    near: function (day, window) {
      if (day !== day) return entries.map(function (e, i) { return i; });
      var out = unreadable.slice();
      for (var d = Math.floor(day - window); d <= Math.ceil(day + window); d++) {
        var list = byDay[d];
        if (list) for (var k = 0; k < list.length; k++) out.push(list[k]);
      }
      return out.sort(function (a, b) { return a - b; });
    }
  };
}

function stmtSimilarity_(a, b) {
  var wa = stmtWords_(a), wb = stmtWords_(b);
  var n = 0;
  wa.forEach(function (w) { if (wb.some(function (x) { return x === w || x.indexOf(w) === 0 || w.indexOf(x) === 0; })) n++; });
  return n;
}

/**
 * The effect an entry would have on the account `pmId`, as the amounts it
 * could plausibly appear as on a statement. An entry with no account yet
 * (the Spendee import) is a candidate for any account. Returns null when
 * the entry belongs to a different account, or an array of signed amounts.
 */
function stmtEntryEffects_(entry, pmId, amountOverride) {
  var amt = amountOverride !== undefined ? amountOverride : Number(entry.amount);
  var from = entry.payment_method_id || '', to = entry.to_payment_method_id || '';
  var out = -amt, inn = amt;
  if (from === pmId || to === pmId) {
    if (entry.type === 'transfer') {
      if (to === pmId) return [inn];
      return to ? [out] : [out, inn]; // loan-linked transfer: direction not on the row
    }
    return [entry.type === 'income' ? inn : out];
  }
  if (!from && !to) {
    if (entry.type === 'income') return [inn];
    if (entry.type === 'transfer') return [out, inn];
    return [out];
  }
  return null;
}

// An entry can explain one statement line — except a transfer, which shows
// up on TWO statements (out of one account, into the other), once each.
function stmtUsedKey_(entry, pmId) {
  return entry.type === 'transfer' ? entry.id + '|' + pmId : entry.id;
}

// The owner records a shared expense at his OWN share and often writes the
// bill's full amount in the description ("Dinner (200 total - 40 Ana - 60 Beto)",
// "Market (90.50 total - 12.00 shared)") — which is what the bank statement
// shows. That full amount is a valid amount for matching that entry.
function stmtDescribedTotal_(entry) {
  // "200 total", "1,250.00 total" (thousands comma) or "90,50 total" (decimal comma)
  var m = String(entry.description || '').match(/(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)\s*total/i);
  if (!m) return null;
  var raw = m[1];
  return parseFloat(/,\d{3}(?!\d)/.test(raw) && raw.indexOf('.') !== -1 || /^\d{1,3}(,\d{3})+$/.test(raw) ? raw.replace(/,/g, '') : raw.replace(',', '.'));
}

// Words a bank uses for money moving between accounts (own or otherwise).
function stmtLooksLikeTransfer_(description) {
  var d = String(description || '');
  if (/INTER[EÉ]S/i.test(d)) return false; // "Pago de intereses" is interest earned, not a payment between accounts
  return STMT_TRANSFER_HINT.test(d);
}

function stmtClassifyLine_(line) {
  // A line from an app's export (Spendee…) is something the person recorded themselves: its wording says nothing about fees or card payments.
  if (line.transferMark) return 'payment';   // explicitly a transfer: it pairs with its other leg, or waits for it
  if (line.appLine) return line.amount > 0 ? 'income' : 'expense';
  var d = String(line.description || '').toUpperCase();
  if (/^(IMPUESTO\s+)?ITF\b/.test(d) && Math.abs(line.amount) < STMT_FEE_MAX) return 'fee';
  if (line.section === 'fees') return 'fee';
  if (line.section === 'payments') return 'payment'; // a card bill payment
  return line.amount > 0 ? 'income' : 'expense';
}

// Is entry `e` this statement line saved the wrong way round (owner, 2026-11-26)? 'type' (an expense that is an income, or the other
// way), 'swap' (a transfer between the person's own accounts whose From and To are the wrong way round) or ''. Same currency, the amount
// to the cent, the entry's effect on this account the opposite of the line's. Only confirmed entries a person saved (never one a
// statement made, a charge still to fill in, one a friend paid, a loan's or a repayment's money, a currency exchange). On a card, money
// back next to an expense is a refund, never this.
function stmtFlipKind_(e, st, l, loanTransferIds) {
  if (e.status !== 'confirmed' || e.currency !== l.currency || Math.abs(Number(e.amount) - Math.abs(l.amount)) >= 0.005) return '';
  if (stmtFromStatement_(e) || String(e.charge_pending || '') === '1' || e.paid_currency) return '';
  var pmId = st.pmId, from = e.payment_method_id || '', to = e.to_payment_method_id || '', lineIn = l.amount > 0;
  if (e.type === 'expense' || e.type === 'income') {
    if (to || (from && from !== pmId)) return '';
    if (e.type === 'expense' && e.paid_by && e.paid_by !== 'me') return '';
    if (e.type === 'expense' && st.card && lineIn) return '';
    return (e.type === 'income') !== lineIn ? 'type' : '';
  }
  if (e.type !== 'transfer' || (loanTransferIds || {})[e.id] || e.exchange_pair || String(e.exchange || '') === '1') return '';
  if (to === pmId) return lineIn ? '' : 'swap';             // the app has money coming IN here, the bank shows it leaving
  if (from === pmId && to) return lineIn ? 'swap' : '';     // the app has it leaving, the bank shows it arriving
  return '';                                                // From = this account, To open: either direction already matches
}

// Why changing this entry's type is left to the person, by hand (owner's plan, 2026-11-26): '' when nothing stops it. 'shared': split with
// a friend; 'repayment': part of a repayment; 'linked': tied to a trip, a Programmed item, a company or project, a refund, an income not
// received yet. A transfer has none of these.
var STMT_FLIP_LINK_FIELDS_ = ['trip_id', 'recurring_expense_id', 'company_id', 'project_id', 'refund_of', 'income_waiting', 'expected_payment_id'];
function stmtFlipLock_(e, lockedIds) {
  if (e.type === 'transfer') return '';
  if (lockedIds[e.id]) return lockedIds[e.id];
  return STMT_FLIP_LINK_FIELDS_.some(function (f) { return e[f] !== undefined && e[f] !== null && String(e[f]) !== ''; }) ? 'linked' : '';
}

// Created by a statement upload (its external_id is 'stmt-' + the line's key).
function stmtFromStatement_(e) { return String(e.external_id || '').indexOf('stmt-') === 0; }

/**
 * statements: [{ key, pmId, kind, lines: [{ date, description, amount, currency, section }] }]
 * entries:    Entries rows (any status)
 * Returns { perLine: { key: [ { status: 'matched'|'unregistered', entryId, dayDiff,
 *           entryHadNoAccount, guess } ] }, pairs: [ { a:{key,idx}, b:{key,idx} } ] }
 */
function matchStatements_(statements, entries, opts) {
  opts = opts || {};
  entries = stmtCollapsePurchases_(entries);   // a split purchase is one payment to the bank (PurchaseParts.gs)
  var loanTransferIds = opts.loanTransferIds || {};
  var repaymentTotals = opts.repaymentTotals || {};   // transfer entry id -> { gapEntryId, total }: a repayment that came in two entries
  var payTotals = opts.payTotals || {};   // lead entry id -> { ids, net, pm }: a payment to a lender made of several entries (LoanPayments.gs)
  var used = {};
  var perLine = {};
  var index = stmtEntryDayIndex_(entries);
  function near(day, window) { return index.near(day, window); }

  statements.forEach(function (st) {
    var windowDays = STMT_WINDOW_DAYS[st.kind] || 3;
    var res = st.lines.map(function (l) {
      return { status: 'unregistered', guess: stmtClassifyLine_(l) };
    });
    perLine[st.key] = res;

    // Every plausible (line, entry) pair, best first: nearest date, then
    // the most words in common, then an entry already on this account.
    var pairs = [];
    st.lines.forEach(function (l, li) {
      if (l.stored) return; // a line remembered from an earlier upload only takes part in pairing
      var ld = stmtDayNumber_(l.date);
      near(ld, windowDays).forEach(function (ei) {
        var e = entries[ei];
        if (e.currency !== l.currency) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > windowDays) return;
        var effects = stmtEntryEffects_(e, st.pmId);
        var ok = effects && effects.some(function (x) { return Math.abs(x - l.amount) < 0.005; });
        var viaTotal = false;
        if (!ok) {
          var t = stmtDescribedTotal_(e);
          var alt = t ? stmtEntryEffects_(e, st.pmId, t) : null;
          if (alt && alt.some(function (x) { return Math.abs(x - l.amount) < 0.005; })) { ok = true; viaTotal = true; }
        }
        // One bank line for a repayment that is two entries (what the loans took + its extra income/expense): the line is their sum.
        var viaRepayment = false, gapId = '';
        var rep = repaymentTotals[e.id];
        if (!ok && rep && !used[rep.gapEntryId] && !used[rep.gapEntryId + '|' + st.pmId]) {
          var sumEffects = stmtEntryEffects_(e, st.pmId, rep.total);
          if (sumEffects && sumEffects.some(function (x) { return Math.abs(x - l.amount) < 0.005; })) { ok = true; viaRepayment = true; gapId = rep.gapEntryId; }
        }
        // ... and for a payment to a lender: several months' interest, the capital, less what was withheld.
        var pay = payTotals[e.id], payIds = null;
        if (!ok && pay && pay.pm === st.pmId && Math.abs(l.amount + pay.net) < 0.005) { ok = true; payIds = pay.ids; }
        if (!ok) return;
        pairs.push({ payIds: payIds, payTotal: payIds ? pay.net : 0, viaTotal: viaTotal, viaRepayment: viaRepayment, gapId: gapId,
          li: li, e: e, dd: dd,
          sim: stmtSimilarity_(l.description, e.description + ' ' + (e.merchant || '')),
          own: (e.payment_method_id === st.pmId || e.to_payment_method_id === st.pmId) ? 1 : 0
        });
      });
    });
    pairs.sort(function (a, b) { return (a.dd - b.dd) || (b.sim - a.sim) || (b.own - a.own); });
    pairs.forEach(function (p) {
      if (res[p.li].status === 'matched' || used[stmtUsedKey_(p.e, st.pmId)]) return;
      if (p.gapId && (used[p.gapId] || used[p.gapId + '|' + st.pmId])) return;
      if (p.payIds && p.payIds.some(function (id) { return used[id] || used[id + '|' + st.pmId]; })) return;
      (p.payIds || []).forEach(function (id) { used[id] = true; used[id + '|' + st.pmId] = true; });
      used[stmtUsedKey_(p.e, st.pmId)] = true;
      // the extra entry is explained by the same bank line (a loan's money entry, a transfer, is used per account: both keys)
      if (p.gapId) { used[p.gapId] = true; used[p.gapId + '|' + st.pmId] = true; }
      res[p.li] = {
        status: 'matched', entryId: p.e.id, dayDiff: p.dd,
        entryHadNoAccount: !p.e.payment_method_id && !p.e.to_payment_method_id,
        viaTotal: !!p.viaTotal,
        viaRepayment: !!p.viaRepayment,
        payTotal: p.payTotal || 0,
        gapEntryId: p.gapId || '',   // the repayment's extra entry, explained by this same line
        guess: res[p.li].guess
      };
    });

    // One bank line for a refund saved in pieces (Refunds.gs: the person's part + each friend's part, same purchase, day and account):
    // the line is their sum, so none of it is added again.
    var groups = {};
    entries.forEach(function (e) {
      var of = String(e.refund_of || '');
      if (!of || used[stmtUsedKey_(e, st.pmId)] || e.payment_method_id !== st.pmId) return;
      var k = of + '|' + String(e.date).substring(0, 10);
      var g = groups[k] = groups[k] || { ids: [], total: 0, day: stmtDayNumber_(e.date), first: e };
      g.ids.push(e);
      g.total += e.type === 'transfer' ? Number(e.amount) : (e.type === 'expense' ? -Number(e.amount) : Number(e.amount));
    });
    Object.keys(groups).forEach(function (k) {
      var g = groups[k];
      if (g.ids.length < 2) return;
      for (var li = 0; li < st.lines.length; li++) {
        var l = st.lines[li];
        if (l.stored || res[li].status === 'matched' || !(l.amount > 0) || l.currency !== g.first.currency) continue;
        if (Math.abs(g.total - l.amount) >= 0.005 || Math.abs(stmtDayNumber_(l.date) - g.day) > windowDays) continue;
        g.ids.forEach(function (e) { used[stmtUsedKey_(e, st.pmId)] = true; });
        res[li] = { status: 'matched', entryId: g.first.id, dayDiff: Math.abs(stmtDayNumber_(l.date) - g.day), entryHadNoAccount: false, guess: res[li].guess };
        break;
      }
    });
  });

  // A purchase the person recorded only in what was paid (ARS on a USD card; Charges.gs) and this statement's line in another
  // currency on the same card, up to 5 days apart either way: the line is that purchase's charge (owner, 2026-11-07). A pair is CLEAR
  // when exactly one nearby purchase fits the rate table (within 10%) and that purchase fits no other line; when the table cannot
  // tell, when the line has only that purchase and the purchase only that line. Clear pairs are filled in by default; else the person picks.
  statements.forEach(function (st) {
    if (String(st.pmId).indexOf('unknown:') === 0) return;
    var cands = {}, perEntry = {}, perEntryOk = {}, sameDayOk = {};
    st.lines.forEach(function (l, li) {
      var r = perLine[st.key][li];
      if (r.status !== 'unregistered' || l.handled || l.stored || l.appLine || !(l.amount < 0)) return;
      var ld = stmtDayNumber_(l.date), list = [];
      near(ld, STMT_CHARGE_WINDOW_DAYS).forEach(function (ei) {
        var e = entries[ei];
        if (e.status !== 'confirmed' || e.type !== 'expense' || String(e.charge_pending || '') !== '1' || e.payment_method_id !== st.pmId) return;
        if (e.currency === l.currency || used[e.id] || !(Number(e.amount) > 0)) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > STMT_CHARGE_WINDOW_DAYS) return;
        var expected = opts.chargeRatio ? opts.chargeRatio(e.currency, l.currency, e.date) : null;   // the line's currency per 1 of the entry's
        var ratio = Math.abs(l.amount) / Number(e.amount);
        var rateOk = expected ? Math.abs(ratio / expected - 1) <= STMT_CHARGE_RATE_SLACK : null;
        list.push({ entryId: e.id, dd: dd, rateOk: rateOk });
        perEntry[e.id] = (perEntry[e.id] || 0) + 1;
        if (rateOk === true) perEntryOk[e.id] = (perEntryOk[e.id] || 0) + 1;
        if (rateOk === true && dd === 0) sameDayOk[e.id] = (sameDayOk[e.id] || 0) + 1;
      });
      if (list.length) cands[li] = list.sort(function (a, b) { return ((b.rateOk === true) - (a.rateOk === true)) || ((a.rateOk === false) - (b.rateOk === false)) || (a.dd - b.dd); });
    });
    Object.keys(cands).forEach(function (li) {
      var list = cands[li], best = list[0];
      // Several purchases near each other (a trip): the rate tells them apart when only one fits it, both ways; when several fit,
      // one recorded the same day as the line wins (owner, 2026-11-07: most purchases are recorded and charged the same day).
      var fitting = list.filter(function (c) { return c.rateOk === true; });
      if (fitting.length > 1) {
        var sameDay = fitting.filter(function (c) { return c.dd === 0; });
        if (sameDay.length === 1 && sameDayOk[sameDay[0].entryId] === 1) { fitting = sameDay; perEntryOk[sameDay[0].entryId] = 1; }
      }
      var clear = fitting.length === 1 ? perEntryOk[fitting[0].entryId] === 1
        : (list.length === 1 && perEntry[best.entryId] === 1 && best.rateOk === null);
      if (clear) used[best.entryId] = true;
      perLine[st.key][li] = { status: 'fills', fillsCharge: { entryId: clear ? best.entryId : '', clear: clear, options: list }, guess: 'expense' };
    });
  });

  // A card charged LESS than the purchase recorded in the app (owner, 2026-11-10): the bank's e-mail shows the price, the card applies a
  // discount (SIP at Plaza Vea / Agora Shop). Card statements only; an expense on this card (or with no account yet), same currency, up
  // to STMT_DISCOUNT_WINDOW_DAYS apart, the bank's amount lower by at most STMT_DISCOUNT_MAX, and a DISTINCTIVE word in common (shop
  // names, not "PAGO", "LIMA", "SHOP"…). Runs after the exact matches, so a purchase that really matches a line exactly is never taken.
  // CLEAR (ticked by default) only when the line has exactly one such purchase and that purchase fits no other line; else the person picks.
  statements.forEach(function (st) {
    if (!st.card || String(st.pmId).indexOf('unknown:') === 0) return;
    var cands = {}, perEntry = {};
    st.lines.forEach(function (l, li) {
      var r = perLine[st.key][li];
      if (r.status !== 'unregistered' || l.handled || l.stored || l.appLine || !(l.amount < 0)) return;
      var charged = -l.amount, ld = stmtDayNumber_(l.date), lw = stmtDistinctWords_(l.description), list = [];
      if (!lw.length) return;
      near(ld, STMT_DISCOUNT_WINDOW_DAYS).forEach(function (ei) {
        var e = entries[ei];
        if (e.status !== 'confirmed' || e.type !== 'expense' || e.currency !== l.currency || used[e.id]) return;
        if (e.payment_method_id && e.payment_method_id !== st.pmId) return;
        if (String(e.charge_pending || '') === '1' || stmtFromStatement_(e) || (e.paid_by && e.paid_by !== 'me')) return;
        var recorded = Number(e.amount);
        if (!(recorded > charged + 0.004) || charged < recorded * (1 - STMT_DISCOUNT_MAX) - 0.004) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > STMT_DISCOUNT_WINDOW_DAYS) return;
        var ew = stmtDistinctWords_(e.description + ' ' + (e.merchant || ''));
        if (!lw.some(function (w) { return ew.indexOf(w) !== -1; })) return;
        list.push({ entryId: e.id, dd: dd, recorded: recorded, gap: recorded - charged });
        perEntry[e.id] = (perEntry[e.id] || 0) + 1;
      });
      if (list.length) cands[li] = list.sort(function (a, b) { return (a.dd - b.dd) || (a.gap - b.gap); });
    });
    Object.keys(cands).forEach(function (li) {
      var list = cands[li], best = list[0];
      var clear = list.length === 1 && perEntry[best.entryId] === 1;
      if (clear) used[best.entryId] = true;
      perLine[st.key][li] = { status: 'discount', discount: { entryId: clear ? best.entryId : '', clear: clear,
        options: list.map(function (c) { return { entryId: c.entryId, dd: c.dd, recorded: c.recorded }; }) }, guess: 'expense' };
    });
  });

  // A card charged a purchase in ANOTHER currency than the one recorded in the app (owner, 2026-11-10): Apple's and Spotify's e-mails
  // say soles, the card bills dollars. Card statements only; an expense on this card (or with no account yet) that is NOT a "charge to
  // fill in" (those are paired above), paid by the person, up to STMT_DISCOUNT_WINDOW_DAYS apart, a distinctive word in common, and the
  // two amounts within STMT_CHARGE_RATE_SLACK of the rate table (no rate on file = no pair). Same CLEAR rule as the discounts.
  // Also a purchase recorded in the WRONG currency (owner, 2026-11-14: Amazon typed as PEN 76.46, the card charged USD 76.46): the same
  // digits in another currency, same window and shop word, with or without a rate. Such a pair is never ticked by itself (a guess);
  // saving it changes the purchase's currency and keeps no "paid" amount (StatementApply.gs, `wrong`).
  statements.forEach(function (st) {
    if (!st.card || String(st.pmId).indexOf('unknown:') === 0) return;
    var cands = {}, perEntry = {};
    st.lines.forEach(function (l, li) {
      var r = perLine[st.key][li];
      if (r.status !== 'unregistered' || l.handled || l.stored || l.appLine || !(l.amount < 0)) return;
      var charged = -l.amount, ld = stmtDayNumber_(l.date), lw = stmtDistinctWords_(l.description), list = [];
      if (!lw.length) return;
      near(ld, STMT_DISCOUNT_WINDOW_DAYS).forEach(function (ei) {
        var e = entries[ei];
        if (e.status !== 'confirmed' || e.type !== 'expense' || !e.currency || e.currency === l.currency || used[e.id]) return;
        if (e.payment_method_id && e.payment_method_id !== st.pmId) return;
        if (String(e.charge_pending || '') === '1' || e.paid_currency || stmtFromStatement_(e) || (e.paid_by && e.paid_by !== 'me')) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > STMT_DISCOUNT_WINDOW_DAYS || !(Number(e.amount) > 0)) return;
        var wrong = Math.abs(charged - Number(e.amount)) < 0.005;
        var expected = opts.chargeRatio ? opts.chargeRatio(e.currency, l.currency, e.date) : null;
        var off = expected ? Math.abs(charged / Number(e.amount) / expected - 1) : null;
        if (!wrong && !(off !== null && off <= STMT_CHARGE_RATE_SLACK)) return;
        if (wrong && off !== null && off <= STMT_CHARGE_RATE_SLACK) wrong = false;   // the rate explains it (two currencies close in value)
        var ew = stmtDistinctWords_(e.description + ' ' + (e.merchant || ''));
        if (!lw.some(function (w) { return ew.indexOf(w) !== -1; })) return;
        list.push({ entryId: e.id, dd: dd, off: wrong ? 9 : off, wrong: wrong });
        perEntry[e.id] = (perEntry[e.id] || 0) + 1;
      });
      if (list.length) cands[li] = list.sort(function (a, b) { return (a.dd - b.dd) || (a.off - b.off); });
    });
    Object.keys(cands).forEach(function (li) {
      var list = cands[li], best = list[0];
      var clear = list.length === 1 && perEntry[best.entryId] === 1 && !best.wrong;
      if (clear) used[best.entryId] = true;
      perLine[st.key][li] = { status: 'recharge', recharge: { entryId: clear ? best.entryId : '', clear: clear,
        options: list.map(function (c) { return { entryId: c.entryId, dd: c.dd, wrong: !!c.wrong }; }) }, guess: 'expense' };
    });
  });

  // Second look for whatever is still unmatched: an entry with the same
  // amount and date that is assigned to a DIFFERENT account (e.g. a salary
  // logged as "Bank transfer"). Never auto-matched — offered as a possible
  // match for the owner to confirm, since it could equally be a different
  // payment that happens to share an amount.
  statements.forEach(function (st) {
    var windowDays = STMT_WINDOW_DAYS[st.kind] || 3;
    st.lines.forEach(function (l, li) {
      var r = perLine[st.key][li];
      if (r.status !== 'unregistered' || l.handled || l.stored) return;
      var ld = stmtDayNumber_(l.date);
      var best = null;
      near(ld, windowDays).forEach(function (ei) {
        var e = entries[ei];
        if (used[stmtUsedKey_(e, st.pmId)] || e.currency !== l.currency) return;
        // A transfer between two other accounts says nothing about this one —
        // this pass is for an income/expense logged under the wrong account.
        if (e.type === 'transfer') return;
        // An entry an earlier statement upload created is tied to its OWN statement line: it is never "possibly" the same
        // payment as a different line that merely shares the amount (found 2026-10-22: a PEN 10 card purchase was held back
        // because another upload had made a PEN 10 entry on another account).
        if (stmtFromStatement_(e)) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > windowDays) return;
        var amt = Number(e.amount);
        var effects = [e.type === 'income' ? amt : -amt];
        if (!effects.some(function (x) { return Math.abs(x - l.amount) < 0.005; })) return;
        if (!best || dd < best.dd) best = { entryId: e.id, dd: dd };
      });
      if (best) r.possibleEntry = best;

      // Or the owner's 1/N share of a bill split N ways: the statement shows
      // the whole bill (90.00), the entry his third (30.00). An exact
      // multiple on the same date is a strong hint, never an auto-match.
      if (!r.possibleEntry && l.amount < 0) {
        near(ld, windowDays).forEach(function (ei) {
          var e = entries[ei];
          if (used[stmtUsedKey_(e, st.pmId)] || e.currency !== l.currency || e.type !== 'expense') return;
          if (stmtFromStatement_(e)) return;
          if (e.payment_method_id && e.payment_method_id !== st.pmId) return;
          var dd = Math.abs(index.days[ei] - ld);
          if (dd > windowDays) return;
          if (Number(e.amount) < 10) return; // tiny amounts × N coincide too easily
          for (var n = 2; n <= 4; n++) {
            if (Math.abs(Number(e.amount) * n + l.amount) < 0.01) {
              if (!r.possibleEntry || dd < r.possibleEntry.dd) r.possibleEntry = { entryId: e.id, dd: dd, shareOf: n };
            }
          }
        });
      }
    });
  });

  // Saved the wrong way round (owner, 2026-11-26): an income in the app with the same amount as money that LEFT this account (or an
  // expense that matches money that came IN, or a transfer between the person's own accounts saved in the wrong direction). Only lines
  // nothing else explained, never one with a "possibly this entry"; the same currency, the amount to the cent, the usual window. CLEAR
  // (ticked by default, owner's decision 1) when the line has exactly one such entry, that entry fits no other line of the account, it
  // is not linked to anything a change of type would break, and a distinctive shop word is shared (a transfer: a shared word, or a line
  // worded as a transfer). On a card, money back next to an expense is a refund (its own group), never a flip.
  // Only for a phone that shows them (opts.flips, sent as `flips` with the plan): an older one would save the turn-around unseen.
  var lockedIds = opts.lockedIds || {};
  if (opts.flips) statements.forEach(function (st) {
    if (String(st.pmId).indexOf('unknown:') === 0) return;
    var windowDays = STMT_WINDOW_DAYS[st.kind] || 3;
    var cands = {}, perEntry = {};
    st.lines.forEach(function (l, li) {
      var r = perLine[st.key][li];
      if (r.status !== 'unregistered' || r.possibleEntry || r.guess === 'fee' || l.handled || l.stored || l.appLine || !(Math.abs(l.amount) > 0)) return;
      var ld = stmtDayNumber_(l.date), lw = stmtDistinctWords_(l.description), list = [];
      near(ld, windowDays).forEach(function (ei) {
        var e = entries[ei];
        var kind = stmtFlipKind_(e, st, l, loanTransferIds);
        if (!kind || used[stmtUsedKey_(e, st.pmId)]) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > windowDays) return;
        var ew = stmtDistinctWords_(e.description + ' ' + (e.merchant || ''));
        var word = lw.some(function (w) { return ew.indexOf(w) !== -1; });
        list.push({ entryId: e.id, dd: dd, kind: kind, word: word, locked: stmtFlipLock_(e, lockedIds),
          worded: kind === 'swap' && stmtLooksLikeTransfer_(l.description) });
        perEntry[e.id] = (perEntry[e.id] || 0) + 1;
      });
      if (list.length) cands[li] = list.sort(function (a, b) { return (a.dd - b.dd) || (b.word - a.word); });
    });
    Object.keys(cands).forEach(function (li) {
      var list = cands[li], best = list[0];
      var clear = list.length === 1 && perEntry[best.entryId] === 1 && !best.locked && (best.word || best.worded);
      if (clear) used[stmtUsedKey_(entries.find(function (e) { return e.id === best.entryId; }), st.pmId)] = true;
      perLine[st.key][li] = { status: 'flipped', flip: { entryId: clear ? best.entryId : '', clear: clear,
        options: list.map(function (c) { return { entryId: c.entryId, dd: c.dd, kind: c.kind, locked: c.locked || '' }; }) },
        guess: st.lines[li].amount < 0 ? 'expense' : 'income' };
    });
  });

  // Own-account transfers: an unmatched outflow on one account and an
  // unmatched inflow of the same amount on another, within a few days.
  var pairsOut = [];
  var open = [];
  statements.forEach(function (st) {
    st.lines.forEach(function (l, i) {
      if (perLine[st.key][i].status === 'unregistered' && perLine[st.key][i].guess !== 'fee' && !l.handled && !l.appLine) open.push({ key: st.key, pmId: st.pmId, i: i, l: l });
    });
  });
  // A transfer recorded with ONE side blank (its other statement wasn't there
  // yet) is completed by the other account's line: an entry From=blank, To=X
  // means the money came from somewhere unknown, so a same-amount OUTFLOW on
  // another account is its source; To=blank, From=X is completed by an
  // INFLOW. Transfers created by loans/repayments are one-sided by nature
  // (the other end is a friend), so they are never candidates. An open
  // transfer completes once.
  var openUsed = {};
  statements.forEach(function (st) {
    if (String(st.pmId).indexOf('unknown:') === 0) return;
    var windowDays = STMT_WINDOW_DAYS[st.kind] || 3;
    st.lines.forEach(function (l, li) {
      var r = perLine[st.key][li];
      if (r.status !== 'unregistered' || r.guess === 'fee' || l.handled || l.stored || l.appLine) return;
      var ld = stmtDayNumber_(l.date);
      var best = null;
      near(ld, STMT_PAIR_WINDOW_DAYS + 2).forEach(function (ei) {
        var e = entries[ei];
        if (e.type !== 'transfer' || loanTransferIds[e.id] || openUsed[e.id] || e.currency !== l.currency) return;
        var from = e.payment_method_id || '', to = e.to_payment_method_id || '';
        if ((from && to) || (!from && !to)) return;                 // exactly one side must be blank
        if ((from || to) === st.pmId) return;                         // the recorded side is THIS account
        var side = from ? 'to' : 'from';
        if ((side === 'to') !== (l.amount > 0)) return;               // inflow completes To, outflow completes From
        if (Math.abs(Number(e.amount) - Math.abs(l.amount)) >= 0.005) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > STMT_PAIR_WINDOW_DAYS + 2) return;
        if (!best || dd < best.dd) best = { entryId: e.id, side: side, dd: dd };
      });
      if (best) {
        openUsed[best.entryId] = true;
        perLine[st.key][li] = { status: 'completes', completesTransfer: best, guess: 'transfer' };
      }
    });
  });

  // Both sides of a real own-account transfer: opposite signs, same amount
  // and currency, different accounts, a few days apart — AND at least one
  // side must say it is a transfer/payment (a bare "YAPE-…" against another
  // "Yape …" of the same amount is just two unrelated payments). Among the
  // possible pairings, take the one that resolves the MOST lines (a chain
  // A -> B -> C has two transfers of the same amount, and closest-first can
  // pair A with C and strand B), preferring the closest dates within that.
  var outs = open.filter(function (o) { return o.l.amount < 0; });
  var ins = open.filter(function (o) { return o.l.amount > 0; });
  var edges = {};
  outs.forEach(function (a, ai) {
    edges[ai] = [];
    ins.forEach(function (b, bi) {
      if (a.key === b.key || a.pmId === b.pmId || a.l.currency !== b.l.currency || Math.abs(a.l.amount + b.l.amount) >= 0.005) return;
      var dd = Math.abs(stmtDayNumber_(a.l.date) - stmtDayNumber_(b.l.date));
      if (dd > STMT_PAIR_WINDOW_DAYS) return;
      // Both sides marked as transfers by the file itself pair like worded ones; one marked side alone does not.
      if (!(a.l.transferMark && b.l.transferMark) && !STMT_TRANSFER_HINT.test(a.l.description) && !STMT_TRANSFER_HINT.test(b.l.description)) return;
      edges[ai].push({ bi: bi, dd: dd });
    });
    edges[ai].sort(function (x, y) { return x.dd - y.dd; });
  });
  var matchOfIn = {};
  function augment(ai, seen) {
    for (var k = 0; k < edges[ai].length; k++) {
      var bi = edges[ai][k].bi;
      if (seen[bi]) continue;
      seen[bi] = true;
      if (matchOfIn[bi] === undefined || augment(matchOfIn[bi], seen)) { matchOfIn[bi] = ai; return true; }
    }
    return false;
  }
  // Closest pairs first, so ties resolve toward the nearest dates.
  Object.keys(edges).map(Number)
    .sort(function (x, y) { return (edges[x][0] ? edges[x][0].dd : 99) - (edges[y][0] ? edges[y][0].dd : 99); })
    .forEach(function (ai) { augment(ai, {}); });
  Object.keys(matchOfIn).forEach(function (bi) {
    var a = outs[matchOfIn[bi]], b = ins[+bi];
    perLine[a.key][a.i].guess = 'transfer';
    perLine[b.key][b.i].guess = 'transfer';
    perLine[a.key][a.i].pairedWith = { key: b.key, i: b.i };
    perLine[b.key][b.i].pairedWith = { key: a.key, i: a.i };
    pairsOut.push({ a: { key: a.key, i: a.i }, b: { key: b.key, i: b.i } });
  });

  // LAST of all (owner, 2026-11-11): a card charge more than STMT_DISCOUNT_MAX but at most STMT_DISCOUNT_SUGGEST_MAX lower than a
  // purchase in the app is only SUGGESTED as that purchase with a discount — never ticked, the person decides. Same rules as the
  // discount pass otherwise (card, same currency, 3 days, a distinctive shop word), and only for lines every other method left alone
  // (not matched, not paired as a transfer, no "possibly this entry"), against purchases no line has taken.
  var takenIds = {};
  Object.keys(perLine).forEach(function (k) {
    perLine[k].forEach(function (r) {
      if (r.entryId) takenIds[r.entryId] = true;
      if (r.discount && r.discount.entryId) takenIds[r.discount.entryId] = true;
      if (r.recharge && r.recharge.entryId) takenIds[r.recharge.entryId] = true;
      if (r.fillsCharge && r.fillsCharge.entryId) takenIds[r.fillsCharge.entryId] = true;
      if (r.possibleEntry && r.possibleEntry.entryId) takenIds[r.possibleEntry.entryId] = true;
    });
  });
  statements.forEach(function (st) {
    if (!st.card || String(st.pmId).indexOf('unknown:') === 0) return;
    st.lines.forEach(function (l, li) {
      var r = perLine[st.key][li];
      if (r.status !== 'unregistered' || r.pairedWith || r.possibleEntry || l.handled || l.stored || l.appLine || !(l.amount < 0)) return;
      var charged = -l.amount, ld = stmtDayNumber_(l.date), lw = stmtDistinctWords_(l.description), list = [];
      if (!lw.length) return;
      near(ld, STMT_DISCOUNT_WINDOW_DAYS).forEach(function (ei) {
        var e = entries[ei];
        if (e.status !== 'confirmed' || e.type !== 'expense' || e.currency !== l.currency || used[e.id] || takenIds[e.id]) return;
        if (e.payment_method_id && e.payment_method_id !== st.pmId) return;
        if (String(e.charge_pending || '') === '1' || stmtFromStatement_(e) || (e.paid_by && e.paid_by !== 'me')) return;
        var recorded = Number(e.amount);
        // Lower: only the band ABOVE the pre-filled one (15–30%). Higher (owner, 2026-11-11: a tip, a final fare, a fee): up to 10% more.
        var lowerBand = charged < recorded * (1 - STMT_DISCOUNT_MAX) - 0.004 && charged >= recorded * (1 - STMT_DISCOUNT_SUGGEST_MAX) - 0.004;
        var higherBand = charged > recorded + 0.004 && charged <= recorded * (1 + STMT_HIGHER_SUGGEST_MAX) + 0.004;
        if (!lowerBand && !higherBand) return;
        var dd = Math.abs(index.days[ei] - ld);
        if (dd > STMT_DISCOUNT_WINDOW_DAYS) return;
        var ew = stmtDistinctWords_(e.description + ' ' + (e.merchant || ''));
        if (!lw.some(function (w) { return ew.indexOf(w) !== -1; })) return;
        list.push({ entryId: e.id, dd: dd, recorded: recorded, gap: Math.abs(recorded - charged) });
      });
      if (!list.length) return;
      list.sort(function (a, b) { return (a.dd - b.dd) || (a.gap - b.gap); });
      perLine[st.key][li] = { status: 'discount', discount: { entryId: '', clear: false, suggested: true, higher: charged > list[0].recorded,
        options: list.map(function (c) { return { entryId: c.entryId, dd: c.dd, recorded: c.recorded }; }) }, guess: 'expense' };
    });
  });

  return { perLine: perLine, pairs: pairsOut };
}
