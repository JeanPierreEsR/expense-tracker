/**
 * Personal loans from a bank (owner's request, 2026-10-29). A bank loan is an ordinary loan the owner owes ("i_owe_them", the
 * bank being the person) plus a SCHEDULE of installments entered by hand: for each one its date, the principal, the interest and
 * the fees (insurance, commission). Money rules, as for any loan: receiving it is not income; the principal of an installment is
 * a repayment (never an expense); the interest and fees ARE expenses. So recording an installment makes the same two entries as
 * a repayment with an extra: a transfer entry for the principal (what the loan took) and ONE linked expense entry for interest +
 * fees (Settlements.gap_entry_id), which is why the bank's single debit matches the installment in a statement upload.
 *
 * Sheet 'Loan Installments': id, loan_id, number, due_date, principal, interest, fees, transfer_entry_id, paid_date.
 * An installment is PAID while its transfer_entry_id still backs a repayment (cancelling the repayment makes it due again).
 */

function ensureLoanInstallmentsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Loan Installments')) return;
  var sheet = ss.insertSheet('Loan Installments');
  var headers = TABLE_DEFINITIONS['Loan Installments'];
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
  DATE_LIKE_COLUMNS['Loan Installments'].forEach(function (colName) {
    sheet.getRange(1, headers.indexOf(colName) + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
}

function bankToday_() {
  return Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd');
}

function bankRound_(n) {
  return Math.round(Number(n) * 100) / 100;
}

// Rows of one loan, in installment order, each with its live status and total. A loan that pays interest only (LoanInterest.gs) adds the
// payments to come, worked out: the next ones, or up to `until` when that is further.
function loanInstallmentsOf_(loanId, until) {
  var stored = storedInstallmentsOf_(loanId);
  var terms = loanInterestTerms_(loanId);
  return terms.length ? interestInstallments_(loanId, terms, stored, until) : stored;
}

function storedInstallmentsOf_(loanId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('Loan Installments')) return [];
  var mine = getAllRows('Loan Installments').filter(function (r) { return r.loan_id === loanId; });
  if (!mine.length) return [];
  var backed = {};
  getAllRows('Settlements').forEach(function (s) { if (s.transfer_entry_id && !s.offset_loan_id) backed[s.transfer_entry_id] = true; });
  var today = bankToday_();
  var extras = getEntriesByIds_(mine.filter(function (r) { return !(Number(r.principal) > 0.004) && r.paid_date && !backed[r.transfer_entry_id]; })
    .map(function (r) { return r.transfer_entry_id; }));
  return mine
    .map(function (r) {
      var principal = Number(r.principal) || 0, interest = Number(r.interest) || 0, fees = Number(r.fees) || 0;
      // An interest-only installment (a grace period) repays nothing: it is paid while its expense entry (kept in transfer_entry_id) exists.
      var paid = !!(r.transfer_entry_id && (backed[r.transfer_entry_id] || (principal <= 0.004 && r.paid_date && extras[r.transfer_entry_id])));
      return {
        id: r.id, loan_id: r.loan_id, number: Number(r.number), due_date: String(r.due_date),
        principal: principal, interest: interest, fees: fees, total: bankRound_(principal + interest + fees),
        paid: paid, paid_date: paid ? String(r.paid_date || '') : '', transfer_entry_id: paid ? r.transfer_entry_id : '',
        interest_due: paid ? Number(r.interest_due) || 0 : 0,   // interest only: the whole interest of a period paid in part (LoanInterest.gs)
        withholding: paid ? Number(r.withholding) || 0 : 0,   // the part of the interest kept for the tax office (a company's loan)
        status: paid ? 'paid' : (String(r.due_date) < today ? 'overdue' : 'due')
      };
    })
    .sort(function (a, b) { return a.number - b.number; });
}

// How many installments the bank's schedule has: the LAST installment's own number, so a loan from before the app that starts at
// installment 7 reads "7 of 24" like the bank's papers (owner, 2026-11-08), not "1 of 18". The same as the row count otherwise.
function bankInstallmentCount_(rows) {
  return rows.reduce(function (n, r) { return Math.max(n, Number(r.number) || 0); }, 0);
}

// loan id -> { count, paid, next_due, next_total }: what the person's screen shows on a loan that has a schedule. A loan that pays
// interest only adds { interest: true, late, late_count } (its overdue interest); its next payment is the next one not overdue.
function loanScheduleSummaries_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('Loan Installments')) return {};
  var ids = {}, interest = {};
  loanInterestRows_().forEach(function (t) { ids[t.loan_id] = true; interest[t.loan_id] = true; });
  getAllRows('Loan Installments').forEach(function (r) { ids[r.loan_id] = true; });
  var out = {};
  Object.keys(ids).forEach(function (loanId) {
    var rows = loanInstallmentsOf_(loanId);
    var open = rows.filter(function (r) { return !r.paid; });
    var count = bankInstallmentCount_(rows);
    out[loanId] = {
      count: count, paid: count - open.length,   // (installments paid before the app count as paid)
      next_due: open.length ? open[0].due_date : '', next_total: open.length ? open[0].total : 0, next_number: open.length ? open[0].number : 0,   // (the loan screen's "Pay installment n" button)
      overdue: open.some(function (r) { return r.status === 'overdue'; })
    };
    if (interest[loanId]) {
      var late = open.filter(function (r) { return r.status === 'overdue' && r.interest > 0.004; });
      var next = open.filter(function (r) { return r.status !== 'overdue'; })[0];
      Object.assign(out[loanId], { interest: true, late_count: late.length, late: bankRound_(late.reduce(function (n, r) { return n + r.interest; }, 0)),
        next_due: next ? next.due_date : '', next_total: next ? next.total : 0 });
    }
  });
  return out;
}

// Checks a list of {due_date, principal, interest, fees} and returns it cleaned. `principalTotal` is what the principals must add up to.
function cleanInstallments_(list, principalTotal) {
  if (!Array.isArray(list) || !list.length) throw new Error(tr_('bank.noInstallments'));
  var sum = 0;
  var out = list.map(function (r) {
    var principal = bankRound_(r && r.principal), interest = bankRound_((r && r.interest) || 0), fees = bankRound_((r && r.fees) || 0);
    if (!r || !r.due_date || principal < 0 || interest < 0 || fees < 0 || !(principal + interest + fees > 0)) throw new Error(tr_('bank.installmentBad'));
    sum += principal;
    return { due_date: String(r.due_date), principal: principal, interest: interest, fees: fees };
  });
  if (Math.abs(sum - principalTotal) > 0.011) {
    throw new Error(tr_('bank.principalMismatch', { sum: moneyFmt_(sum), amount: moneyFmt_(principalTotal) }));
  }
  out.sort(function (a, b) { return a.due_date < b.due_date ? -1 : (a.due_date > b.due_date ? 1 : 0); });
  return out;
}

function appendInstallmentRows_(loanId, rows, firstNumber) {
  rows.forEach(function (r, i) {
    appendRowObject('Loan Installments', {
      id: Utilities.getUuid(), loan_id: loanId, number: firstNumber + i, due_date: r.due_date,
      principal: r.principal, interest: r.interest, fees: r.fees, transfer_entry_id: '', paid_date: ''
    });
  });
}

// The loan's id comes from the request (saveIdOf_): sent again after a cut, the same loan is found and only what is missing is added.
// payload: { friend_id | friend_name, amount, currency, date, payment_method_id, description, installments: [{due_date, principal, interest, fees}],
//            opening?: true = a loan from before the app (no money entry, no account; `amount` is what is still owed and `installments` only
//            the ones still to pay), first_number?: the bank's number of the first installment sent (default 1) }
function saveBankLoan(payload) {
  var friendId = payload.friend_id;
  if (!friendId) {
    if (!String(payload.friend_name || '').trim()) throw new Error(tr_('err.pickFriend'));
  }
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  if (payload.interest) requireCompanyCopy_();
  var terms = payload.interest ? cleanLoanInterest_(payload.interest, payload.date) : null;   // interest only (LoanInterest.gs): no installments
  var rows = terms ? [] : cleanInstallments_(payload.installments, bankRound_(payload.amount));   // checked first: nothing is created when it is wrong
  var opening = payload.opening === true || payload.opening === 'true' || payload.opening === 1 || payload.opening === '1';
  var firstNumber = Math.max(1, Math.round(Number(payload.first_number) || 1));
  // A lender's loan to a company (Business 2, piece 3; `lender: true` comes from a company copy): the person is a "lender", and the
  // loan belongs to the company and, optionally, a project. Only while the pack is on; a bank's loan stays as it was.
  var asLender = !!payload.lender && businessOn_();
  if (!friendId) friendId = addFriend(asLender ? { name: payload.friend_name, role: 'lender' } : { name: payload.friend_name }).id;
  else if (asLender) markLender_(friendId);
  var saveId = saveIdOf_(payload);
  if (terms) {
    checkMoneyFields_(payload);
    var open = (saveId && getAllRows('Loans').find(function (l) { return l.id === saveId; })) || createLoan_({
      id: saveId,  // (not addLoan: a loan with no return date must not get its automatic one)
      friend_id: friendId, direction: 'i_owe_them', origin: 'cash', amount: bankRound_(payload.amount), currency: String(payload.currency || homeCurrency_()).toUpperCase(),
      date: payload.date, due_date: terms.end_date, payment_method_id: opening ? '' : (payload.payment_method_id || ''), description: payload.description || '',
      opening: opening, project_id: projectIdForLoan_(payload.project_id), company_id: companyIdForLoan_(payload.company_id, payload.project_id)
    });
    writeLoanInterest_(open, terms);
    return { loan: open, installments: loanInstallmentsOf_(open.id) };
  }
  var loan = addLoan({
    client_id: saveId,
    friend_id: friendId, direction: 'i_owe_them', amount: bankRound_(payload.amount), currency: payload.currency,
    date: payload.date, due_date: rows[rows.length - 1].due_date, payment_method_id: opening ? '' : payload.payment_method_id,
    description: payload.description, opening: opening, project_id: payload.project_id, company_id: payload.company_id
  });
  ensureLoanInstallmentsSheet_();
  var have = saveId ? loanInstallmentsOf_(loan.id).length : 0;   // the first try's, written in order
  appendInstallmentRows_(loan.id, rows.slice(have), firstNumber + have);
  return { loan: loan, installments: loanInstallmentsOf_(loan.id) };
}

// The company a loan belongs to ('' = personal): its own, else its project's.
function loanCompanyOf_(loanId) {
  var loan = getAllRows('Loans').find(function (l) { return l.id === loanId; });
  if (!loan) return '';
  if (loan.company_id) return String(loan.company_id);
  var project = loan.project_id ? projectById_(loan.project_id) : null;
  return project ? String(project.company_id || '') : '';
}

// A plain friend who lends to the company becomes a lender (a client, supplier or partner keeps their role).
function markLender_(friendId) {
  var f = getAllRows('Friends').find(function (x) { return x.id === friendId; });
  if (!f || friendRoleOf_(f) !== 'friend' || f.trip_id) return;
  ensureBusinessSheets_();
  var sheet = getSheet('Friends');
  var headers = getHeaders(sheet);
  setCellByRow_(sheet, headers, findRowIndexById(sheet, headers, friendId), 'role', 'lender');
}

// ---- The withholding on a lender's interest (Business 2, piece 3; owner's choice 2026-11-22: "a debt with SUNAT") ----
// The company pays the lender the interest MINUS a part it keeps for the tax office. The interest expense is the gross amount; the part
// kept is money the company now OWES the tax office: an ordinary loan "I owe them" to a person named SUNAT (role lender), on the same
// company / project, whose own transfer puts that part back in the account. So the account drops by what really left (net), the
// interest is counted once, and paying the tax office later is a repayment of that debt (Needs review → repayment), never an expense.
function withholdingPersonId_() {
  var name = tr_('bank.withholdingPerson');
  var f = getAllRows('Friends').find(function (x) { return !x.trip_id && String(x.name).trim().toLowerCase() === name.toLowerCase(); });
  if (f) { markLender_(f.id); return f.id; }
  return addFriend({ name: name, role: 'lender' }).id;
}

// The withholding debts of the payment an entry belongs to (its interest expense, or the money movement of its capital): [loan].
// Deleting that payment takes them along (testers 2.119.2, Andrés: the debt with SUNAT and its money stayed behind).
// `loans` (when the caller already holds them): with no debt of a company or project among them there is nothing to look for, and the
// installments are not read at all (every delete of a plain entry passes here).
function withholdingsOfEntry_(entryId, loans) {
  if (loans && !loans.some(function (l) { return l.direction === 'i_owe_them' && (l.company_id || l.project_id); })) return [];
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Loan Installments')) return [];
  var rows = getAllRows('Loan Installments').filter(function (r) { return r.withholding_loan_id; });
  if (!rows.length) return [];
  var backing = {};
  backing[String(entryId)] = true;
  getAllRows('Settlements').forEach(function (s) { if (String(s.gap_entry_id || '') === String(entryId) && s.transfer_entry_id) backing[String(s.transfer_entry_id)] = true; });
  var held = {};
  rows.forEach(function (r) { if (backing[String(r.transfer_entry_id)]) held[String(r.withholding_loan_id)] = true; });
  return Object.keys(held).length ? getAllRows('Loans').filter(function (l) { return held[String(l.id)] === true; }) : [];
}
// Already paid to SUNAT (even in part): the payment cannot go until that one does.
function refuseWithholdingPaid_(held) {
  if (!held.length) return;
  var ids = {};
  held.forEach(function (l) { ids[l.id] = true; });
  if (getAllRows('Settlements').some(function (s) { return ids[s.loan_id]; })) throw new Error(tr_('bank.withholdingAlreadyPaid'));
}
function dropWithholdings_(held) {
  held.forEach(function (l) { if (getAllRows('Loans').some(function (x) { return x.id === l.id; })) deleteLoan(l.id); });
}
function withheldTotal_(held) { return bankRound_(held.reduce(function (n, l) { return n + Number(l.amount); }, 0)); }

function getLoanSchedule(payload) {
  var loan = getAllRows('Loans').find(function (l) { return l.id === payload.loan_id; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  var rows = loanInstallmentsOf_(loan.id);
  var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  // what is still owed counts EVERYTHING repaid on the loan (installments and early payments), not just the paid installments
  var paidPrincipal = getAllRows('Settlements').filter(function (st) { return st.loan_id === loan.id; }).reduce(function (n, st) { return n + Number(st.amount); }, 0);
  return {
    loan: { id: loan.id, amount: Number(loan.amount), currency: loan.currency, date: loan.date, description: loan.description || '', friend_id: loan.friend_id, friend_name: friend ? friend.name : '', payment_method_id: loan.payment_method_id || '', opening: isOpeningLoan_(loan),
      company_id: loanCompanyOf_(loan.id), project_id: String(loan.project_id || '') },   // (the installment window starts on the account it arrived in)
    installments: rows,
    withholding_rate: loanCompanyOf_(loan.id) && isCompanyCopy_() ? lastWithholdingRate_(loan.friend_id) : 0,   // proposed on the next payment
    interest: loanInterestInfo_(loan, rows),   // a loan that pays interest only (LoanInterest.gs); null otherwise
    remaining_principal: bankRound_(Number(loan.amount) - paidPrincipal),
    // A company's loan: what was kept for the tax office on installments paid this month (Business 2, piece 3). 0 otherwise.
    withheld_month: bankRound_(rows.reduce(function (n, r) { return n + (r.paid && String(r.paid_date).substring(0, 7) === bankToday_().substring(0, 7) ? r.withholding : 0); }, 0)),
    totals: {
      principal: bankRound_(rows.reduce(function (n, r) { return n + r.principal; }, 0)),
      interest: bankRound_(rows.reduce(function (n, r) { return n + r.interest; }, 0)),
      fees: bankRound_(rows.reduce(function (n, r) { return n + r.fees; }, 0))
    }
  };
}

// Replaces the installments NOT yet paid (paid ones stay as they are). The principals of paid + new rows must still add up to the loan.
// payload: { loan_id, installments: [{due_date, principal, interest, fees}] }
function saveLoanSchedule(payload) {
  var loan = getAllRows('Loans').find(function (l) { return l.id === payload.loan_id; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  if (loanInterestTerms_(loan.id).length) throw new Error(tr_('interest.notThisLoan'));
  ensureLoanInstallmentsSheet_();
  var existing = loanInstallmentsOf_(loan.id);
  var paid = existing.filter(function (r) { return r.paid; });
  var paidPrincipal = paid.reduce(function (n, r) { return n + r.principal; }, 0);
  var left = bankRound_(Number(loan.amount) - paidPrincipal);
  var rows = left > 0.004 ? cleanInstallments_(payload.installments, left)
    : (function () { if (payload.installments && payload.installments.length) throw new Error(tr_('bank.principalMismatch', { sum: moneyFmt_(0), amount: moneyFmt_(0) })); return []; })();
  var keep = {};
  paid.forEach(function (r) { keep[r.id] = true; });
  deleteRowsWhere_('Loan Installments', function (r) { return r.loan_id === loan.id && !keep[r.id]; });
  // the numbering goes on from the last paid one; with none paid yet, from the first one on file (a loan from before the app starts at 7)
  var firstOnFile = existing.length ? existing.reduce(function (n, r) { return Math.min(n, r.number); }, Infinity) : 1;
  var maxPaid = paid.length ? paid.reduce(function (n, r) { return Math.max(n, r.number); }, 0) : firstOnFile - 1;
  appendInstallmentRows_(loan.id, rows, maxPaid + 1);
  return getLoanSchedule({ loan_id: loan.id });
}

// Records an installment as paid: the principal is a repayment of the loan (a transfer entry + a settlement), the interest and
// fees are ONE linked expense entry. payload: { id, date, payment_method_id, principal?, interest?, fees?, category_id? } — the numbers
// default to the schedule's; what the bank really charged can be typed over them, and is kept on the installment.
function recordInstallment(payload) {
  ensureLoanInstallmentsSheet_();
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsGapColumn_();
  ensureSettlementsLimitedColumn_();
  var toCome = /^i:/.test(String(payload.id || ''));   // a payment of a loan that pays interest only: its row is made below, once all is checked
  var row = toCome ? interestPaymentFor_(payload.id) : getAllRows('Loan Installments').find(function (r) { return r.id === payload.id; });
  if (!row) throw new Error(tr_('bank.noSchedule'));
  var live = toCome ? row : loanInstallmentsOf_(row.loan_id).find(function (r) { return r.id === row.id; });
  if (!live) throw new Error(tr_('bank.noSchedule'));
  if (live.paid) throw new Error(tr_('bank.alreadyPaid'));
  var loan = getAllRows('Loans').find(function (l) { return l.id === row.loan_id; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  var principal = payload.principal !== undefined && payload.principal !== '' ? bankRound_(payload.principal) : live.principal;
  var interest = payload.interest !== undefined && payload.interest !== '' ? bankRound_(payload.interest) : live.interest;
  var fees = payload.fees !== undefined && payload.fees !== '' ? bankRound_(payload.fees) : live.fees;
  if (principal < 0 || interest < 0 || fees < 0 || !(principal + interest + fees > 0)) throw new Error(tr_('err.validAmount'));
  // An installment is never paid in part (testers 2.119.2: the capital left over had no row to pay it, and Projections left it out).
  // Another agreed amount is changed in the schedule first; the interest and fees can be whatever was really charged.
  if (!toCome && live.principal - principal > 0.004) throw new Error(tr_('pay.installmentShort', { cur: loan.currency, amount: moneyFmt_(bankRound_(live.principal - principal)) }));
  // The part of the interest the company keeps for the tax office (a lender's loan only; never more than the interest).
  var withholding = businessOn_() && loanCompanyOf_(row.loan_id) && Number(payload.withholding) > 0 ? bankRound_(payload.withholding) : 0;
  if (withholding - interest > 0.004) throw new Error(tr_('bank.withholdingTooBig'));
  var settled = getAllRows('Settlements').filter(function (s) { return s.loan_id === loan.id; })
    .reduce(function (n, s) { return n + Number(s.amount); }, 0);
  var room = bankRound_(Number(loan.amount) - settled);
  if (principal - room > 0.004) throw new Error(tr_('bank.moreThanOwed', { cur: loan.currency, amount: moneyFmt_(room) }));

  var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  var count = bankInstallmentCount_(loanInstallmentsOf_(loan.id));
  var what = loan.description || (friend ? friend.name : '');
  if (toCome) row = interestRowToRecord_(live);
  var words = function (key) { return toCome ? tr_(key + 'Interest', { date: live.due_date, what: what }) : tr_(key, { n: live.number, count: count, what: what }); };
  // no principal (a grace period, interest only): no repayment and no transfer, only the expense below
  var transfer = principal > 0.004 ? createTransferEntry_({
    date: payload.date, amount: principal, currency: loan.currency, payment_method_id: payload.payment_method_id,
    description: words('bank.installmentDesc')
  }) : null;
  var extra = bankRound_(interest + fees);
  var extraId = '';
  if (extra > 0.004) {
    var extraEntry = createOverpaymentEntry_('expense', Object.assign({
      friend_id: loan.friend_id, amount: extra, currency: loan.currency, date: payload.date, payment_method_id: payload.payment_method_id,
      category_id: payload.category_id || '', pending: !payload.category_id,
      description: words('bank.extraDesc'),
      project_id: loan.project_id || '', company_id: loan.company_id || ''   // a company's loan: its interest is the company's expense
    }, companyOfLoans_([loan])));
    extraId = extraEntry.id;
  }
  if (transfer) {
    recordSettlementRow_(loan.id, payload.date, principal, payload.payment_method_id || '', '', transfer.id, true, extraId);
    updateLoanStatusFromSettlements_(loan.id);
  }
  var backingId = transfer ? transfer.id : extraId;
  // The withholding: a debt with the tax office whose own transfer brings that part back into the account (see withholdingPersonId_).
  var withholdingLoanId = '', heldEntryId = '';
  if (withholding > 0.004) {
    var held = addLoan({
      friend_id: withholdingPersonId_(), direction: 'i_owe_them', amount: withholding, currency: loan.currency, date: payload.date,
      due_date: '', payment_method_id: payload.payment_method_id || '', project_id: loan.project_id || '', company_id: loan.company_id || '',
      description: words('bank.withholdingDesc')
    });
    withholdingLoanId = held.id;
    heldEntryId = held.transfer_entry_id;
  }
  if (loan.company_id) markLoanPayment_([transfer ? transfer.id : '', extraId, heldEntryId], payload.pay_id || newLoanPayId_(false));   // one debit for the bank (LoanPayments.gs)

  var sheet = getSheet('Loan Installments');
  var headers = getHeaders(sheet);
  var idx = findRowIndexById(sheet, headers, row.id);
  setCellByRow_(sheet, headers, idx, 'principal', principal);
  setCellByRow_(sheet, headers, idx, 'interest', interest);
  setCellByRow_(sheet, headers, idx, 'fees', fees);
  setCellByRow_(sheet, headers, idx, 'transfer_entry_id', backingId);
  setCellByRow_(sheet, headers, idx, 'paid_date', payload.date);
  // Interest only: less than the period's interest leaves the rest due, unless the person said this settles it (`settled`).
  var partOf = toCome && live.interest > 0.004 && !payload.settled && (live.interest_due > 0.004 || live.interest - interest > 0.004) ? (live.interest_due || live.interest) : '';
  if (partOf || row.interest_due) {
    ensureColumn_('Loan Installments', 'interest_due');
    sheet = getSheet('Loan Installments'); headers = getHeaders(sheet); idx = findRowIndexById(sheet, headers, row.id);
    setCellByRow_(sheet, headers, idx, 'interest_due', partOf);
  }
  if (withholding > 0.004 || row.withholding) {
    ['withholding', 'withholding_loan_id'].forEach(function (c) { ensureColumn_('Loan Installments', c); });
    sheet = getSheet('Loan Installments'); headers = getHeaders(sheet); idx = findRowIndexById(sheet, headers, row.id);
    setCellByRow_(sheet, headers, idx, 'withholding', withholding || '');
    setCellByRow_(sheet, headers, idx, 'withholding_loan_id', withholdingLoanId);
  }
  return { installment: loanInstallmentsOf_(loan.id).find(function (r) { return r.id === row.id; }), transfer_entry_id: transfer ? transfer.id : '', extra_entry_id: extraId,
    withholding_loan_id: withholdingLoanId };
}

// An EARLY payment (prepago, owner's request, 2026-10-29): extra principal paid ahead of the schedule, with an optional prepayment fee
// (default 0). Like an installment it is a repayment of the loan (transfer entry + settlement) plus ONE linked expense (the fee).
// The installments not yet paid are then adjusted: mode 'shorten' (the DEFAULT) keeps each installment and drops the principal from the
// LAST ones (a row emptied is removed, with its interest and fees); mode 'reduce' keeps the number of installments and shrinks every
// unpaid one (principal and interest in proportion — an estimate, to be typed over with the bank's own numbers). Paying everything that
// is owed removes all unpaid installments and the loan is repaid.
// payload: { loan_id, date, payment_method_id, principal, fee?, category_id?, mode? }
function recordEarlyPayment(payload) {
  ensureLoanInstallmentsSheet_();
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsGapColumn_();
  ensureSettlementsLimitedColumn_();
  var loan = getAllRows('Loans').find(function (l) { return l.id === payload.loan_id; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  var mode = payload.mode === 'reduce' ? 'reduce' : 'shorten';
  var principal = bankRound_(payload.principal);
  var fee = bankRound_(payload.fee || 0);
  if (!(principal > 0)) throw new Error(tr_('bank.earlyNothing'));
  if (fee < 0) throw new Error(tr_('err.validAmount'));
  var settled = getAllRows('Settlements').filter(function (s) { return s.loan_id === loan.id; })
    .reduce(function (n, s) { return n + Number(s.amount); }, 0);
  var room = bankRound_(Number(loan.amount) - settled);
  if (principal - room > 0.004) throw new Error(tr_('bank.moreThanOwed', { cur: loan.currency, amount: moneyFmt_(room) }));

  var nextInterest = Number(payload.new_interest) > 0 && principal < room - 0.004 ? interestAfterReturn_(loan, String(payload.date), payload.new_interest) : null;

  var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  var what = loan.description || (friend ? friend.name : '');
  var transfer = createTransferEntry_({
    date: payload.date, amount: principal, currency: loan.currency, payment_method_id: payload.payment_method_id,
    description: tr_('bank.earlyDesc', { what: what })
  });
  var feeId = '';
  if (fee > 0.004) {
    feeId = createOverpaymentEntry_('expense', Object.assign({
      friend_id: loan.friend_id, amount: fee, currency: loan.currency, date: payload.date, payment_method_id: payload.payment_method_id,
      category_id: payload.category_id || '', pending: !payload.category_id, description: tr_('bank.earlyFeeDesc', { what: what })
    }, companyOfLoans_([loan]))).id;   // (a company copy: a company loan's fee is the company's)
  }
  recordSettlementRow_(loan.id, payload.date, principal, payload.payment_method_id || '', '', transfer.id, true, feeId);
  if (loan.company_id) markLoanPayment_([transfer.id, feeId], payload.pay_id || newLoanPayId_(false));
  updateLoanStatusFromSettlements_(loan.id);

  // A loan that pays interest only: the payments to come follow the capital by themselves; a fixed amount changes to the one typed, from
  // the first period that begins after this payment.
  var terms = loanInterestTerms_(loan.id);
  if (terms.length) {
    if (nextInterest) writeLoanInterest_(loan, nextInterest);
    return { schedule: getLoanSchedule({ loan_id: loan.id }), transfer_entry_id: transfer.id, fee_entry_id: feeId };
  }

  // The installments not yet paid, RECALCULATED on what is still owed (owner's request, 2026-10-29). The rate is not stored: the TEA
  // is worked out from the schedule itself (the first unpaid installment's interest over the principal still owed before it, over
  // the real days since the previous date, 360-day year), so it follows whatever the bank's own schedule says. Interest is then the
  // TEA over the real days on the balance of each installment.
  var after = bankRound_(room - principal);
  var open = loanInstallmentsOf_(loan.id).filter(function (r) { return !r.paid; });
  var sheet = getSheet('Loan Installments');
  var headers = getHeaders(sheet);
  var all = loanInstallmentsOf_(loan.id);
  var firstOpen = open.length ? all.findIndex(function (r) { return r.id === open[0].id; }) : -1;
  var prevDate = firstOpen > 0 ? all[firstOpen - 1].due_date : String(loan.date || '').slice(0, 10);
  var plan = recalculateInstallmentsAfterEarly_(open, after, mode, prevDate);
  plan.forEach(function (item) {
    var rowIndex = findRowIndexById(sheet, headers, item.id);
    setCellByRow_(sheet, headers, rowIndex, 'principal', item.principal);
    setCellByRow_(sheet, headers, rowIndex, 'interest', item.interest);
  });
  var keep = {};
  plan.forEach(function (item) { keep[item.id] = true; });
  var removeIds = {};
  open.forEach(function (r) { if (!keep[r.id]) removeIds[r.id] = true; });
  if (Object.keys(removeIds).length) deleteRowsWhere_('Loan Installments', function (r) { return removeIds[r.id]; });
  return { schedule: getLoanSchedule({ loan_id: loan.id }), transfer_entry_id: transfer.id, fee_entry_id: feeId };
}


// Days between two ISO dates (actual days; interest counts them on a 360-day year).
function bankDaysBetween_(a, b) {
  var pa = String(a).slice(0, 10).split('-').map(Number);
  var pb = String(b).slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}

// Some lenders charge the same rate every period, whatever its days (I = 2% of the balance each month). Then the interest of every
// installment is that rate on the balance before it, to the cent, while counting days does not give their figures (testers, 2026-12-29:
// after an early payment the app's schedule moved away from the lender's by cents every month). 0 = it counts days, as banks do.
function flatPeriodRate_(open, before, byDays) {
  if (!(before > 0) || !(open[0].interest > 0) || open.length < 2) return 0;
  var r = open[0].interest / before, balance = before, daysFit = true;
  for (var i = 0; i < open.length; i++) {
    if (Math.abs(open[i].interest - r * balance) > 0.02) return 0;
    if (Math.abs(open[i].interest - byDays(balance, i)) > 0.02) daysFit = false;
    balance -= open[i].principal;
  }
  return daysFit ? 0 : r;
}

// What the unpaid installments (`open`, in order, before the early payment) become once only `after` of principal is left.
// Returns [{ id, principal, interest }] for the rows that stay; rows not returned are removed. Fees stay as they are.
// `prevDate` is the date before the first unpaid installment (the previous installment's due date, or the loan date); interest is
// the TEA over the real days between dates on a 360-day year, the TEA being the one the first unpaid row implies.
// A schedule with one flat rate per period (flatPeriodRate_) keeps that rate instead of counting days.
//  - 'shorten' (default): every installment keeps its own amount (principal + interest); interest is the rate on the balance, so more
//    of each goes to principal and the loan ends sooner. The last row takes whatever is left.
//  - 'reduce': the same number of installments, each one smaller (an annuity on the new balance).
function recalculateInstallmentsAfterEarly_(open, after, mode, prevDate) {
  if (after <= 0.004 || !open.length) return [];
  var before = open.reduce(function (n, r) { return n + r.principal; }, 0);
  var daysOf = function (i) {
    var from = i === 0 ? prevDate : open[i - 1].due_date;
    var d = from ? bankDaysBetween_(from, open[i].due_date) : 0;
    return d > 0 ? d : 30;
  };
  var rate = before > 0 && open[0].interest > 0 ? Math.pow(1 + open[0].interest / before, 360 / daysOf(0)) - 1 : 0;
  var grow = function (days) { return Math.pow(1 + rate, days / 360); };
  var byDays = function (owed, i) { return owed * (grow(daysOf(i)) - 1); };
  var flat = flatPeriodRate_(open, before, byDays);
  var out = [];
  var balance = after;
  var n = open.length;
  // interest-only rows (a grace period) stay interest-only; the annuity of 'reduce' spreads over the amortizing rows only
  var lastAmortizing = -1, firstAmortizing = -1;
  open.forEach(function (r, idx) {
    if (r.principal > 0.004) { lastAmortizing = idx; if (firstAmortizing < 0) firstAmortizing = idx; }
  });
  var payment = 0;
  if (mode === 'reduce' && firstAmortizing >= 0) {
    var originDate = firstAmortizing === 0 ? prevDate : open[firstAmortizing - 1].due_date;
    var amortizing = 0, factor = 0;
    for (var k = firstAmortizing; k < n; k++) {
      if (open[k].principal <= 0.004) continue;
      amortizing++;
      factor += 1 / (flat ? Math.pow(1 + flat, k - firstAmortizing + 1) : grow(originDate ? Math.max(bankDaysBetween_(originDate, open[k].due_date), 1) : 30 * (k - firstAmortizing + 1)));
    }
    payment = rate > 0 ? after / factor : after / amortizing;
  }
  for (var i = 0; i < n && balance > 0.004; i++) {
    var interest = bankRound_(flat ? balance * flat : byDays(balance, i));
    if (open[i].principal <= 0.004) { out.push({ id: open[i].id, principal: 0, interest: interest }); continue; }
    var pay = mode === 'reduce' ? payment : open[i].principal + open[i].interest;
    var p = bankRound_(pay - interest);
    if (i === lastAmortizing || p >= balance - 0.004 || p <= 0) p = bankRound_(balance);
    out.push({ id: open[i].id, principal: p, interest: interest });
    balance = bankRound_(balance - p);
  }
  return out;
}

// ---- Projections: the installments still to pay (owner's request, 2026-11-04) ----------------------------------------------------
// Each UNPAID installment due in a period is "programmed", split the way recording it splits it: its interest + fees are an
// EXPENSE (in the category this loan's installments were filed under before, else "Interest", else "Bank fees", else "Other"),
// its principal is a LOAN payment (never an expense; Projections shows it on its own "Loans" line). Returns
// { expenses: [{ category_id, date, amount, currency, loan_id, description }], principal: [{ date, amount, currency, loan_id }] }.
function bankInstallmentsDue_(startDate, endDate) {
  var out = { expenses: [], principal: [] };
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('Loan Installments')) return out;
  var rows = getAllRows('Loan Installments').filter(function (r) { var d = String(r.due_date); return d >= startDate && d <= endDate; });
  var interestIds = {};
  loanInterestRows_().forEach(function (t) { interestIds[t.loan_id] = true; });
  if (!rows.length && !Object.keys(interestIds).length) return out;
  var loans = rowsById_(getAllRows('Loans'));
  var friends = rowsById_(getAllRows('Friends'));
  var lastCategory = bankInstallmentCategoryByLoan_();
  var fallback = bankInterestFallbackCategory_();
  var byLoan = interestIds;
  rows.forEach(function (r) { byLoan[r.loan_id] = true; });
  Object.keys(byLoan).forEach(function (loanId) {
    var loan = loans[loanId];
    if (!loan) return;
    var who = loan.description || (friends[loan.friend_id] ? friends[loan.friend_id].name : '');
    loanInstallmentsOf_(loanId, endDate).forEach(function (i) {
      if (i.paid || i.due_date < startDate || i.due_date > endDate) return;
      var cur = loan.currency || homeCurrency_();
      var extra = bankRound_(i.interest + i.fees);
      var cat = lastCategory[loanId] || fallback;
      if (extra > 0.004 && cat) out.expenses.push({ category_id: cat, date: i.due_date, amount: extra, currency: cur, loan_id: loanId, description: who });
      if (i.principal > 0.004) out.principal.push({ date: i.due_date, amount: i.principal, currency: cur, loan_id: loanId });
    });
  });
  return out;
}

// loan id -> the category of its most recent installment's interest entry (only a confirmed entry with a category counts).
function bankInstallmentCategoryByLoan_() {
  var out = {}, when = {};
  var entries = null;
  var take = function (loanId, entryId) {
    entries = entries || rowsById_(getAllRows('Entries'));
    var e = entries[entryId];
    if (!e || e.status !== 'confirmed' || !e.category_id || e.type !== 'expense') return;
    if (!when[loanId] || String(e.date) > when[loanId]) { when[loanId] = String(e.date); out[loanId] = e.category_id; }
  };
  // an interest-only payment has no repayment behind it: its expense is on the installment itself
  getAllRows('Loan Installments').forEach(function (r) { if (r.transfer_entry_id && !(Number(r.principal) > 0.004)) take(r.loan_id, r.transfer_entry_id); });
  getAllRows('Settlements').forEach(function (s) {
    if (s.gap_entry_id) take(s.loan_id, s.gap_entry_id);
  });
  return out;
}

// The category an installment's interest goes to when the loan has none yet: "Interest" (the "Paying off debt" pick), else "Bank fees",
// else "Other" (visible expense categories only).
function bankInterestFallbackCategory_() {
  var cats = getAllRows('Categories').filter(function (c) { return c.type === 'expense' && String(c.hidden || '') !== 'yes'; });
  var keyOf = function (c) { return String(c.key || categoryKeyFromName_(c.name)); };
  var pick = ['loan_interest', 'interest', 'bank_fees', 'other'].map(function (k) { return cats.find(function (c) { return keyOf(c) === k; }); }).filter(Boolean)[0];
  return pick ? pick.id : '';
}

// Entry ids of the interest + fees of bank-loan installments (and early-payment fees) already recorded. They are kept out of a
// category's "usual spending" series (ProjectionMethods.gs), exactly like payments explained by a programmed item: the schedule
// already says what comes next, so learning a monthly rate from them would count the next installment twice.
function bankInstallmentEntryIds_() {
  var out = {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('Loan Installments')) return out;
  var scheduled = {};
  getAllRows('Loan Installments').forEach(function (r) {
    scheduled[r.loan_id] = true;
    if (r.transfer_entry_id && Number(r.principal) <= 0.004) out[r.transfer_entry_id] = true;   // an interest-only installment's own expense
  });
  if (!Object.keys(scheduled).length) return out;   // no schedule: no repayment can count (skips a Settlements read)
  getAllRows('Settlements').forEach(function (s) { if (s.gap_entry_id && scheduled[s.loan_id]) out[s.gap_entry_id] = true; });
  return out;
}
