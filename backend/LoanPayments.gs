/**
 * ONE payment to a partner or lender, wherever it is recorded (owner's plan, approved 2026-12-22): the "+" (Transfer → "Payment to a
 * partner or lender"), a waiting bank movement in Needs review, both through the same window. Company copies only; loans the company
 * owes that have a schedule: interest only (LoanInterest.gs) or installments (BankLoans.gs).
 *
 * What left the account + what was withheld covers the pending payments, the oldest first; what is over is capital given back or the
 * next payments ahead (the person says which). Each part goes through recordInstallment / recordEarlyPayment, so there is one set of
 * money rules. A waiting movement becomes the payment: it goes once the payment is recorded, so the money is never counted twice.
 */

var LOAN_PAY_NEAR_DAYS_ = 7;     // a payment due within these days of the payment counts as pending already
var LOAN_PAY_MATCH_DAYS_ = 15;   // how early a waiting movement may still be suggested as a payment

function loanPayDays_(iso, n) {
  var p = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
}

// The part of the interest withheld on a person's last recorded payment (0.05 = 5 %); 0 = none.
function lastWithholdingRate_(friendId) {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Loan Installments')) return 0;
  var mine = {};
  getAllRows('Loans').forEach(function (l) { if (l.friend_id === friendId) mine[l.id] = true; });
  var last = null;
  getAllRows('Loan Installments').forEach(function (r) {
    if (mine[r.loan_id] && r.paid_date && r.transfer_entry_id && Number(r.interest) > 0.004 && (!last || String(r.paid_date) >= String(last.paid_date))) last = r;
  });
  return last ? Math.round((Number(last.withholding) || 0) / Number(last.interest) * 10000) / 10000 : 0;
}

// Every loan with a payment to come: [{ loan_id, friend_id, name, description, currency, remaining, interest_only, withholding_rate, rows }].
function getLoansToPay() {
  requireCompanyCopy_();
  return loansToPay_();
}
function loansToPay_() {
  var ids = {}, only = {};
  loanInterestRows_().forEach(function (t) { ids[t.loan_id] = true; only[t.loan_id] = true; });
  if (SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Loan Installments')) getAllRows('Loan Installments').forEach(function (r) { ids[r.loan_id] = true; });
  if (!Object.keys(ids).length) return [];
  var names = {}, rates = {};
  getAllRows('Friends').forEach(function (f) { names[f.id] = String(f.name || ''); });
  return getAllRows('Loans').filter(function (l) { return ids[l.id] && l.direction === 'i_owe_them' && l.status !== 'forgiven'; }).map(function (l) {
    if (rates[l.friend_id] === undefined) rates[l.friend_id] = lastWithholdingRate_(l.friend_id);
    return { loan_id: l.id, friend_id: l.friend_id, name: names[l.friend_id] || tr_('label.unknownFriend'), description: String(l.description || ''), currency: String(l.currency),
      remaining: interestCapitalOf_(l), interest_only: !!only[l.id], withholding_rate: rates[l.friend_id],
      rows: loanInstallmentsOf_(l.id).filter(function (r) { return !r.paid; }).map(function (r) {
        return { id: r.id, due_date: r.due_date, principal: r.principal, interest: r.interest, fees: r.fees, total: r.total, number: r.number, status: r.status };
      }) };
  }).filter(function (l) { return l.rows.length; }).sort(function (a, b) { return a.name.localeCompare(b.name) || (a.rows[0].due_date < b.rows[0].due_date ? -1 : 1); });
}

// The payments a movement of `date` is for: every one due by then (or within a week), else the next one.
function loanPayBase_(rows, date) {
  var until = loanPayDays_(date, LOAN_PAY_NEAR_DAYS_);
  var base = rows.filter(function (r) { return r.due_date <= until; });
  return base.length ? base : rows.slice(0, 1);
}

/**
 * How `gross` (what left + what was withheld) is shared out. { items: [{ id, principal, interest, fees }], capital, over, short }:
 * `over` = more than the pending payments and nobody said what it is; `short` = what is missing on the last payment touched.
 * docs/app.js loanPayPlan_ does the same sums to show them before saving.
 */
function planLoanPayment_(loan, gross, date, extra) {
  var base = loanPayBase_(loan.rows, date);
  var out = { items: [], capital: 0, over: 0, short: 0 };
  var left = bankRound_(gross);
  var take = function (r) {
    if (left <= 0.004) return;
    if (left >= r.total - 0.004) { out.items.push({ id: r.id, principal: r.principal, interest: r.interest, fees: r.fees }); left = bankRound_(left - r.total); return; }
    out.short = bankRound_(r.total - left);
    var interest = Math.min(left, r.interest);
    out.items.push({ id: r.id, principal: bankRound_(Math.min(left - interest, r.principal)), interest: bankRound_(interest), fees: 0 });
    left = 0;
  };
  base.forEach(take);
  if (left > 0.004) {
    if (extra === 'ahead') { loan.rows.slice(base.length).forEach(take); out.over = left > 0.004 ? left : 0; }
    else if (extra === 'capital') out.capital = left;
    else out.over = left;
  }
  return out;
}

// payload: { loan_id, amount (what left the account), withholding, date, payment_method_id, category_id, extra: '' | 'capital' | 'ahead', entry_id? }
function payLoan(payload) {
  requireCompanyCopy_();
  checkMoneyFields_(payload);
  return withScriptLockOnce_(function () {
    var loan = loansToPay_().find(function (l) { return l.loan_id === payload.loan_id; });
    if (!loan) throw new Error(tr_('pay.nothingDue'));
    var entry = null;
    if (payload.entry_id) {
      entry = getEntryById_(payload.entry_id);
      if (!entry || entry.status !== 'pending') throw new Error(tr_('convert.gone'));
      if (entry.type !== 'expense' && entry.type !== 'transfer') throw new Error(tr_('partner.onlyOut'));
      if (entry[LOAN_PAY_COLUMN_]) throw new Error(tr_('convert.alreadyMovement'));
      if (String(entry.currency) !== loan.currency) throw new Error(tr_('pay.currency', { cur: loan.currency }));
    }
    var date = String(payload.date).slice(0, 10);
    var held = Number(payload.withholding) || 0;
    if (!(isFinite(held) && held >= 0)) throw new Error(tr_('partner.badWithholding'));
    held = bankRound_(held);
    var plan = planLoanPayment_(loan, Number(payload.amount) + held, date, String(payload.extra || ''));
    if (plan.over > 0.004) throw new Error(tr_('pay.sayExtra', { amount: moneyFmt_(plan.over), cur: loan.currency }));
    if (plan.short > 0.004 && !loan.interest_only) throw new Error(tr_('pay.installmentShort', { amount: moneyFmt_(plan.short), cur: loan.currency }));
    var principal = plan.items.reduce(function (n, i) { return n + i.principal; }, 0);
    if (principal + plan.capital - loan.remaining > 0.004) throw new Error(tr_('bank.moreThanOwed', { cur: loan.currency, amount: moneyFmt_(loan.remaining) }));
    var interest = bankRound_(plan.items.reduce(function (n, i) { return n + i.interest; }, 0));
    if (held - interest > 0.004) throw new Error(tr_('bank.withholdingTooBig'));
    if (payload.category_id && !getAllRows('Categories').some(function (c) { return c.id === payload.category_id; })) throw new Error(tr_('err.pickCategory'));

    var heldLeft = held, made = [], payId = newLoanPayId_(!!entry);
    plan.items.forEach(function (item, i) {
      var lastOne = !plan.items.slice(i + 1).some(function (x) { return x.interest > 0.004; });
      var part = item.interest > 0.004 ? (lastOne ? heldLeft : Math.min(heldLeft, bankRound_(held * item.interest / interest))) : 0;
      heldLeft = bankRound_(heldLeft - part);
      var res = recordInstallment({ id: item.id, date: date, payment_method_id: payload.payment_method_id || '', principal: item.principal, interest: item.interest, fees: item.fees,
        withholding: part, category_id: payload.category_id || '', pay_id: payId });
      made.push(res.installment ? res.installment.id : item.id);
    });
    if (plan.capital > 0.004) recordEarlyPayment({ loan_id: loan.loan_id, date: date, payment_method_id: payload.payment_method_id || '', principal: plan.capital, pay_id: payId });
    if (entry) deleteEntry_(entry.id);   // last: a refusal above leaves the movement waiting, as it was
    return { friend_id: loan.friend_id, loan_id: loan.loan_id, installments: made, capital: plan.capital, short: plan.short };
  });
}

// ---- "Is this Ana's interest of 22 January?" on a waiting movement ----

// Does the bank's wording name this person? Whole words, accents aside; a bank may cut a surname ("Ana Lo*"): one whole word and the
// start of another is enough. A name of one word needs that word, of 4 letters or more.
function loanPayNamed_(text, name) {
  var words = normalizeName_(name).split(' ').filter(function (w) { return w.length > 1; });
  var said = normalizeName_(text).split(' ');
  var whole = words.filter(function (w) { return said.indexOf(w) !== -1; });
  if (words.length < 2) return whole.length === 1 && words[0].length >= 4;
  if (whole.length >= 2) return true;
  return whole.length === 1 && words.some(function (w) { return w !== whole[0] && said.some(function (s) { return s.length >= 2 && s !== whole[0] && w.indexOf(s) === 0; }); });
}

// Does the amount fit the first k pending payments, whole or less the usual withholding?
function loanPayFits_(loan, amount, date) {
  var total = 0, interest = 0;
  return loanPayBase_(loan.rows, date).some(function (r) {
    total += r.total; interest += r.interest;
    return Math.abs(amount - total) < 0.011 || (loan.withholding_rate > 0 && Math.abs(amount - (total - bankRound_(interest * loan.withholding_rate))) < 0.011);
  });
}

// A suggestion only: the person named with something due, or an amount that fits exactly one loan due around that day.
function loanPayMatch_(entry, loans) {
  if (entry.type !== 'expense' && !(entry.type === 'transfer' && !entry.to_payment_method_id)) return null;
  if (entry.repay_intent || entry.link || entry[LOAN_PAY_COLUMN_]) return null;   // (a payment's own interest, waiting for its category, is not a new payment)
  var date = String(entry.date).slice(0, 10), amount = Math.abs(Number(entry.amount));
  var near = loans.filter(function (l) { return l.currency === String(entry.currency) && l.rows[0].due_date <= loanPayDays_(date, LOAN_PAY_MATCH_DAYS_); });
  if (!near.length) return null;
  var text = [entry.description, entry.merchant, entry.note].filter(Boolean).join(' ');
  var named = near.filter(function (l) { return loanPayNamed_(text, l.name); });
  var fit = (named.length ? named : near).filter(function (l) { return loanPayFits_(l, amount, date); });
  var pick = named.length ? (fit[0] || named[0]) : (fit.length === 1 && Math.abs(bankDaysBetween_(date, fit[0].rows[0].due_date)) <= 5 ? fit[0] : null);
  return pick ? { loan_id: pick.loan_id, name: pick.name, due_date: pick.rows[0].due_date, interest_only: pick.interest_only } : null;
}

// Confirm-many (the app's and the bots') leaves such a movement for its own card.
function loanPayListForBulk_() {
  return isCompanyCopy_() ? { loans: loansToPay_(), groups: loanPaymentGroups_(getAllRows('Entries')), namer: loanPayNamer_() } : { loans: [], groups: {}, namer: null };
}
function loanPayHold_(entry, list) {
  return (list.loans.length > 0 && !!loanPayMatch_(entry, list.loans)) || (Object.keys(list.groups).length > 0 && !!loanPaidMatch_(entry, list.groups, list.namer));
}

// ---- Every entry of one payment carries the same `loan_pay_id` (owner's plan, part 2, 2026-12-22) ----
// A payment is one debit for the bank and may be several entries here: each month's interest, the capital, and the withholding (a debt
// with SUNAT whose own movement brings that part back). The mark lets a statement line and a late bank e-mail be compared with the
// whole. An id starting with "bank-" was recorded FROM a bank movement: no other e-mail of it is expected.

var LOAN_PAY_COLUMN_ = 'loan_pay_id';
var LOAN_PAID_DAYS_ = 5;   // how far apart the payment typed by hand and the bank's e-mail may be

function newLoanPayId_(fromBank) { return (fromBank ? 'bank-' : 'pay-') + Utilities.getUuid(); }

function markLoanPayment_(entryIds, payId) {
  var ids = entryIds.filter(Boolean);
  if (!ids.length || !isCompanyCopy_()) return;
  ensureColumn_('Entries', LOAN_PAY_COLUMN_);
  ids.forEach(function (id) { setEntryField_(id, LOAN_PAY_COLUMN_, payId || newLoanPayId_(false)); });
}

// Every recorded payment: { pay id: { ids, lead (an expense when there is one), net (what left the account), pm, mixed } }.
function loanPaymentGroups_(entries) {
  var groups = {}, inbound = null;
  (entries || []).forEach(function (e) {
    var k = String(e[LOAN_PAY_COLUMN_] || '');
    if (!k || e.status === 'discarded') return;
    if (!inbound) inbound = buildInboundTransferIds_();
    var g = groups[k] = groups[k] || { ids: [], lead: null, net: 0, pm: String(e.payment_method_id || ''), mixed: false };
    g.ids.push(String(e.id));
    if (!g.lead || (g.lead.type !== 'expense' && e.type === 'expense')) g.lead = e;
    g.net = bankRound_(g.net + (e.type === 'transfer' && inbound[e.id] ? -1 : 1) * Number(e.amount));
    if (String(e.payment_method_id || '') !== g.pm || e.currency !== g.lead.currency) g.mixed = true;
  });
  return groups;
}

// For the statement matcher: lead entry id -> { ids: the others, net, pm }. A payment of one entry is matched like any other.
function loanPayTotalsForMatching_(entries) {
  var out = {}, groups = loanPaymentGroups_(entries);
  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    if (g.ids.length < 2 || g.mixed || !g.pm || !(g.net > 0.004)) return;
    out[g.lead.id] = { ids: g.ids.filter(function (id) { return id !== String(g.lead.id); }), net: g.net, pm: g.pm };
  });
  return out;
}

// "This looks already recorded": a waiting bank movement of the same amount as a payment typed by hand: the person named, within
// LOAN_PAID_DAYS_; with no name, a day apart at most. The nearest day wins. null = none.
function loanPaidMatch_(entry, groups, nameOf) {
  if (entry[LOAN_PAY_COLUMN_] || entry.source === 'manual' || (entry.type !== 'expense' && !(entry.type === 'transfer' && !entry.to_payment_method_id))) return null;
  var text = [entry.description, entry.merchant, entry.note].filter(Boolean).join(' '), best = null;
  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    if (k.indexOf('bank-') === 0 || g.mixed || g.ids.indexOf(String(entry.id)) !== -1 || g.lead.currency !== entry.currency) return;
    if (Math.abs(g.net - Math.abs(Number(entry.amount))) > 0.005) return;
    if (g.pm && entry.payment_method_id && g.pm !== String(entry.payment_method_id)) return;
    var days = Math.abs(bankDaysBetween_(String(g.lead.date), String(entry.date)));
    var name = nameOf(g);
    if (days > LOAN_PAID_DAYS_ || (days > 1 && !loanPayNamed_(text, name))) return;
    if (!best || days < best.days) best = { days: days, name: name, amount: g.net, date: String(g.lead.date).slice(0, 10), ids: g.ids };
  });
  return best;
}

// Whose payment it is: through the installment behind any of its entries, else the loan its capital repaid.
function loanPayNamer_() {
  var loanOf = {}, names = null, friendOf = {};
  return function (g) {
    if (!names) {
      names = {};
      getAllRows('Friends').forEach(function (f) { names[f.id] = String(f.name || ''); });
      getAllRows('Loans').forEach(function (l) { friendOf[l.id] = l.friend_id; });
      getAllRows('Settlements').forEach(function (s) { if (s.transfer_entry_id) loanOf[s.transfer_entry_id] = s.loan_id; });
      if (SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Loan Installments')) getAllRows('Loan Installments').forEach(function (r) { if (r.transfer_entry_id) loanOf[r.transfer_entry_id] = r.loan_id; });
    }
    var id = g.ids.filter(function (x) { return loanOf[x]; })[0];
    return id ? names[friendOf[loanOf[id]]] || '' : '';
  };
}

// Both questions for the waiting movements: "already recorded" first (then the payment is not offered again, nor the plain duplicate warning).
function attachLoanPayMatches_(pending, all) {
  var groups = loanPaymentGroups_(all), namer = loanPayNamer_(), toPay = loansToPay_();
  pending.forEach(function (entry) {
    var paid = loanPaidMatch_(entry, groups, namer);
    if (paid) {
      entry.loan_paid_match = { name: paid.name, amount: paid.amount, date: paid.date };
      entry.twins = (entry.twins || []).filter(function (t) { return paid.ids.indexOf(String(t.id)) === -1; });
      return;
    }
    var m = toPay.length ? loanPayMatch_(entry, toPay) : null;
    if (m) entry.loan_pay_match = m;
  });
}

// Payments recorded before the mark existed (heal `loan-pay-marks`): an installment's entries and its withholding's movement.
function markOldLoanPayments_() {
  if (!isCompanyCopy_() || !SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Loan Installments')) return;
  var rows = getAllRows('Loan Installments').filter(function (r) { return r.transfer_entry_id && r.paid_date; });
  if (!rows.length) return;
  var gap = {}, held = {}, entries = {};
  getAllRows('Settlements').forEach(function (s) { if (s.transfer_entry_id && s.gap_entry_id) gap[s.transfer_entry_id] = s.gap_entry_id; });
  getAllRows('Loans').forEach(function (l) { held[l.id] = l.transfer_entry_id; });
  getAllRows('Entries').forEach(function (e) { entries[e.id] = e; });
  rows.forEach(function (r) {
    var ids = [r.transfer_entry_id, gap[r.transfer_entry_id], held[r.withholding_loan_id]].filter(function (id) { return id && entries[id]; });
    if (ids.some(function (id) { return entries[id][LOAN_PAY_COLUMN_]; })) return;
    markLoanPayment_(ids, newLoanPayId_(false));
  });
}
