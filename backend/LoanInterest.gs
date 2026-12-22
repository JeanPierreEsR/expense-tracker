/**
 * A loan to the company that pays INTEREST ONLY (owner, 2026-12-22): a partner or a lender puts in, say, 100,000 with no date to give it
 * back and asks for its interest every month. Company copies only.
 *
 * The loan is an ordinary "I owe them" loan. Its TERMS live in 'Loan Interest': one row per stretch (first_due = the first payment with
 * those terms; the next row takes over from its own first_due), so a new rate counts from the date the person gives and never touches
 * what was paid before. Interest is a FIXED amount per payment or a RATE; a rate gives the same amount every month, whatever its days
 * (owner), on the capital owed when that period began.
 *
 * The payments still to come are WORKED OUT on every read, never stored: a part of the capital given back lowers the next ones by
 * itself. A payment becomes a row of 'Loan Installments' (principal 0) only when it is recorded, through recordInstallment, so its
 * expense, the withholding, the yearly statement and Projections work as for any installment. Paying less than a period's interest leaves
 * the rest due on that same date (owner, 2026-12-22): each of its payments keeps the period's whole interest in `interest_due`; a row
 * without it closed its period. Interest not paid stays apart as overdue
 * interest: it never joins the capital and never earns interest (owner).
 *
 * The day the capital comes back is the loan's own due_date (blank = no date): the payments stop there and the capital is due that day.
 */

var LOAN_INTEREST_MONTHS_ = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, yearly: 12 };
var LOAN_INTEREST_AHEAD_ = 12;    // how many payments to come a schedule shows
var LOAN_INTEREST_MAX_ = 1200;    // never more than this many payments in one stretch (a hand-typed date of long ago)

function loanInterestRows_() {
  if (!isCompanyCopy_() || !SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Loan Interest')) return [];
  return getAllRows('Loan Interest');
}

// The stretches of one loan, by date.
function loanInterestTerms_(loanId) {
  return loanInterestRows_().filter(function (t) { return t.loan_id === loanId; }).map(function (t) {
    return { id: t.id, first_due: String(t.first_due).slice(0, 10), freq: String(t.freq), mode: String(t.mode), value: Number(t.value) || 0,
      rate_per: String(t.rate_per || ''), principal: Number(t.principal) || 0 };
  }).sort(function (a, b) { return a.first_due < b.first_due ? -1 : (a.first_due > b.first_due ? 1 : 0); });
}

// `iso` plus k months; a day the month does not have becomes its last one (31 January → 28 February → 31 March).
function interestAddMonths_(iso, k) {
  var p = String(iso).slice(0, 10).split('-').map(Number);
  var first = new Date(Date.UTC(p[0], p[1] - 1 + k, 1));
  var last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(p[2], last))).toISOString().slice(0, 10);
}

// What one payment comes to on `principal`.
function interestAmount_(term, principal) {
  if (term.mode === 'fixed') return bankRound_(term.value);
  if (term.mode !== 'rate') return 0;
  var months = LOAN_INTEREST_MONTHS_[term.freq] || 1;
  return bankRound_(principal * term.value / 100 * (term.rate_per === 'year' ? months / 12 : months));
}

/**
 * The payments not recorded yet: every one overdue and the next LOAN_INTEREST_AHEAD_ (or up to `until`, when that is further), then the
 * capital on its date when it has one. `paid` = the recorded rows. Their ids ("i:<loan>:<date>", "i:<loan>:capital") are what
 * recordInstallment is given.
 */
function interestRowsToCome_(loan, terms, paid, until) {
  if (!loan || loan.status === 'forgiven') return [];
  var today = bankToday_();
  var moves = getAllRows('Settlements').filter(function (s) { return s.loan_id === loan.id; })
    .concat(loanForgivenParts_(loan)).map(function (s) { return { date: String(s.date || '').slice(0, 10), amount: Number(s.amount) || 0 }; });
  var owedOn = function (day) { return bankRound_(moves.reduce(function (n, m) { return day === null || m.date <= day ? n - m.amount : n; }, Number(loan.amount) || 0)); };
  var end = String(loan.due_date || '').slice(0, 10);
  var done = {}, part = {};   // part: due date -> { due, paid } of a period paid only in part
  paid.forEach(function (r) {
    if (r.interest_due > 0.004) {
      var x = part[r.due_date] = part[r.due_date] || { due: 0, paid: 0 };
      x.due = Math.max(x.due, r.interest_due);
      x.paid = bankRound_(x.paid + r.interest);
    } else if (r.interest > 0.004) done[r.due_date] = true;
  });
  var rows = [], ahead = 0;
  terms.forEach(function (term, i) {
    var stop = terms[i + 1] ? terms[i + 1].first_due : '';
    var step = LOAN_INTEREST_MONTHS_[term.freq] || 1;
    if (term.mode === 'none') return;
    for (var k = 0; k < LOAN_INTEREST_MAX_; k++) {
      var due = interestAddMonths_(term.first_due, k * step);
      if ((stop && due >= stop) || (end && due > end)) return;
      if (due > today && ahead >= LOAN_INTEREST_AHEAD_ && !(until && due <= until)) return;
      var owed = owedOn(interestAddMonths_(term.first_due, (k - 1) * step));   // what was owed when this period began
      if (owed <= 0.004) return;
      var half = part[due];
      var interest = half ? bankRound_(half.due - half.paid) : interestAmount_(term, owed);
      if (due > today) ahead++;
      if (done[due] || interest <= 0.004) continue;
      rows.push({ id: 'i:' + loan.id + ':' + due, due_date: due, principal: 0, interest: interest, interest_due: half ? half.due : 0 });
    }
  });
  var left = owedOn(null);
  if (end && left > 0.004) {
    var last = rows.filter(function (r) { return r.due_date === end; })[0];
    if (last) last.principal = left;
    else rows.push({ id: 'i:' + loan.id + ':capital', due_date: end, principal: left, interest: 0 });
  }
  return rows.map(function (r) {
    return { id: r.id, loan_id: loan.id, number: 0, due_date: r.due_date, principal: r.principal, interest: r.interest, interest_due: r.interest_due || 0, fees: 0,
      total: bankRound_(r.principal + r.interest), paid: false, paid_date: '', transfer_entry_id: '', withholding: 0,
      status: r.due_date < today ? 'overdue' : 'due' };
  });
}

// A loan's whole list: what was recorded and what is to come, by date and numbered in that order.
function interestInstallments_(loanId, terms, stored, until) {
  var loan = getAllRows('Loans').find(function (l) { return l.id === loanId; });
  var paid = stored.filter(function (r) { return r.paid; });
  var all = paid.concat(interestRowsToCome_(loan, terms, paid, until));
  all.sort(function (a, b) { return a.due_date < b.due_date ? -1 : (a.due_date > b.due_date ? 1 : (a.paid === b.paid ? 0 : a.paid ? -1 : 1)); });
  all.forEach(function (r, i) { r.number = i + 1; });
  return all;
}

// The payment to come behind an id, or null when there is none (its terms changed since the screen was opened).
function interestPaymentFor_(id) {
  var m = /^i:(.+):(\d{4}-\d{2}-\d{2}|capital)$/.exec(String(id || ''));
  if (!m || !loanInterestTerms_(m[1]).length) return null;
  var all = loanInstallmentsOf_(m[1], m[2] === 'capital' ? '' : m[2]);
  var live = all.find(function (r) { return r.id === id; });
  if (!live && all.some(function (r) { return r.paid && r.due_date === m[2]; })) throw new Error(tr_('bank.alreadyPaid'));
  return live || null;
}

// Its stored row: made now, or the one left by a payment whose entry was deleted.
function interestRowToRecord_(live) {
  var paid = {};
  storedInstallmentsOf_(live.loan_id).forEach(function (r) { if (r.paid) paid[r.id] = true; });
  var row = getAllRows('Loan Installments').find(function (r) { return r.loan_id === live.loan_id && !paid[r.id] && String(r.due_date) === live.due_date; });
  if (row) return row;
  row = { id: Utilities.getUuid(), loan_id: live.loan_id, number: live.number, due_date: live.due_date, principal: live.principal,
    interest: live.interest, fees: 0, transfer_entry_id: '', paid_date: '' };
  appendRowObject('Loan Installments', row);
  return row;
}

// The terms after a part of the capital is given back on `day` with a new fixed amount: from the first payment whose period begins on
// that day or later (the running period was earned on the old capital). null when the loan has no fixed interest.
function interestAfterReturn_(loan, day, value) {
  var terms = loanInterestTerms_(loan.id);
  var last = terms[terms.length - 1];
  if (!last || last.mode !== 'fixed') return null;
  var step = LOAN_INTEREST_MONTHS_[last.freq] || 1, k = 0;
  var paidTo = storedInstallmentsOf_(loan.id).reduce(function (d, r) { return r.paid && r.interest > 0.004 && r.due_date > d ? r.due_date : d; }, '');   // one paid ahead stays as it is
  while (k < LOAN_INTEREST_MAX_ && (interestAddMonths_(last.first_due, (k - 1) * step) < day || interestAddMonths_(last.first_due, k * step) <= paidTo)) k++;
  var first = interestAddMonths_(last.first_due, k * step);
  var end = String(loan.due_date || '').slice(0, 10);
  if (end && first > end) return null;
  return cleanLoanInterest_({ mode: 'fixed', value: value, freq: last.freq, first_due: first, end_date: end }, loan.date);
}

/**
 * Checks the terms a form sends, before anything is written. { mode: 'fixed' | 'rate', value, rate_per: 'month' | 'year', freq,
 * first_due, end_date: '' | date }. `loanDate`: the first payment comes after it.
 */
function cleanLoanInterest_(p, loanDate) {
  var isDay = function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d) && Number(d.slice(0, 4)) >= 2000 && Number(d.slice(0, 4)) <= 2100 && interestAddMonths_(d, 0) === d; };
  var mode = String((p && p.mode) || '');
  var value = Number(p && p.value);
  if (mode !== 'fixed' && mode !== 'rate') throw new Error(tr_('interest.badValue'));
  if (!(isFinite(value) && value > 0) || value > (mode === 'rate' ? 100 : MAX_AMOUNT_)) throw new Error(tr_('interest.badValue'));
  if (!LOAN_INTEREST_MONTHS_[p.freq]) throw new Error(tr_('interest.badFreq'));
  var first = String(p.first_due || ''), end = String(p.end_date || '');
  if (!isDay(first) || (loanDate && first <= String(loanDate).slice(0, 10))) throw new Error(tr_('interest.badFirst'));
  if (end && (!isDay(end) || end < first)) throw new Error(tr_('interest.badEnd'));
  return { mode: mode, value: mode === 'fixed' ? bankRound_(value) : value, rate_per: mode === 'rate' ? (p.rate_per === 'year' ? 'year' : 'month') : '',
    freq: String(p.freq), first_due: first, end_date: end };
}

// Writes checked terms: they replace every stretch that starts on their first payment or later.
function writeLoanInterest_(loan, terms) {
  ensureBusinessSheets_();
  ensureLoanInstallmentsSheet_();
  if (loanInterestTerms_(loan.id).some(function (t) { return t.first_due >= terms.first_due; })) {
    deleteRowsWhere_('Loan Interest', function (t) { return t.loan_id === loan.id && String(t.first_due).slice(0, 10) >= terms.first_due; });
  }
  appendRowObject('Loan Interest', { id: Utilities.getUuid(), loan_id: loan.id, first_due: terms.first_due, freq: terms.freq, mode: terms.mode,
    value: terms.value, rate_per: terms.rate_per, principal: interestCapitalOf_(loan) });
  if (terms.end_date !== undefined && String(loan.due_date || '').slice(0, 10) !== terms.end_date) updateRowFields_('Loans', loan.id, { due_date: terms.end_date });
}

// The capital still owed today.
function interestCapitalOf_(loan) {
  var settled = getAllRows('Settlements').reduce(function (n, s) { return s.loan_id === loan.id ? n + Number(s.amount) : n; }, 0);
  return bankRound_(Number(loan.amount) - settled - loanForgivenPartsTotal_(loan));
}

// A loan that can carry interest: the company owes it, it is not forgiven, and it has no installments of its own.
function interestLoan_(loanId) {
  requireCompanyCopy_();
  var loan = getAllRows('Loans').find(function (l) { return l.id === loanId; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  if (loan.direction !== 'i_owe_them' || loan.status === 'forgiven') throw new Error(tr_('interest.notThisLoan'));
  return loan;
}

// Adds interest to a loan already recorded, or changes it from a date on. payload: { loan_id, mode, value, rate_per, freq, first_due, end_date }.
function saveLoanInterest(payload) {
  return withScriptLockOnce_(function () {
    var loan = interestLoan_(payload.loan_id);
    var had = loanInterestTerms_(loan.id);
    var rows = loanInstallmentsOf_(loan.id);
    if (!had.length && rows.length) throw new Error(tr_('interest.hasInstallments'));
    var terms = cleanLoanInterest_(payload, loan.date);
    var lastPaid = rows.reduce(function (d, r) { return r.paid && r.interest > 0.004 && r.due_date > d ? r.due_date : d; }, '');
    if (lastPaid && terms.first_due <= lastPaid) throw new Error(tr_('interest.beforePaid', { date: lastPaid }));
    writeLoanInterest_(loan, terms);
    return getLoanSchedule({ loan_id: loan.id });
  });
}

// The loan stops paying interest: what was paid stays, everything not paid yet (overdue ones too; the phone says so) goes.
function stopLoanInterest(payload) {
  return withScriptLockOnce_(function () {
    var loan = interestLoan_(payload.loan_id);
    var rows = loanInstallmentsOf_(loan.id);
    if (!loanInterestTerms_(loan.id).length) return { stopped: true };
    var paid = rows.filter(function (r) { return r.paid; });
    if (!paid.length) {
      deleteRowsWhere_('Loan Interest', function (t) { return t.loan_id === loan.id; });
      return { stopped: true };
    }
    var next = rows.filter(function (r) { return !r.paid && r.interest > 0.004; })[0];
    if (next) {
      deleteRowsWhere_('Loan Interest', function (t) { return t.loan_id === loan.id && String(t.first_due).slice(0, 10) >= next.due_date; });
      appendRowObject('Loan Interest', { id: Utilities.getUuid(), loan_id: loan.id, first_due: next.due_date, freq: 'monthly', mode: 'none', value: 0, rate_per: '', principal: interestCapitalOf_(loan) });
    }
    return { stopped: true };
  });
}

// What the schedule screen needs besides the rows. null = not a loan of this kind.
function loanInterestInfo_(loan, rows) {
  var terms = loanInterestTerms_(loan.id);
  if (!terms.length) return null;
  var late = rows.filter(function (r) { return !r.paid && r.status === 'overdue' && r.interest > 0.004; });
  var last = terms[terms.length - 1];
  var capital = interestCapitalOf_(loan);
  return { current: last.mode === 'none' ? null : last, end_date: String(loan.due_date || '').slice(0, 10),
    overdue: bankRound_(late.reduce(function (n, r) { return n + r.interest; }, 0)), overdue_count: late.length,
    // a fixed amount does not follow the capital: after a part was given back, the screen asks whether it changes too
    ask_fixed: last.mode === 'fixed' && capital > 0.004 && capital < last.principal - 0.004 };
}

// Every loan with interest past its date, for the company Overview: [{ friend_id, name, currency, amount, count }], by name.
function companyInterestOverdue_() {
  var ids = {};
  loanInterestRows_().forEach(function (t) { ids[t.loan_id] = true; });
  if (!Object.keys(ids).length) return [];
  var names = {}, by = {};
  getAllRows('Friends').forEach(function (f) { names[f.id] = f.name; });
  getAllRows('Loans').forEach(function (l) {
    if (!ids[l.id]) return;
    loanInstallmentsOf_(l.id).forEach(function (r) {
      if (r.paid || r.status !== 'overdue' || !(r.interest > 0.004)) return;
      var k = l.friend_id + '|' + l.currency;
      var o = by[k] = by[k] || { friend_id: l.friend_id, name: String(names[l.friend_id] || tr_('label.unknownFriend')), currency: String(l.currency), amount: 0, count: 0 };
      o.amount = bankRound_(o.amount + r.interest);
      o.count++;
    });
  });
  return Object.keys(by).map(function (k) { return by[k]; }).sort(function (a, b) { return a.name.localeCompare(b.name); });
}
