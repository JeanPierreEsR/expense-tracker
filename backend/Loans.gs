/**
 * Phase 5 — shared expenses, loans, and settlements. Entry Splits records
 * who besides the owner had part of a shared expense; Loans tracks the
 * resulting debt with each friend. See CLAUDE.md's "Entry Splits" and
 * "Loans" sections for the underlying rules this follows.
 */

// What can carry Entry Splits: an expense, and an income received in full that is partly a friend's (owner, 2026-11-28:
// each friend's part is a debt the person owes them; only the person's own share counts as income).
function typeCanSplit_(type) { return type === 'expense' || type === 'income'; }

// The person's own share of an entry: its amount less what friends have of it. A split typed BY HAND in the Sheet larger than
// its entry (testers 2026-11-28, #18) counts as the whole entry: the own share is never below zero (a negative own share turned
// Overview's figures upside down). A negative amount (a refund in the same month) keeps the plain difference.
function ownShareOf_(amount, splitSum) {
  var a = Number(amount) || 0, s = Number(splitSum) || 0;
  return a >= 0 ? Math.max(0, a - s) : a - s;
}

// "The split (…) is larger than the expense / income (…)."
function splitTooLargeMsg_(type, split, amount) {
  return tr_(type === 'income' ? 'loan.splitTooLargeIncome' : 'loan.splitTooLarge', { split: moneyFmt_(split), amount: moneyFmt_(amount) });
}

// The income category "Refunds" (Refunds.gs refundsCategory_), found without making or showing it.
function isRefundsCategoryId_(id) {
  if (!id) return false;
  return getAllRows('Categories').some(function (c) {
    return String(c.id) === String(id) && c.type === 'income' && (String(c.key || '') === 'refunds' || String(c.name) === 'Refunds' || String(c.name) === 'Reembolsos');
  });
}

function getEntrySplits(entryId) {
  return getAllRows('Entry Splits')
    .filter(function (s) { return s.entry_id === entryId; })
    .map(function (s) { return { friend_id: s.friend_id, amount: Number(s.amount) }; });
}

// Replaces whatever splits/loans this entry previously had with the new
// set — the same "recalculate from scratch" approach an exchange-rate
// edit uses (see CLAUDE.md), so editing a split never leaves a stale
// split row or a stale loan behind. `splits` is [{friend_id, amount}];
// an empty array is not just "nothing to split" — it's also how a
// friend-paid expense with the split toggle left off gets its loan: with
// no splits at all, own_share is the FULL amount (see below), so this
// still has to run the loan logic even when there's no Entry Splits row
// to write.
function saveEntrySplits(entryId, splits) {
  var entry = getEntryById_(entryId);
  if (!entry) throw new Error(tr_('err.entryNotFound'));
  if (incomeIsWaiting_(entry)) return { splits: [] };   // its only debt is the "not received yet" one (IncomeWaiting.gs), never rebuilt from splits
  if (String(entry.refund_of || '')) return { splits: [] };   // a refund is never split; its only debt (money back on a friend's card) is kept as made (Refunds.gs)

  // A loan that already has a repayment against it can't be deleted (that
  // would silently lose the repayment), so it is reused in place below
  // instead of being re-created — otherwise the friend would owe the old
  // loan AND a brand-new full one.
  splits = (splits || []).filter(function (s) { return s.friend_id && Number(s.amount) > 0; });
  // No split any more -> the bill behind it (EntryBills.gs) has nothing left
  // to explain.
  if (!splits.length) deleteEntryBill_(entryId);
  var requestedTotal = splits.reduce(function (sum, s) { return sum + Number(s.amount); }, 0);
  if (splits.length && !typeCanSplit_(entry.type)) throw new Error(tr_('split.onlyExpenseIncome'));
  // A company's or project's income stays whole (cash basis, principle 9): it is never split with friends.
  if (splits.length && entry.type === 'income' && (String(entry.project_id || '') || String(entry.company_id || ''))) throw new Error(tr_('income.splitNoBusiness'));
  if (requestedTotal > Number(entry.amount) + 0.005) {
    throw new Error(splitTooLargeMsg_(entry.type, requestedTotal, Number(entry.amount)));
  }

  // The optional due date of the debts (owner's request, 2026-10-29): the app sends one `due_date` on the splits ('' = none).
  // Nothing sent (a Telegram edit, an older phone) keeps the date the entry's debts already have, per friend and direction.
  var dueSent = null;
  splits.forEach(function (s) { if (dueSent === null && s.due_date !== undefined && s.due_date !== null) dueSent = splitDueDate_(s.due_date); });
  var priorDue = {};
  getAllRows('Loans').forEach(function (l) {
    if (l.origin === 'entry' && l.entry_id === entryId && l.due_date) priorDue[l.friend_id + '|' + l.direction] = String(l.due_date);
  });
  var dueFor = function (friendId, direction) { return dueSent !== null ? dueSent : (priorDue[friendId + '|' + direction] || ''); };

  // Money already back on this purchase must fit the new division (Refunds.gs): refused here, before anything is written.
  if (entry.type === 'expense') refundResplitCheck_(entry, splits);

  var reusable = settledEntryLoans_(entryId);
  deleteEntrySplitsAndLoansForEntry_(entryId, true);

  if (splits.length) {
    splits.forEach(function (s) {
      appendRowObject('Entry Splits', { id: Utilities.getUuid(), entry_id: entryId, friend_id: s.friend_id, amount: Number(s.amount) });
    });
  }

  var splitTotal = splits.reduce(function (sum, s) { return sum + Number(s.amount); }, 0);
  var ownShare = Number(entry.amount) - splitTotal;
  var basis = entryDebtBasis_(entry);
  var debtAmount = basis.amount;
  var debtCurrency = basis.currency;
  var projectId = businessOn_() ? String(entry.project_id || '') : '';   // Business pack: the debt belongs to the entry's project
  // Business 2 piece 7 (company copies only): the debt also carries the entry's company, even with no project ("paid by the partner").
  var companyId = isCompanyCopy_() ? companyIdForLoan_(entry.company_id, entry.project_id) : '';

  if (entry.type === 'income') {
    // An income received in full, part of it a friend's: the person owes each friend their part. Its paid_by is who paid
    // (a payor), never part of the debt.
    splits.forEach(function (s) {
      upsertEntryLoan_(reusable, {
        friend_id: s.friend_id,
        direction: 'i_owe_them',
        origin: 'entry',
        project_id: '',
        company_id: '',
        entry_id: entryId,
        amount: debtAmount(s.amount),
        currency: debtCurrency,
        charged: basis.charged(s.amount),
        date: entry.date,
        due_date: dueFor(s.friend_id, 'i_owe_them'),
        description: entry.description || tr_('label.sharedIncome')
      });
    });
  } else if (entry.paid_by === 'me') {
    // Owner paid — every friend in the split owes the owner their share.
    // Nothing to do here when splits is empty (a plain, fully-owned
    // expense — no one else involved).
    splits.forEach(function (s) {
      upsertEntryLoan_(reusable, {
        friend_id: s.friend_id,
        direction: 'they_owe_me',
        origin: 'entry',
        project_id: projectId,
        company_id: companyId,
        entry_id: entryId,
        amount: debtAmount(s.amount),
        currency: debtCurrency,
        charged: basis.charged(s.amount),
        date: entry.date,
        due_date: dueFor(s.friend_id, 'they_owe_me'),
        description: entry.description || ''
      });
    });
  } else if (ownShare > 0.004 && entry.type !== 'income') {   // an income's paid_by is who paid the owner, never a debt the owner has
    // A friend paid — only that friend gets a loan, for the owner's own
    // remaining share. With no splits at all, that's the full amount: a
    // friend-paid expense the owner didn't explicitly split with anyone
    // else is 100% the owner's, by default — no separate split entry
    // needed just to say so. A second, non-paying friend in the split (a
    // group the payer covered) got a split row above for the math, but no
    // loan of their own — what they owe the payer is a debt between the
    // two of them, outside this app's scope (see CLAUDE.md's "Loan scope
    // is owner-centric").
    upsertEntryLoan_(reusable, {
      friend_id: entry.paid_by,
      direction: 'i_owe_them',
      origin: 'entry',
      project_id: projectId,
      company_id: companyId,
      entry_id: entryId,
      amount: ownShare,
      currency: entry.currency,
      date: entry.date,
      due_date: dueFor(entry.paid_by, 'i_owe_them'),
      description: entry.description || ''
    });
  }

  // Any repaid loan that no longer matches the new split (e.g. that friend
  // was removed from it) keeps its repayment history but stops being
  // linked to this entry.
  reusable.forEach(function (l) {
    if (!l.used) updateRowFields_('Loans', l.id, { entry_id: '' });
  });
  // A refund recorded before this split: the friends' part of it becomes what the person owes them (Refunds.gs).
  if (entry.type === 'expense') moveRefundExcessToFriends_(entryId);

  return { splits: splits };
}

// Charged in another currency than what was paid (Charges.gs): the split follows the charge, the debt stays in what was paid.
// { amount(share), currency }: what a friend's share of this entry is owed as, before any trip group's debt currency.
function entryDebtBasis_(entry) {
  var paidTotal = Number(entry.paid_amount) > 0 && entry.paid_currency ? Number(entry.paid_amount) : 0;
  return {
    amount: function (amount) { return paidTotal ? Math.round(Number(amount) * paidTotal / Number(entry.amount) * 100) / 100 : Number(amount); },
    currency: paidTotal ? String(entry.paid_currency) : entry.currency,
    // The same share as the card charged it (a split is in the charged currency): a trip group that keeps its debts in that
    // currency takes this exact figure instead of converting what was paid at the month's rate (owner, 2026-12-09).
    charged: function (amount) { return paidTotal ? { amount: Number(amount), currency: String(entry.currency) } : null; }
  };
}

// The debt a loan made from an entry's split would have in its own currency, worked out again from the entry and its splits
// (the same rules as saveEntrySplits): { amount, currency }, or null when the entry or the split is gone.
function entryLoanNatural_(loan) {
  var entry = getEntryById_(String(loan.entry_id || ''));
  if (!entry) return null;
  var splits = getAllRows('Entry Splits').filter(function (s) { return s.entry_id === entry.id; });
  if (loan.direction === 'i_owe_them' && entry.type !== 'income') {
    if (entry.paid_by !== loan.friend_id) return null;
    var splitTotal = splits.reduce(function (sum, s) { return sum + Number(s.amount); }, 0);
    return { amount: Number(entry.amount) - splitTotal, currency: entry.currency };
  }
  var mine = splits.find(function (s) { return s.friend_id === loan.friend_id; });
  if (!mine) return null;
  var basis = entryDebtBasis_(entry);
  return { amount: basis.amount(mine.amount), currency: basis.currency, charged: basis.charged(mine.amount) };
}

// A due date from the split form: 'yyyy-MM-dd' or '' (none); anything else counts as none.
function splitDueDate_(value) {
  var v = String(value == null ? '' : value).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
}

// Loans this entry created that already have a Settlement recorded.
function settledEntryLoans_(entryId) {
  var settled = protectedLoanIds_();
  return getAllRows('Loans')
    .filter(function (l) { return l.origin === 'entry' && l.entry_id === entryId && settled[l.id]; })
    .map(function (l) { return { id: l.id, friend_id: l.friend_id, direction: l.direction, currency: l.currency, forgiven: l.status === 'forgiven', used: false }; });
}

// Loans that must never be deleted/re-created when their entry is edited:
// ones with a Settlement recorded, and forgiven ones (a forgiven loan has
// no Settlement, but deleting it would make the friend owe the money again
// while the forgiveness expense stayed booked).
function protectedLoanIds_() {
  var ids = {};
  getAllRows('Settlements').forEach(function (s) { ids[s.loan_id] = true; });
  getAllRows('Loans').forEach(function (l) { if (l.status === 'forgiven' || loanForgivenParts_(l).length) ids[l.id] = true; });
  return ids;
}

// Updates a matching repaid loan (same friend + direction) to the new
// amount, or creates a fresh loan when there is none.
function upsertEntryLoan_(reusable, fields) {
  var match = reusable.find(function (l) {
    return !l.used && l.friend_id === fields.friend_id && l.direction === fields.direction;
  });
  if (match && match.forgiven) { match.used = true; return; }
  // A trip's group may keep its debts in one currency (Trips.debt_currency); a debt already repaid keeps the one it has.
  var inGroup = groupDebtFields_(fields.friend_id, fields.amount, fields.currency, fields.date, match ? String(match.currency || '') : undefined, fields.charged);
  delete fields.charged;
  fields.amount = inGroup.amount;
  fields.currency = inGroup.currency;
  if (!match) { createLoan_(fields); return; }
  match.used = true;
  // A forgiven loan keeps its amount: the forgiveness expense was booked
  // for that figure, and nothing is owed any more (handled above).
  var update = {
    amount: fields.amount,
    currency: fields.currency,
    date: fields.date,
    description: fields.description
  };
  if (fields.due_date !== undefined) update.due_date = fields.due_date;
  if (businessOn_()) { ensureBusinessSheets_(); update.project_id = fields.project_id || ''; }
  if (fields.company_id || match.company_id) update.company_id = fields.company_id || '';   // company copies (piece 7)
  if (fields.currency === String(match.currency)) fitRepaymentsToShare_(match, Number(fields.amount));
  updateRowFields_('Loans', match.id, update);
  updateLoanStatusFromSettlements_(match.id);
}

// A repaid debt whose share changes (owner, 2026-12-15: a bank statement took a shared purchase's lower amount after the friend
// had repaid the old share, and the repayments ended up above the debt, "the extra isn't counted anywhere"). Its repayments are
// fitted to the new share, newest first:
//  - a share now SMALLER than what is repaid: the part above it leaves the repayment's money entry and goes into the repayment's
//    extra (`gap_entry_id`, the same "Overpayment" entry a repayment that is too big makes), PENDING in Needs review so the person
//    decides what it is; each row remembers what it gave (`moved_out`). A cancel-out (two debts netted) cancels less instead.
//  - a share that GROWS again (an Undo of that statement, an edit back): what was moved out comes back from the extra first.
// Rows with no money entry and no cancel-out (typed in the Sheet) are left alone: the Loans tab's check still flags those.
function fitRepaymentsToShare_(loan, newAmount) {
  ensureSettlementsOffsetColumn_();
  ensureSettlementsGapColumn_();
  ensureSettlementsMovedColumn_();
  var loanRow = getAllRows('Loans').find(function (l) { return l.id === loan.id; });
  if (!loanRow) return;
  var all = getAllRows('Settlements');
  var rows = all.filter(function (s) { return s.loan_id === loan.id; })
    .sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
  var paid = rows.reduce(function (n, s) { return n + Number(s.amount); }, 0) + loanForgivenPartsTotal_(loanRow);
  var diff = round2_(paid - newAmount);
  var transfers = {};
  if (diff > 0.004) {
    var left = diff;
    rows.forEach(function (s) {
      if (left <= 0.004) return;
      var cut = round2_(Math.min(left, Number(s.amount)));
      if (!(cut > 0.004)) return;
      if (s.offset_loan_id) {
        var pair = all.find(function (o) { return o.loan_id === s.offset_loan_id && o.offset_loan_id === loan.id && String(o.date) === String(s.date) && Math.abs(Number(o.amount) - Number(s.amount)) < 0.005; });
        updateRowFields_('Settlements', s.id, { amount: round2_(Number(s.amount) - cut) });
        if (pair) { updateRowFields_('Settlements', pair.id, { amount: round2_(Number(pair.amount) - cut) }); updateLoanStatusFromSettlements_(pair.loan_id); }
      } else if (s.transfer_entry_id) {
        var less = settlementAmountFields_(s, round2_(Number(s.amount) - cut));
        // (paid in another currency: what goes to the extra is the money that moved, not the debt's amount)
        var out = s.paid_currency ? round2_(Number(s.paid_amount) - less.paid_amount) : cut;
        updateRowFields_('Settlements', s.id, Object.assign(less, { moved_out: round2_((Number(s.moved_out) || 0) + cut) }));
        transfers[s.transfer_entry_id] = round2_((transfers[s.transfer_entry_id] || 0) + out);
      } else return;
      left = round2_(left - cut);
    });
    Object.keys(transfers).forEach(function (teId) { moveToRepaymentExtra_(loanRow, teId, transfers[teId]); });
  } else if (diff < -0.004) {
    var need = -diff;
    rows.forEach(function (s) {
      if (need <= 0.004 || !s.transfer_entry_id || !(Number(s.moved_out) > 0.004)) return;
      var back = round2_(Math.min(need, Number(s.moved_out)));
      var more = settlementAmountFields_(s, round2_(Number(s.amount) + back));
      var inn = s.paid_currency ? round2_(more.paid_amount - Number(s.paid_amount)) : back;
      updateRowFields_('Settlements', s.id, Object.assign(more, { moved_out: round2_(Number(s.moved_out) - back) || '' }));
      transfers[s.transfer_entry_id] = round2_((transfers[s.transfer_entry_id] || 0) + inn);
      need = round2_(need - back);
    });
    Object.keys(transfers).forEach(function (teId) { moveToRepaymentExtra_(loanRow, teId, -transfers[teId]); });
  }
}

// Moves `amount` of a repayment's money between its money entry (the rows that hold it, already changed) and its extra entry:
// positive = into the extra (made, or grown and put back in Needs review), negative = back out of it (removed once empty).
function moveToRepaymentExtra_(loan, transferEntryId, amount) {
  var te = getEntryById_(transferEntryId);
  var group = getAllRows('Settlements').filter(function (s) { return s.transfer_entry_id === transferEntryId && !s.offset_loan_id; });
  var gap = gapEntryOfRows_(group);
  if (amount > 0) {
    if (gap) {
      // Back in Needs review: one that was confirmed as Personal stays Personal there.
      updateEntryFields(gap.id, Object.assign({ amount: round2_(Number(gap.amount) + amount), status: 'pending' },
        gap.status !== 'pending' && !gap.company_id && !gap.project_id ? personalKeptField_(true) : {}));
    } else {
      var follows = companyOfLoans_(loansByIds_(group.map(function (s) { return s.loan_id; }).concat([loan.id])));
      gap = createOverpaymentEntry_(loan.direction === 'they_owe_me' ? 'income' : 'expense', Object.assign({
        friend_id: loan.friend_id, amount: round2_(amount), currency: (paidOfRows_(group) || loan).currency,
        date: te ? String(te.date) : Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd'),
        payment_method_id: te ? te.payment_method_id : '', pending: true
      }, follows));
      if (!follows && loan.project_id) linkEntryToProject_(gap.id, String(loan.project_id));
      group.forEach(function (s) { updateRowFields_('Settlements', s.id, { gap_entry_id: gap.id }); });
    }
  } else if (gap) {
    var rest = round2_(Number(gap.amount) + amount);
    if (rest > 0.004) updateEntryFields(gap.id, { amount: rest });
    else {
      group.forEach(function (s) { if (s.gap_entry_id === gap.id) updateRowFields_('Settlements', s.id, { gap_entry_id: '' }); });
      deleteEntry_(gap.id);
    }
  }
  recalculateRepaymentTransferEntry_(transferEntryId);
}

// moved_out = how much of this repayment row went into the repayment's extra when its debt's share got smaller (fitRepaymentsToShare_).
function ensureSettlementsMovedColumn_() {
  if (memoHasColumns_('Settlements', ['moved_out'])) return;
  var sheet = headerSheet_('Settlements');
  var headers = getHeaders(sheet);
  if (headers.indexOf('moved_out') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('moved_out'));
}

// Only ever touches loans THIS entry created (origin='entry' + matching
// entry_id) — never a standalone cash loan. A loan that already has a
// Settlement recorded against it is left alone rather than deleted, so a
// real repayment already made is never silently lost just because the
// entry it started from was edited or deleted; it simply stops being
// linked to that entry (its own row still holds the real debt/repayment
// history).
//
// `keepSettledLinked` is for saveEntrySplits, which reuses those repaid
// loans itself; every other caller (entry deleted, entry no longer
// shared) wants them unlinked, which is done here by clearing entry_id.
function deleteEntrySplitsAndLoansForEntry_(entryId, keepSettledLinked) {
  deleteRowsWhere_('Entry Splits', function (row) { return row.entry_id === entryId; });

  var settledLoanIds = protectedLoanIds_();
  // Most entries made no debt: the Loans tab is then left alone (inside a save its rows stay remembered; withSaveMemo_).
  if (getAllRows('Loans').some(function (row) { return row.origin === 'entry' && row.entry_id === entryId; })) {
    deleteRowsWhere_('Loans', function (row) {
      return row.origin === 'entry' && row.entry_id === entryId && !settledLoanIds[row.id];
    });
  }
  if (!keepSettledLinked) {
    getAllRows('Loans').forEach(function (l) {
      if (l.origin !== 'entry' || l.entry_id !== entryId || !settledLoanIds[l.id]) return;
      if (l.status === 'forgiven') {
        updateRowFields_('Loans', l.id, { entry_id: '' });   // its forgiveness entry keeps the history
      } else {
        refundAndDeleteRepaidLoan_(l);
      }
    });
  }
}

// The expense behind a repaid loan is gone (deleted, or no longer shared), so
// the loan goes too. What the friend REALLY paid back (not auto-offsets) was
// money for something that no longer exists: it becomes a loan the other way
// ("you owe them"), which nets against future loans like any other (owner's
// design, 2026-10-27). The repayment's transfer entry stays: that money did move.
function refundAndDeleteRepaidLoan_(loan) {
  ensureSettlementsOffsetColumn_();
  var mine = getAllRows('Settlements').filter(function (s) { return s.loan_id === loan.id; });
  var realPaid = mine.reduce(function (sum, s) { return s.offset_loan_id ? sum : sum + Number(s.amount); }, 0);

  // An auto-offset is a pair of rows (one on each loan): remove the other half so that loan owes again.
  var otherLoanIds = {};
  mine.forEach(function (s) { if (s.offset_loan_id) otherLoanIds[s.offset_loan_id] = true; });
  deleteRowsWhere_('Settlements', function (s) { return s.offset_loan_id === loan.id && otherLoanIds[s.loan_id]; });
  Object.keys(otherLoanIds).forEach(updateLoanStatusFromSettlements_);

  // The loan the other way is written first and the old one goes last, its id made from the old one's: a delete cut off in between is
  // finished by the repeat, never twice and never with the money paid back forgotten.
  var refundId = clientSaveId_({ client_id: loan.id }) ? derivedSaveId_(String(loan.id), 4) : Utilities.getUuid();
  if (realPaid > 0.004 && !getAllRows('Loans').some(function (l) { return l.id === refundId; })) {
    var what = loan.description || tr_('label.sharedExpense');
    var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
    ensureLoansTransferEntryColumn_();
    ensureLoansUnappliedColumn_();
    // Which repayments (money movements) this came from, so "Apply to a loan" can attach it to them again later.
    var sources = {};
    mine.forEach(function (s) {
      if (s.offset_loan_id || !s.transfer_entry_id) return;
      if (!s.paid_currency) { sources[s.transfer_entry_id] = (sources[s.transfer_entry_id] || 0) + Number(s.amount); return; }
      // Paid in another currency: its rate and the money are kept too, for the rows "Apply to a loan" writes.
      var kept = sources[s.transfer_entry_id] || { amount: 0, paid: { currency: s.paid_currency, amount: 0, rate: Number(s.paid_rate), rate_base: s.paid_rate_base } };
      kept.amount = round2_(kept.amount + Number(s.amount));
      kept.paid.amount = round2_(kept.paid.amount + Number(s.paid_amount));
      sources[s.transfer_entry_id] = kept;
    });
    var friendPaid = loan.direction === 'they_owe_me';   // the friend had paid the owner (else the owner had paid the friend)
    var refund = {
      id: refundId,
      friend_id: loan.friend_id,
      direction: friendPaid ? 'i_owe_them' : 'they_owe_me',
      origin: 'cash',
      entry_id: '',
      amount: Math.round(realPaid * 100) / 100,
      currency: loan.currency,
      date: Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd'),
      due_date: '',
      payment_method_id: '',
      description: unappliedPaymentDescription_(friendPaid, what, friend ? friend.name : '', loan.currency, realPaid),
      status: 'outstanding',
      transfer_entry_id: '',   // no new money moved: the repayment's own transfer entry already recorded it
      project_id: loan.project_id || '',
      unapplied_sources: JSON.stringify(sources)   // non-empty = "paid earlier, no loan" (see applyUnappliedPayment)
    };
    if (refund.project_id) ensureBusinessSheets_();
    appendRowObject('Loans', refund);
  }
  deleteRowsWhere_('Settlements', function (s) { return s.loan_id === loan.id; });
  deleteRowsWhere_('Loans', function (row) { return row.id === loan.id; });
}

// Wording of the loan that holds a payment whose loan was deleted (owner's choice, 2026-10-27).
function unappliedPaymentDescription_(friendPaid, what, friendName, currency, amount, lang) {
  return tr_(friendPaid ? 'loan.unappliedDescIn' : 'loan.unappliedDescOut',
    { what: what, friend: friendName, cur: currency, amount: moneyFmt_(amount) }, lang);
}

// Column marking a loan as "paid earlier, no loan": a JSON map {repayment transfer entry id: amount}. Self-heals; when it is
// first created, the "Refund: …" loans an earlier release made are recognised, reworded, and matched to their repayment.
function ensureLoansUnappliedColumn_() {
  var sheet = headerSheet_('Loans');
  var headers = getHeaders(sheet);
  if (headers.indexOf('unapplied_sources') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('unapplied_sources'));
  adoptOldRefundLoans_();
}

// A loan that holds a payment whose loan was deleted: flagged by its column, or (if the flag is missing) by its wording.
function isUnappliedLoan_(loan) {
  if (String(loan.unapplied_sources || '')) return true;
  return /^(Refund: .* was deleted,|Reembolso: se elimin\u00f3 |Paid earlier, no loan:|Pagado antes, sin pr\u00e9stamo:)/.test(String(loan.description || ''));
}

function adoptOldRefundLoans_() {
  var patterns = [
    { lang: 'en', re: /^Refund: (.*) was deleted, (.*) had repaid ([A-Z]{3}) ([\d,]+(?:\.\d+)?)\s*$/ },
    { lang: 'es', re: /^Reembolso: se elimin\u00f3 (.*), (.*) hab\u00eda repagado ([A-Z]{3}) ([\d,]+(?:\.\d+)?)\s*$/ }
  ];
  var loans = getAllRows('Loans');
  var settlements = getAllRows('Settlements');
  var entriesById = {};
  var used = {};
  loans.forEach(function (l) {
    if (l.origin !== 'cash' || l.transfer_entry_id || String(l.unapplied_sources || '')) return;
    var m = null, lang = 'en';
    patterns.forEach(function (p) { var r = p.re.exec(String(l.description || '')); if (r && !m) { m = r; lang = p.lang; } });
    if (!m) return;
    var friendPaid = l.direction === 'i_owe_them';
    // the repayment that is bigger than what its loans still hold, by exactly this amount
    var friendLoanIds = {};
    loans.forEach(function (x) { if (x.friend_id === l.friend_id && x.currency === l.currency) friendLoanIds[x.id] = true; });
    var applied = {};
    settlements.forEach(function (st) {
      if (!st.offset_loan_id && st.transfer_entry_id && friendLoanIds[st.loan_id]) applied[st.transfer_entry_id] = (applied[st.transfer_entry_id] || 0) + Number(st.amount);
    });
    var sources = {};
    Object.keys(applied).forEach(function (tid) {
      if (used[tid]) return;
      var te = getEntryById_(tid);
      if (!te) return;
      var diff = Math.round((Number(te.amount) - applied[tid]) * 100) / 100;
      if (Math.abs(diff - Number(l.amount)) < 0.011 && !Object.keys(sources).length) { sources[tid] = Number(l.amount); used[tid] = true; }
    });
    updateRowFields_('Loans', l.id, {
      description: unappliedPaymentDescription_(friendPaid, m[1], m[2], m[3], Number(String(m[4]).replace(/,/g, '')), lang),
      unapplied_sources: JSON.stringify(sources)
    });
  });
}

// Applies a "paid earlier, no loan" payment to the loans the person selected (owner's request, 2026-10-27): the selected
// loans are paid oldest first until the payment runs out, the settlement rows are attached to the repayment the money
// came from (so the history shows it paid those loans again), and the "paid earlier" loan shrinks by what was applied
// (and disappears when nothing is left). It must have no lines of its own (undo any cancel-out first).
function applyUnappliedPayment(payload) {
  ensureLoansUnappliedColumn_();
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  var loan = getAllRows('Loans').find(function (l) { return l.id === payload.id; });
  if (!loan || !isUnappliedLoan_(loan)) throw new Error(tr_('repay.notUnapplied'));
  if (getAllRows('Settlements').some(function (s) { return s.loan_id === loan.id; })) throw new Error(tr_('repay.unappliedHasLines'));

  var total = Number(loan.amount);
  var targetDir = loan.direction === 'i_owe_them' ? 'they_owe_me' : 'i_owe_them';
  var settledByLoan = buildSettlementTotalsByLoan_();
  var rooms = {};
  getAllRows('Loans').forEach(function (l) {
    if (l.friend_id === loan.friend_id && l.currency === loan.currency && l.direction === targetDir && l.status !== 'forgiven') {
      var room = Number(l.amount) - (settledByLoan[l.id] || 0);
      if (room > 0.004) rooms[l.id] = { loan: l, room: room };
    }
  });
  var chosen = (payload.loan_ids || []).map(function (id) {
    if (!rooms[id]) throw new Error(tr_('repay.chosenLoanNotOpen'));
    return rooms[id];
  }).sort(function (a, b) { return a.loan.date < b.loan.date ? -1 : (a.loan.date > b.loan.date ? 1 : 0); });

  var plan = [];
  var left = total;
  chosen.forEach(function (c) {
    if (left <= 0.004) return;
    var take = Math.round(Math.min(c.room, left) * 100) / 100;
    if (take > 0.004) { plan.push({ loan_id: c.loan.id, amount: take }); left = Math.round((left - take) * 100) / 100; }
  });
  if (!plan.length) throw new Error(tr_('repay.applyNoRoom'));

  var sourceMap = {};
  try { sourceMap = JSON.parse(loan.unapplied_sources || '{}') || {}; } catch (err) { sourceMap = {}; }
  var sources = Object.keys(sourceMap).map(function (tid) {
    var te = getEntryById_(tid), kept = sourceMap[tid], paid = kept && kept.paid ? kept.paid : null;
    return { tid: tid, paid: paid, amt: Number(paid ? kept.amount : kept), date: te ? te.date : '', pm: te ? (te.payment_method_id || '') : '' };
  }).filter(function (x) { return x.amt > 0.004; }).sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  var today = Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd');

  var touched = {};
  plan.forEach(function (item) {
    var need = item.amount;
    while (need > 0.004 && sources.length) {
      var src = sources[0];
      var chunk = Math.round(Math.min(need, src.amt) * 100) / 100;
      var share = null;
      if (src.paid) {   // the last piece takes what is left of the money, so nothing is lost to rounding
        share = src.amt - chunk <= 0.004 ? Object.assign({}, src.paid) : paidShares_([chunk, 0], src.paid.amount, src.paid)[0];
        src.paid = Object.assign({}, src.paid, { amount: round2_(src.paid.amount - share.amount) });
      }
      recordSettlementRow_(item.loan_id, src.date || today, chunk, src.pm, '', src.tid, false, '', '', share);
      src.amt = Math.round((src.amt - chunk) * 100) / 100;
      need = Math.round((need - chunk) * 100) / 100;
      if (src.amt <= 0.004) sources.shift();
    }
    if (need > 0.004) recordSettlementRow_(item.loan_id, today, need, '', '', '');
    touched[item.loan_id] = true;
  });
  Object.keys(touched).forEach(updateLoanStatusFromSettlements_);

  var applied = Math.round((total - left) * 100) / 100;
  if (left <= 0.004) {
    deleteRowsWhere_('Loans', function (row) { return row.id === loan.id; });
  } else {
    var rest = {};
    sources.forEach(function (x) { rest[x.tid] = x.paid ? { amount: x.amt, paid: x.paid } : x.amt; });
    updateRowFields_('Loans', loan.id, { amount: left, unapplied_sources: JSON.stringify(rest) });
  }
  return { done: true, applied: applied, left: left };
}

// ---- Loan/repayment transfer entries (added 2026-09-23) ----
// Money moving between the owner and a friend is never an expense or
// income (principle 2) — but the owner still wants to SEE it happened,
// e.g. to reconcile against a bank/Yape statement. A `type: transfer`
// Entry already exists for exactly this shape of thing (money moving
// without being income/expense) and is already excluded from Overview's
// income/expense/investment totals, so reusing it here needs no changes
// to Reporting at all. Scoped to `cash`-origin loans and real (non-
// offset) settlements only — an `entry`-origin loan (from a shared
// expense) already has a real Entry behind it, the expense itself, so a
// second one would just duplicate it in Recent entries; an offset
// settlement (see recordRepayment, below) represents no real money
// movement at all, so there's nothing to reconcile.

function transferCategoryId_() {
  var cat = getAllRows('Categories').find(function (c) { return c.type === 'transfer'; });
  return cat ? cat.id : '';
}

// Self-healing, same pattern as the column below: links a forgiven loan to
// the expense/income entry its forgiveness booked.
function ensureLoansForgivenessEntryColumn_() {
  if (memoHasColumns_('Loans', ['forgiveness_entry_id'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Loans');
  var headers = getHeaders(sheet);
  if (headers.indexOf('forgiveness_entry_id') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('forgiveness_entry_id'));
  }
}

// Partial forgiveness (owner's request, 2026-10-28): a loan can have several forgiven PARTS before (or instead of) being
// forgiven whole. Each part is {entry_id, amount, date}: the expense / income it booked, how much it forgave, when. They live
// as JSON in this column of the loan itself; the loan's amount never changes (the money that moved did not), and the parts count
// toward what is settled, so every balance already derived from the settled totals shrinks by itself.
function ensureLoansForgivenPartsColumn_() {
  if (memoHasColumns_('Loans', ['forgiven_parts'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Loans');
  var headers = getHeaders(sheet);
  if (headers.indexOf('forgiven_parts') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('forgiven_parts'));
  }
}

function loanForgivenParts_(loan) {
  if (!loan || !loan.forgiven_parts) return [];
  try {
    var parts = JSON.parse(String(loan.forgiven_parts));
    return Array.isArray(parts) ? parts.filter(function (p) { return p && Number(p.amount) > 0; }) : [];
  } catch (err) { return []; }
}

function loanForgivenPartsTotal_(loan) {
  return loanForgivenParts_(loan).reduce(function (sum, p) { return sum + Number(p.amount); }, 0);
}

// Everything forgiven on a loan: its forgiven parts plus, for a loan forgiven whole with an entry booked, what was still owed then
// (its amount minus every settlement and part). `settled` = the sum of the loan's Settlements rows (offsets included).
function loanForgivenAmount_(loan, settled) {
  var parts = loanForgivenPartsTotal_(loan);
  var whole = (loan.status === 'forgiven' && loan.forgiveness_entry_id) ? Math.max(0, (Number(loan.amount) || 0) - (settled || 0) - parts) : 0;
  return parts + whole;
}

// The entries that forgiving this loan booked, and how much they forgave: { ids, amount }.
function forgivenessEntriesOf_(loan) {
  var ids = loanForgivenParts_(loan).map(function (p) { return String(p.entry_id || ''); });
  if (loan.forgiveness_entry_id) ids.push(String(loan.forgiveness_entry_id));
  var amount = 0;
  ids = ids.filter(function (id) {
    var e = id ? getEntryById_(id) : null;
    if (e) amount += Math.abs(Number(e.amount));
    return !!e;
  });
  return { ids: ids, amount: round2_(amount) };
}
// A loan about to be deleted: what forgiving it booked is deleted first, and the loan reads as never forgiven. The loan's marks go last,
// so a delete cut off in between finds them again.
function dropForgivenessOf_(loan) {
  var marked = loan.forgiveness_entry_id || loanForgivenParts_(loan).some(function (p) { return p.entry_id; });
  if (!marked) return;
  forgivenessEntriesOf_(loan).ids.forEach(function (id) { deleteEntry_(id); });
  var clear = { status: 'outstanding' };
  ['forgiveness_entry_id', 'forgiven_parts', 'forgiven_with'].forEach(function (k) { if (loan[k]) clear[k] = ''; });
  updateRowFields_('Loans', loan.id, clear);
  updateLoanStatusFromSettlements_(loan.id);
}
// What was forgiven on the debts of a shared entry, for the delete question: [{ friend, currency, direction, amount }].
function entryForgivenSummary_(entryId, loans) {
  var out = [];
  (loans || getAllRows('Loans')).forEach(function (l) {
    if (l.origin !== 'entry' || l.entry_id !== entryId || !(l.forgiveness_entry_id || loanForgivenParts_(l).length)) return;
    var amount = forgivenessEntriesOf_(l).amount;
    if (amount > 0.004) out.push({ friend: friendNameOf_(l.friend_id), currency: l.currency, direction: l.direction, amount: amount });
  });
  return out;
}
function friendNameOf_(id) {
  var f = getAllRows('Friends').find(function (x) { return x.id === id; });
  return f ? f.name : '';
}

// The currency of a debt already repaid, forgiven or canceled out never changes with its entry: soles paid back would count as dollars
// (owner's plan, 2026-12-30). null = the change is fine, else { reason, text, friend, friend_id, transfer_entry_id }: the reason and the
// repayment to open, where the person points it at other loans or deletes it.
function repaidCurrencyBlock_(entryId, fields) {
  if (!fields || ['currency', 'paid_currency', 'paid_amount'].every(function (k) { return fields[k] === undefined; })) return null;
  var before = getEntryById_(entryId);
  return before ? repaidCurrencyBlockOf_(before, Object.assign({}, before, fields)) : null;
}
function repaidCurrencyBlockOf_(before, after) {
  if (!typeCanSplit_(before.type)) return null;
  if (entryDebtBasis_(after).currency === entryDebtBasis_(before).currency && String(after.currency) === String(before.currency)) return null;
  var entryIds = {};
  entryIds[before.id] = true;
  purchaseSiblings_(before).forEach(function (s) { entryIds[s.id] = true; });   // the parts of one purchase share its currency
  var settled = protectedLoanIds_();
  var loan = getAllRows('Loans').find(function (l) {
    if (l.origin !== 'entry' || !entryIds[l.entry_id] || !settled[l.id]) return false;
    var plain = l.direction === 'i_owe_them' && after.type !== 'income';
    var basis = entryDebtBasis_(after);
    var next = groupDebtFields_(l.friend_id, Number(l.amount), plain ? String(after.currency) : basis.currency, after.date, String(l.currency), plain ? null : basis.charged(Number(l.amount)));
    return String(next.currency) !== String(l.currency);
  });
  if (!loan) return null;
  var friend = friendNameOf_(loan.friend_id);
  var mine = getAllRows('Settlements').filter(function (s) { return s.loan_id === loan.id; });
  var paid = mine.filter(function (s) { return !s.offset_loan_id; });
  var out = { friend: friend, friend_id: loan.friend_id, transfer_entry_id: '' };
  if (paid.length) {
    out.reason = 'repaid';
    out.transfer_entry_id = String((paid.find(function (s) { return s.transfer_entry_id; }) || {}).transfer_entry_id || '');
    var total = formatAmountText_(round2_(paid.reduce(function (n, s) { return n + Number(s.amount); }, 0)), loan.currency);
    out.text = tr_(loan.direction === 'they_owe_me' ? 'curRepaid.theyPaid' : 'curRepaid.iPaid', { friend: friend, amount: total });
  } else if (mine.length) {
    out.reason = 'offset';
    out.text = tr_('curRepaid.offset', { friend: friend });
  } else {
    out.reason = 'forgiven';
    out.text = tr_('curRepaid.forgiven', { friend: friend, amount: formatAmountText_(forgivenessEntriesOf_(loan).amount || Number(loan.amount), loan.currency) });
  }
  return out;
}
function checkEntryCurrencyChange(payload) {
  return { blocked: repaidCurrencyBlock_(payload.id, payload.fields) };
}

// Which loan (and which part, null for a whole-loan forgiveness) does this entry belong to as a forgiveness? null if none.
function forgivenessOfEntry_(entryId) {
  var found = null;
  getAllRows('Loans').forEach(function (l) {
    if (found) return;
    if (l.forgiveness_entry_id === entryId) { found = { loan: l, part: null }; return; }
    var part = loanForgivenParts_(l).find(function (p) { return p.entry_id === entryId; });
    if (part) found = { loan: l, part: part };
  });
  return found;
}

// The ids of every entry a forgiveness booked (whole or a part). No money moved for them, so they never get an account: Tidy's
// "Entries with no account" leaves them out and a bank statement line never pairs with one.
function forgivenessEntryIds_() {
  var ids = {};
  getAllRows('Loans').forEach(function (l) {
    if (l.forgiveness_entry_id) ids[l.forgiveness_entry_id] = true;
    loanForgivenParts_(l).forEach(function (p) { if (p.entry_id) ids[p.entry_id] = true; });
  });
  return ids;
}

// The day this copy started being used (owner, 2026-11-12): a debt or loan "from before the app" starts on the day before it.
// The day the welcome questions were first answered; a copy set up before they existed uses its earliest entry recorded
// through the app (imports — Spendee, statements — and practice entries are history brought in, not use). Found once and
// kept in Settings (`first_use_date`); '' while nothing tells (a new copy with no entries yet: the phone uses its own first day).
function firstUseDate_() {
  var settings = getSettingsMap();
  if (settings.first_use_date) {   // a sheet turns a stored day into a date: read it back as the day
    var v = settings.first_use_date;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return String(v);
    var asDate = v instanceof Date ? v : new Date(String(v));
    if (!isNaN(asDate.getTime())) return Utilities.formatDate(asDate, sheetDateTz_(), 'yyyy-MM-dd');
  }
  var found = '';
  var onboarded = Number(settings.onboarded_at || 0);
  if (onboarded > 0) {
    found = Utilities.formatDate(new Date(onboarded), personTz_(), 'yyyy-MM-dd');
  } else {
    getAllRows('Entries').forEach(function (e) {
      var d = String(e.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || String(e.source || '') === 'import' || isPracticeEntry_(e)) return;
      if (!found || d < found) found = d;
    });
  }
  if (found) setSetting_('first_use_date', found);
  return found;
}

// Column marking a loan as "existed before the app" (opening debt): it has no money entry. Self-healing like the other Loans columns.
function ensureLoansOpeningColumn_() {
  if (memoHasColumns_('Loans', ['opening'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Loans');
  var headers = getHeaders(sheet);
  if (headers.indexOf('opening') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('opening'));
}

function isOpeningLoan_(loan) {
  return String(loan.opening || '') === '1';
}

function ensureLoansTransferEntryColumn_() {
  if (memoHasColumns_('Loans', ['transfer_entry_id'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Loans');
  var headers = getHeaders(sheet);
  if (headers.indexOf('transfer_entry_id') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('transfer_entry_id'));
  }
}

function ensureSettlementsTransferEntryColumn_() {
  if (memoHasColumns_('Settlements', ['transfer_entry_id'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Settlements');
  var headers = getHeaders(sheet);
  if (headers.indexOf('transfer_entry_id') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('transfer_entry_id'));
  }
}

// gap_entry_id = the income (or expense) entry holding the part of this repayment that is not on any loan, so the
// repayment can be shown and edited as ONE total (owner's request, 2026-10-27).
function ensureSettlementsGapColumn_() {
  if (memoHasColumns_('Settlements', ['gap_entry_id'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Settlements');
  var headers = getHeaders(sheet);
  if (headers.indexOf('gap_entry_id') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('gap_entry_id'));
}

// gap_loan_id = the loan a repayment's extra was turned into (owner, 2026-12-19, convertEntryToLoan on the extra). Only for
// bank statements: the bank shows ONE line for the repayment and that money, so the matcher adds the loan's money entry.
function ensureSettlementsGapLoanColumn_() {
  if (memoHasColumns_('Settlements', ['gap_loan_id'])) return;
  var sheet = headerSheet_('Settlements');
  var headers = getHeaders(sheet);
  if (headers.indexOf('gap_loan_id') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('gap_loan_id'));
}

// A repayment's extra turned into a loan: the money that left can only be a loan the owner gave (an extra that arrived, one
// received), of the extra's whole amount and currency (another amount is changed in the repayment's editor first).
function checkExtraToLoan_(entry, payload, part) {
  var arrived = entry.type === 'income';
  if (payload.direction !== (arrived ? 'i_owe_them' : 'they_owe_me')) throw new Error(tr_(arrived ? 'convert.extraLoanIn' : 'convert.extraLoanOut'));
  var amount = Math.round(Math.abs(Number(entry.amount)) * 100) / 100;
  if (String(payload.currency || '').toUpperCase() !== String(entry.currency || '').toUpperCase() ||
      Math.abs(Number(payload.amount) - amount) > 0.004) {
    throw new Error(tr_('convert.extraLoanAmount', { friend: part.friend, cur: entry.currency, amount: moneyFmt_(amount) }));
  }
}

// The live gap entry of a repayment's rows (null when none, or when the entry was deleted).
function gapEntryOfRows_(rows) {
  for (var i = 0; i < rows.length; i++) {
    if (rows[i].gap_entry_id) {
      var e = getEntryById_(rows[i].gap_entry_id);
      if (e) return e;
    }
  }
  return null;
}

// "limited" = this repayment was set to pay ONLY its selected loans (1), so reopening it shows that choice again.
function ensureSettlementsLimitedColumn_() {
  if (memoHasColumns_('Settlements', ['limited'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Settlements');
  var headers = getHeaders(sheet);
  if (headers.indexOf('limited') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('limited'));
}

function createTransferEntry_(fields) {
  if (fields.id && !fields.isNew) {   // (isNew: the caller has just looked)
    var already = getEntryById_(fields.id);
    if (already) return already;   // a repeat of a save that already landed
  }
  var entry = {
    id: fields.id || Utilities.getUuid(),
    type: 'transfer',
    date: fields.date,
    amount: Number(fields.amount),
    currency: fields.currency,
    category_id: transferCategoryId_(),
    description: fields.description,
    payment_method_id: fields.payment_method_id || '',
    paid_by: 'me',
    status: 'confirmed',
    source: 'manual',
    external_id: '',
    import_batch_id: '',
    created_at: nowTimestamp_()
  };
  appendRowObject('Entries', entry);
  return entry;
}

function createLoanTransferEntry_(loan, friendName, savedId) {
  return createTransferEntry_({
    id: savedId ? derivedSaveId_(savedId, 1) : '',   // a repeat of a save cut off halfway finds the money entry it already made
    date: loan.date,
    amount: loan.amount,
    currency: loan.currency,
    payment_method_id: loan.payment_method_id,
    description: loan.description || (loan.direction === 'they_owe_me'
      ? tr_('desc.loanTo', { name: friendName })
      : tr_('desc.loanFrom', { name: friendName }))
  });
}

// Keeps a cash loan's linked transfer Entry matching the loan's own
// fields after a direct edit (updateLoan, below) — same "never let a
// derived record silently disagree with its source" principle as
// updateLoanStatusFromSettlements_.
function syncLoanTransferEntry_(loan, friendName) {
  if (!loan.transfer_entry_id) return;
  var entry = getEntryById_(loan.transfer_entry_id);
  if (!entry) return;
  setEntryField_(entry.id, 'date', loan.date);
  setEntryField_(entry.id, 'amount', Number(loan.amount));
  setEntryField_(entry.id, 'currency', loan.currency);
  setEntryField_(entry.id, 'payment_method_id', loan.payment_method_id || '');
  setEntryField_(entry.id, 'description', loan.description || (loan.direction === 'they_owe_me'
    ? tr_('desc.loanTo', { name: friendName })
    : tr_('desc.loanFrom', { name: friendName })));
}

// The id the phone made for a save it sends from its background queue (client_id), or '' when none / not a real id.
// Sending the same save again — after a lost reply, or when the app was closed mid-save — carries the same id, so
// the backend can answer with what it already made instead of making it twice (same idea as createEntry).
function clientSaveId_(payload) {
  var id = String((payload && payload.client_id) || '');
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : '';
}

// The same for a save that comes with no client_id but with the request's own id (the phone keeps it across its tries).
function saveIdOf_(payload) {
  return clientSaveId_(payload) || clientSaveId_({ client_id: payload && payload._requestId });
}

// Another id made from `id`, always the same one: digit 9 + n moved on by one. For the second thing a save makes, so a repeat finds it.
function derivedSaveId_(id, n) {
  var at = 8 + n;   // inside the second group of the id (n: 1 to 4)
  return id.slice(0, at) + ((parseInt(id.charAt(at), 16) + 1) % 16).toString(16) + id.slice(at + 1);
}

function createLoan_(fields) {
  ensureLoansTransferEntryColumn_();
  var loan = {
    id: fields.id || Utilities.getUuid(),
    friend_id: fields.friend_id,
    direction: fields.direction,
    origin: fields.origin,
    entry_id: fields.entry_id || '',
    amount: fields.amount,
    currency: fields.currency,
    date: fields.date,
    due_date: fields.due_date || '',
    payment_method_id: fields.payment_method_id || '',
    description: fields.description || '',
    status: 'outstanding',
    transfer_entry_id: '',
    project_id: fields.project_id || ''   // Business pack: the project this debt belongs to (blank = personal)
  };
  if (fields.company_id) loan.company_id = fields.company_id;   // ... and its company (a project's own, or a company with no project)
  if (loan.project_id || loan.company_id) ensureBusinessSheets_();   // the column is created by the pack's first use, never on a copy that does not opt in
  if (fields.opening) {
    // A debt from BEFORE the person started using the app: only the debt is recorded, no money moved now, so no money entry
    // and no account (nothing on Home, no balance changes). A later repayment is the only thing that moves money.
    ensureLoansOpeningColumn_();
    loan.opening = '1';
    loan.payment_method_id = '';
  } else if (fields.origin === 'cash' && fields.transfer_entry_id) {
    loan.transfer_entry_id = fields.transfer_entry_id;   // the money movement already exists (a partner's contribution turned into a loan)
  } else if (fields.origin === 'cash') {
    var friend = getAllRows('Friends').find(function (f) { return f.id === fields.friend_id; });
    var transferEntry = createLoanTransferEntry_(loan, friend ? friend.name : tr_('label.unknownFriend'), fields.id);
    loan.transfer_entry_id = transferEntry.id;
  }
  appendRowObject('Loans', loan);
  return loan;
}

/**
 * Deletes `count` rows starting at sheet row `row`, never leaving the sheet with nothing below its frozen header: Google
 * refuses that ("You can't delete all non-frozen rows"), which is what happens on a sheet with no spare blank rows when the
 * rows being removed are all it has — the only entry of a new account, or an Undo of a first import (found 2026-10-22 on the
 * owner's spare). A blank row at the bottom keeps the sheet legal; the last real row is still the last real one.
 */
function deleteSheetRows_(sheet, row, count) {
  memoDrop_(sheet.getName());   // rows remembered by this request (ROWS_MEMO_) would be stale after the delete
  if (SAVE_MEMO_) delete SAVE_MEMO_.ids[sheet.getName()];   // and so would where each row sits
  var total = sheet.getMaxRows();
  if (total - count <= sheet.getFrozenRows()) sheet.insertRowAfter(total);
  sheet.deleteRows(row, count);
  CHANGE_ROWS_ = {};   // the change log's remembered rows are by row number (ChangeLog.gs): rows below have moved
}

// Generic "delete every row matching predicate" for a sheet with a header
// row — walks bottom-up so earlier row indexes stay valid as matching
// rows are removed further down.
function deleteRowsWhere_(sheetName, predicate) {
  return withScriptLockOnce_(function () { return deleteRowsWhereNow_(sheetName, predicate); });
}
// Money tabs: before a block of rows goes, the ids in it are read once more. Someone working in the Sheet by hand (the turn cannot
// hold a person) may have moved the rows: then nothing is removed by its old place, the rows are looked for again.
var CHECK_ROWS_BEFORE_DELETE_ = { 'Entries': true, 'Loans': true, 'Settlements': true };
function deleteRowsWhereNow_(sheetName, predicate) {
  var sheet = getSheet(sheetName);
  var headers = getHeaders(sheet);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  var values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var deleted = [];
  var rowNumbers = [];   // sheet rows to remove, highest first
  var tz = sheetDateTz_();
  for (var i = values.length - 1; i >= 0; i--) {
    var obj = {};
    // Same Date -> text normalisation getAllRows does, so a predicate sees
    // "2026-10", not a Sheets Date, for a date-like column.
    headers.forEach(function (h, idx) {
      var v = values[i][idx];
      obj[h] = (v instanceof Date && DATE_FIELD_FORMATS[h]) ? Utilities.formatDate(v, tz, DATE_FIELD_FORMATS[h]) : v;
    });
    if (predicate(obj)) { rowNumbers.push(i + 2); deleted.push(obj); }
  }
  // Rows that sit together go in ONE call. Deleting 180 entries one by one took minutes on a real Sheet (each call is a round
  // trip to Google), longer than the app waits — an "Undo" of a statement upload stopped half-way (found 2026-10-22). Highest
  // block first, so the numbers of the blocks still to delete do not move.
  var k = 0, idCol = CHECK_ROWS_BEFORE_DELETE_[sheetName] ? headers.indexOf('id') : -1, moved = false;
  while (k < rowNumbers.length) {
    var top = rowNumbers[k], bottom = top, count = 1;
    while (k + count < rowNumbers.length && rowNumbers[k + count] === bottom - 1) { bottom--; count++; }
    if (idCol !== -1) {
      var now = sheet.getRange(bottom, idCol + 1, count, 1).getValues();
      moved = now.some(function (r, i) { return String(r[0]) !== String(deleted[k + count - 1 - i].id); });
      if (moved) { deleted = deleted.slice(0, k); break; }
    }
    deleteSheetRows_(sheet, bottom, count);
    k += count;
  }
  if (ROWS_MEMO_) delete ROWS_MEMO_[sheetName];
  if (sheetName === 'Statement Lines') STMT_COVERAGE_MEMO_ = null;
  noteRowsDeleted_(sheetName, deleted);   // change tracking — see DataVersion.gs
  deleted.forEach(function (o) { changeNoteDelete_(sheetName, o); });   // the change log (ChangeLog.gs, company copies)
  if (moved) deleteRowsWhereNow_(sheetName, predicate);
}

// ---- Standalone cash loans (Phase 5.3) ----
// A loan not tied to any Entry — money lent/borrowed directly, added from
// the Loans tab's own "+ Add loan" button rather than from the entry form.

// A due date stays genuinely optional to type in (see the Add loan
// form) — but a loan with no due date at all can never trigger an
// overdue reminder (Phase 5.6), and in practice almost nobody types one
// in every time. So a standalone cash loan registered with none
// specified defaults to a week out from its own date, giving overdue
// tracking something to work with automatically. Deliberately scoped to
// this one entry point — a shared-expense loan from the split-entry UI
// (saveEntrySplits, which also calls createLoan_) is a much more common,
// often casual case ("Ana owes me for dinner") that this default would
// otherwise turn into a stream of unwanted overdue alerts a week later;
// createLoan_ itself still leaves due_date genuinely blank when none is
// given.
function defaultLoanDueDate_(dateStr) {
  var d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + 7);
  return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

// What the screens never send, refused anyway (Rafael, 2026-11-09): an amount that is not a real one, a date that is not a date, a currency that does not exist.
function checkMoneyFields_(payload) {
  var amount = Number(payload.amount);
  if (!isFinite(amount) || amount < 0.01) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  var d = /^(\d{4})-\d{2}-\d{2}$/.exec(String(payload.date));
  if (!d || Number(d[1]) < 2000 || Number(d[1]) > 2100) throw new Error(tr_('err.validDate'));
  if (payload.currency) {
    var code = String(payload.currency).toUpperCase();
    if (code !== homeCurrency_() && !isKnownCurrencyCode_(code)) throw new Error(tr_('err.validCurrency'));
  }
}

function addLoan(payload) {
  if (!payload.friend_id) throw new Error(tr_('err.pickFriend'));
  if (payload.direction !== 'they_owe_me' && payload.direction !== 'i_owe_them') {
    throw new Error(tr_('err.invalidDirection'));
  }
  checkMoneyFields_(payload);
  if (!getAllRows('Friends').some(function (f) { return f.id === payload.friend_id; })) throw new Error(tr_('err.friendNotFound'));

  var clientId = clientSaveId_(payload);
  if (clientId) {
    var already = getAllRows('Loans').find(function (l) { return l.id === clientId; });
    if (already) return already;   // a repeat of a save that already landed
  }
  var opening = payload.opening === true || payload.opening === 'true' || payload.opening === 1 || payload.opening === '1';
  return createLoan_({
    id: clientId,
    friend_id: payload.friend_id,
    direction: payload.direction,
    origin: 'cash',
    amount: Math.round(Number(payload.amount) * 100) / 100,   // to the cent (the app's boxes already are; testers 2.85.0, Elena)
    currency: String(payload.currency || homeCurrency_()).toUpperCase(),
    date: payload.date,
    // An opening debt gets no automatic due date (it would be "overdue" from the first day): only one the person typed.
    due_date: payload.due_date || (opening || !loanDueWeekOn_() ? '' : defaultLoanDueDate_(payload.date)),   // a new person's loan: no due date unless typed (PersonDefaults.gs)
    payment_method_id: opening ? '' : (payload.payment_method_id || ''),
    description: payload.description || '',
    project_id: projectIdForLoan_(payload.project_id),
    company_id: companyIdForLoan_(payload.company_id, payload.project_id),
    opening: opening
  });
}

// A cash loan's own fields can be edited directly; an entry-derived one
// (origin='entry') can't — its amount/currency/date/description all come
// from the expense it was split from, and saveEntrySplits already
// recalculates it from scratch on every save of that entry, so a direct
// edit here would just get silently overwritten the next time the entry
// is touched. Editing one of those means editing the expense itself.
function updateLoan(payload) {
  var existing = getAllRows('Loans').find(function (l) { return l.id === payload.id; });
  if (!existing) throw new Error(tr_('err.loanNotFound'));
  if (existing.origin !== 'cash') {
    throw new Error(tr_('loan.fromSharedEdit'));
  }
  if (!payload.friend_id) throw new Error(tr_('err.pickFriend'));
  if (payload.direction !== 'they_owe_me' && payload.direction !== 'i_owe_them') {
    throw new Error(tr_('err.invalidDirection'));
  }
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));

  var settledSoFar = getAllRows('Settlements')
    .filter(function (s) { return s.loan_id === payload.id; })
    .reduce(function (sum, s) { return sum + Number(s.amount); }, 0) + loanForgivenPartsTotal_(existing);
  if (settledSoFar > 0.004) {
    // Repayments are already recorded against this loan: changing who, which
    // currency, which direction, or an amount below what's repaid would
    // silently break its balance. Description/date/due date stay editable.
    if (payload.friend_id !== existing.friend_id || payload.direction !== existing.direction ||
        (payload.currency || homeCurrency_()) !== existing.currency) {
      throw new Error(tr_('loan.repaymentLocked'));
    }
    if (Number(payload.amount) < settledSoFar - 0.004) {
      throw new Error(tr_('loan.amountBelowSettled', { settled: moneyFmt_(settledSoFar) }));
    }
  }

  var sheet = getSheet('Loans');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload.id);
  if (rowIndex === -1) throw new Error(tr_('err.loanNotFound'));

  var wasOpening = isOpeningLoan_(existing);
  ['friend_id', 'direction', 'amount', 'currency', 'date', 'due_date', 'payment_method_id', 'description'].forEach(function (field) {
    var value = payload[field] !== undefined ? payload[field] : '';
    if (wasOpening && field === 'payment_method_id') value = '';   // an opening debt moved no money, so it has no account
    setCellByRow_(sheet, headers, rowIndex, field, value);
  });
  // Business pack: the project label may be moved even after repayments (the money history does not change).
  if (businessOn_() && payload.project_id !== undefined) {
    ensureBusinessSheets_();
    headers = getHeaders(sheet);
    setCellByRow_(sheet, headers, rowIndex, 'project_id', projectIdForLoan_(payload.project_id));
  }

  var updated = getAllRows('Loans').find(function (l) { return l.id === payload.id; });
  var friend = getAllRows('Friends').find(function (f) { return f.id === updated.friend_id; });
  syncLoanTransferEntry_(updated, friend ? friend.name : tr_('label.unknownFriend'));
  return updated;
}

// Same origin='cash' restriction as updateLoan, above. Also refuses to
// delete a loan that already has a Settlement recorded against it — same
// reasoning as deleteEntrySplitsAndLoansForEntry_: a real repayment
// already made should never just disappear because the loan row it was
// against gets deleted.
// `repayments` is only read when the loan has repayments recorded against it:
//   'cancel' — the repayments are cancelled with the loan (a repayment's transfer
//              entry loses that share, same as deleteSettlement);
//   'keep'   — the loan goes but what was really paid back stays on record as a loan
//              the other way (refundAndDeleteRepaidLoan_), independent of this one.
// Without a choice a loan with repayments is refused, as before.
function deleteLoan(loanId, repayments) {
  var loan = getAllRows('Loans').find(function (l) { return l.id === loanId; });
  if (loan) deleteLoan_(loan, loanId, repayments);   // (gone already: a first try cut off after it; what is left still goes)
  if (SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Loan Installments')) {
    deleteRowsWhere_('Loan Installments', function (r) { return r.loan_id === loanId; });
  }
  if (loanInterestTerms_(loanId).length) deleteRowsWhere_('Loan Interest', function (r) { return r.loan_id === loanId; });
}

function deleteLoan_(loan, loanId, repayments) {
  // A loan from a shared expense is deleted by deleting that expense — unless
  // the expense is already gone (the loan was kept for its repayment history
  // and unlinked), in which case nothing else can ever remove it.
  if (loan.origin !== 'cash' && !(loan.origin === 'entry' && !getEntryById_(loan.entry_id))) {
    throw new Error(tr_('loan.fromSharedDelete'));
  }
  ensureSettlementsOffsetColumn_();
  var hasSettlement = getAllRows('Settlements').some(function (s) { return s.loan_id === loanId; });
  if (hasSettlement) {
    if (repayments !== 'cancel' && repayments !== 'keep') {
      throw new Error(tr_('loan.noDeleteWithRepayment'));
    }
    dropForgivenessOf_(loan);
    if (loan.transfer_entry_id) deleteEntry_(loan.transfer_entry_id);
    if (repayments === 'keep') {
      refundAndDeleteRepaidLoan_(loan);
    } else {
      cancelLoanRepayments_(loanId);
      deleteRowsWhere_('Loans', function (row) { return row.id === loanId; });
    }
    return;
  }
  dropForgivenessOf_(loan);

  if (loan.transfer_entry_id) {
    deleteEntry_(loan.transfer_entry_id);
  }

  var sheet = getSheet('Loans');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, loanId);
  if (rowIndex !== -1) deleteSheetRows_(sheet, rowIndex, 1);
}

// Removes every repayment row of a loan. A real repayment's transfer entry shrinks by that
// share (and disappears once nothing backs it); the other half of an auto-offset is removed
// so that loan owes again.
function cancelLoanRepayments_(loanId) {
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  var all = getAllRows('Settlements');
  var mine = all.filter(function (s) { return s.loan_id === loanId; });
  var transferIds = {};
  var otherLoanIds = {};
  mine.forEach(function (s) {
    if (s.offset_loan_id) otherLoanIds[s.offset_loan_id] = true;
    else if (s.transfer_entry_id) transferIds[s.transfer_entry_id] = true;
  });
  var going = {};
  all.forEach(function (s) {
    if (s.loan_id === loanId || (s.offset_loan_id === loanId && otherLoanIds[s.loan_id])) going[s.id] = true;
  });
  Object.keys(otherLoanIds).forEach(function (id) { updateLoanStatusFromSettlements_(id, going); });
  Object.keys(transferIds).forEach(function (id) { recalculateRepaymentTransferEntry_(id, going); });
  deleteRowsWhere_('Settlements', function (s) { return going[s.id] === true; });   // last: they say what is left to do
}

// What deleting this loan would do to its repayments, for the choice screen.
function getLoanDeleteInfo(payload) {
  ensureSettlementsOffsetColumn_();
  var loan = getAllRows('Loans').find(function (l) { return l.id === payload.id; });
  if (!loan) return { exists: false };
  var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  var realPaid = getAllRows('Settlements').reduce(function (sum, s) {
    return s.loan_id === loan.id && !s.offset_loan_id ? sum + Number(s.amount) : sum;
  }, 0);
  var anyRepayment = getAllRows('Settlements').some(function (s) { return s.loan_id === loan.id; });
  return {
    exists: true,
    direction: loan.direction,
    forgiven: forgivenessEntriesOf_(loan).amount,   // its "Forgave…" entries go with it: the question says so
    hasRepayments: anyRepayment,
    paid: realPaid,
    currency: loan.currency,
    direction: loan.direction,
    friend: friend ? friend.name : ''
  };
}

// ---- Settlements / repayments (Phase 5.4, consolidated 2026-09-17) ----
// A Settlement is a repayment against a loan, in either direction —
// never an Entry, never counted in income/expense totals or budgets (per
// CLAUDE.md's Settlements section). Applies equally to a cash loan and an
// entry-derived one; only editing/deleting the LOAN itself is restricted
// by origin (see updateLoan/deleteLoan, above) — a repayment against it
// is a separate row in its own table either way.
//
// Recording a repayment is friend-+-currency-level, not single-loan: see
// recordRepayment, below, for the two-phase FIFO engine (net opposite-
// direction debt first, then apply the real amount) that replaced the
// original "pick one loan, settle it" design.

function ensureSettlementsOffsetColumn_() {
  if (memoHasColumns_('Settlements', ['offset_loan_id'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Settlements');
  var headers = getHeaders(sheet);
  if (headers.indexOf('offset_loan_id') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('offset_loan_id'));
  }
}

// Keeps the Loan row's own `status` column in sync after any settlement
// change — nothing in this app's own logic actually reads it for
// outstanding/partial/repaid (remaining is always computed fresh from
// amount minus settlements, same as own_share never being stored), but
// the Sheet is meant to stay readable by hand, and `status` sitting there
// unrepaid-forever while real repayments exist elsewhere would be
// misleading. Left alone entirely for a loan already 'forgiven' — that's
// a manual, one-way state (see Loans' `status` column), not something a
// repayment should ever revert.
// A forgiveness counts only for the amount really forgiven (owner, 2026-12-30: deleting the repayment of a loan closed by forgiving
// the rest left nothing owed). When the repayments no longer cover the rest of a loan forgiven whole, it opens again:
//  - cents forgiven WITH a repayment that is no longer on this loan (`forgiven_with`) go away with it, entry included;
//  - any other forgiven amount stays, as a forgiven part.
// Returns the loan as it is now. A loan forgiven with no entry on record is left alone: how much was forgiven is not known.
function forgivenessAfterRepayments_(loan, settlements, repaid) {
  var whole = loan.status === 'forgiven';
  if (whole && !loan.forgiveness_entry_id) return loan;
  var gone = function (mark) { return !!mark && !settlements.some(function (s) { return repaymentMark_(s) === String(mark); }); };
  var kept = [], dropped = [];
  loanForgivenParts_(loan).forEach(function (p) { (gone(p['with']) ? dropped : kept).push(p); });
  if (whole) {
    var entry = getEntryById_(loan.forgiveness_entry_id);
    if (!entry) return loan;
    var last = { entry_id: entry.id, amount: round2_(Number(entry.amount)), date: String(entry.date).slice(0, 10) };
    if (loan.forgiven_with) last['with'] = String(loan.forgiven_with);
    var short = Number(loan.amount) - repaid - loanForgivenPartsTotal_(loan) - last.amount;
    if (!dropped.length && !gone(loan.forgiven_with) && short <= 0.006) return loan;   // (the forgiven amount was rounded to the cent)
    // (already a part: a first try was cut off right after writing it)
    if (!kept.concat(dropped).some(function (p) { return String(p.entry_id) === String(entry.id); })) (gone(loan.forgiven_with) ? dropped : kept).push(last);
  }
  // Open again, but still naming as its forgiveness an entry that is now a part: cut off before the name was cleared.
  var halfOpen = !whole && !!loan.forgiveness_entry_id && kept.some(function (p) { return String(p.entry_id) === String(loan.forgiveness_entry_id); });
  if (!whole && !dropped.length && !halfOpen) return loan;
  ensureLoansForgivenPartsColumn_();
  var fields = { forgiven_parts: kept.length ? JSON.stringify(kept) : '' };
  if (whole || halfOpen) { fields.status = 'outstanding'; fields.forgiveness_entry_id = ''; }   // (the caller works out the right status)
  if (loan.forgiven_with) fields.forgiven_with = '';
  updateRowFields_('Loans', loan.id, fields);
  dropped.forEach(function (p) { deleteEntry_(p.entry_id); });
  return getAllRows('Loans').find(function (l) { return l.id === loan.id; });
}

// How a forgiveness remembers its repayment: the money entry, which survives edits; a repayment from before those, its own row.
function repaymentMark_(settlement) { return String(settlement.transfer_entry_id || settlement.id); }

function ensureLoansForgivenWithColumn_() {
  if (memoHasColumns_('Loans', ['forgiven_with'])) return;
  var sheet = headerSheet_('Loans');
  var headers = getHeaders(sheet);
  if (headers.indexOf('forgiven_with') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('forgiven_with'));
}

// Was the forgiveness that closed this loan made with this repayment (`rows`)? Remembered in `forgiven_with`; one from before that
// is recognised by its size (under 1.00) and the day, when no other repayment of the loan shares it.
function closedByCentsOf_(loan, rows, settlements) {
  if (loan.status !== 'forgiven' || !loan.forgiveness_entry_id) return false;
  var marks = {};
  rows.forEach(function (s) { marks[repaymentMark_(s)] = true; });
  if (loan.forgiven_with) return !!marks[String(loan.forgiven_with)];
  var entry = getEntryById_(loan.forgiveness_entry_id);
  if (!entry || !isSmallRest_(Number(entry.amount))) return false;
  var day = String(entry.date).slice(0, 10), sameDay = {};
  settlements.forEach(function (s) {
    if (s.loan_id === loan.id && !s.offset_loan_id && String(s.date).slice(0, 10) === day) sameDay[repaymentMark_(s)] = true;
  });
  var found = Object.keys(sameDay);
  return found.length === 1 && !!marks[found[0]];
}

// Before a repayment is removed: older cents forgiven with it get their mark, so they go away with it.
function markCentsForgivenWith_(rows) {
  var settlements = getAllRows('Settlements');
  loansByIds_(rows.map(function (s) { return s.loan_id; })).forEach(function (loan) {
    if (loan.forgiven_with || !closedByCentsOf_(loan, rows, settlements)) return;
    ensureLoansForgivenWithColumn_();
    updateRowFields_('Loans', loan.id, { forgiven_with: repaymentMark_(rows.find(function (s) { return s.loan_id === loan.id; })) });
  });
}

// For the question before deleting a repayment: { currency, goes, stays } = cents forgiven with it, and what stays forgiven on the
// loans it paid. null when nothing was forgiven on them.
function forgivenOfRepayment_(rows, loanById, settlements) {
  var marks = {}, ids = {}, out = { currency: '', goes: 0, stays: 0 };
  rows.forEach(function (s) { marks[repaymentMark_(s)] = true; ids[s.loan_id] = true; });
  Object.keys(ids).forEach(function (id) {
    var loan = loanById[id];
    if (!loan) return;
    out.currency = loan.currency;
    loanForgivenParts_(loan).forEach(function (p) { out[p['with'] && marks[p['with']] ? 'goes' : 'stays'] += Number(p.amount); });
    if (loan.status !== 'forgiven' || !loan.forgiveness_entry_id) return;
    var entry = getEntryById_(loan.forgiveness_entry_id);
    if (entry) out[closedByCentsOf_(loan, rows, settlements) ? 'goes' : 'stays'] += Number(entry.amount);
  });
  out.goes = round2_(out.goes);
  out.stays = round2_(out.stays);
  return out.goes || out.stays ? out : null;
}

// The forgivenesses of these loans as they are now, to put back exactly if what comes next fails (once the repayments are back).
function forgivenessSnap_(loanIds) {
  var loans = loansByIds_(loanIds).filter(function (l) { return l.status === 'forgiven' || loanForgivenParts_(l).length; });
  var entries = [];
  loans.forEach(function (l) {
    [l.forgiveness_entry_id].concat(loanForgivenParts_(l).map(function (p) { return p.entry_id; })).forEach(function (id) {
      var e = id && getEntryById_(id);
      if (e) entries.push(e);
    });
  });
  return { loans: loans, entries: entries };
}
function restoreForgiveness_(snap) {
  snap.entries.forEach(function (e) { if (!getEntryById_(e.id)) appendRowObject('Entries', e); });
  loansByIds_(snap.loans.map(function (l) { return l.id; })).forEach(function (now) {
    var was = snap.loans.find(function (l) { return l.id === now.id; }), fields = {};
    ['status', 'forgiveness_entry_id', 'forgiven_parts', 'forgiven_with'].forEach(function (f) {
      if (now[f] !== undefined && String(now[f] || '') !== String(was[f] || '')) fields[f] = was[f] || '';
    });
    if (Object.keys(fields).length) updateRowFields_('Loans', now.id, fields);
  });
}

// `going` ({ settlement id: true }): repayment rows about to be deleted, counted as gone already. They are deleted last, so a delete cut
// off halfway still finds them when it is sent again (owner's plan, 2026-12-30).
function updateLoanStatusFromSettlements_(loanId, going) {
  going = going && typeof going === 'object' ? going : {};   // (also called by forEach, whose second argument is a number)
  var loan = getAllRows('Loans').find(function (l) { return l.id === loanId; });
  if (!loan) return;
  var mine = getAllRows('Settlements').filter(function (s) { return s.loan_id === loanId && !going[s.id]; });
  var repaid = mine.reduce(function (sum, s) { return sum + Number(s.amount); }, 0);
  loan = forgivenessAfterRepayments_(loan, mine, repaid);
  if (loan.status === 'forgiven') return;
  var remaining = Number(loan.amount) - repaid - loanForgivenPartsTotal_(loan);
  // Only real repayments make it "partly repaid"; a loan with just a forgiven part is still simply open.
  var status = remaining <= 0.004 ? 'repaid' : (repaid > 0.004 ? 'partially_repaid' : 'outstanding');

  if (status !== loan.status) {   // the same status again changes nothing in the Sheet (one trip less per loan a repayment touches)
    var sheet = getSheet('Loans');
    var headers = getHeaders(sheet);
    var rowIndex = findRowIndexById(sheet, headers, loanId);
    if (rowIndex !== -1) setCellByRow_(sheet, headers, rowIndex, 'status', status);
  }
  if (String(loan.pending_income) === '1') syncWaitingIncomeMarker_(loan, status);
}

// `paid` = this row's share of money that came in another currency ({ currency, amount, rate, rate_base }, RepayOtherCurrency.gs).
function recordSettlementRow_(loanId, date, amount, paymentMethodId, offsetLoanId, transferEntryId, limited, gapEntryId, gapLoanId, paid) {
  if (paid) ensureSettlementsPaidColumns_();
  appendRowObject('Settlements', {
    paid_currency: paid ? paid.currency : '',
    paid_amount: paid ? paid.amount : '',
    paid_rate: paid ? paid.rate : '',
    paid_rate_base: paid ? paid.rate_base : '',
    limited: limited ? 1 : '',
    gap_entry_id: gapEntryId || '',
    gap_loan_id: gapLoanId || '',
    id: Utilities.getUuid(),
    loan_id: loanId,
    date: date,
    amount: Math.round(Number(amount) * 1e6) / 1e6,   // 0.01, never the 0.009999999999990905 a subtraction leaves
    payment_method_id: paymentMethodId || '',
    offset_loan_id: offsetLoanId || '',
    transfer_entry_id: transferEntryId || ''
  });
}

// Recomputes a repayment's linked transfer Entry's amount as the sum of
// whichever real settlement rows still reference it — several rows from
// one recordRepayment call (FIFO across more than one loan) can share a
// single transfer_entry_id, since from the owner's perspective it was
// one real payment, so editing/deleting any one of them (updateSettlement/
// deleteSettlement, below) has to re-total the group rather than just
// touch that one row's own share. Removes the entry entirely once
// nothing real is left backing it, rather than leaving a phantom PEN 0.00
// transaction sitting in Recent entries. Deliberately only syncs the
// AMOUNT, never date/description/payment_method — those started out
// identical across every row in the group (one call, one payload), and
// with no single correct owner once they diverge, leaving them alone
// (editable by hand on the Entry itself, same as any other entry) beats
// guessing which row's edit should win.
function recalculateRepaymentTransferEntry_(transferEntryId, going) {
  going = going && typeof going === 'object' ? going : {};   // as in updateLoanStatusFromSettlements_
  if (!transferEntryId) return;
  var total = getAllRows('Settlements')
    .filter(function (s) { return s.transfer_entry_id === transferEntryId && !going[s.id]; })
    .reduce(function (sum, s) { return sum + Number(s.paid_currency ? s.paid_amount : s.amount); }, 0);   // (the money that moved, in its own currency)
  if (total <= 0.004) {
    deleteEntry_(transferEntryId);
  } else {
    setEntryField_(transferEntryId, 'amount', round2_(total));
  }
}

// The core of "record a repayment": friend + currency + direction +
// amount — never a single loan. `direction` is which debt is being paid
// down: 'they_owe_me' (they're paying you) or 'i_owe_them' (you're
// paying them).
//
// Phase 1 nets opposite-direction debt first, before any real money is
// applied — e.g. a loan they gave YOU cancels against the oldest
// expenses you covered for THEM, oldest-first on both sides, dollar for
// dollar. Every loan touched this way gets a real Settlement row on BOTH
// sides of the pair, each referencing the other via offset_loan_id, so
// the Sheet always explains why a balance moved even though no cash did.
//
// Phase 2 applies the actual amount being recorded, FIFO, to whatever's
// left in the direction being paid down. Any amount still left over once
// every loan in that direction is fully paid is returned as `overpaid` —
// the caller decides what that means (see createOverpaymentEntry_,
// below): income to the owner when direction is 'they_owe_me' (someone
// paid the owner more than they owed), or an expense of the owner's own
// when direction is 'i_owe_them' (the owner paid someone more than was
// owed) — mirror images of the same idea: money that moved beyond any
// real debt isn't a loan repayment at all, it's a real transaction in
// its own right, and whoever received it is the one who has to account
// for it.
// A repayment whose first try was cut off after some of its rows: they add up to less than its money entry, or the extra it was paid
// with was not filed and noted on every row.
function repaymentCutOff_(payload, landed, rows) {
  var sum = rows.reduce(function (n, r) { return n + Number(r.amount); }, 0);
  if (sum < Number(landed.amount) - 0.004) return true;
  return Number(payload.amount) - Number(landed.amount) > 0.004 && !rows.every(function (r) { return r.gap_entry_id || r.gap_loan_id; });
}

function recordRepayment(payload) {
  // Home's "+": a debt from before the app, saved together with the repayment that pays it (one request, speed rules).
  if (payload.opening_loan) return recordRepaymentWithOpening_(payload);
  var friend = getAllRows('Friends').find(function (f) { return f.id === payload.friend_id; });
  if (!friend) throw new Error(tr_('err.friendNotFound'));
  if (payload.direction !== 'they_owe_me' && payload.direction !== 'i_owe_them') {
    throw new Error(tr_('err.invalidDirection'));
  }
  // Paid in another currency at an agreed rate (RepayOtherCurrency.gs): from here on `payload.amount` is the debt's side of it.
  var paid = paidWith_(payload.paid_with, payload.currency || homeCurrency_());
  if (paid) payload = Object.assign({}, payload, { amount: round2_(paid.amount * paidPer_(paid)) });
  checkMoneyFields_(payload);
  var currency = payload.currency || homeCurrency_();
  // Business pack: from a project screen only THAT project's loans are paid down and offset. Blank = today's behaviour
  // (every loan of the person, oldest first, project ones included).
  var projectScope = projectIdForLoan_(payload.project_id);

  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();

  // The phone sends a client_id so a repayment sent twice (a lost reply, the app closed mid-save) is applied once: the
  // payment's transfer entry takes that id (or the extra's entry, when nothing was owed), and a repeat finds it. A first
  // try that stopped halfway (entry made, settlements not) is finished, not skipped.
  var clientId = saveIdOf_(payload), landed = null;
  if (clientId) {
    landed = getEntryById_(clientId);
    var landedRows = landed && landed.type === 'transfer' ? getAllRows('Settlements').filter(function (st) { return st.transfer_entry_id === clientId; }) : [];
    if (landed && (landed.type !== 'transfer' || landedRows.length)) {
      if (landed.type !== 'transfer' || paid || !repaymentCutOff_(payload, landed, landedRows)) {
        landedRows.forEach(function (st) { updateLoanStatusFromSettlements_(st.loan_id); });   // the last thing a first try writes
        return { overpaid: 0, currency: currency, overpayment_entry: null, repeat: true };
      }
      deleteRowsWhere_('Settlements', function (st) { return st.transfer_entry_id === clientId; });   // written again, all of them, below
    }
  }

  var settledByLoan = buildSettlementTotalsByLoan_();
  var active = getAllRows('Loans')
    .filter(function (l) {
      return l.friend_id === payload.friend_id && l.currency === currency && l.status !== 'forgiven' &&
        (!projectScope || String(l.project_id || '') === projectScope);
    })
    .map(function (l) {
      l.remaining = Number(l.amount) - (settledByLoan[l.id] || 0);
      return l;
    })
    .filter(function (l) { return l.remaining > 0.004; });

  function byDateAsc(a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); }
  var theyOweMe = active.filter(function (l) { return l.direction === 'they_owe_me'; }).sort(byDateAsc);
  var iOweThem = active.filter(function (l) { return l.direction === 'i_owe_them'; }).sort(byDateAsc);

  var primary = payload.direction === 'they_owe_me' ? theyOweMe : iOweThem;
  var secondary = payload.direction === 'they_owe_me' ? iOweThem : theyOweMe;

  // Set by the review queue / Telegram when converting a pending INCOME entry
  // ("this money was really a friend paying me back"). With no debt on record
  // there is nothing to pay down, and carrying on would just swap the income
  // for an identical "overpayment" income — so stop BEFORE any row is written
  // and let the caller leave the pending entry as it is.
  if (payload.require_owed && !primary.length) {
    throw new Error(payload.direction === 'they_owe_me'
      ? tr_('repay.noLoanFromYou', { friend: friend.name, cur: currency })
      : tr_('repay.noDebt', { cur: currency, friend: friend.name }));
  }

  // Home's "+" asks first when nothing is owed this way: the person says what the money is (a debt from before the app, an
  // expense / income, or a mistake). Nothing is written; the phone sends the repayment again with the answer.
  if (payload.ask_if_nothing_owed && !primary.length) return { nothing_owed: true, overpaid: 0, currency: currency };

  // The person chose which loans this pays (optional): { loan_id, amount } rows. Checked before anything is written.
  var allocations = cleanRepaymentAllocations_(payload.allocations, primary, Number(payload.amount) + (paid ? paidTolerance_(paid) : 0));
  // "Pay only the selected loans" (owner, 2026-11-28; as reassignRepayment): nothing spills onto the other loans; what the chosen
  // loans cannot take is the extra (income / expense), as when more than everything owed is paid. Ignored with no loans chosen.
  var limit = payload.limit === true && allocations.length > 0;
  if (limit) ensureSettlementsLimitedColumn_();

  // Phase 1 — offset opposite-direction debt first, oldest-first on both
  // sides. Skipped when the person chose the loans: they get exactly what was assigned, nothing is netted behind it.
  var primaryLeft = primary.map(function (l) { return l.remaining; });
  var secondaryLeft = secondary.map(function (l) { return l.remaining; });
  var touchedLoanIds = {};
  var pi = 0, si = 0;
  while (!allocations.length && pi < primary.length && si < secondary.length) {
    var chunk = Math.min(primaryLeft[pi], secondaryLeft[si]);
    if (chunk > 0.004) {
      recordSettlementRow_(primary[pi].id, payload.date, chunk, '', secondary[si].id);
      recordSettlementRow_(secondary[si].id, payload.date, chunk, '', primary[pi].id);
      primaryLeft[pi] -= chunk;
      secondaryLeft[si] -= chunk;
      touchedLoanIds[primary[pi].id] = true;
      touchedLoanIds[secondary[si].id] = true;
    }
    if (primaryLeft[pi] <= 0.004) pi++;
    if (secondaryLeft[si] <= 0.004) si++;
  }

  // How much of payload.amount phase 2 will actually apply — knowable
  // now, before running it, as min(what's being paid, what's left to pay
  // it against). Used to create ONE transfer Entry for the real money
  // moving in this call (see createTransferEntry_) — skipped entirely
  // when that figure is ~0, since then either nothing was owed in this
  // direction at all (nothing real happened here — see `overpaid` below,
  // which the caller turns into its own income/expense Entry instead) or
  // this call was pure phase-1 offsetting (no real money moved either).
  var primaryRemainingAfterPhase1 = 0;
  for (var pri = pi; pri < primaryLeft.length; pri++) primaryRemainingAfterPhase1 += primaryLeft[pri];
  var appliedAmount = limit
    ? Math.round(allocations.reduce(function (n, a) { return n + a.amount; }, 0) * 100) / 100
    : Math.min(Number(payload.amount), primaryRemainingAfterPhase1);
  // The other currency's cents cannot always hit the debt exactly: a difference that is only that rounding settles it whole.
  var extraMoney = 0, moneyApplied = appliedAmount;
  if (paid) {
    var due = limit ? appliedAmount : primaryRemainingAfterPhase1;
    if (due > 0.004 && Math.abs(Number(payload.amount) - due) <= paidTolerance_(paid)) payload.amount = appliedAmount = round2_(due);
    extraMoney = appliedAmount > 0.004 ? Math.max(0, round2_(paid.amount - appliedAmount / paidPer_(paid))) : paid.amount;
    if (Number(payload.amount) - appliedAmount <= 0.004) extraMoney = 0;
    moneyApplied = round2_(paid.amount - extraMoney);
  }
  var transferEntryId = '';
  if (appliedAmount > 0.004) {
    var repaymentTransferEntry = createTransferEntry_({
      id: clientId, isNew: !landed,
      date: payload.date,
      amount: moneyApplied,
      currency: paid ? paid.currency : currency,
      payment_method_id: payload.payment_method_id,
      description: payload.description || (payload.direction === 'they_owe_me'
        ? tr_('desc.repaymentFrom', { name: friend.name })
        : tr_('desc.repaymentTo', { name: friend.name }))
    });
    transferEntryId = repaymentTransferEntry.id;
  }

  // Phase 2 — apply the real amount, FIFO, continuing from wherever
  // phase 1 left off. The loans the person chose are paid first, by the amounts assigned; whatever is left of the
  // payment continues FIFO over the others.
  var cashLeft = Number(payload.amount);
  var rowsToWrite = [];   // written together below: a payment in another currency is shared over all of them
  allocations.forEach(function (a) {
    var idx = primary.findIndex(function (l) { return l.id === a.loan_id; });
    rowsToWrite.push({ loan_id: a.loan_id, amount: a.amount, limited: limit });
    primaryLeft[idx] -= a.amount;
    cashLeft -= a.amount;
    touchedLoanIds[a.loan_id] = true;
  });
  while (!limit && cashLeft > 0.004 && pi < primary.length) {
    var loan = primary[pi];
    var applyAmt = Math.min(cashLeft, primaryLeft[pi]);
    if (applyAmt > 0.004) {
      rowsToWrite.push({ loan_id: loan.id, amount: applyAmt });
      primaryLeft[pi] -= applyAmt;
      cashLeft -= applyAmt;
      touchedLoanIds[loan.id] = true;
    }
    if (primaryLeft[pi] <= 0.004) pi++;
  }
  var shares = paid ? paidShares_(rowsToWrite.map(function (w) { return w.amount; }), moneyApplied, paid) : [];
  rowsToWrite.forEach(function (w, i) {
    recordSettlementRow_(w.loan_id, payload.date, w.amount, payload.payment_method_id || '', '', transferEntryId, w.limited, '', '', shares[i]);
  });

  Object.keys(touchedLoanIds).forEach(updateLoanStatusFromSettlements_);

  // A rounded payment a bit SHORT of the loans chosen (owner, 2026-11-28): under 1.00 left on a loan it paid is forgiven when the
  // person kept the "Forgive the … left" line ticked (`forgive_rest`), so that loan closes.
  var forgiven = limit && payload.forgive_rest === true ? forgiveSmallRests_(allocations.map(function (a) { return a.loan_id; }), payload.date, transferEntryId) : [];

  // Whatever is left once nothing more is owed is real money and must never be
  // lost, so it is recorded HERE, in the same request as the repayment —
  // confirmed when the caller already has a category (overpay_category_id),
  // otherwise as a PENDING entry in the review queue to categorise later. It
  // used to depend on a second screen the owner could simply close.
  var overpaid = paid ? extraMoney : cashLeft > 0.004 ? cashLeft : 0;
  var extraCurrency = paid ? paid.currency : currency;   // the extra is money that moved, never the debt
  var overpaymentEntry = null;
  if (overpaid > 0) {
    // A company copy: the extra follows the loans this payment paid (or cancelled out).
    var follows = companyOfLoans_(primary.filter(function (l) { return touchedLoanIds[l.id]; }));
    overpaymentEntry = createOverpaymentEntry_(payload.direction === 'they_owe_me' ? 'income' : 'expense', Object.assign({
      friend_id: payload.friend_id,
      amount: Math.round(overpaid * 100) / 100,
      currency: extraCurrency,
      date: payload.date,
      payment_method_id: payload.payment_method_id,
      category_id: payload.overpay_category_id || '',
      pending: !payload.overpay_category_id,
      // Home's "+" when nothing was owed and the person chose "Save it as an expense / income" (2026-11-12): it is no overpayment,
      // so it reads as what it is ("Money to Ana"), or as the person's own description.
      description: payload.nothing_owed_entry && !transferEntryId ? (payload.description || tr_(payload.direction === 'they_owe_me' ? 'desc.moneyFrom' : 'desc.moneyTo', { name: friend.name })) : undefined,
      client_id: transferEntryId ? (clientId ? derivedSaveId_(clientId, 2) : '') : clientId   // the payment's own entry already carries the id
    }, follows));
    // The owner paid a trip's group more than was owed: that leftover is his share of what others paid, so it
    // belongs to that trip (every way of recording the repayment lands here — the trip screen, the Entries tab,
    // the Loans tab, Telegram). Income (the group paid him more) is never linked.
    if (payload.direction === 'i_owe_them' && friend.trip_id && tripById_(friend.trip_id)) {
      ensureEntriesTripColumn_();
      setEntryField_(overpaymentEntry.id, 'trip_id', friend.trip_id);
    }
    // Business pack: what a client paid beyond the debt is income of THAT project (and what the owner paid beyond, its cost).
    if (!follows && projectScope) linkEntryToProject_(overpaymentEntry.id, projectScope);
    // The extra belongs to this repayment: remember it, so the history shows one total and the sheet edits it as one.
    if (transferEntryId) {
      ensureSettlementsGapColumn_();
      var gapSheet = getSheet('Settlements');
      var gapHeaders = getHeaders(gapSheet);
      getAllRows('Settlements').filter(function (st) { return st.transfer_entry_id === transferEntryId; }).forEach(function (st) {
        setCellByRow_(gapSheet, gapHeaders, findRowIndexById(gapSheet, gapHeaders, st.id), 'gap_entry_id', overpaymentEntry.id);
      });
    }
  }

  // `currency` goes with `overpaid`, `debt_currency` with `forgiven` (the same one unless it was paid in another currency).
  return { overpaid: overpaid, currency: extraCurrency, debt_currency: currency, overpayment_entry: overpaymentEntry, forgiven: forgiven };
}

// What counts as a rounding difference left on a loan (owner, 2026-11-28): less than 1.00 of its currency.
var SMALL_REST_MAX_ = 1;
// What is left on a loan now (its amount minus repayments and parts already forgiven); 0 for a forgiven loan.
function loanRestNow_(loan) {
  if (!loan || loan.status === 'forgiven') return 0;
  var settled = buildSettlementTotalsByLoan_()[loan.id] || 0;
  return Math.round((Number(loan.amount) - settled - loanForgivenPartsTotal_(loan)) * 100) / 100;
}
function isSmallRest_(rest) { return rest > 0.004 && rest < SMALL_REST_MAX_ - 0.004; }

// The category a small forgiven rest is booked in: a shared expense's own category (the friend's cents of that dinner become the
// owner's), else "Other" of the right kind (expense when the friend owed, income when the owner did), else the first of that kind.
function smallRestCategory_(loan) {
  var type = loan.direction === 'they_owe_me' ? 'expense' : 'income';
  var cats = getAllRows('Categories').filter(function (c) { return c.type === type; });
  if (type === 'expense' && loan.origin === 'entry' && loan.entry_id) {
    var src = getEntryById_(loan.entry_id);
    if (src && cats.some(function (c) { return c.id === src.category_id; })) return src.category_id;
  }
  var other = cats.find(function (c) { return c.key === 'other' && String(c.hidden || '') !== 'yes'; }) || cats.find(function (c) { return String(c.hidden || '') !== 'yes'; });
  return other ? other.id : '';
}

// Forgives what is left on each of these loans when it is a rounding difference. Returns [{ loan_id, amount, entry_id }].
// `transferEntryId`: the repayment's money entry, remembered on the loan so deleting that repayment takes these cents back too.
function forgiveSmallRests_(loanIds, date, transferEntryId) {
  var out = [];
  var seen = {};
  (loanIds || []).forEach(function (id) {
    if (seen[id]) return;
    seen[id] = true;
    var loan = getAllRows('Loans').find(function (l) { return l.id === id; });
    var rest = loanRestNow_(loan);
    if (!isSmallRest_(rest)) return;
    var cat = smallRestCategory_(loan);
    if (!cat) return;   // no category of that kind at all: it stays owed
    var res = forgiveLoan({ id: id, amount: rest, category_id: cat, date: date || Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd') });
    if (transferEntryId && res && res.entry) {
      ensureLoansForgivenWithColumn_();
      updateRowFields_('Loans', id, { forgiven_with: transferEntryId });
    }
    out.push({ loan_id: id, amount: rest, entry_id: res && res.entry ? res.entry.id : '' });
  });
  return out;
}

// A repayment of a debt the app did not know about (owner, 2026-11-12): the debt from before the app (`opening`, no money
// entry, no account) is added first, then the repayment pays it as usual. A refused repayment takes the new debt away again.
function recordRepaymentWithOpening_(payload) {
  var o = payload.opening_loan || {};
  var rest = Object.assign({}, payload);
  delete rest.opening_loan;
  delete rest.ask_if_nothing_owed;
  if (o.date && payload.date && String(o.date) > String(payload.date)) throw new Error(tr_('repay.openingAfter'));
  var loan = addLoan({
    friend_id: payload.friend_id, direction: payload.direction, amount: o.amount,
    currency: payload.currency, date: o.date, description: o.description || '', project_id: payload.project_id, opening: true
  });
  var result;
  try {
    result = recordRepayment(rest);
  } catch (e) {
    deleteRowsWhere_('Settlements', function (r) { return r.loan_id === loan.id; });
    deleteRowsWhere_('Loans', function (r) { return r.id === loan.id; });
    throw e;
  }
  result.opening_loan_id = loan.id;
  return result;
}

// "Choose which loans this pays": [{ loan_id, amount }]. Each loan must be one of the person's open loans in the
// direction being paid down (`primary`), each used once, each amount > 0 and no more than that loan still owes, and the
// total no more than the payment. Returns the cleaned list ([] = plain FIFO).
function cleanRepaymentAllocations_(list, primary, paymentAmount) {
  // Not a list at all (a hand-made request): refused, never read as "none chosen", which would pay oldest first (testers 2026-11-28).
  if (list !== undefined && list !== null && list !== '' && !Array.isArray(list)) throw new Error(tr_('repay.allocUnreadable'));
  if (!Array.isArray(list) || !list.length) return [];
  var seen = {};
  var total = 0;
  var out = list.map(function (a) {
    if (!a || typeof a !== 'object') throw new Error(tr_('repay.allocUnreadable'));
    var loan = primary.find(function (l) { return l.id === String((a && a.loan_id) || ''); });
    var amount = Math.round(Number(a && a.amount) * 100) / 100;
    if (!loan || seen[loan.id] || !(amount > 0)) throw new Error(tr_('repay.allocBad'));
    if (amount > loan.remaining + 0.004) throw new Error(tr_('repay.allocTooMuch', { cur: loan.currency, amount: moneyFmt_(loan.remaining) }));
    seen[loan.id] = true;
    total += amount;
    return { loan_id: loan.id, amount: amount };
  });
  if (total > paymentAmount + 0.004) throw new Error(tr_('repay.allocOverPayment'));
  return out;
}

// The leftover from recordRepayment, above, once nothing more is owed —
// not a loan repayment at all at that point, a real transaction in its
// own right, so it becomes a real confirmed Entry (per principle 6, this
// is a direct result of the owner's own manual action, same reasoning as
// forgiving a loan converting to an expense directly — it doesn't land
// in the pending review queue). `type` is 'income' (someone paid the
// owner more than they owed) or 'expense' (the owner paid someone more
// than was owed) — mirror images, see recordRepayment above.
//
// An income entry needs a Payor, not a Friend (see Payors.gs) — reuses
// one matching the friend's name if it already exists, creates one if
// not, so the entry looks like any other income entry rather than
// leaving "Received from" unresolvable. An expense entry just uses
// `paid_by: 'me'` — the owner paid it themselves, out of pocket, same as
// any other plain expense; it's deliberately NOT split with the friend
// (this money already isn't a debt with them, by definition — it's what
// was left over once every debt was gone).
//
// `payload.pending` (set by recordRepayment when the caller gave no category)
// creates the entry as PENDING with no category, to be categorised from the
// review queue. A later non-pending call with the same figures (the app's
// "pick a category" step, which still calls recordOverpaymentIncome/Expense)
// COMPLETES that pending entry instead of adding a second one.
// `payload.extra_ask` (the repayment paid company AND personal loans, companyOfLoans_): it always waits, with the category picked.
function createOverpaymentEntry_(type, payload) {
  var clientId = clientSaveId_(payload);
  if (clientId) {
    var made = getEntryById_(clientId);
    if (made) return made;   // a repeat of a save that already landed
  }
  if (!payload.friend_id) throw new Error(tr_('loan.missingFriend'));
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.pending && !payload.category_id) throw new Error(tr_('err.pickCategory'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));

  var friend = getAllRows('Friends').find(function (f) { return f.id === payload.friend_id; });
  if (!friend) throw new Error(tr_('err.friendNotFound'));
  if (typeof BOT_ACTION_ !== 'undefined' && BOT_ACTION_) (BOT_ACTION_.friends = BOT_ACTION_.friends || []).push(String(friend.id));   // the bot's Undo names them

  var description = payload.description || (type === 'income'
    ? tr_('desc.overpaymentFrom', { name: friend.name })
    : tr_('desc.overpaymentTo', { name: friend.name }));
  var amount = Number(payload.amount);
  var currency = payload.currency || homeCurrency_();

  var waits = !!(payload.pending || payload.extra_ask);
  if (!waits) {
    var waiting = getAllRows('Entries').find(function (e) {
      return e.status === 'pending' && e.source === 'manual' && e.type === type && e.description === description &&
        e.currency === currency && e.date === payload.date && Math.abs(Number(e.amount) - amount) < 0.005;
    });
    if (waiting) {
      updateEntryFields(waiting.id, {
        category_id: payload.category_id,
        payment_method_id: payload.payment_method_id || waiting.payment_method_id || '',
        status: extraAsks_(waiting) ? 'pending' : 'confirmed'   // (asked about on its card first)
      });
      return getEntryById_(waiting.id);
    }
  }

  var entry = {
    id: clientId || Utilities.getUuid(),
    type: type,
    date: payload.date,
    amount: amount,
    currency: currency,
    category_id: payload.pending ? '' : (payload.category_id || ''),
    description: description,
    payment_method_id: payload.payment_method_id || '',
    paid_by: type === 'income' ? findOrCreatePayorByName_(friend.name).id : 'me',
    status: waits ? 'pending' : 'confirmed',
    source: 'manual',
    external_id: '',
    import_batch_id: '',
    created_at: nowTimestamp_()
  };
  // A company's loan (a lender's installment interest, Business 2 piece 3) puts it on the loan's company / project; so does the
  // extra of a repayment or a forgiven debt (companyOfLoans_, CompanyCopy.gs); otherwise money with a friend stays personal.
  var link = payload.company_id || payload.project_id ? businessLinkFor_(type, payload.project_id, payload.company_id) : null;
  if (link && link.company_id) { ensureBusinessSheets_(); entry.company_id = link.company_id; entry.project_id = link.project_id; }
  else if (defaultCompanyId_()) {
    entry.company_id = ''; entry.project_id = '';
    if (waits && payload.personal_kept) Object.assign(entry, personalKeptField_(true));   // waiting, and Personal on purpose
  }
  if (payload.extra_ask) Object.assign(entry, extraAskField_());
  appendRowObject('Entries', entry);
  return entry;
}

function recordOverpaymentIncome(payload) {
  return createOverpaymentEntry_('income', payload);
}

function recordOverpaymentExpense(payload) {
  return createOverpaymentEntry_('expense', payload);
}

// "I saved this as an expense / plain transfer, but it was really a
// repayment" — one call that does the whole swap safely (see CHANGELOG.md,
// 2026-10-01). Order matters: the old entry (and the loan it made) must be
// gone BEFORE the repayment is worked out, or FIFO would settle that loan
// and the loan could then never be deleted. Because that makes the delete
// come first, everything that could be refused is checked up front, a
// snapshot of what's about to be deleted is taken, and if anything fails
// after the delete the snapshot is put back and the repayment's partial
// rows are removed — so the owner never ends up with the original lost
// and no repayment either.
//
// Refused (nothing touched) when the entry is:
// - not an expense or a plain transfer;
// - a transfer already linked to a loan or repayment (it IS the money
//   movement of one — converting it would count that payment twice);
// - an expense whose debt already has repaid money recorded against it, unless the caller says what to do with those
//   repayments (payload.repayments 'keep' | 'cancel' — see deleteLoan; since 2026-10-28).
// Remembers rows inside the save (withSaveMemo_, Api.gs): "Mark as repayment" went to the Sheet 47 times (owner, 2026-12-02: too slow).
function convertEntryToRepayment(payload) {
  return withScriptLockOnce_(function () { return withSaveMemo_(function () { return convertEntryInto_(payload, 'repayment'); }); });
}

// Same swap, but the entry becomes a NEW LOAN with a friend ("this transfer
// was really me lending / borrowing") — payload as addLoan plus entry_id.
// direction here is the loan's: 'they_owe_me' = the owner lent the money.
function convertEntryToLoan(payload) {
  return withScriptLockOnce_(function () { return withSaveMemo_(function () { return convertEntryInto_(payload, 'loan'); }); });
}

// The other way round: "I saved this as a loan, but it was really an expense
// (or income)". The loan's linked transfer entry is what the person edits, and
// the Expense / Income tab says what it really was. payload = the new entry's
// fields (as createEntry) + entry_id (the loan's transfer entry) + repayments
// ('keep' | 'cancel', needed only when the loan already has repayments — the
// same two choices as deleting such a loan, see deleteLoan).
// The new entry is written FIRST and the loan removed after, so a refusal or
// failure leaves the loan exactly as it was (the new entry is taken back).
// A lent loan (they_owe_me) can only become an expense and a borrowed one
// (i_owe_them) only an income, matching how the money moved.
function convertLoanToEntry(payload) {
  return withScriptLockOnce_(function () { return convertLoanEntryInto_(payload); });
}

function convertLoanEntryInto_(payload) {
  ensureLoansTransferEntryColumn_();
  var loan = getAllRows('Loans').find(function (l) { return l.transfer_entry_id === payload.entry_id; });
  if (!loan) throw new Error(tr_('convert.notLoanMovement'));
  if (['expense', 'income', 'investment', 'transfer'].indexOf(payload.type) === -1) throw new Error(tr_('convert.loanOnlyExpenseIncome'));
  // Money that LEFT (a loan the owner gave) can only be an expense or an investment deposit; money that ARRIVED (a loan the
  // owner received) only an income or an investment withdrawal (a negative amount, the way investments store it). A plain
  // transfer between the owner's own accounts is either way — "this was never a loan".
  var lent = loan.direction === 'they_owe_me';
  if (payload.type === 'expense' || payload.type === 'income') {
    if (lent !== (payload.type === 'expense')) throw new Error(tr_(lent ? 'convert.lentIsExpense' : 'convert.borrowedIsIncome'));
  } else if (payload.type === 'investment') {
    var withdrawal = Number(payload.amount) < 0;
    if (lent === withdrawal) throw new Error(tr_(lent ? 'convert.lentIsDeposit' : 'convert.borrowedIsWithdrawal'));
    if (!payload.to_payment_method_id) throw new Error(tr_('err.pickPlatform'));
  } else if (payload.type === 'transfer' && !payload.payment_method_id && !payload.to_payment_method_id) {
    throw new Error(tr_('err.pickAccount'));
  }
  if (loan.status === 'forgiven') throw new Error(tr_('convert.loanForgiven'));
  if (!(Math.abs(Number(payload.amount)) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  ensureSettlementsOffsetColumn_();
  var hasRepayments = getAllRows('Settlements').some(function (s) { return s.loan_id === loan.id; });
  if (hasRepayments && payload.repayments !== 'keep' && payload.repayments !== 'cancel') {
    throw new Error(tr_('convert.pickRepayments'));
  }

  var created = createEntry({
    type: payload.type,
    date: payload.date,
    amount: payload.amount,
    currency: payload.currency,
    category_id: payload.category_id,
    description: payload.description,
    paid_by: payload.paid_by || (payload.type === 'income' ? undefined : 'me'),   // the owner's own money: an account only counts when 'me'
    payment_method_id: payload.payment_method_id,
    to_payment_method_id: payload.to_payment_method_id,   // a transfer's other account / an investment's platform
    tag_ids: payload.tag_ids,
    trip_id: payload.trip_id,
    project_id: payload.project_id,
    company_id: payload.company_id,
    igv_amount: payload.igv_amount
  });
  try {
    deleteLoan(loan.id, payload.repayments);
  } catch (err) {
    deleteEntry_(created.id);
    throw new Error(tr_('convert.nothingChanged', { error: err.message }));
  }
  return { entry: created, kept_repayments: hasRepayments && payload.repayments === 'keep' };
}

// "I recorded this as a loan, but it was really a REPAYMENT" (entry-type conversions, step 4). The loan's money entry is what
// the person edits, as Transfer → Repayment. The loan is deleted (with keep / cancel for ITS repayments, as deleteLoan) and the
// repayment recorded — in that order, so the repayment's FIFO sees the right debts. Money that LEFT (a loan the owner gave) can
// only be a repayment the owner made ("I paid them"); money that ARRIVED (a loan received) only a repayment received.
// Any failure puts the loan, its money entry and its repayments back exactly. payload as recordRepayment (+ overpay_category_id
// or overpay_pending_ok) + entry_id + repayments ('keep' | 'cancel', only when the loan has real repayments).
function convertLoanToRepayment(payload) {
  return withScriptLockOnce_(function () { return convertLoanToRepaymentInto_(payload); });
}

function convertLoanToRepaymentInto_(payload) {
  ensureLoansTransferEntryColumn_();
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsOffsetColumn_();
  var loansBefore = getAllRows('Loans');
  var loan = loansBefore.find(function (l) { return l.transfer_entry_id === payload.entry_id; });
  if (!loan) throw new Error(tr_('convert.notLoanMovement'));
  var expected = loan.direction === 'they_owe_me' ? 'i_owe_them' : 'they_owe_me';
  if (payload.direction !== expected) throw new Error(tr_(loan.direction === 'they_owe_me' ? 'convert.loanToRepaymentOut' : 'convert.loanToRepaymentIn'));
  if (!getAllRows('Friends').some(function (f) { return f.id === payload.friend_id; })) throw new Error(tr_('err.friendNotFound'));
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  if (!payload.overpay_category_id && !payload.overpay_pending_ok) throw new Error(tr_('convert.pickExtraCategory'));
  if (loan.status === 'forgiven') throw new Error(tr_('convert.loanForgiven'));

  var settlementsBefore = getAllRows('Settlements');
  var own = settlementsBefore.filter(function (s) { return s.loan_id === loan.id; });
  var realRepayments = own.some(function (s) { return !s.offset_loan_id; });
  if (realRepayments && payload.repayments !== 'keep' && payload.repayments !== 'cancel') throw new Error(tr_('convert.pickRepayments'));

  var guard = captureLoanRelease_(loan, payload.entry_id, payload.friend_id);

  try {
    deleteLoan(loan.id, own.length ? (payload.repayments || 'keep') : undefined);
    var result = recordRepayment({
      friend_id: payload.friend_id,
      direction: payload.direction,
      amount: payload.amount,
      currency: payload.currency,
      date: payload.date,
      payment_method_id: payload.payment_method_id,
      description: withoutAutoLoanDescription_(loan, payload.description),   // the old loan's default text is not the repayment's own
      overpay_category_id: payload.overpay_category_id,
      overpay_pending_ok: payload.overpay_pending_ok,
      allocations: payload.allocations,   // the loans chosen, and only those (owner, 2026-11-28: the list in every place)
      limit: payload.limit,
      forgive_rest: payload.forgive_rest
    });
    return { overpaid: result.overpaid, currency: result.currency, overpayment_entry: result.overpayment_entry, forgiven: result.forgiven };
  } catch (err) {
    guard.rollback(err);
  }
}

// The description a loan shows by default when it has none of its own: "Loan to {friend}" / "Loan from {friend}". It is NEVER
// stored as the loan's own description, so it follows the loan — change the person or the direction and it reads right again.
// The entry and the forms show it as the default text, and the person can type their own, which is then kept.
function autoLoanDescription_(loan) {
  var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  var name = friend ? friend.name : tr_('label.unknownFriend');
  return loan.direction === 'they_owe_me' ? tr_('desc.loanTo', { name: name }) : tr_('desc.loanFrom', { name: name });
}

// Same idea for a repayment: "Repayment from / to {friend}" is the default its money entry shows, never "my own" text.
function withoutAutoRepaymentDescription_(loan, typed) {
  var friend = loan && getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  var auto = loan ? tr_(loan.direction === 'they_owe_me' ? 'desc.repaymentFrom' : 'desc.repaymentTo', { name: friend ? friend.name : '' }) : '';
  return String(typed === undefined || typed === null ? '' : typed).trim() === String(auto).trim() ? '' : String(typed || '');
}

// `typed` is what the entry / form carried. If it is just the loan's default text it means "no description of my own": ''.
function withoutAutoLoanDescription_(loan, typed) {
  return String(typed === undefined || typed === null ? '' : typed).trim() === String(autoLoanDescription_(loan)).trim() ? '' : String(typed || '');
}

// A loan's money entry and the loan are ONE thing (owner's rule, 2026-10-28): editing the entry in the app updates the loan
// itself, the reverse of syncLoanTransferEntry_. Called by `updateEntryFromApp_` BEFORE the entry is written, and through
// `updateLoan`, so the loan's own rules apply and a refusal ("a repaid loan's friend / currency stay", "not below what is
// repaid") stops the whole edit with nothing changed. Only what both records share travels: date, amount, currency, the
// account and the description (an auto-made "Loan to {friend}" text is not stored as the loan's own description).
function syncLoanBeforeEntryEdit_(entryId, fields) {
  if (!fields) return;
  var shared = ['date', 'amount', 'currency', 'payment_method_id', 'description'];
  if (!shared.some(function (k) { return fields[k] !== undefined; })) return;
  ensureLoansTransferEntryColumn_();
  var loan = getAllRows('Loans').find(function (l) { return l.transfer_entry_id === entryId; });
  if (!loan) return;
  var description = loan.description || '';
  if (fields.description !== undefined) description = withoutAutoLoanDescription_(loan, fields.description);
  var next = {
    id: loan.id,
    friend_id: loan.friend_id,
    direction: loan.direction,
    amount: fields.amount !== undefined ? Math.abs(Number(fields.amount)) : Number(loan.amount),
    currency: fields.currency || loan.currency,
    date: fields.date || loan.date,
    due_date: loan.due_date,
    payment_method_id: fields.payment_method_id !== undefined ? fields.payment_method_id : (loan.payment_method_id || ''),
    description: description
  };
  var unchanged = Number(next.amount) === Number(loan.amount) && next.currency === loan.currency && next.date === loan.date &&
    String(next.payment_method_id || '') === String(loan.payment_method_id || '') && String(next.description) === String(loan.description || '');
  if (unchanged) return;
  updateLoan(next);
}

// "I recorded this loan wrongly": a loan's money entry opened as Transfer → New loan (entry-type conversions). Changing only
// what updateLoan allows (date, account, description, due date, amount not below what is repaid; anything while nothing is
// repaid) edits the loan IN PLACE and keeps it. Changing the person, the direction or the currency of a loan that already has
// repayments, or an amount below them, REPLACES it: the old loan is deleted (keep / cancel for its repayments, as deleteLoan)
// and the new one added, with everything put back if that fails. `loanToLoanPlan_` is the one place that decides which.
function loanToLoanPlan_(loan, payload) {
  ensureSettlementsOffsetColumn_();
  var rows = getAllRows('Settlements').filter(function (s) { return s.loan_id === loan.id; });
  var settled = rows.reduce(function (n, s) { return n + Number(s.amount); }, 0);
  var realPaid = rows.reduce(function (n, s) { return s.offset_loan_id ? n : n + Number(s.amount); }, 0);
  var identityChanged = payload.friend_id !== loan.friend_id || payload.direction !== loan.direction ||
    (payload.currency || homeCurrency_()) !== loan.currency;
  var tooLow = Number(payload.amount) < settled - 0.004;
  var inPlace = !(settled > 0.004 && (identityChanged || tooLow));
  var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  return { inPlace: inPlace, paid: realPaid, rows: rows.length, currency: loan.currency, friend: friend ? friend.name : '' };
}

// What the phone asks before saving a loan as another loan: does it need the keep / cancel decision?
function checkLoanToLoan(payload) {
  var loan = getAllRows('Loans').find(function (l) { return l.transfer_entry_id === payload.entry_id; });
  if (!loan) throw new Error(tr_('convert.notLoanMovement'));
  var plan = loanToLoanPlan_(loan, payload);
  return { needsRelease: !plan.inPlace, paid: plan.paid, currency: plan.currency, friend: plan.friend };
}

function convertLoanToLoan(payload) {
  return withScriptLockOnce_(function () { return convertLoanToLoanInto_(payload); });
}

function convertLoanToLoanInto_(payload) {
  ensureLoansTransferEntryColumn_();
  var loan = getAllRows('Loans').find(function (l) { return l.transfer_entry_id === payload.entry_id; });
  if (!loan) throw new Error(tr_('convert.notLoanMovement'));
  if (payload.direction !== 'they_owe_me' && payload.direction !== 'i_owe_them') throw new Error(tr_('err.invalidDirection'));
  if (!getAllRows('Friends').some(function (f) { return f.id === payload.friend_id; })) throw new Error(tr_('err.friendNotFound'));
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  if (loan.status === 'forgiven') throw new Error(tr_('convert.loanForgiven'));
  var plan = loanToLoanPlan_(loan, payload);
  var fields = {
    friend_id: payload.friend_id, direction: payload.direction, amount: payload.amount,
    currency: payload.currency || homeCurrency_(), date: payload.date,
    due_date: payload.due_date || (plan.inPlace ? loan.due_date : ''),   // a blank due date must not erase the loan's own
    payment_method_id: payload.payment_method_id,
    // The form still carries the OLD "Loan to {person}" default: that is "no description of my own", so the new loan's default
    // ("Loan from {new person}") is generated, instead of freezing the old person's name into it.
    description: withoutAutoLoanDescription_(loan, payload.description)
  };
  if (plan.inPlace) {
    var edited = updateLoan(Object.assign({ id: loan.id, project_id: payload.project_id }, fields));
    return { loan: edited, in_place: true };
  }
  if (plan.paid > 0.004 && payload.repayments !== 'keep' && payload.repayments !== 'cancel') throw new Error(tr_('convert.pickRepayments'));
  var guard = captureLoanRelease_(loan, payload.entry_id, payload.friend_id);
  try {
    deleteLoan(loan.id, payload.repayments || 'keep');
    var created = addLoan(Object.assign({ project_id: payload.project_id }, fields));
    return { loan: created, in_place: false };
  } catch (err) {
    guard.rollback(err);
  }
}

// Taken BEFORE a loan is deleted so everything deleting it can touch can be put back exactly if what comes next fails: the
// loan, its money entry, its repayment rows (and the other half of any cancel-out), the money entries behind them (shrunk or
// removed by "cancel"), and the status of every involved loan. `rollback(err)` always throws: "Nothing was changed — …", or,
// if even the undo fails, the message that spells out the original entry so it can be re-entered.
function captureLoanRelease_(loan, entryId, otherFriendId) {
  var settlementsBefore = getAllRows('Settlements');
  var loansBefore = getAllRows('Loans');
  var own = settlementsBefore.filter(function (s) { return s.loan_id === loan.id; });
  var involved = {};
  involved[loan.id] = true;
  own.forEach(function (s) { if (s.offset_loan_id) involved[s.offset_loan_id] = true; });
  var snapSettlements = settlementsBefore.filter(function (s) { return involved[s.loan_id] || (s.offset_loan_id && involved[s.offset_loan_id]); });
  var snapEntryIds = {};
  snapEntryIds[entryId] = true;
  snapSettlements.forEach(function (s) { if (s.transfer_entry_id) snapEntryIds[s.transfer_entry_id] = true; });
  var snapEntries = getAllRows('Entries').filter(function (e) { return snapEntryIds[e.id]; });
  var settlementIdsBefore = {}, loanIdsBefore = {}, entryIdsBefore = {};
  settlementsBefore.forEach(function (s) { settlementIdsBefore[s.id] = true; });
  loansBefore.forEach(function (l) { loanIdsBefore[l.id] = true; });
  getAllRows('Entries').forEach(function (e) { entryIdsBefore[e.id] = true; });
  var forgivenBefore = forgivenessSnap_(Object.keys(involved));
  var friendIds = {};
  friendIds[loan.friend_id] = true;
  if (otherFriendId) friendIds[otherFriendId] = true;
  return {
    rollback: function (err) {
      try {
        deleteRowsWhere_('Settlements', function (r) { return !settlementIdsBefore[r.id]; });
        deleteRowsWhere_('Loans', function (r) { return !loanIdsBefore[r.id]; });
        getAllRows('Entries').forEach(function (e) { if (!entryIdsBefore[e.id]) deleteEntry_(e.id); });
        if (!getAllRows('Loans').some(function (l) { return l.id === loan.id; })) appendRowObject('Loans', loan);
        var present = {};
        getAllRows('Settlements').forEach(function (s) { present[s.id] = true; });
        snapSettlements.forEach(function (s) { if (!present[s.id]) appendRowObject('Settlements', s); });
        snapEntries.forEach(function (e) {
          if (getEntryById_(e.id)) setEntryField_(e.id, 'amount', e.amount); else appendRowObject('Entries', e);
        });
        restoreForgiveness_(forgivenBefore);
        getAllRows('Loans').filter(function (l) { return friendIds[l.friend_id]; })
          .forEach(function (l) { updateLoanStatusFromSettlements_(l.id); });
      } catch (undoErr) {
        var movement = snapEntries.find(function (e) { return e.id === entryId; }) || {};
        throw new Error(tr_('convert.undoFailed', { what: movement.description || entryId, date: movement.date || '', amount: movement.amount ? moneyFmt_(Number(movement.amount)) : '', error: err.message }));
      }
      throw new Error(tr_('convert.nothingChanged', { error: err.message }));
    }
  };
}

// "I recorded this as a repayment, but it was really an expense / income / a loan" (entry-type conversions, step 3).
// The repayment's money entry is what the person edits. The repayment is CANCELLED (the debts it paid are owed again,
// exactly as when deleting that entry — discardEntryWithRepayments_) and the new thing takes its place. As for a loan
// (convertLoanToEntry) the new entry / loan is written FIRST and the repayment removed after; if that fails the new one
// is taken back and the repayment's rows put back. Money that arrived (the repaid debts were owed TO the owner) can only
// become an income or a loan the other person gave; money that left, only an expense or a loan the owner gave.
// payload: the fields of createEntry (convertRepaymentToEntry) or of addLoan (convertRepaymentToLoan) + entry_id.
function convertRepaymentToEntry(payload) {
  return withScriptLockOnce_(function () { return convertRepaymentEntryInto_(payload, 'entry'); });
}

function convertRepaymentToLoan(payload) {
  return withScriptLockOnce_(function () { return convertRepaymentEntryInto_(payload, 'loan'); });
}

function convertRepaymentEntryInto_(payload, kind) {
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsOffsetColumn_();
  var mine = getAllRows('Settlements').filter(function (s) { return s.transfer_entry_id === payload.entry_id && !s.offset_loan_id; });
  if (!mine.length) throw new Error(tr_('convert.notRepaymentMovement'));
  var firstLoan = getAllRows('Loans').find(function (l) { return l.id === mine[0].loan_id; });
  var moneyIn = !!firstLoan && firstLoan.direction === 'they_owe_me';   // the debts repaid were owed TO the owner: money arrived
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  if (kind === 'entry') {
    if (payload.type !== 'expense' && payload.type !== 'income') throw new Error(tr_('convert.repaymentOnlyThese'));
    if (moneyIn !== (payload.type === 'income')) throw new Error(tr_(moneyIn ? 'convert.repaymentIncomeOnly' : 'convert.repaymentExpenseOnly'));
  } else if (payload.direction !== (moneyIn ? 'i_owe_them' : 'they_owe_me')) {
    throw new Error(tr_(moneyIn ? 'convert.repaymentLoanIn' : 'convert.repaymentLoanOut'));
  }

  var settlementsSnap = getAllRows('Settlements').filter(function (s) { return s.transfer_entry_id === payload.entry_id; });
  var entrySnap = getEntryById_(payload.entry_id);
  var extraSnaps = repaymentExtraEntries_(settlementsSnap);   // the repayment's extra income / expense goes with it
  var forgivenBefore = forgivenessSnap_(settlementsSnap.map(function (s) { return s.loan_id; }));
  var created, newLoan;
  if (kind === 'entry') {
    created = createEntry({
      type: payload.type, date: payload.date, amount: payload.amount, currency: payload.currency,
      category_id: payload.category_id, description: payload.description, paid_by: payload.paid_by,
      payment_method_id: payload.payment_method_id, tag_ids: payload.tag_ids, trip_id: payload.trip_id,
      project_id: payload.project_id, company_id: payload.company_id, igv_amount: payload.igv_amount
    });
  } else {
    newLoan = addLoan({
      friend_id: payload.friend_id, direction: payload.direction, amount: payload.amount, currency: payload.currency,
      date: payload.date, due_date: payload.due_date, payment_method_id: payload.payment_method_id,
      description: withoutAutoRepaymentDescription_(firstLoan, payload.description)   // the old repayment's default text is not the loan's own
    });
  }
  try {
    discardEntryWithRepayments_(payload.entry_id);
    extraSnaps.forEach(function (e) { deleteEntry_(e.id); });
  } catch (err) {
    // Take the new one back and put the repayment (and its extra entry) back as it was.
    try {
      if (created) deleteEntry_(created.id);
      if (newLoan) deleteLoan(newLoan.id);
      var present = {};
      getAllRows('Settlements').forEach(function (s) { present[s.id] = true; });
      settlementsSnap.forEach(function (s) { if (!present[s.id]) appendRowObject('Settlements', s); });
      if (entrySnap && !getEntryById_(entrySnap.id)) appendRowObject('Entries', entrySnap);
      extraSnaps.forEach(function (e) { if (!getEntryById_(e.id)) appendRowObject('Entries', e); });
      restoreForgiveness_(forgivenBefore);
      settlementsSnap.forEach(function (s) { updateLoanStatusFromSettlements_(s.loan_id); });
    } catch (undoErr) {
      throw new Error(tr_('convert.undoFailed', { what: (entrySnap && (entrySnap.description || entrySnap.id)) || payload.entry_id,
        date: entrySnap ? entrySnap.date : '', amount: entrySnap ? entrySnap.amount : '', error: err.message }));
    }
    throw new Error(tr_('convert.nothingChanged', { error: err.message }));
  }
  return kind === 'entry' ? { entry: created } : { loan: newLoan };
}

// "I recorded this repayment against the wrong person / amount / account / direction": the repayment's money entry is
// edited as a repayment and re-recorded (entry-type conversions, step 3b). Cancel first, then record — FIFO has to see the
// debts the old repayment had paid as owed again — so the order is the reverse of convertRepaymentToEntry, and a failure
// at any point puts the old repayment back exactly (its settlement rows, its money entry, the loans' statuses) and takes
// back whatever the new recording wrote. payload as recordRepayment (+ overpay_category_id or overpay_pending_ok) + entry_id.
function convertRepaymentToRepayment(payload) {
  return withScriptLockOnce_(function () { return convertRepaymentToRepaymentInto_(payload); });
}

function convertRepaymentToRepaymentInto_(payload) {
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsOffsetColumn_();
  ensureLoansTransferEntryColumn_();
  var settlementsBefore = getAllRows('Settlements');
  var oldSettlements = settlementsBefore.filter(function (s) { return s.transfer_entry_id === payload.entry_id; });
  if (!oldSettlements.some(function (s) { return !s.offset_loan_id; })) throw new Error(tr_('convert.notRepaymentMovement'));
  if (payload.direction !== 'they_owe_me' && payload.direction !== 'i_owe_them') throw new Error(tr_('err.invalidDirection'));
  if (!getAllRows('Friends').some(function (f) { return f.id === payload.friend_id; })) throw new Error(tr_('err.friendNotFound'));
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  if (!payload.overpay_category_id && !payload.overpay_pending_ok) throw new Error(tr_('convert.pickExtraCategory'));

  var loansBefore = getAllRows('Loans');
  var settlementIdsBefore = {}, loanIdsBefore = {}, entryIdsBefore = {};
  settlementsBefore.forEach(function (s) { settlementIdsBefore[s.id] = true; });
  loansBefore.forEach(function (l) { loanIdsBefore[l.id] = true; });
  getAllRows('Entries').forEach(function (e) { entryIdsBefore[e.id] = true; });
  var entrySnap = getEntryById_(payload.entry_id);
  var extraSnaps = repaymentExtraEntries_(oldSettlements);   // the old repayment's extra income / expense goes with it
  var oldLoan = loansBefore.find(function (l) { return oldSettlements[0] && l.id === oldSettlements[0].loan_id; });
  var friendIds = {};
  friendIds[payload.friend_id] = true;
  oldSettlements.forEach(function (s) {
    var l = loansBefore.find(function (x) { return x.id === s.loan_id; });
    if (l) friendIds[l.friend_id] = true;
  });

  var forgivenBefore = forgivenessSnap_(oldSettlements.map(function (s) { return s.loan_id; }));
  try {
    discardEntryWithRepayments_(payload.entry_id);
    extraSnaps.forEach(function (e) { deleteEntry_(e.id); });   // the new recording books its own extra if one is needed
    var result = recordRepayment({
      friend_id: payload.friend_id,
      direction: payload.direction,
      amount: payload.amount,
      currency: payload.currency,
      date: payload.date,
      payment_method_id: payload.payment_method_id,
      description: withoutAutoRepaymentDescription_(oldLoan, payload.description),   // the old repayment's default text is not the new one's own
      overpay_category_id: payload.overpay_category_id,
      overpay_pending_ok: payload.overpay_pending_ok,
      allocations: payload.allocations,   // the loans the person chose (Home, owner 2026-11-23); none = oldest first
      limit: payload.limit,               // only those loans; the rest is the extra (owner, 2026-11-28)
      forgive_rest: payload.forgive_rest  // a rounding difference left on them is forgiven
    });
    return { overpaid: result.overpaid, currency: result.currency, overpayment_entry: result.overpayment_entry, forgiven: result.forgiven };
  } catch (err) {
    try {
      deleteRowsWhere_('Settlements', function (r) { return !settlementIdsBefore[r.id]; });
      deleteRowsWhere_('Loans', function (r) { return !loanIdsBefore[r.id]; });
      getAllRows('Entries').forEach(function (e) { if (!entryIdsBefore[e.id]) deleteEntry_(e.id); });
      var present = {};
      getAllRows('Settlements').forEach(function (s) { present[s.id] = true; });
      oldSettlements.forEach(function (s) { if (!present[s.id]) appendRowObject('Settlements', s); });
      if (entrySnap && !getEntryById_(entrySnap.id)) appendRowObject('Entries', entrySnap);
      extraSnaps.forEach(function (e) { if (!getEntryById_(e.id)) appendRowObject('Entries', e); });
      restoreForgiveness_(forgivenBefore);
      getAllRows('Loans').filter(function (l) { return friendIds[l.friend_id]; })
        .forEach(function (l) { updateLoanStatusFromSettlements_(l.id); });
    } catch (undoErr) {
      throw new Error(tr_('convert.undoFailed', { what: (entrySnap && (entrySnap.description || entrySnap.id)) || payload.entry_id,
        date: entrySnap ? entrySnap.date : '', amount: entrySnap ? entrySnap.amount : '', error: err.message }));
    }
    throw new Error(tr_('convert.nothingChanged', { error: err.message }));
  }
}

// Deleting a WHOLE repayment from the person's repayment screen (owner's rule, 2026-10-28): the app no longer deletes a
// repayment's money movement or its extra entry in Home — it takes the person to the repayment's own screen, and this is
// what that screen's "Delete this repayment" calls. A repayment is ONE total, so everything goes together: its settlement
// rows (the debts it paid are owed again), its money movement and its extra income / expense entry. `id` = a settlement row
// of the repayment (the history line's id). All or nothing: on a failure everything is put back and the message says so.
function deleteRepayment(payload) {
  return withScriptLockOnce_(function () { return deleteRepaymentInto_(payload); });
}

function deleteRepaymentInto_(payload) {
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsOffsetColumn_();
  var all = getAllRows('Settlements');
  var first = all.find(function (s) { return s.id === payload.id; });
  if (!first) throw new Error(tr_('convert.notRepaymentMovement'));
  if (first.offset_loan_id) throw new Error(tr_('repay.autoOffsetDelete'));
  var rows = first.transfer_entry_id
    ? all.filter(function (s) { return s.transfer_entry_id === first.transfer_entry_id && !s.offset_loan_id; })
    : [first];   // a repayment from before money entries existed is its one row
  var rowIds = {};
  rows.forEach(function (s) { rowIds[s.id] = true; });
  var entrySnap = first.transfer_entry_id ? getEntryById_(first.transfer_entry_id) : null;
  var extraSnaps = repaymentExtraEntries_(rows);
  var held = first.transfer_entry_id ? withholdingsOfEntry_(first.transfer_entry_id) : [];
  refuseWithholdingPaid_(held);
  var loanIds = {};
  rows.forEach(function (s) { loanIds[s.loan_id] = true; });
  var forgivenBefore = forgivenessSnap_(Object.keys(loanIds));
  try {
    markCentsForgivenWith_(rows);
    Object.keys(loanIds).forEach(function (id) { updateLoanStatusFromSettlements_(id, rowIds); });
    extraSnaps.forEach(function (e) { deleteEntry_(e.id); });
    if (entrySnap) deleteEntry_(entrySnap.id);
    deleteRowsWhere_('Settlements', function (s) { return rowIds[s.id]; });   // last: a repeat finds the repayment by them
  } catch (err) {
    try {
      var present = {};
      getAllRows('Settlements').forEach(function (s) { present[s.id] = true; });
      rows.forEach(function (s) { if (!present[s.id]) appendRowObject('Settlements', s); });
      if (entrySnap && !getEntryById_(entrySnap.id)) appendRowObject('Entries', entrySnap);
      extraSnaps.forEach(function (e) { if (!getEntryById_(e.id)) appendRowObject('Entries', e); });
      restoreForgiveness_(forgivenBefore);
      Object.keys(loanIds).forEach(updateLoanStatusFromSettlements_);
    } catch (undoErr) {
      throw new Error(tr_('convert.undoFailed', { what: (entrySnap && (entrySnap.description || entrySnap.id)) || first.id,
        date: entrySnap ? entrySnap.date : first.date, amount: entrySnap ? entrySnap.amount : first.amount, error: err.message }));
    }
    throw new Error(tr_('convert.nothingChanged', { error: err.message }));
  }
  dropWithholdings_(held);
  return { done: true };
}

// May already be inside routeActionOnce_'s lock (same execution) — only
// take and release it here when nobody up the stack has.
function withScriptLockOnce_(fn) {
  var lock = LockService.getScriptLock();
  var ownsLock = !lock.hasLock();
  if (ownsLock) {
    waitLockOrBusy_(lock, 20000);   // a plain-words error, marked busy (Triggers.gs)
    if (SAVE_MEMO_) SAVE_MEMO_.ids = {};   // rows may have moved while waiting
  }
  try {
    return fn();
  } finally {
    if (ownsLock) lock.releaseLock();
  }
}

// kind: 'repayment' | 'loan'.
// The answer to a conversion that already landed whole (its answer was lost): only when the loan or repayment made from that entry is
// the one asked for. null = nothing of the kind.
function convertedBefore_(newId, payload, kind) {
  var same = function (r) { return Math.abs(Number(r.amount) - Number(payload.amount)) < 0.005; };
  if (kind === 'loan') {
    var loan = getAllRows('Loans').find(function (l) { return l.id === newId; });
    return loan && loan.friend_id === payload.friend_id && loan.direction === payload.direction && same(loan) ? { loan: loan, repeat: true } : null;
  }
  var money = getEntryById_(newId);
  if (!money || money.type !== 'transfer' || !same(money)) return null;
  var paidLoans = {};
  getAllRows('Settlements').forEach(function (s) { if (s.transfer_entry_id === newId) paidLoans[s.loan_id] = true; });
  var friends = getAllRows('Loans').some(function (l) { return paidLoans[l.id] && l.friend_id === payload.friend_id && l.direction === payload.direction; });
  return friends ? { overpaid: 0, currency: money.currency, debt_currency: money.currency, overpayment_entry: null, forgiven: [], repeat: true } : null;
}

// Rows of a snapshot that are no longer in their tab, put back as they were (matched by every value: tags and bills have no id).
function putBackMissing_(sheetName, rows) {
  if (!rows.length) return;
  var key = function (r) { return r.id ? String(r.id) : [r.entry_id, r.tag_id, r.friend_id, r.payor_id].join('|'); };
  var there = {};
  getAllRows(sheetName).forEach(function (r) { there[key(r)] = true; });
  rows.forEach(function (r) { if (!there[key(r)]) appendRowObject(sheetName, r); });
}

function convertEntryInto_(payload, kind) {
  var entry = getEntryById_(payload.entry_id);
  // What the entry becomes gets an id made from the entry's own, so trying again after a cut finds it (create first, delete last).
  var newId = clientSaveId_({ client_id: payload.entry_id }) ? derivedSaveId_(String(payload.entry_id), 3) : '';
  if (!entry) {
    var doneBefore = newId ? convertedBefore_(newId, payload, kind) : null;
    if (doneBefore) return doneBefore;
    throw new Error(tr_('convert.gone'));
  }
  if (entry.type !== 'expense' && entry.type !== 'income' && entry.type !== 'transfer' && entry.type !== 'investment') {
    throw new Error(tr_(kind === 'loan' ? 'convert.onlyLoan' : 'convert.onlyRepayment'));
  }
  // An investment's money direction decides: a deposit (positive, the money left) can only be a loan the owner gave or a
  // repayment the owner paid; a withdrawal (negative, the money arrived) only a loan received or a repayment received.
  if (entry.type === 'investment') {
    var left = Number(entry.amount) > 0;
    var wanted = kind === 'loan' ? (left ? 'they_owe_me' : 'i_owe_them') : (left ? 'i_owe_them' : 'they_owe_me');
    if (payload.direction !== wanted) {
      throw new Error(tr_(left ? (kind === 'loan' ? 'convert.depositIsLent' : 'convert.depositIsPaid') : (kind === 'loan' ? 'convert.withdrawalIsBorrowed' : 'convert.withdrawalIsReceived')));
    }
  }
  // A repayment's extra income / expense is part of that repayment: converting it would delete it on its own. One way out
  // (owner, 2026-12-19): the extra becomes a LOAN of its whole amount, the repayment keeps what its loans took, and the new
  // loan is remembered on the repayment's rows (`gap_loan_id`) so the bank's one line still matches the two.
  var asPart = repaymentPartInfo_(entry.id);
  var extraRows = null;
  if (asPart && asPart.kind === 'gap') {
    if (kind !== 'loan' || bankInstallmentEntryIds_()[entry.id]) throw new Error(tr_('typeChange.isRepaymentExtra'));
    checkExtraToLoan_(entry, payload, asPart);
    extraRows = repaymentOfEntry_(entry.id).rows;
  }
  if (payload.direction !== 'they_owe_me' && payload.direction !== 'i_owe_them') throw new Error(tr_('err.invalidDirection'));
  if (!getAllRows('Friends').some(function (f) { return f.id === payload.friend_id; })) throw new Error(tr_('err.friendNotFound'));
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  // The app asks for the extra's category up front; Telegram can't, so it sets
  // overpay_pending_ok and any extra waits in the review queue (recordRepayment).
  if (kind === 'repayment' && !payload.overpay_category_id && !payload.overpay_pending_ok) throw new Error(tr_('convert.pickExtraCategory'));

  ensureLoansTransferEntryColumn_();
  ensureSettlementsTransferEntryColumn_();
  var settlementsBefore = getAllRows('Settlements');
  var loansBefore = getAllRows('Loans');

  if (entry.type === 'transfer') {
    var linked = settlementsBefore.some(function (s) { return s.transfer_entry_id === entry.id; }) ||
      loansBefore.some(function (l) { return l.transfer_entry_id === entry.id; });
    if (linked) {
      throw new Error(tr_('convert.alreadyMovement'));
    }
  }

  var ownLoans = loansBefore.filter(function (l) { return l.origin === 'entry' && l.entry_id === entry.id; });
  var ownLoanIds = {};
  ownLoans.forEach(function (l) { ownLoanIds[l.id] = true; });
  // Debts of this expense that friends already (partly) repaid are allowed since 2026-10-28: the person chooses what
  // happens to those repayments ('keep' | 'cancel', the same two choices as deleting the expense; the app asks first).
  // Nothing real paid back (only automatic cancel-outs) needs no choice — that is the "keep" path and creates no credit.
  var repaidOwnLoanIds = ownLoans.filter(function (l) {
    return l.status !== 'forgiven' && settlementsBefore.some(function (s) { return s.loan_id === l.id; });
  }).map(function (l) { return l.id; });
  if (repaidOwnLoanIds.length && entryRepaidLoansSummary_(entry.id).length &&
      payload.repayments !== 'keep' && payload.repayments !== 'cancel') {
    throw new Error(tr_('convert.debtHasRepayments'));
  }

  // Snapshot, then: its own debts go, the loan or repayment is made, and the entry itself is deleted last (2026-12-30: deleted first,
  // a save cut off in between lost the money movement for good).
  var snapshot = {
    entry: entry,
    splits: getAllRows('Entry Splits').filter(function (r) { return r.entry_id === entry.id; }),
    tags: getAllRows('Entry Tags').filter(function (r) { return r.entry_id === entry.id; }),
    bills: entryBillsSheetExists_() ? getAllRows('Entry Bills').filter(function (r) { return r.entry_id === entry.id; }) : [],
    loans: ownLoans
  };
  var settlementIdsBefore = {};
  settlementsBefore.forEach(function (s) { settlementIdsBefore[s.id] = true; });
  var loanIdsBefore = {};
  loansBefore.forEach(function (l) { loanIdsBefore[l.id] = true; });
  var entryIdsBefore = {};
  getAllRows('Entries').forEach(function (e) { entryIdsBefore[e.id] = true; });

  // Releasing repaid debts touches more than the entry: the repayments themselves, the money entries behind them
  // (shrunk or removed by "cancel") and the other side of any automatic cancel-out. Kept so a failure can put it all back.
  var repaidSnap = null;
  if (repaidOwnLoanIds.length) {
    var involved = {};
    repaidOwnLoanIds.forEach(function (id) { involved[id] = true; });
    settlementsBefore.forEach(function (s) { if (involved[s.loan_id] && s.offset_loan_id) involved[s.offset_loan_id] = true; });
    var snapSettlements = settlementsBefore.filter(function (s) { return involved[s.loan_id] || (s.offset_loan_id && involved[s.offset_loan_id]); });
    var snapTransferIds = {};
    snapSettlements.forEach(function (s) { if (s.transfer_entry_id) snapTransferIds[s.transfer_entry_id] = true; });
    repaidSnap = {
      loanIds: Object.keys(involved),
      forgiven: forgivenessSnap_(Object.keys(involved)),
      settlements: snapSettlements,
      entries: getAllRows('Entries').filter(function (e) { return snapTransferIds[e.id]; })
    };
  }
  if (repaidOwnLoanIds.length && payload.repayments === 'cancel') repaidOwnLoanIds.forEach(cancelLoanRepayments_);

  try {
    if (ownLoans.length || snapshot.splits.length) deleteEntrySplitsAndLoansForEntry_(entry.id);
    if (kind === 'loan') {
      var loan = addLoan({
        client_id: newId,
        friend_id: payload.friend_id,
        direction: payload.direction,
        amount: payload.amount,
        currency: payload.currency,
        date: payload.date,
        due_date: payload.due_date,
        payment_method_id: payload.payment_method_id,
        description: payload.description,
        project_id: payload.project_id,   // only sent for a partner's loan on a company copy (Partners.gs); blank otherwise
        company_id: payload.company_id
      });
      if (extraRows) {
        ensureSettlementsGapLoanColumn_();
        extraRows.forEach(function (r) { updateRowFields_('Settlements', r.id, { gap_entry_id: '', gap_loan_id: loan.id }); });
        deleteEntry_(entry.id);
        return { loan: loan, from_extra: true };
      }
      deleteEntry_(entry.id);
      rememberPayeeHabit_(entry, 'loan', payload);   // PayeeGuess.gs: the next one from this place gets a suggestion
      return { loan: loan };
    }
    var result = recordRepayment({
      client_id: newId,
      friend_id: payload.friend_id,
      direction: payload.direction,
      amount: payload.amount,
      currency: payload.currency,
      date: payload.date,
      payment_method_id: payload.payment_method_id,
      description: payload.description,
      overpay_category_id: payload.overpay_category_id,   // recordRepayment books the extra itself
      require_owed: payload.require_owed,                 // Telegram: income with nothing owed stays income
      allocations: payload.allocations,                   // the loans the person chose (Home, owner 2026-11-23); none = oldest first
      limit: payload.limit,                               // only those loans; the rest is the extra (owner, 2026-11-28)
      forgive_rest: payload.forgive_rest,                 // a rounding difference left on them is forgiven
      paid_with: payload.paid_with                        // the money came in another currency, at the rate agreed
    });
    deleteEntry_(entry.id);
    rememberPayeeHabit_(entry, 'repayment', payload);
    return { overpaid: result.overpaid, currency: result.currency, debt_currency: result.debt_currency, overpayment_entry: result.overpayment_entry, forgiven: result.forgiven };
  } catch (err) {
    // Undo: remove whatever was written, put the original back exactly as
    // it was.
    try {
      deleteRowsWhere_('Settlements', function (r) { return !settlementIdsBefore[r.id]; });
      deleteRowsWhere_('Loans', function (r) { return !loanIdsBefore[r.id]; });
      getAllRows('Entries').forEach(function (e) {
        if (!entryIdsBefore[e.id]) deleteEntry_(e.id);
      });
      if (!getEntryById_(entry.id)) appendRowObject('Entries', snapshot.entry);
      putBackMissing_('Entry Splits', snapshot.splits);
      putBackMissing_('Entry Tags', snapshot.tags);
      putBackMissing_('Entry Bills', snapshot.bills);
      putBackMissing_('Loans', snapshot.loans);
      if (extraRows) extraRows.forEach(function (r) { updateRowFields_('Settlements', r.id, { gap_entry_id: r.gap_entry_id, gap_loan_id: r.gap_loan_id || '' }); });
      if (repaidSnap) {
        // The repayments of the released debts, and the money entries behind them, exactly as they were.
        var settlementsNow = {};
        getAllRows('Settlements').forEach(function (s) { settlementsNow[s.id] = true; });
        repaidSnap.settlements.forEach(function (s) { if (!settlementsNow[s.id]) appendRowObject('Settlements', s); });
        repaidSnap.entries.forEach(function (e) {
          if (getEntryById_(e.id)) setEntryField_(e.id, 'amount', e.amount);
          else appendRowObject('Entries', e);
        });
        restoreForgiveness_(repaidSnap.forgiven);
        repaidSnap.loanIds.forEach(updateLoanStatusFromSettlements_);
      }
      getAllRows('Loans').filter(function (l) { return l.friend_id === payload.friend_id; })
        .forEach(function (l) { updateLoanStatusFromSettlements_(l.id); });
    } catch (undoErr) {
      throw new Error(tr_('convert.undoFailed', { what: snapshot.entry.description || snapshot.entry.id, date: snapshot.entry.date,
        amount: snapshot.entry.amount, error: err.message }));
    }
    throw new Error(tr_('convert.nothingChanged', { error: err.message }));
  }
}

// ---- Retrospective "from X to Y" descriptions for transfers (2026-10-02) ----
// The Entries form now fills this in for NEW plain transfers; this does the
// same for existing ones, on demand from the Sheet menu (item 21), after a
// preview. Plain = confirmed, not a repayment/loan's money movement (those
// name the friend), with both a From and a To account. Account NAMES only —
// never the last-4 digits, and a trailing "(1234)" inside a nickname is
// dropped too. Empty descriptions are the safe default; replacing text the
// owner or an email already put there is a separate, explicit choice.
function planTransferDescriptions_() {
  var pmById = rowsById_(getAllRows('Payment Methods'));
  var links = buildTransferLinkMap_();
  var nameOf = function (id) {
    var pm = pmById[id];
    return pm ? String(pm.nickname).replace(/\s*\(\s*\d+\s*\)\s*$/, '') : '';
  };
  var blank = [], filled = [];
  getAllRows('Entries').forEach(function (e) {
    if (e.type !== 'transfer' || e.status !== 'confirmed' || links[e.id]) return;
    var from = nameOf(e.payment_method_id), to = nameOf(e.to_payment_method_id);
    if (!from || !to) return;
    var text = 'from ' + from + ' to ' + to;
    var current = String(e.description || '').trim();
    if (current === text) return;
    (current === '' ? blank : filled).push({ id: e.id, text: text, old: current, date: e.date });
  });
  return { blank: blank, filled: filled };
}

function applyTransferDescriptions_(items) {
  withWriteBatch_(function () {
    items.forEach(function (i) { setEntryField_(i.id, 'description', i.text); });
  });
  return items.length;
}

// Sheet menu item 21: shows what would change and only changes anything
// after a choice.
function menuFillTransferDescriptions() {
  var ui = SpreadsheetApp.getUi();
  var plan = planTransferDescriptions_();
  if (!plan.blank.length && !plan.filled.length) {
    ui.alert('Nothing to do — every plain transfer between your own accounts already has its "from X to Y" description.');
    return;
  }
  var sample = plan.filled.slice(0, 5).map(function (i) { return '  "' + i.old + '" → "' + i.text + '"'; }).join('\n');
  var msg = plan.blank.length + ' transfers have no description.\n' +
    plan.filled.length + ' have one already' + (sample ? ', e.g.:\n' + sample : '.') + '\n\n' +
    'YES = fill only the ' + plan.blank.length + ' empty ones (safe).\n' +
    'NO = also REPLACE the ' + plan.filled.length + ' existing descriptions.\n' +
    'CANCEL = do nothing.';
  var answer = ui.alert('Fill transfer descriptions', msg, ui.ButtonSet.YES_NO_CANCEL);
  var items = answer === ui.Button.YES ? plan.blank : (answer === ui.Button.NO ? plan.blank.concat(plan.filled) : null);
  if (!items) return;
  ui.alert('Done — ' + applyTransferDescriptions_(items) + ' descriptions updated.');
}

// For every transfer Entry that is really a loan's or a repayment's money
// movement: { kind: 'repayment'|'loan', friend, direction } where direction
// is the underlying loan's ('they_owe_me' = the friend is on the receiving
// end of the owner's money / paying the owner back — the app words it).
// A transfer with no entry here is a plain move between the owner's own
// accounts ("Between Accounts"). Real settlements only (an offset has no
// transfer entry). Read once per request by listEntries / the search index.
function buildTransferLinkMap_() {
  ensureSettlementsGapColumn_();
  ensureSettlementsTransferEntryColumn_();
  ensureLoansTransferEntryColumn_();
  var friends = {};
  getAllRows('Friends').forEach(function (f) { friends[f.id] = f.name; });
  var loans = getAllRows('Loans');
  var loanById = {};
  var map = {};
  loans.forEach(function (l) {
    loanById[l.id] = l;
    if (l.transfer_entry_id) {
      map[l.transfer_entry_id] = { kind: 'loan', friend: friends[l.friend_id] || '', friend_id: l.friend_id, direction: l.direction };
      if (l.refund_of) map[l.transfer_entry_id].refund_of = String(l.refund_of);   // a friend's part of a refund (Refunds.gs): titled as such on Home
    }
  });
  getAllRows('Settlements').forEach(function (s) {
    if (!s.transfer_entry_id || s.offset_loan_id) return;
    var loan = loanById[s.loan_id];
    if (!loan) return;
    var link = map[s.transfer_entry_id];
    if (!link || link.kind !== 'repayment') link = map[s.transfer_entry_id] = { kind: 'repayment', friend: friends[loan.friend_id] || '', friend_id: loan.friend_id, direction: loan.direction };
    // Paid in another currency: what the debt dropped, shown on Home's row (RepayOtherCurrency.gs).
    if (s.paid_currency && Number(s.amount)) link.debt = { currency: String(loan.currency), amount: round2_(((link.debt && link.debt.amount) || 0) + Number(s.amount)) };
  });
  // the extra (income/expense) entry of a repayment: the app offers to open the repayment's editor for it
  getAllRows('Settlements').forEach(function (s) {
    if (!s.gap_entry_id || s.offset_loan_id || map[s.gap_entry_id]) return;
    var loan = loanById[s.loan_id];
    if (loan) map[s.gap_entry_id] = { kind: 'repaymentExtra', friend: friends[loan.friend_id] || '', friend_id: loan.friend_id, direction: loan.direction, transfer_entry_id: s.transfer_entry_id || '' };
  });
  // the expense / income a forgiveness booked (whole or a part): the app locks its amount before the form closes
  loans.forEach(function (l) {
    var ids = loanForgivenParts_(l).map(function (p) { return p.entry_id; });
    if (l.forgiveness_entry_id) ids.push(l.forgiveness_entry_id);
    ids.forEach(function (id) {
      if (!map[id]) map[id] = { kind: 'forgiveness', friend: friends[l.friend_id] || '', friend_id: l.friend_id, direction: l.direction };
    });
  });
  // A partner's contribution / distribution (Partners.gs): no `friend`, so nothing treats it as a loan; the phone reads `partner`.
  var partnerLinks = partnerLinkMap_();
  Object.keys(partnerLinks).forEach(function (id) { if (!map[id]) map[id] = partnerLinks[id]; });
  return map;
}

// What deleting this entry would also undo — asked by the app BEFORE it
// confirms a delete, so the owner is told when the entry is a repayment's
// money movement. `repayment`: real settlements that reference it as their
// transfer entry (friend, direction, total); `loan`: it is a cash loan's
// own money movement (delete that from the Loans tab instead).
// What friends really paid back on this expense's loans: deleting the expense turns
// each of these into a refund loan (see refundAndDeleteRepaidLoan_). One row per friend + currency.
function entryRepaidLoansSummary_(entryId) {
  var friends = {};
  getAllRows('Friends').forEach(function (f) { friends[f.id] = f.name; });
  var settlements = getAllRows('Settlements');
  var out = {};
  getAllRows('Loans').forEach(function (l) {
    if (l.origin !== 'entry' || l.entry_id !== entryId || (l.status === 'forgiven' && !l.forgiveness_entry_id)) return;
    var paid = settlements.reduce(function (sum, s) { return s.loan_id === l.id && !s.offset_loan_id ? sum + Number(s.amount) : sum; }, 0);
    if (paid <= 0.004) return;
    var key = l.friend_id + '|' + l.currency + '|' + l.direction;
    if (!out[key]) out[key] = { friend: friends[l.friend_id] || '', currency: l.currency, direction: l.direction, total: 0 };
    out[key].total += paid;
  });
  return Object.keys(out).map(function (k) { return out[k]; });
}

// ---- A repayment's two entries, kept in step when one is edited in Home (owner's request, 2026-10-28) ----
// A repayment can have two entries: its money movement (transfer, what the loans took) and its extra (income/expense, the
// part with no loan). `repaymentOfEntry_` says which of them an entry is, and which settlement rows belong to that repayment.
function repaymentOfEntry_(entryId) {
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsGapColumn_();
  var rows = getAllRows('Settlements').filter(function (s) { return !s.offset_loan_id; });
  var asTransfer = rows.filter(function (s) { return s.transfer_entry_id === entryId; });
  if (asTransfer.length) return { kind: 'transfer', rows: asTransfer, transferId: entryId, gapId: (asTransfer.find(function (s) { return s.gap_entry_id; }) || {}).gap_entry_id || '' };
  var asGap = rows.filter(function (s) { return s.gap_entry_id === entryId; });
  if (asGap.length) return { kind: 'gap', rows: asGap, transferId: asGap[0].transfer_entry_id || '', gapId: entryId };
  return null;
}

// Is this entry one of a repayment's two entries (its money movement or its extra income / expense)? Those are never deleted
// or converted on their own (owner's rule, 2026-10-28): a repayment is ONE total, deleted as a whole from the person's
// repayment screen. Returns { kind: 'transfer' | 'gap', settlementId, friend } or null. `settlementId` is the id
// deleteRepayment takes.
function repaymentPartInfo_(entryId) {
  var link = repaymentOfEntry_(entryId);
  if (!link) return null;
  var loan = getAllRows('Loans').find(function (l) { return l.id === link.rows[0].loan_id; });
  var friend = loan && getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  return { kind: link.kind, settlementId: link.rows[0].id, friend: friend ? friend.name : '' };
}

// The app's `discardEntry` action (and Telegram's Discard button) refuse a repayment's entries with the way out spelled out.
// Internal callers (the conversions that cancel a repayment, deleteRepayment) use discardEntryWithRepayments_ directly.
function refuseRepaymentPartDiscard_(entryId) {
  var part = repaymentPartInfo_(entryId);
  if (part) throw new Error(tr_('repay.deleteInRepaymentScreen', { friend: part.friend }));
}

// The extra (income / expense) entries that still exist behind these repayment rows (`gap_entry_id`). Turning a repayment into
// something else replaces the WHOLE repayment — loans and extra, one total — so the conversions remove them with it.
function repaymentExtraEntries_(settlementRows) {
  ensureSettlementsGapColumn_();
  var seen = {}, out = [];
  (settlementRows || []).forEach(function (s) {
    if (!s.gap_entry_id || seen[s.gap_entry_id]) return;
    seen[s.gap_entry_id] = true;
    var e = getEntryById_(s.gap_entry_id);
    if (e) out.push(e);
  });
  return out;
}

// Before an app edit is written: the amount of a repayment's money movement is changed from the person's repayment history
// (where the loans and the extra are split), never straight here.
function guardRepaymentEntryEdit_(entryId, fields) {
  if (!fields || (fields.amount === undefined && fields.currency === undefined)) return;
  var link = repaymentOfEntry_(entryId);
  if (!link) return;
  var entry = getEntryById_(entryId);
  // Another currency is another debt: a plain edit would relabel the entry while the repayment stays on the old currency's
  // loans (owner, 2026-11-10). The app re-records it instead (convertRepaymentToRepayment); an older phone is refused here.
  if (entry && fields.currency !== undefined && String(fields.currency).toUpperCase() !== String(entry.currency).toUpperCase()) {
    throw new Error(tr_('repay.editCurrencyRerecord'));
  }
  if (fields.amount === undefined) return;
  if (entry && Math.abs(Number(fields.amount) - Number(entry.amount)) > 0.004) {
    throw new Error(tr_(link.kind === 'transfer' ? 'repay.editAmountInHistory' : 'repay.editExtraInHistory'));
  }
}

// A forgiveness entry's amount and currency ARE what was forgiven (the loan's balance moved by exactly that), so they are not
// editable on the entry: delete it to undo the forgiveness, then forgive what was meant. Category, description, date, account
// and the rest stay editable. Returns the refusal text, or ''.
function forgivenessEditBlock_(entryId, fields) {
  if (!fields || (fields.amount === undefined && fields.currency === undefined)) return '';
  if (!forgivenessOfEntry_(entryId)) return '';
  var entry = getEntryById_(entryId);
  if (!entry) return '';
  var amountChanged = fields.amount !== undefined && Math.abs(Number(fields.amount) - Number(entry.amount)) > 0.004;
  var currencyChanged = fields.currency !== undefined && String(fields.currency) !== String(entry.currency);
  return amountChanged || currencyChanged ? tr_('forgive.entryLocked') : '';
}

// After an app edit is written: a new date or account of either entry carries over to the other one and to the repayment
// rows, so they stay one transfer on the same day from the same account. (The amount of the extra needs nothing: the total
// is read live.)
function syncRepaymentAfterEntryEdit_(entryId, fields) {
  if (!fields || (fields.date === undefined && fields.payment_method_id === undefined)) return;
  var link = repaymentOfEntry_(entryId);
  if (!link) return;
  var entry = getEntryById_(entryId);
  if (!entry) return;
  var change = {};
  if (fields.date !== undefined) change.date = entry.date;
  if (fields.payment_method_id !== undefined) change.payment_method_id = entry.payment_method_id || '';
  var siblingId = link.kind === 'transfer' ? link.gapId : link.transferId;
  if (siblingId && getEntryById_(siblingId)) updateEntryFields(siblingId, change);
  var sheet = getSheet('Settlements');
  var headers = getHeaders(sheet);
  link.rows.forEach(function (st) {
    var idx = findRowIndexById(sheet, headers, st.id);
    if (idx === -1) return;
    if (change.date !== undefined) setCellByRow_(sheet, headers, idx, 'date', change.date);
    if (change.payment_method_id !== undefined) setCellByRow_(sheet, headers, idx, 'payment_method_id', change.payment_method_id);
  });
}

// transfer entry id -> { gapEntryId, total }: repayments whose money came in two entries. A bank statement shows ONE line for
// the total, so the statement matcher needs it (see matchStatements_).
function buildRepaymentTotalsForMatching_() {
  ensureSettlementsGapColumn_();
  var out = {};
  var loans = null;   // (gap_loan_id is only read: a copy with no such column has no extra turned into a loan)
  getAllRows('Settlements').forEach(function (s) {
    if (s.offset_loan_id || !s.transfer_entry_id || out[s.transfer_entry_id]) return;
    var ge = null;
    if (s.gap_entry_id) ge = getEntryById_(s.gap_entry_id);
    else if (s.gap_loan_id) {
      // An extra turned into a loan: the loan's own money entry, when it moved the same account in the same currency.
      loans = loans || getAllRows('Loans');
      var loan = loans.find(function (l) { return l.id === s.gap_loan_id; });
      ge = loan && loan.transfer_entry_id ? getEntryById_(loan.transfer_entry_id) : null;
    }
    if (!ge) return;
    var te = getEntryById_(s.transfer_entry_id);
    if (!te) return;
    if (s.gap_loan_id && !s.gap_entry_id && (String(ge.currency) !== String(te.currency) ||
        (ge.payment_method_id || ge.to_payment_method_id) !== (te.payment_method_id || te.to_payment_method_id))) return;
    out[s.transfer_entry_id] = { gapEntryId: ge.id, total: Math.round((Number(te.amount) + Number(ge.amount)) * 100) / 100 };
  });
  return out;
}

// Why a plain edit may NOT change this entry's type, or '' when it may (entry-type conversions plan, step 0).
// Some entries are the money movement of something else: a repayment's transfer entry, a cash loan's, the entry a
// forgiveness booked, one side of a currency exchange. Switching their type through the ordinary update would leave
// that record pointing at an entry that is no longer what it expects, so each of them gets its own conversion (the
// loan's is convertLoanToEntry) and until one exists the change is refused with the way out spelled out.
// Only a CONFIRMED entry is checked: a waiting one is still being decided (e.g. a pending exchange leg that is not an
// exchange after all). The same type is never a change.
function entryTypeChangeBlock_(entryId, newType) {
  var entry = getEntryById_(entryId);
  if (!entry || entry.type === newType || entry.status === 'pending') return '';
  if (incomeIsWaiting_(entry)) return tr_('income.waitingNoTypeChange');
  ensureSettlementsTransferEntryColumn_();
  ensureLoansTransferEntryColumn_();
  if (getAllRows('Settlements').some(function (s) { return s.transfer_entry_id === entryId && !s.offset_loan_id; })) {
    return tr_('typeChange.isRepayment');
  }
  var loans = getAllRows('Loans');
  ensureSettlementsGapColumn_();
  if (getAllRows('Settlements').some(function (s) { return s.gap_entry_id === entryId && !s.offset_loan_id; })) return tr_('typeChange.isRepaymentExtra');
  if (loans.some(function (l) { return l.transfer_entry_id === entryId; })) return tr_('typeChange.isLoan');
  if (forgivenessOfEntry_(entryId)) return tr_('typeChange.isForgiveness');
  // One side of a currency exchange: the money that left can become an expense (or an investment deposit), the money that
  // arrived an income (or an investment withdrawal). The exchange is two separate entries, so the other side is not touched here.
  var side = exchangeLegSide_(entry);
  if (side && ['investment', side === 'out' ? 'expense' : 'income'].indexOf(newType) === -1) {
    return tr_(side === 'out' ? 'typeChange.exchangeOut' : 'typeChange.exchangeIn');
  }
  return '';
}

// 'out' (money left, From only) / 'in' (money arrived, To only) for one side of a currency exchange, '' for anything else.
// The marker is set by the exchange form, e-mails and the pending card; statement-made legs have none, so their description counts too.
function exchangeLegSide_(entry) {
  if (!entry || entry.type !== 'transfer') return '';
  if (!entry.exchange && !EXCHANGE_DESCRIPTION_RE_.test(String(entry.description || ''))) return '';
  if (!!entry.payment_method_id === !!entry.to_payment_method_id) return '';
  return entry.payment_method_id ? 'out' : 'in';
}

// The other side of an exchange, as far as the app can tell (the two sides are not linked): an exchange leg on the opposite
// side, in another currency, within 3 days (the same rule unpairedExchangeLegs_ pairs by); the closest date wins. null if none.
// Exchanges saved since 2026-11-02 carry the same `exchange_pair` on both sides; an older one is paired with the opposite-side leg
// in another currency on the SAME day (owner, 2026-11-02), the closest in saving time when there are several.
function exchangeLegPartner_(entry) {
  var side = exchangeLegSide_(entry);
  if (!side) return null;
  var all = getAllRows('Entries');
  var pair = String(entry.exchange_pair || '');
  if (pair) {
    var mate = all.find(function (x) { return x.id !== entry.id && String(x.exchange_pair || '') === pair; });
    if (mate) return mate;
  }
  var best = null, bestGap = Infinity;
  var t0 = Date.parse(String(entry.created_at || '')) || 0;
  all.forEach(function (x) {
    if (x.id === entry.id || x.currency === entry.currency || !exchangeLegSide_(x) || exchangeLegSide_(x) === side) return;
    if (String(x.date) !== String(entry.date) || String(x.exchange_pair || '')) return;   // same day; a leg already paired by id is taken
    var gap = Math.abs((Date.parse(String(x.created_at || '')) || 0) - t0);
    if (gap < bestGap) { best = x; bestGap = gap; }
  });
  return best;
}

// A shared expense (a friend paid, or it was split) turned into another type no longer exists as an expense, so the
// debts it made have to go. A debt nobody has repaid simply goes with the splits (saveEntrySplits does that). One that
// already has repayments is protected there, and would stay open with no expense behind it — so the person decides first
// what happens to those repayments, exactly as when deleting the expense (keep: they become a "paid earlier, no loan"
// credit; cancel: they are cancelled). Returns the ids of this entry's loans that have any repayment (forgiven ones
// excepted: forgiveness keeps their history); [] when nothing is in the way.
function entryTypeChangeRepaidLoanIds_(entryId, newType) {
  var entry = getEntryById_(entryId);
  if (!entry || !typeCanSplit_(entry.type) || newType === entry.type) return [];
  ensureSettlementsOffsetColumn_();
  var settled = {};
  getAllRows('Settlements').forEach(function (s) { settled[s.loan_id] = true; });
  return getAllRows('Loans').filter(function (l) {
    return l.origin === 'entry' && l.entry_id === entryId && l.status !== 'forgiven' && settled[l.id];
  }).map(function (l) { return l.id; });
}

// What the phone asks before a type change: the refusal (if any), and whether the entry's repaid debts need the
// keep / cancel decision first (`repaid` = the real money friends paid back, per friend and currency, for the sheet).
function checkEntryTypeChange(payload) {
  var entry = getEntryById_(payload.id);
  var blocked = entryTypeChangeBlock_(payload.id, payload.type);
  var ids = entryTypeChangeRepaidLoanIds_(payload.id, payload.type);
  return {
    blocked: blocked,
    exchangePartner: !blocked && (payload.unexchange || payload.type !== (entry && entry.type)) ? exchangeLegPartner_(entry) : null,   // unexchange: a side made "my own transfer" (owner, 2026-11-11)
    needsRelease: ids.length > 0,
    repaid: ids.length ? entryRepaidLoansSummary_(payload.id) : []
  };
}

// Run by the phone after the person chose, just before it saves the new type: clears this expense's splits and debts the
// way deleting the expense would. repayments: 'keep' | 'cancel' — required only when friends really paid something back.
function releaseEntryRepaidLoans(payload) {
  return withScriptLockOnce_(function () {
    var ids = entryTypeChangeRepaidLoanIds_(payload.id, payload.type || 'income');
    if (!ids.length) return { done: true };
    if (entryRepaidLoansSummary_(payload.id).length && payload.repayments !== 'keep' && payload.repayments !== 'cancel') {
      throw new Error(tr_('typeChange.pickRepayments'));
    }
    if (payload.repayments === 'cancel') ids.forEach(cancelLoanRepayments_);
    deleteEntrySplitsAndLoansForEntry_(payload.id, false);
    return { done: true };
  });
}

// What the phone asks before deleting an entry. Also names the OTHER side of a currency exchange (the two sides are separate
// entries), so the person can delete both together and never leave half an exchange (owner, 2026-11-02).
function getEntryRepaymentLinks(payload) {
  var read = {};
  var out = getEntryRepaymentLinksBase_(payload, read);
  var refundsOf = out ? purchaseRefundSummary_(payload.id) : null;   // a purchase with refunds: Delete asks what happens to them (Refunds.gs)
  if (refundsOf) out.purchaseRefunds = refundsOf;
  var forgivenToo = out ? entryForgivenSummary_(payload.id, read.loans) : [];   // the "Forgave…" entries go with the debt: the question says so
  if (forgivenToo.length) out.forgivenToo = forgivenToo;
  var held = out && !out.loan ? withholdingsOfEntry_(payload.id, read.loans) : [];   // the tax kept on this interest goes with it: the question says so
  if (held.length) out.withholding = { amount: withheldTotal_(held), currency: held[0].currency };
  // A split purchase is deleted whole: what friends repaid on ANY part is asked about at once (PurchaseParts.gs).
  if (out && !out.loan && !out.repayment && !out.repaymentExtra && !out.forgiveness) {
    var siblings = purchaseSiblings_(getEntryById_(payload.id));
    if (siblings.length) {
      out.purchaseParts = siblings.length + 1;
      siblings.forEach(function (s) {
        out.refunds = (out.refunds || []).concat(entryRepaidLoansSummary_(String(s.id)));
        // Refunds recorded on any part: Delete asks once what happens to them, for the whole purchase (plan step 3).
        var f = entryForgivenSummary_(String(s.id), read.loans);
        if (f.length) out.forgivenToo = (out.forgivenToo || []).concat(f);
        var r = purchaseRefundSummary_(String(s.id));
        if (r) out.purchaseRefunds = { amount: Math.round(((out.purchaseRefunds ? out.purchaseRefunds.amount : 0) + r.amount) * 100) / 100, currency: r.currency };
      });
    }
  }
  if (out && !out.loan && !out.repayment && !out.repaymentExtra && !out.forgiveness) {
    var entry = getEntryById_(payload.id);
    var partner = entry ? exchangeLegPartner_(entry) : null;
    if (partner) out.exchangePartner = { id: partner.id, amount: Number(partner.amount), currency: partner.currency, date: String(partner.date) };
  }
  return out;
}

function getEntryRepaymentLinksBase_(payload, read) {
  ensureSettlementsTransferEntryColumn_();
  ensureLoansTransferEntryColumn_();
  var id = payload.id;
  var loans = getAllRows('Loans');
  if (read) read.loans = loans;   // handed back, so the caller does not read them again
  var ownLoan = loans.find(function (l) { return l.transfer_entry_id === id; });
  if (ownLoan) {
    // loanInfo lets the edit screen ask "keep or cancel the repayments?" before converting this loan to an expense / income.
    var loanInfo = getLoanDeleteInfo({ id: ownLoan.id });
    loanInfo.status = ownLoan.status;
    return { loan: true, repayment: null, loanInfo: loanInfo };
  }
  var forgivenness = forgivenessOfEntry_(id);
  if (forgivenness) {
    var forgiven = forgivenness.loan;
    var fr = getAllRows('Friends').find(function (f) { return f.id === forgiven.friend_id; });
    return { loan: false, repayment: null, forgiveness: { friend: fr ? fr.name : '', direction: forgiven.direction, partial: !!forgivenness.part, amount: forgivenness.part ? Number(forgivenness.part.amount) : null } };
  }
  var linked = getAllRows('Settlements').filter(function (s) { return s.transfer_entry_id === id; });
  var refunds = entryRepaidLoansSummary_(id);
  if (!linked.length) {
    // the extra (income/expense) part of a repayment: deleting it only removes it from that repayment's total
    var ofRepayment = repaymentOfEntry_(id);
    var extra = null;
    if (ofRepayment && ofRepayment.kind === 'gap') {
      var exLoan = loans.find(function (l) { return l.id === ofRepayment.rows[0].loan_id; });
      var exFriend = exLoan && getAllRows('Friends').find(function (f) { return f.id === exLoan.friend_id; });
      var exEntry = getEntryById_(id);
      extra = { friend: exFriend ? exFriend.name : '', currency: exEntry ? exEntry.currency : '', amount: exEntry ? Number(exEntry.amount) : 0, direction: exLoan ? exLoan.direction : '',
        friend_id: exLoan ? exLoan.friend_id : '', transfer_entry_id: ofRepayment.transferId || '' };
    }
    return { loan: false, repayment: null, refunds: refunds, repaymentExtra: extra };
  }
  var loanById = {};
  loans.forEach(function (l) { loanById[l.id] = l; });
  var friends = {};
  getAllRows('Friends').forEach(function (f) { friends[f.id] = f.name; });
  var first = loanById[linked[0].loan_id];
  // The repayment's extra (income / expense) entry, if it has one: turning the repayment into something else replaces the
  // WHOLE repayment (loans + extra), so the phone needs its amount (see repaymentExtraEntries_).
  var extraEntry = repaymentExtraEntries_(linked)[0] || null;
  var paidIn = paidOfRows_(linked);
  return {
    loan: false,
    refunds: refunds,
    repayment: {
      friend: first ? (friends[first.friend_id] || '') : '',
      friend_id: first ? first.friend_id : '',
      entry_id: id,
      direction: first ? first.direction : '',
      currency: paidIn ? paidIn.currency : first ? first.currency : '',   // the entry's own: the money that moved
      total: paidIn ? paidIn.amount : linked.reduce(function (sum, s) { return sum + Number(s.amount); }, 0),
      forgiven: forgivenOfRepayment_(linked, loanById, getAllRows('Settlements')),   // cents forgiven with it go too; the rest stays (the delete question)
      extra: extraEntry ? { id: extraEntry.id, type: extraEntry.type, amount: Number(extraEntry.amount) } : null
    }
  };
}

// Deleting an entry from the Entries tab. A repayment's transfer entry
// used to just disappear while the repayment it represented stayed on
// record — the debt stayed "paid" with no money movement left to show for
// it, and the Loans tab couldn't bring it back. Now deleting that entry
// also removes the repayment(s) behind it, so the debt comes back (owner's
// decision, 2026-10-01). Only the REAL settlement rows tied to this entry
// go; the offset pairs from the same call (see recordRepayment, phase 1)
// stay, same as deleteSettlement leaves them. A cash loan's own transfer
// entry is refused — deleting it would leave the loan with no movement, and
// deleting the loan is what the Loans tab is for.
function discardEntryWithRepayments_(entryId, repayments) {
  var links = getEntryRepaymentLinks({ id: entryId });
  var held = links.withholding ? withholdingsOfEntry_(entryId) : [];
  refuseWithholdingPaid_(held);
  // With the debt gone there is nothing forgiven any more (owner's plan, 2026-12-30): the "Forgave…" entries go with it, and the debt is
  // then handled like any other one below (its repayments kept or cancelled, as the person chose).
  getAllRows('Loans').forEach(function (l) { if (l.origin === 'entry' && l.entry_id === entryId) dropForgivenessOf_(l); });
  // 'cancel': the repayments made on this expense's loans are cancelled with it. Any other
  // value keeps them (as refund loans, see refundAndDeleteRepaidLoan_).
  if (repayments === 'cancel') {
    getAllRows('Loans').forEach(function (l) {
      if (l.origin === 'entry' && l.entry_id === entryId && l.status !== 'forgiven') cancelLoanRepayments_(l.id);
    });
  }
  if (links.loan) {
    throw new Error(tr_('loan.entryIsMovement'));
  }
  if (links.forgiveness) {
    // Deleting the entry a forgiveness booked undoes the forgiveness: the
    // loan is owed again (status recalculated from its repayments).
    var undoing = forgivenessOfEntry_(entryId);
    var forgivenLoan = undoing.loan;
    if (undoing.part) {
      // Only this part is undone: the rest of what was forgiven stays forgiven.
      var keptParts = loanForgivenParts_(forgivenLoan).filter(function (p) { return p.entry_id !== entryId; });
      updateRowFields_('Loans', forgivenLoan.id, { forgiven_parts: keptParts.length ? JSON.stringify(keptParts) : '' });
    } else {
      updateRowFields_('Loans', forgivenLoan.id, { status: 'outstanding', forgiveness_entry_id: '' });
    }
    updateLoanStatusFromSettlements_(forgivenLoan.id);
  }
  if (links.repayment) {
    var touched = {};
    var going = getAllRows('Settlements').filter(function (s) { return s.transfer_entry_id === entryId; });
    var goingIds = {};
    going.forEach(function (s) { touched[s.loan_id] = true; goingIds[s.id] = true; });
    markCentsForgivenWith_(going);
    Object.keys(touched).forEach(function (id) { updateLoanStatusFromSettlements_(id, goingIds); });
    deleteRowsWhere_('Settlements', function (s) { return s.transfer_entry_id === entryId; });
  }
  var asPart = getEntryById_(entryId);
  deleteEntry_(entryId);
  deletePurchaseSiblings_(asPart, repayments);   // a split purchase goes whole (PurchaseParts.gs)
  dropWithholdings_(held);
  return { done: true, undone_repayment: !!links.repayment, undone_forgiveness: !!links.forgiveness };
}

// First-use practice cleanup in ONE call (the phone's practice used to make five or six, each a few seconds): deletes the practice
// expense WITH the repayment made on it (money entry included), removes an "Overpayment" leftover of the practice friend when an
// extra was typed, and deletes the friends the practice added. Only ever touches an expense named like the practice's own
// ("Practice expense" / "Gasto de práctica"), so it cannot be used to delete a real entry.
//   payload: { entry_id, extra, friend_id, started_on, delete_friend_ids: [ids the practice added] }
// Returns { removed, friends_deleted: [ids], swept }.
function removePracticeData(payload) {
  return withScriptLockOnce_(function () {
    var out = { removed: false, friends_deleted: [], swept: 0 };
    var entryId = String((payload && payload.entry_id) || '');
    if (entryId) {
      var entry = getEntryById_(entryId);
      if (entry) {
        if (!/^(Practice expense|Gasto de pr\u00e1ctica)$/.test(String(entry.description || ''))) throw new Error(tr_('err.notPractice'));
        refuseRepaymentPartDiscard_(entryId);
        discardEntryWithRepayments_(entryId, 'cancel');
        out.removed = true;
      }
    }
    var extra = Number((payload && payload.extra) || 0);
    var friend = payload && payload.friend_id ? getAllRows('Friends').find(function (f) { return f.id === payload.friend_id; }) : null;
    if (friend && extra > 0.004) {
      var names = [tr_('desc.overpaymentFrom', { name: friend.name }, 'en'), tr_('desc.overpaymentTo', { name: friend.name }, 'en'),
        tr_('desc.overpaymentFrom', { name: friend.name }, 'es'), tr_('desc.overpaymentTo', { name: friend.name }, 'es')];
      getAllRows('Entries').forEach(function (e) {
        if (e.status !== 'pending' || names.indexOf(String(e.description || '')) === -1) return;
        if (payload.started_on && String(e.date) < String(payload.started_on)) return;
        if (Math.abs(Number(e.amount) - extra) > 0.005) return;
        try { discardEntryWithRepayments_(e.id, 'cancel'); out.swept++; } catch (err) { /* it stays in Needs review for the person to discard */ }
      });
    }
    ((payload && payload.delete_friend_ids) || []).forEach(function (id) {
      try { deleteFriend({ id: String(id) }); out.friends_deleted.push(String(id)); } catch (err) { /* used somewhere else: it stays */ }
    });
    return out;
  });
}

// The first-use Loans practices (a standalone loan, a bank loan) name what they create like this (both languages): the loan's
// description is "Practice loan" / "Practice bank loan", the bank loan's lender is "Practice Bank". The cleanup and the overdue
// check only ever look at these names.
function isPracticeLoan_(loan) {
  return /^(Practice loan|Préstamo de práctica|Practice bank loan|Préstamo bancario de práctica)$/.test(String((loan && loan.description) || '').trim());
}

function isPracticeBankName_(name) {
  return /^(Practice Bank|Banco de práctica)$/.test(String(name || '').trim());
}

// A money entry the practice loans made: the loan's own movement ("Practice loan"), an installment's movement and its interest +
// fees expense ("Installment 1/3: Practice bank loan", "Interest and fees, installment 1/3: ..."), an early payment and its fee.
function isPracticeLoanEntryText_(text) {
  return /^(Practice loan|Préstamo de práctica)$/.test(text) ||
    /^((Installment|Cuota) \d+\/\d+|(Interest and fees, installment|Intereses y comisiones, cuota) \d+\/\d+|Early payment|Early payment fee|Pago anticipado|Comisión por pago anticipado): (Practice bank loan|Préstamo bancario de práctica)$/.test(text);
}

// The Loans practices' cleanup in ONE call (a standalone loan and a bank loan share it): deletes every loan named like the
// practice's (with its installments, repayments and the money entries they made), the money entries still carrying the practice's
// text dated since the practice started (e.g. the interest + fees expense of an installment, which stays when a loan is deleted with
// "cancel the repayments"), every loan of the "Practice Bank" lender (a "keep the repayments" delete leaves a refund loan), the lender and the friends the practice added, when nothing else uses them. A real
// entry or loan is never touched: only the practice's exact names. payload: { started_on, delete_friend_ids: [ids] }
// Returns { loans, entries, friends_deleted: [ids] }.
function removePracticeLoans(payload) {
  return withScriptLockOnce_(function () {
    var out = { loans: 0, entries: 0, friends_deleted: [] };
    var startedOn = String((payload && payload.started_on) || '');
    // Loans named like the practice's, and every loan with the practice lender (deleting a bank loan with "keep the repayments" leaves
    // a refund loan with that lender under another description).
    var bankIds = {};
    getAllRows('Friends').forEach(function (f) { if (isPracticeBankName_(f.name)) bankIds[String(f.id)] = true; });
    getAllRows('Loans').filter(function (l) { return isPracticeLoan_(l) || bankIds[String(l.friend_id)]; }).forEach(function (loan) {
      try { deleteLoan(loan.id, 'cancel'); out.loans++; } catch (err) { /* it stays: the person can delete it by hand */ }
    });
    getAllRows('Entries').forEach(function (e) {
      if (!isPracticeLoanEntryText_(String(e.description || '').trim())) return;
      if (startedOn && String(e.date) < startedOn) return;
      try { discardEntryWithRepayments_(e.id, 'cancel'); out.entries++; } catch (err) { /* it stays in Needs review / Home for the person to delete */ }
    });
    var ids = ((payload && payload.delete_friend_ids) || []).map(String);
    getAllRows('Friends').forEach(function (f) { if (isPracticeBankName_(f.name) && ids.indexOf(String(f.id)) === -1) ids.push(String(f.id)); });
    ids.forEach(function (id) {
      try { deleteFriend({ id: id }); out.friends_deleted.push(id); } catch (err) { /* used somewhere else: it stays */ }
    });
    return out;
  });
}

function findOrCreatePayorByName_(name) {
  var lower = name.toLowerCase();
  var existing = getPayorRows_().find(function (p) { return p.name.toLowerCase() === lower; });
  if (existing) return existing;
  return addPayor({ name: name });
}

// ---- Forgiving a loan (Phase 5.5) ----
// Applies to either kind of loan (cash or entry-derived) and either
// direction — marking it forgiven doesn't touch the loan's own amount/
// currency/etc the way editing does, it's purely a status change, so
// it isn't origin-restricted. A loan already forgiven can't be forgiven
// again (nothing left to do).
//
// Optionally converts whatever was still outstanding into a real Entry —
// mirroring the exact same direction logic as an overpayment (see
// createOverpaymentEntry_, above), because economically they're the same
// shape: money that was owed and isn't being collected is a real
// transaction in its own right, not a loan anymore.
// - `direction: 'they_owe_me'` forgiven → the owner's own EXPENSE (the
//   owner is choosing to give that money away — "at that point the money
//   really is spent," per CLAUDE.md).
// - `direction: 'i_owe_them'` forgiven → the owner's own INCOME (the
//   other person is the one forgiving — free money from the owner's
//   side, same as being overpaid).
function forgiveLoan(payload) {
  var loan = getAllRows('Loans').find(function (l) { return l.id === payload.id; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  // A repeat of a forgiving that already landed (the phone's background queue sends the same client_id again): its
  // entry already exists, so answer with it instead of forgiving a second time (a partial forgiving would take more).
  var forgiveClientId = saveIdOf_(payload);
  var forgivenBefore = forgiveClientId ? getEntryById_(forgiveClientId) : null;
  // (Its entry is there but no loan is marked with it: the first try was cut off halfway, so this one finishes it. The entry is
  // found again by its id below, never made twice.)
  if (forgivenBefore && forgivenessOfEntry_(forgiveClientId) && loan.status === 'forgiven') return { loan: loan, entry: forgivenBefore, repeat: true };
  if (forgivenBefore && loanForgivenParts_(loan).some(function (p) { return p.entry_id === forgiveClientId; })) return { loan: loan, entry: forgivenBefore, repeat: true };
  // Already forgiven and the phone is repeating (a forgiving with nothing left owed books no entry to recognise it by).
  if (loan.status === 'forgiven' && forgiveClientId) return { loan: loan, entry: null, repeat: true };
  if (loan.status === 'forgiven') throw new Error(tr_('forgive.already'));

  var settled = buildSettlementTotalsByLoan_()[loan.id] || 0;
  var remaining = Math.round((Number(loan.amount) - settled) * 100) / 100;   // to the cent: the forgiven entry's amount comes from it

  // Partial forgiveness: `amount` is how much to forgive (default: all that is left). Less than what is left forgives only
  // that much — the loan stays open for the rest; the full balance forgives the loan whole, as before.
  var wanted = remaining;
  if (payload.amount !== undefined && payload.amount !== null && payload.amount !== '') {
    wanted = Math.round(Number(payload.amount) * 100) / 100;
    if (!(wanted > 0)) throw new Error(tr_('err.validAmount'));
    if (wanted > remaining + 0.004) throw new Error(tr_('forgive.tooMuch', { remaining: moneyFmt_(remaining) }));
  }
  var partial = remaining > 0.004 && remaining - wanted > 0.004;
  if (String(loan.pending_income) === '1' && remaining > 0.004) return forgiveWaitingIncome_(loan, partial ? wanted : remaining, settled, forgiveClientId);

  var sheet = getSheet('Loans');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, loan.id);
  if (rowIndex === -1) throw new Error(tr_('err.loanNotFound'));

  // Whatever is still owed is always registered as the owner's own
  // expense (or income, if the owner was the debtor) — assuming that money
  // is a real cost, so forgiving never just makes it vanish. The entry is
  // created and validated BEFORE the loan is marked forgiven, so a failed
  // validation can't leave a forgiven loan with nothing booked.
  var entry = null;
  if (remaining > 0.004) {
    if (!payload.category_id) throw new Error(tr_('err.pickCategory'));
    if (!payload.date) throw new Error(tr_('err.dateRequired'));

    var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
    var friendName = friend ? friend.name : tr_('label.friendFallback');
    var type = loan.direction === 'they_owe_me' ? 'expense' : 'income';
    var description = loan.direction === 'they_owe_me'
      ? tr_('desc.forgave', { name: friendName })
      : tr_('desc.forgaveMe', { name: friendName });

    var follows = companyOfLoans_([loan]);   // a company copy: a forgiven debt is whose the debt was
    entry = createOverpaymentEntry_(type, Object.assign({
      friend_id: loan.friend_id,
      amount: partial ? wanted : remaining,
      currency: loan.currency,
      category_id: payload.category_id,
      date: payload.date,
      payment_method_id: '',
      description: description,
      client_id: forgiveClientId   // the entry's id, so a repeat is recognised above
    }, follows));
  }

  // Business pack: forgiving a debt of a project books its expense (or income) on that project.
  if (entry && !follows && loan.project_id) linkEntryToProject_(entry.id, String(loan.project_id));
  if (partial) {
    // Only part of it: remember the part (its entry, amount and date) and leave the loan open for what is still owed.
    ensureLoansForgivenPartsColumn_();
    var parts = loanForgivenParts_(loan);
    parts.push({ entry_id: entry.id, amount: wanted, date: payload.date });
    try {
      updateRowFields_('Loans', loan.id, { forgiven_parts: JSON.stringify(parts) });
      updateLoanStatusFromSettlements_(loan.id);
    } catch (err) {
      deleteEntry_(entry.id);   // never leave the expense / income booked with nothing forgiven
      throw err;
    }
    return { loan: getAllRows('Loans').find(function (l) { return l.id === loan.id; }), entry: entry, partial: true, remaining: remaining - wanted };
  }
  if (entry) {
    ensureLoansForgivenessEntryColumn_();
    headers = getHeaders(sheet);   // the column may have just been added
    setCellByRow_(sheet, headers, rowIndex, 'forgiveness_entry_id', entry.id);
  }
  setCellByRow_(sheet, headers, rowIndex, 'status', 'forgiven');   // last: a loan reads as forgiven only once it names its entry

  return { loan: getAllRows('Loans').find(function (l) { return l.id === loan.id; }), entry: entry };
}

// Forgive everything one person owes (or everything you owe them) in ONE save (owner's plan, 2026-12-31; capability forgiveAll).
//   payload: { direction, category_id, date, items: [{ id, remaining, client_id }] }  (the debts the phone listed, with the amount it saw)
// Every debt is booked exactly as forgiveLoan books it alone (its own entry, so each can be undone on its own). All of them are
// checked BEFORE anything is written: one that changed meanwhile (repaid, forgiven, edited) refuses the whole save. Each debt's
// client_id makes a repeat of the request finish or answer again without booking twice (an item already done is skipped).
var FORGIVE_ALL_MAX_ = 50;
function forgiveLoans(payload) {
  var items = (payload && payload.items) || [];
  if (!Array.isArray(items) || !items.length) throw new Error(tr_('forgiveAll.none'));
  if (items.length > FORGIVE_ALL_MAX_) throw new Error(tr_('forgiveAll.tooMany', { n: FORGIVE_ALL_MAX_ }));
  var direction = String(payload.direction || '');
  if (direction !== 'they_owe_me' && direction !== 'i_owe_them') throw new Error(tr_('forgiveAll.changed'));
  var seen = {};
  var loansById = rowsById_(getAllRows('Loans'));
  var settledBy = buildSettlementTotalsByLoan_();
  var schedules = loanScheduleSummaries_();
  var plan = items.map(function (it) {
    var id = String((it && it.id) || ''), cid = clientSaveId_(it);
    if (!id || !cid || seen[id] || seen[cid]) throw new Error(tr_('forgiveAll.changed'));
    seen[id] = seen[cid] = true;
    var loan = loansById[id];
    if (!loan) throw new Error(tr_('forgiveAll.changed'));
    var done = !!cid && !!getEntryById_(cid) && (forgivenessOfEntry_(cid) || loanForgivenParts_(loan).some(function (p) { return p.entry_id === cid; }));
    return { loan: loan, cid: cid, seenRemaining: Math.round(Number(it.remaining) * 100) / 100, done: !!done };
  });
  var todo = plan.filter(function (p) { return !p.done; });
  if (!todo.length) return { repeat: true, forgiven: [] };   // the same request came again: everything was booked the first time
  var needsCategory = false;
  todo.forEach(function (p) {
    var loan = p.loan;
    var left = Math.round((Number(loan.amount) - (settledBy[loan.id] || 0)) * 100) / 100;
    var sched = schedules[loan.id];
    if (loan.status === 'forgiven' || loan.direction !== direction || !(left > 0.004) || Math.abs(left - p.seenRemaining) > 0.004 ||
        (sched && !sched.interest)) throw new Error(tr_('forgiveAll.changed'));
    if (String(loan.pending_income) !== '1') needsCategory = true;
    p.left = left;
  });
  if (needsCategory && !payload.category_id) throw new Error(tr_('err.pickCategory'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));
  var booked = [], results = [];
  try {
    todo.forEach(function (p) {
      var res = forgiveLoan({ id: p.loan.id, amount: p.left, category_id: payload.category_id, date: payload.date, client_id: p.cid });
      booked.push(res);
      results.push({ id: p.loan.id, entry_id: res.entry ? res.entry.id : '', amount: p.left, currency: p.loan.currency });
    });
  } catch (err) {
    // Never half-done: what this call booked is taken back (a repeat also finishes one cut off in the middle).
    booked.forEach(function (r) { try { if (r.entry) discardEntryWithRepayments_(r.entry.id, 'keep'); } catch (e2) { /* the repeat finishes it */ } });
    throw err;
  }
  return { forgiven: results };
}

// Every settlement for every one of this friend's loans in one currency
// — the Repayments sheet's own list, newest first. Not scoped to a
// single loan (see recordRepayment, above) — each row carries which loan
// it applied to, and, for an offset row, which OTHER loan it was netted
// against, so the sheet can label the two kinds differently and only
// let a real one be edited/deleted (see updateSettlement/deleteSettlement,
// below).
function listSettlementsForFriendCurrency(friendId, currency) {
  ensureSettlementsOffsetColumn_();

  var loans = getAllRows('Loans').filter(function (l) { return l.friend_id === friendId && l.currency === currency; });
  var loanById = {};
  var loanIds = {};
  loans.forEach(function (l) { loanById[l.id] = l; loanIds[l.id] = true; });

  function loanLabel(loan) {
    if (!loan) return '';
    return loan.description || (loan.origin === 'entry' ? tr_('label.sharedExpense') : tr_('label.loan'));
  }

  var ofLoans = getAllRows('Settlements').filter(function (s) { return loanIds[s.loan_id]; });
  var settlements = ofLoans
    .map(function (s) {
      s.forgiven = s.offset_loan_id ? null
        : forgivenOfRepayment_(ofLoans.filter(function (o) { return !o.offset_loan_id && repaymentMark_(o) === repaymentMark_(s); }), loanById, ofLoans);
      s.loan_description = loanLabel(loanById[s.loan_id]);
      s.loan_direction = loanById[s.loan_id] ? loanById[s.loan_id].direction : '';
      s.offset_loan_description = s.offset_loan_id ? loanLabel(loanById[s.offset_loan_id]) : '';
      return s;
    });

  settlements.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
  return settlements;
}

// Only ever a real, cash settlement — an offset one (offset_loan_id set)
// is a paired accounting entry (see recordRepayment) whose other half
// would go stale if only one side were touched, so both are left as
// read-only history instead of a half-fix.
function updateSettlement(payload) {
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  var existing = getAllRows('Settlements').find(function (s) { return s.id === payload.id; });
  if (!existing) throw new Error(tr_('err.repaymentNotFound'));
  if (existing.offset_loan_id) {
    throw new Error(tr_('repay.autoOffsetEdit'));
  }
  var loan = getAllRows('Loans').find(function (l) { return l.id === existing.loan_id; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  if (!(Number(payload.amount) > 0)) throw new Error(tr_('err.validAmount'));
  if (!payload.date) throw new Error(tr_('err.dateRequired'));

  // Remaining balance excluding THIS settlement's own current amount —
  // otherwise editing one down and back up again would always look like
  // it's exceeding the balance it's itself already part of.
  // Optionally moved to ANOTHER loan of the same person, kind and currency
  // ("Change which loan this pays"): the balance check then runs against that
  // loan, and both loans' statuses are refreshed. Nothing else changes: it is
  // the same cash, so the account transfer is untouched.
  var target = loan;
  if (payload.loan_id && payload.loan_id !== existing.loan_id) {
    target = getAllRows('Loans').find(function (l) { return l.id === payload.loan_id; });
    if (!target) throw new Error(tr_('err.loanNotFound'));
    if (target.friend_id !== loan.friend_id || target.direction !== loan.direction ||
        target.currency !== loan.currency || target.status === 'forgiven') {
      throw new Error(tr_('repay.moveBad'));
    }
  }
  var group = getAllRows('Settlements').filter(function (s) { return existing.transfer_entry_id && s.transfer_entry_id === existing.transfer_entry_id && !s.offset_loan_id; });
  var paidBefore = group.map(function (s) { return s.loan_id; });
  var settledOthers = getAllRows('Settlements')
    .filter(function (s) { return s.loan_id === target.id && s.id !== payload.id; })
    .reduce(function (sum, s) { return sum + Number(s.amount); }, 0);
  // What was forgiven on it is not left to pay (a loan forgiven whole: its entry's amount).
  var forgivenEntry = target.status === 'forgiven' && target.forgiveness_entry_id ? getEntryById_(target.forgiveness_entry_id) : null;
  var remaining = round2_(Number(target.amount) - settledOthers - loanForgivenPartsTotal_(target) - (forgivenEntry ? Number(forgivenEntry.amount) : 0));
  if (Number(payload.amount) - remaining > 0.004) {
    throw new Error(tr_('repay.moreThanRemaining', { cur: target.currency, amount: moneyFmt_(remaining) }));
  }

  var sheet = getSheet('Settlements');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload.id);
  if (rowIndex === -1) throw new Error(tr_('err.repaymentNotFound'));
  setCellByRow_(sheet, headers, rowIndex, 'date', payload.date);
  var amountCells = settlementAmountFields_(existing, Number(payload.amount));
  Object.keys(amountCells).forEach(function (name) { setCellByRow_(sheet, headers, rowIndex, name, amountCells[name]); });
  setCellByRow_(sheet, headers, rowIndex, 'payment_method_id', payload.payment_method_id || '');
  if (target.id !== existing.loan_id) setCellByRow_(sheet, headers, rowIndex, 'loan_id', target.id);

  updateLoanStatusFromSettlements_(existing.loan_id);
  if (target.id !== existing.loan_id) {
    updateLoanStatusFromSettlements_(target.id);
    // A company copy: the repayment's extra follows the loans it pays now (CompanyCopy.gs).
    var gap = gapEntryOfRows_(group);
    var follow = gap ? extraFollowsLoans_(gap, loansByIds_(paidBefore), loansByIds_(group.map(function (s) { return s.id === existing.id ? target.id : s.loan_id; }))) : {};
    if (Object.keys(follow).length) updateEntryFields(gap.id, follow);
  }
  recalculateRepaymentTransferEntry_(existing.transfer_entry_id);
  return getAllRows('Settlements').find(function (s) { return s.id === payload.id; });
}

// Deleting a repayment is ONE rule since 2026-10-28 (owner's request): the whole repayment goes — every settlement row that
// shares its money entry, the money entry and its extra income / expense entry — see deleteRepayment. This used to remove just
// the one row and shrink the money entry; it now delegates, so no caller can leave half a repayment behind. An automatic
// cancel-out is still refused (deleteRepaymentInto_), and a row that is already gone is not an error.
function deleteSettlement(id) {
  var existing = getAllRows('Settlements').find(function (s) { return s.id === id; });
  if (!existing) return;
  deleteRepayment({ id: id });
}

// ---- Loans screen (Phase 5.2) ----

function buildSettlementTotalsByLoan_() {
  ensureSettlementsOffsetColumn_();
  var totals = {};
  getAllRows('Settlements').forEach(function (s) {
    totals[s.loan_id] = (totals[s.loan_id] || 0) + Number(s.amount);
  });
  // Forgiven parts settle part of the loan too (they are not repayments: no money moved, see ensureLoansForgivenPartsColumn_).
  getAllRows('Loans').forEach(function (l) {
    var part = loanForgivenPartsTotal_(l);
    if (part > 0) totals[l.id] = (totals[l.id] || 0) + part;
  });
  return totals;
}

// Shared by listLoanBalances/getFriendLoanDetail (display) and
// checkOverdueLoans (the Telegram alert, below) — a loan is overdue when
// it has a due_date at all (optional field), that date has passed, there's
// still something left to collect/pay, and it isn't forgiven (a forgiven
// loan has nothing left to be "overdue" about).
function isLoanOverdue_(loan, remaining) {
  if (loan.status === 'forgiven') return false;
  if (isPracticeLoan_(loan)) return false;   // the first-use practice's own loan never raises a reminder or notice (it is deleted minutes later)
  if (!loan.due_date) return false;
  if (remaining <= 0.004) return false;
  var today = Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd');
  return loan.due_date < today;
}

// What is REALLY still owed on each loan once the debts both ways with the same person, in the same currency, cancel out — the
// same net the Loans tab shows (owner, 2026-12-09: "You owe Ana PEN 36.60, overdue" arrived although a later purchase shared with
// her meant she owed him more). The cancelled part comes off the oldest loans first, as a repayment would. Nothing is written:
// it only decides whether a loan is overdue and how much a reminder names. loanId -> amount left (never below 0).
function loanNetRemainingById_(loans, settledByLoan) {
  var groups = {}, left = {};
  loans.forEach(function (l) {
    if (l.status === 'forgiven' || l.unreadable_amount !== undefined) return;
    var remaining = Number(l.amount) - (settledByLoan[l.id] || 0);
    if (!(remaining > 0.004)) return;
    left[l.id] = remaining;
    var k = l.friend_id + '|' + (l.currency || homeCurrency_());
    var g = groups[k] = groups[k] || { they_owe_me: [], i_owe_them: [] };
    g[l.direction === 'they_owe_me' ? 'they_owe_me' : 'i_owe_them'].push(l);
  });
  var oldestFirst = function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); };
  Object.keys(groups).forEach(function (k) {
    var g = groups[k];
    var sum = function (list) { return list.reduce(function (s, l) { return s + left[l.id]; }, 0); };
    var cancelled = Math.min(sum(g.they_owe_me), sum(g.i_owe_them));
    if (!(cancelled > 0.004)) return;
    [g.they_owe_me, g.i_owe_them].forEach(function (list) {
      var toCancel = cancelled;
      list.slice().sort(oldestFirst).forEach(function (l) {
        var take = Math.min(left[l.id], toCancel);
        left[l.id] = round2_(left[l.id] - take);
        toCancel -= take;
      });
    });
  });
  return left;
}

// One net figure per friend, for the Loans tab's "Owes you" / "You owe"
// lists. Loans keep their own original currency and are never re-converted
// on their own row (see CLAUDE.md) — but netting several loans together
// into one number needs a common unit whenever more than one currency is
// involved, so: if every one of a friend's still-outstanding loans shares
// a single currency, the net is that exact currency, no conversion at all;
// only a friend with a genuine currency mix falls back to PEN, via the
// same latest-rate-on-file fallback used everywhere else non-entry-saving
// FX math happens (see CLAUDE.md's general exchange-rate rule).
function listLoanBalances(payload) {
  // Business pack: optional scope — { project_id } (one project's debts) or { personal: true } (debts with no project). Default: everything.
  var scope = loanProjectScope_(payload);
  var loans = getAllRows('Loans').filter(function (l) { return l.status !== 'forgiven' && loanInProjectScope_(l, scope); });
  var settledByLoan = buildSettlementTotalsByLoan_();
  var netLeft = loanNetRemainingById_(loans, settledByLoan);   // ⚠️ only for what the debts both ways leave owed
  var friendMap = {};
  var roleMap = {};
  getAllRows('Friends').forEach(function (f) { friendMap[f.id] = f.name; roleMap[f.id] = friendRoleOf_(f); });

  // friend_id -> currency -> net (they owe me positive, I owe them
  // negative), native amounts, remaining balance after settlements.
  var byFriendCurrency = {};
  var overdueFriendIds = {};
  var projectsByFriend = {};   // Business pack: which projects a person's open debts belong to
  var openByFriend = {};       // friend_id -> currency -> { they_owe_me, i_owe_them } still owed
  loans.forEach(function (loan) {
    var remaining = Number(loan.amount) - (settledByLoan[loan.id] || 0);
    if (remaining <= 0.004) return;
    if (loan.project_id) (projectsByFriend[loan.friend_id] = projectsByFriend[loan.friend_id] || {})[String(loan.project_id)] = true;

    if (isLoanOverdue_(loan, netLeft[loan.id] || 0)) overdueFriendIds[loan.friend_id] = true;

    if (!byFriendCurrency[loan.friend_id]) byFriendCurrency[loan.friend_id] = {};
    var byCur = byFriendCurrency[loan.friend_id];
    byCur[loan.currency] = (byCur[loan.currency] || 0) +
      (loan.direction === 'they_owe_me' ? remaining : -remaining);
    // Each way separately too: Home's repayment says "Ana owes you nothing" only when nothing is owed THAT way (a debt
    // both ways nets out in `net`).
    var openCur = ((openByFriend[loan.friend_id] = openByFriend[loan.friend_id] || {})[loan.currency] =
      openByFriend[loan.friend_id][loan.currency] || { they_owe_me: 0, i_owe_them: 0 });
    openCur[loan.direction === 'they_owe_me' ? 'they_owe_me' : 'i_owe_them'] += remaining;
  });

  var month = Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM');
  var result = [];

  Object.keys(byFriendCurrency).forEach(function (friendId) {
    var byCur = byFriendCurrency[friendId];
    // Only currencies where this friend still has a real, non-zero net — a
    // currency that nets to exactly 0 (fully offsetting loans in both
    // directions) isn't a balance worth listing.
    var balances = Object.keys(byCur)
      .filter(function (cur) { return Math.abs(byCur[cur]) > 0.004; })
      .sort(function (a, b) { return a === homeCurrency_() ? -1 : (b === homeCurrency_() ? 1 : (a < b ? -1 : 1)); })
      .map(function (cur) {
        // net_pen is only ever used to ORDER rows (largest first) — never
        // shown, and null when no rate is on file, since balances stay in
        // their own currency and nothing here needs a conversion to display.
        var rate = cur === homeCurrency_() ? 1 : getLatestRateOnOrBefore_(cur, month);
        return { currency: cur, net: byCur[cur], net_pen: rate == null ? null : byCur[cur] * rate, open: (openByFriend[friendId] || {})[cur] };
      });
    if (!balances.length) return;

    result.push({
      friend_id: friendId,
      friend_name: friendMap[friendId] || tr_('label.unknownFriend'),
      unknown: !friendMap[friendId],   // typed in the Sheet for someone not in Friends: the phone offers "Choose who this is"
      role: roleMap[friendId] || 'friend',
      project_ids: Object.keys(projectsByFriend[friendId] || {}),
      balances: balances,
      has_overdue: !!overdueFriendIds[friendId]
    });
  });

  // The phone asks for this shape; other callers keep the plain list.
  if (payload && payload.withUnreadable) {
    return {
      balances: result,
      unreadable: loans.filter(function (l) { return l.unreadable_amount !== undefined; }).map(function (l) {
        return { friend_name: friendMap[l.friend_id] || tr_('label.unknownFriend'), amount: String(l.unreadable_amount), currency: String(l.unreadable_currency || '') };
      }),
      sheet_check: loanSheetCheck_(loans, settledByLoan, friendMap)
    };
  }
  return result;
}

// Rows typed in the Sheet that do not add up (testers 2.68.2, Ingrid; owner's choice 2026-11-24: flag them, change nothing):
// repayments larger than their loan (the extra would vanish) and repayments whose loan does not exist. Read-only.
function loanSheetCheck_(loans, settledByLoan, friendMap) {
  var over = {};
  loans.forEach(function (l) {
    if (l.unreadable_amount !== undefined) return;
    var extra = round2_((settledByLoan[l.id] || 0) - Number(l.amount));
    if (!(extra > 0.004)) return;
    var k = l.friend_id + '|' + l.currency;
    var o = over[k] = over[k] || { friend_id: String(l.friend_id), friend_name: friendMap[l.friend_id] || tr_('label.unknownFriend'), currency: String(l.currency), extra: 0 };
    o.extra = round2_(o.extra + extra);
  });
  var ids = {};
  getAllRows('Loans').forEach(function (l) { ids[String(l.id)] = true; });
  var orphans = getAllRows('Settlements').filter(function (st) { return !ids[String(st.loan_id)]; }).length;
  return { over: Object.keys(over).map(function (k) { return over[k]; }), orphan_repayments: orphans };
}

// A person typed in the Loans sheet who is not in Friends (shown as "(unknown friend)"): their loans go to a friend picked on the
// phone, or to a new friend with the name typed (owner's choice, 2026-11-24). payload: { friend_id, to_friend_id | new_name }
function assignUnknownFriend(payload) {
  var ghost = String((payload && payload.friend_id) || '');
  var friends = getAllRows('Friends');
  if (!ghost || friends.some(function (f) { return String(f.id) === ghost; })) throw new Error(tr_('loans.unknownGone'));
  var target;
  if (payload.new_name) target = addFriend({ name: String(payload.new_name) });
  else target = friends.find(function (f) { return String(f.id) === String(payload.to_friend_id || ''); });
  if (!target) throw new Error(tr_('err.friendNotFound'));
  var moved = 0;
  getAllRows('Loans').filter(function (l) { return String(l.friend_id) === ghost; }).forEach(function (l) {
    updateRowFields_('Loans', l.id, { friend_id: String(target.id) });
    l.friend_id = String(target.id);
    syncLoanTransferEntry_(l, String(target.name));
    moved++;
  });
  if (!moved) throw new Error(tr_('loans.unknownGone'));
  return { friend: target, moved: moved };
}

// Repayment history for one person (owner's request, 2026-10-27): every loan (paid, open, forgiven) with what was
// really repaid, what was cancelled by an automatic offset and what is left, plus every repayment line, so the
// balance can be checked by hand. Read-only; amounts stay in each loan's own currency.
function getFriendRepaymentHistory(payload) {
  ensureSettlementsGapColumn_();
  ensureSettlementsLimitedColumn_();
  ensureLoansUnappliedColumn_();
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  var scope = loanProjectScope_(payload);
  var loans = getAllRows('Loans').filter(function (l) { return l.friend_id === payload.friendId && loanInProjectScope_(l, scope); });
  var loanById = {};
  loans.forEach(function (l) { loanById[l.id] = l; });

  function label(loan) {
    if (!loan) return '';
    return loan.description || (loan.origin === 'entry' ? tr_('label.sharedExpense') : tr_('label.loan'));
  }

  var settlements = getAllRows('Settlements').filter(function (s) { return loanById[s.loan_id]; });
  var paidReal = {}, paidOffset = {};
  settlements.forEach(function (s) {
    var bucket = s.offset_loan_id ? paidOffset : paidReal;
    bucket[s.loan_id] = (bucket[s.loan_id] || 0) + Number(s.amount);
  });

  var loanRows = loans.map(function (l) {
    var real = paidReal[l.id] || 0, off = paidOffset[l.id] || 0, forgivenPart = loanForgivenPartsTotal_(l);
    return {
      id: l.id, date: l.date, description: label(l), origin: l.origin, direction: l.direction, currency: l.currency,
      amount: Number(l.amount), paid: real, offset: off, forgiven_part: forgivenPart, remaining: Math.max(Number(l.amount) - real - off - forgivenPart, 0),
      status: l.status, linked_to_expense: !!(l.origin === 'entry' && l.entry_id), pending_income: String(l.pending_income) === '1'
    };
  }).sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });

  // One line per repayment the person recorded: its settlement rows (one per loan it paid) share a transfer entry, so they
  // are grouped by it and listed as `parts`. An automatic cancel-out, or a row from before transfer entries existed, is its own line.
  var lines = [];
  var groups = {};
  // An automatic cancel-out is written as two halves, one on each loan, pointing at each other (same date and amount). They
  // are ONE event, so they make ONE line (owner, 2026-11-10: every pairing showed twice). Matched one to one, like undoCancelOut.
  var offsetHalves = {};
  function offsetKey(loanId, otherId, s) { return loanId + '|' + otherId + '|' + String(s.date) + '|' + Number(s.amount).toFixed(2); }
  settlements.forEach(function (s) {
    var loan = loanById[s.loan_id];
    if (s.offset_loan_id) {
      var waiting = offsetHalves[offsetKey(s.offset_loan_id, s.loan_id, s)];
      if (waiting && waiting.length) { waiting.shift().paired = true; return; }
    }
    var part = { loan_id: loan.id, loan_description: label(loan), loan_date: loan.date, amount: Number(s.amount) };
    if (!s.offset_loan_id && s.transfer_entry_id && groups[s.transfer_entry_id]) {
      var g = groups[s.transfer_entry_id];
      g.amount += part.amount;
      g.rows.push(s);
      if (s.limited) g.limited = true;
      if (s.gap_entry_id && !g.gap_entry_id) g.gap_entry_id = s.gap_entry_id;
      if (s.gap_loan_id && !g.gap_loan_id) g.gap_loan_id = s.gap_loan_id;
      // one loan paid in two pieces by the same repayment (e.g. after "Apply to a loan") is still ONE loan on the line
      var same = g.parts.find(function (x) { return x.loan_id === part.loan_id; });
      if (same) same.amount = Math.round((same.amount + part.amount) * 100) / 100; else g.parts.push(part);
      return;
    }
    var line = {
      id: s.id, date: s.date, amount: Number(s.amount), currency: loan.currency, direction: loan.direction,
      is_offset: !!s.offset_loan_id, loan_description: label(loan), loan_date: loan.date,
      offset_loan_description: s.offset_loan_id ? label(loanById[s.offset_loan_id]) : '',
      payment_method_id: s.payment_method_id || '', has_transfer_entry: !!s.transfer_entry_id, transfer_entry_id: s.transfer_entry_id || '',
      parts: s.offset_loan_id ? [] : [part], rows: [s],
      limited: !!s.limited && !s.offset_loan_id,
      gap_entry_id: (!s.offset_loan_id && s.gap_entry_id) || '',
      gap_loan_id: (!s.offset_loan_id && s.gap_loan_id) || ''   // its extra was turned into a loan: never linked to another entry
    };
    lines.push(line);
    if (!s.offset_loan_id && s.transfer_entry_id) groups[s.transfer_entry_id] = line;
    if (s.offset_loan_id) {
      var k = offsetKey(s.loan_id, s.offset_loan_id, s);
      (offsetHalves[k] = offsetHalves[k] || []).push(line);
    }
  });
  linkEarlierGapEntries_(lines, loans);
  // The line shows the money that really arrived (the repayment's transfer entry). The part of it that no longer sits on a
  // loan (a loan it paid was deleted and the repayment kept as a refund loan) is `unapplied`; `applied` is what loans hold.
  lines.forEach(function (l) {
    l.applied = Math.round(l.amount * 100) / 100;
    l.unapplied = 0;
    l.forgiven = l.is_offset ? null : forgivenOfRepayment_(l.rows, loanById, settlements);
    var paid = paidOfRows_(l.rows);   // the money came in another currency: `paid_in` is what moved, the rest of the line is the debt's side
    delete l.rows;
    if (paid) l.paid_in = { currency: paid.currency, amount: paid.amount, rate: paid.rate, rate_base: paid.rate_base, per: paidPer_(paid) };
    if (!l.is_offset && l.transfer_entry_id) {
      var te = getEntryById_(l.transfer_entry_id);
      var teAmount = te ? Math.round(Number(te.amount) * 100) / 100 : 0;
      if (paid) {
        if (teAmount - paid.amount > 0.004) { l.unapplied = round2_((teAmount - paid.amount) * paidPer_(paid)); l.paid_in.amount = teAmount; }
      } else if (teAmount - l.applied > 0.004) l.unapplied = Math.round((teAmount - l.applied) * 100) / 100;
    }
    var held = !l.is_offset && l.transfer_entry_id ? withholdingsOfEntry_(l.transfer_entry_id) : [];
    if (held.length) l.withheld = withheldTotal_(held);   // the tax kept for SUNAT: deleting this repayment takes it too
    // the part of the money that is not on a loan but in its own income/expense entry
    l.gap = null;
    if (!l.is_offset && l.gap_entry_id) {
      var ge = getEntryById_(l.gap_entry_id);
      if (ge) l.gap = { entry_id: ge.id, amount: Math.round(Number(ge.amount) * 100) / 100, type: ge.type, status: ge.status, currency: ge.currency };
    }
    if (paid && l.gap) l.paid_in.amount = round2_(l.paid_in.amount + l.gap.amount);
    l.amount = Math.round((l.applied + l.unapplied + (l.gap && !paid ? l.gap.amount : 0)) * 100) / 100;
  });
  lines.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });

  return { loans: loanRows, repayments: lines };
}

// Every person's older repayments at once (heal 'link-old-repayment-extras', 2026-11-10). linkEarlierGapEntries_ used to run only
// when someone opened a person's repayment history, so a bank statement could not match a repayment saved before 2026-10-27 that
// came in as two entries (e.g. 266.66 on the loan + 0.34 extra income for one bank line of 267.00). Same rules: only an
// unambiguous fit is linked; it only fills Settlements.gap_entry_id, no amount, date or entry changes.
function linkAllEarlierGapEntries_() {
  ensureSettlementsTransferEntryColumn_();
  ensureSettlementsGapColumn_();
  var loanFriend = {};
  getAllRows('Loans').forEach(function (l) { loanFriend[l.id] = l.friend_id; });
  var friendIds = {};
  getAllRows('Settlements').forEach(function (s) {
    if (!s.offset_loan_id && s.transfer_entry_id && !s.gap_entry_id && loanFriend[s.loan_id]) friendIds[loanFriend[s.loan_id]] = true;
  });
  Object.keys(friendIds).forEach(function (id) { getFriendRepaymentHistory({ friendId: id }); });
}

// Two currencies are the same when they match ignoring capitals and spaces; a blank one (typed by hand in the Sheet) matches
// any, so a missing currency never breaks or blocks a link (testers, 2026-11-10).
function sameCurrency_(a, b) {
  var x = String(a || '').trim().toUpperCase(), y = String(b || '').trim().toUpperCase();
  return !x || !y || x === y;
}

// Takes back every link between a repayment and an extra entry in ANOTHER currency (the late linking above once missed the
// currency check; testers, 2026-11-10). Only the link goes; no entry, amount or loan changes. Returns how many rows it cleared.
function unlinkCrossCurrencyGapEntries_() {
  ensureSettlementsGapColumn_();
  var loanCur = {};
  getAllRows('Loans').forEach(function (l) { loanCur[l.id] = String(l.currency || '').trim(); });
  var entryCur = {};
  getAllRows('Entries').forEach(function (e) { entryCur[e.id] = String(e.currency || '').trim(); });
  var sh = null, h = null, n = 0;
  getAllRows('Settlements').forEach(function (st) {
    if (!st.gap_entry_id || !entryCur[st.gap_entry_id] || !loanCur[st.loan_id] || sameCurrency_(entryCur[st.gap_entry_id], st.paid_currency || loanCur[st.loan_id])) return;   // (paid in another currency: its extra is in that one)
    if (!sh) { sh = getSheet('Settlements'); h = getHeaders(sh); }
    setCellByRow_(sh, h, findRowIndexById(sh, h, st.id), 'gap_entry_id', '');
    n++;
  });
  return n;
}

// Repayments saved before gap entries were linked: when a repayment line has no linked entry and exactly ONE income/expense
// entry fits (the "paid more than owed" wording for that person, same date and account) and nothing else claims it, it is linked.
// Anything ambiguous is left alone.
function linkEarlierGapEntries_(lines, loans) {
  var byFriend = {};
  loans.forEach(function (l) { byFriend[l.friend_id] = l; });
  var friends = getAllRows('Friends');
  var gapSheet = null, gapHeaders = null;
  var claimed = {};
  getAllRows('Settlements').forEach(function (st) { if (st.gap_entry_id) claimed[st.gap_entry_id] = true; });
  var candidates = lines.filter(function (l) { return !l.is_offset && !l.gap_entry_id && !l.gap_loan_id && l.transfer_entry_id && !l.rows.some(function (s) { return s.paid_currency; }); });
  if (!candidates.length) return;
  var entries = getAllRows('Entries');
  candidates.forEach(function (line) {
    var loan = loans.find(function (x) { return x.id === line.parts[0].loan_id; });
    var friend = loan && friends.find(function (f) { return f.id === loan.friend_id; });
    if (!friend) return;
    var type = line.direction === 'they_owe_me' ? 'income' : 'expense';
    var key = line.direction === 'they_owe_me' ? 'desc.overpaymentFrom' : 'desc.overpaymentTo';
    var wording = [tr_(key, { name: friend.name }, 'en'), tr_(key, { name: friend.name }, 'es')];
    var fits = entries.filter(function (e) {
      return e.type === type && !claimed[e.id] && wording.indexOf(String(e.description)) !== -1 &&
        String(e.date).slice(0, 10) === String(line.date).slice(0, 10) && (e.payment_method_id || '') === (line.payment_method_id || '') &&
        sameCurrency_(e.currency, line.currency);   // never an extra in another currency (testers, 2026-11-10)
    });
    var rivals = candidates.filter(function (o) {
      return o !== line && o.direction === line.direction && String(o.date).slice(0, 10) === String(line.date).slice(0, 10) &&
        (o.payment_method_id || '') === (line.payment_method_id || '') && sameCurrency_(o.currency, line.currency);
    });
    if (fits.length !== 1 || rivals.length) return;
    ensureSettlementsGapColumn_();
    if (!gapSheet) { gapSheet = getSheet('Settlements'); gapHeaders = getHeaders(gapSheet); }
    getAllRows('Settlements').filter(function (st) { return st.transfer_entry_id === line.transfer_entry_id && !st.offset_loan_id; }).forEach(function (st) {
      setCellByRow_(gapSheet, gapHeaders, findRowIndexById(gapSheet, gapHeaders, st.id), 'gap_entry_id', fits[0].id);
    });
    line.gap_entry_id = fits[0].id;
    claimed[fits[0].id] = true;
  });
}

// Changes which loans a recorded repayment paid (owner's request, 2026-10-27). `id` is any settlement row of the repayment
// (its rows share a transfer entry); `loan_ids` are the loans the person selected. The repayment's total is re-applied:
// the selected loans first, oldest first, each up to what it has left (this repayment's own earlier share counts as
// free again), then whatever remains goes to the oldest other open loans of the same person, currency and direction.
// All-or-nothing: when the open loans cannot take the whole amount nothing is changed. The repayment's money movement
// (its transfer entry), date and account stay as they are.
function reassignRepayment(payload) {
  ensureSettlementsGapColumn_();
  ensureSettlementsLimitedColumn_();
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  var all = getAllRows('Settlements');
  var first = all.find(function (s) { return s.id === payload.id; });
  if (!first) throw new Error(tr_('err.repaymentNotFound'));
  if (first.offset_loan_id) throw new Error(tr_('repay.autoOffsetEdit'));
  var group = first.transfer_entry_id
    ? all.filter(function (s) { return s.transfer_entry_id === first.transfer_entry_id && !s.offset_loan_id; })
    : [first];
  var anchorLoan = getAllRows('Loans').find(function (l) { return l.id === first.loan_id; });
  if (!anchorLoan) throw new Error(tr_('err.loanNotFound'));

  // Paid in another currency: every total here (and `payload.amount`) is the money that moved; only the loans take the debt's side.
  var paid = paidOfRows_(group);
  var oldTotal = paid ? paid.amount : Math.round(group.reduce(function (sum, s) { return sum + Number(s.amount); }, 0) * 100) / 100;
  if (paid && payload.rate) paid = paidWith_({ currency: paid.currency, amount: paid.amount, rate: payload.rate, rate_base: paid.rate_base }, anchorLoan.currency);
  // An extra already turned into a loan stays remembered on the rewritten rows (bank statements: one line for both).
  var gapLoanId = (group.find(function (s) { return s.gap_loan_id; }) || {}).gap_loan_id || '';
  // The total that arrived = what sits on loans + the part held in its income/expense entry (if any).
  var oldGapEntry = gapEntryOfRows_(group);
  var oldGapAmount = oldGapEntry ? Math.round(Number(oldGapEntry.amount) * 100) / 100 : 0;
  // Optional: a new amount, date and account for the repayment itself (owner's request, 2026-10-27).
  var total = Math.round((oldTotal + oldGapAmount) * 100) / 100;
  if (payload.amount !== undefined && payload.amount !== null && payload.amount !== '') {
    total = Math.round(Number(payload.amount) * 100) / 100;
    if (!(total > 0)) throw new Error(tr_('err.validAmount'));
  }
  var newDate = payload.date ? String(payload.date) : first.date;
  var newPm = payload.payment_method_id !== undefined ? (payload.payment_method_id || '') : (first.payment_method_id || '');
  var settledByLoan = buildSettlementTotalsByLoan_();
  group.forEach(function (s) { settledByLoan[s.loan_id] = (settledByLoan[s.loan_id] || 0) - Number(s.amount); });

  // A loan closed by forgiving its rest has room only for what this repayment already pays on it.
  var ownShare = {};
  group.forEach(function (s) { ownShare[s.loan_id] = (ownShare[s.loan_id] || 0) + Number(s.amount); });
  var candidates = getAllRows('Loans').filter(function (l) {
    return l.friend_id === anchorLoan.friend_id && l.currency === anchorLoan.currency &&
      l.direction === anchorLoan.direction && (l.status !== 'forgiven' || ownShare[l.id]);
  }).map(function (l) { return { loan: l, room: l.status === 'forgiven' ? ownShare[l.id] : Number(l.amount) - (settledByLoan[l.id] || 0) }; })
    .filter(function (c) { return c.room > 0.004; })
    .sort(function (a, b) { return a.loan.date < b.loan.date ? -1 : (a.loan.date > b.loan.date ? 1 : 0); });

  var chosen = {};
  (payload.loan_ids || []).forEach(function (id) {
    if (!candidates.some(function (c) { return c.loan.id === id; })) throw new Error(tr_('repay.chosenLoanNotOpen'));
    chosen[id] = true;
  });
  // "Only the selected loans" (owner's request, 2026-10-27): nothing spills onto the others; what the selected loans cannot
  // take is the gap, recorded as income (they paid more than they owed) or as an expense (the owner paid more).
  var limit = payload.limit === true;
  var ordered = candidates.filter(function (c) { return chosen[c.loan.id]; });
  if (!limit) ordered = ordered.concat(candidates.filter(function (c) { return !chosen[c.loan.id]; }));

  var plan = [];
  var left = total, slack = 0.01;
  if (paid) {
    slack = paidTolerance_(paid);
    left = round2_(total * paidPer_(paid));
    var rooms = round2_(ordered.reduce(function (n, c) { return n + c.room; }, 0));
    if (Math.abs(left - rooms) <= slack) left = rooms;   // only the other currency's cents: the loans are settled whole
  }
  ordered.forEach(function (c) {
    if (left <= 0.004) return;
    var take = Math.round(Math.min(c.room, left) * 100) / 100;
    if (take > 0.004) { plan.push({ loan_id: c.loan.id, amount: take }); left -= take; }
  });
  var gap = 0;
  if (limit) {
    if (!plan.length) throw new Error(tr_('repay.applyNoRoom'));
    gap = left > 0.004 ? Math.round((paid ? left / paidPer_(paid) : left) * 100) / 100 : 0;
  } else if (left > slack) {
    throw new Error(tr_('repay.reassignNoRoom'));
  }

  // The part not on any loan lives in ONE income/expense entry: updated if it exists, created if needed, deleted when
  // the loans now take everything.
  var gapEntryId = '';
  if (gap > 0.004) {
    var gapType = anchorLoan.direction === 'they_owe_me' ? 'income' : 'expense';
    var paidNow = loansByIds_(plan.map(function (p) { return p.loan_id; }));
    if (oldGapEntry) {
      var gapFields = { amount: gap, date: newDate, payment_method_id: newPm };
      if (payload.overpay_category_id) { gapFields.category_id = payload.overpay_category_id; gapFields.status = 'confirmed'; }
      Object.assign(gapFields, extraFollowsLoans_(oldGapEntry, loansByIds_(group.map(function (s) { return s.loan_id; })), paidNow));
      updateEntryFields(oldGapEntry.id, gapFields);
      gapEntryId = oldGapEntry.id;
    } else {
      var follows = companyOfLoans_(paidNow);
      var gapEntry = createOverpaymentEntry_(gapType, Object.assign({
        friend_id: anchorLoan.friend_id,
        amount: gap,
        currency: paid ? paid.currency : anchorLoan.currency,
        date: newDate,
        payment_method_id: newPm,
        category_id: payload.overpay_category_id || '',
        pending: !payload.overpay_category_id
      }, follows));
      var gapFriend = getAllRows('Friends').find(function (f) { return f.id === anchorLoan.friend_id; });
      if (anchorLoan.direction === 'i_owe_them' && gapFriend && gapFriend.trip_id && tripById_(gapFriend.trip_id)) {
        ensureEntriesTripColumn_();
        setEntryField_(gapEntry.id, 'trip_id', gapFriend.trip_id);
      }
      if (!follows && anchorLoan.project_id) linkEntryToProject_(gapEntry.id, anchorLoan.project_id);
      gapEntryId = gapEntry.id;
    }
  } else if (oldGapEntry) {
    deleteEntry_(oldGapEntry.id);
  }

  var touched = {};
  group.forEach(function (s) { touched[s.loan_id] = true; });
  var ids = {};
  group.forEach(function (s) { ids[s.id] = true; });
  deleteRowsWhere_('Settlements', function (s) { return ids[s.id]; });
  var shares = paid ? paidShares_(plan.map(function (x) { return x.amount; }), round2_(total - gap), paid) : [];
  plan.forEach(function (item, i) {
    recordSettlementRow_(item.loan_id, newDate, item.amount, newPm, '', first.transfer_entry_id || '', limit, gapEntryId, gapLoanId, shares[i]);
    touched[item.loan_id] = true;
  });
  Object.keys(touched).forEach(updateLoanStatusFromSettlements_);
  // The repayment's money movement follows: new date and account, and the new amount plus any part that still
  // sits on a "paid earlier, no loan" row (that part is not changed here).
  if (first.transfer_entry_id) {
    var te = getEntryById_(first.transfer_entry_id);
    if (te) {
      var extra = Math.max(Math.round((Number(te.amount) - oldTotal) * 100) / 100, 0);
      setEntryField_(first.transfer_entry_id, 'amount', Math.round((total - gap + extra) * 100) / 100);
      setEntryField_(first.transfer_entry_id, 'date', newDate);
      setEntryField_(first.transfer_entry_id, 'payment_method_id', newPm);
    }
  }
  return { done: true, parts: plan.length, gap: gap };
}

// Gives an old repayment (recorded before repayments created a money-movement entry) its entry, so it shows in Home and
// moves the chosen account's balance (owner's request, 2026-10-27). `id` is its settlement row; only a real repayment with
// no entry yet qualifies. The entry takes the date and account chosen here, which are also stored on the repayment row.
function recordRepaymentEntry(payload) {
  ensureSettlementsOffsetColumn_();
  ensureSettlementsTransferEntryColumn_();
  var row = getAllRows('Settlements').find(function (s) { return s.id === payload.id; });
  if (!row) throw new Error(tr_('err.repaymentNotFound'));
  if (row.offset_loan_id) throw new Error(tr_('repay.autoOffsetEdit'));
  if (row.transfer_entry_id) throw new Error(tr_('repay.hasEntry'));
  var loan = getAllRows('Loans').find(function (l) { return l.id === row.loan_id; });
  if (!loan) throw new Error(tr_('err.loanNotFound'));
  var friend = getAllRows('Friends').find(function (f) { return f.id === loan.friend_id; });
  var date = payload.date ? String(payload.date) : String(row.date);
  var pm = payload.payment_method_id || '';
  var entry = createTransferEntry_({
    date: date,
    amount: Number(row.amount),
    currency: loan.currency,
    payment_method_id: pm,
    description: tr_(loan.direction === 'they_owe_me' ? 'desc.repaymentFrom' : 'desc.repaymentTo', { name: friend ? friend.name : '' })
  });
  var sheet = getSheet('Settlements');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, row.id);
  setCellByRow_(sheet, headers, rowIndex, 'transfer_entry_id', entry.id);
  setCellByRow_(sheet, headers, rowIndex, 'date', date);
  setCellByRow_(sheet, headers, rowIndex, 'payment_method_id', pm);
  return { done: true, entry_id: entry.id };
}

// Undoes an automatic cancel-out (owner's request, 2026-10-27): the two matching rows (one on each loan) are removed, so
// both loans owe that amount again. `id` is either half. Nothing else changes: no money moved when it was written.
function undoCancelOut(payload) {
  ensureSettlementsOffsetColumn_();
  var all = getAllRows('Settlements');
  var row = all.find(function (s) { return s.id === payload.id; });
  if (!row) throw new Error(tr_('err.repaymentNotFound'));
  if (!row.offset_loan_id) throw new Error(tr_('repay.notCancelOut'));
  // the other half: on the other loan, pointing back at this one, same amount and date
  var other = all.find(function (s) {
    return s.id !== row.id && s.loan_id === row.offset_loan_id && s.offset_loan_id === row.loan_id &&
      Math.abs(Number(s.amount) - Number(row.amount)) < 0.005 && String(s.date) === String(row.date);
  });
  var ids = {};
  ids[row.id] = true;
  if (other) ids[other.id] = true;
  deleteRowsWhere_('Settlements', function (s) { return ids[s.id]; });
  updateLoanStatusFromSettlements_(row.loan_id);
  updateLoanStatusFromSettlements_(row.offset_loan_id);
  return { done: true, both: !!other };
}

// People who have loan history but nothing owing either way right now, so they never show on the Loans tab lists.
function listSettledLoanFriends(payload) {
  var scope = loanProjectScope_(payload);
  var active = {};
  listLoanBalances(payload).forEach(function (b) { active[b.friend_id] = true; });
  var names = {};
  getAllRows('Friends').forEach(function (f) { names[f.id] = f.name; });
  var seen = {};
  getAllRows('Loans').forEach(function (l) {
    if (loanInProjectScope_(l, scope) && !active[l.friend_id]) seen[l.friend_id] = true;
  });
  return Object.keys(seen)
    .map(function (id) { return { friend_id: id, friend_name: names[id] || tr_('label.unknownFriend') }; })
    .sort(function (a, b) { return a.friend_name.toLowerCase() < b.friend_name.toLowerCase() ? -1 : 1; });
}

// The Loans tab's "All loans and repayments" (owner, 2026-11-11): every loan and repayment ever, newest first, 50 at a time,
// in the tab's scope. Besides the money movements (the same ones Overview's Loans block counts), the history also shows what
// moved no money: a debt forgiven (whole or in parts) and debts canceled out against each other (one line per pair, from the
// side of what they owed). Returns { items: [loanMoveRows_ rows], more }.
function listLoanMovements(payload) {
  var scope = loanProjectScope_(payload);
  var loans = getAllRows('Loans').filter(function (l) { return loanInProjectScope_(l, scope); });
  var loanById = rowsById_(loans);
  var entryById = null;
  var entryOf = function (id) {
    if (!entryById) entryById = rowsById_(getAllRows('Entries'));
    return entryById[id];
  };
  var moves = [];
  var push = function (loan, kind, amount, date, settlementId) {
    moves.push({ loan: loan, kind: kind, amount: Number(amount) || 0, currency: loan.currency || homeCurrency_(), date: String(date || '').substring(0, 10), settlement_id: settlementId || '' });
  };
  loans.forEach(function (l) {
    push(l, l.direction === 'i_owe_them' ? 'borrowed' : 'lent', l.amount, l.date);
    loanForgivenParts_(l).forEach(function (part) { push(l, 'forgiven', part.amount, part.date); });
    if (l.status === 'forgiven' && l.forgiveness_entry_id) {
      var fe = entryOf(l.forgiveness_entry_id);
      if (fe) push(l, 'forgiven', fe.amount, fe.date);
    }
  });
  getAllRows('Settlements').forEach(function (st) {
    var loan = loanById[st.loan_id];
    if (!loan) return;
    if (st.offset_loan_id) {
      if (loan.direction === 'they_owe_me') push(loan, 'canceledOut', st.amount, st.date, st.id);
      return;
    }
    push(loan, loan.direction === 'i_owe_them' ? 'paidBack' : 'receivedBack', st.amount, st.date, st.id);
  });
  var rows = loanMoveRows_(moves, rowsById_(getAllRows('Friends')));
  var offset = Math.max(0, Number(payload && payload.offset) || 0);
  var limit = Math.max(1, Math.min(500, Number(payload && payload.limit) || 50));
  return { items: rows.slice(offset, offset + limit), more: rows.length > offset + limit };
}

// Full loan history for one friend — outstanding, settled, and forgiven —
// for the Loans tab's per-friend detail. Not filtered or netted; that's
// what listLoanBalances is for.
function getFriendLoanDetail(friendId) {
  ensureLoansUnappliedColumn_();
  var schedules = loanScheduleSummaries_();
  var settledByLoan = buildSettlementTotalsByLoan_();
  var loans = getAllRows('Loans').filter(function (l) { return l.friend_id === friendId && l.unreadable_amount === undefined; });   // (a row that cannot be read is named on the Loans tab)
  var netLeft = loanNetRemainingById_(loans, settledByLoan);
  loans.forEach(function (loan) {
    loan.settled = settledByLoan[loan.id] || 0;
    loan.remaining = Number(loan.amount) - loan.settled;
    loan.forgiven_so_far = loanForgivenPartsTotal_(loan);   // parts forgiven so far (a whole-loan forgiveness is the status)
    loan.overdue = isLoanOverdue_(loan, netLeft[loan.id] || 0);   // a debt the other way cancels it out (loanNetRemainingById_)
    loan.unapplied = isUnappliedLoan_(loan);
    loan.schedule = schedules[loan.id] || null;
  });
  // A split purchase's parts shared with this person: their debts show as ONE line on the phone (PurchaseParts.gs).
  if (loans.some(function (l) { return l.origin === 'entry' && l.entry_id; })) {
    var pidOf = {};
    var entryRows = getAllRows('Entries'), lead = purchaseLeadMap_(entryRows);   // a first part deleted by hand: the next one leads
    entryRows.forEach(function (e) { var pid = leadPurchaseId_(lead, String(e.purchase_id || '')); if (pid) pidOf[String(e.id)] = pid; });
    loans.forEach(function (l) { if (l.origin === 'entry' && pidOf[String(l.entry_id)]) l.purchase_id = pidOf[String(l.entry_id)]; });
  }
  loans.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0); });
  return loans;
}

// ---- Overdue reminders (Phase 5.6) ----
// `due_date` on a Loan is optional — set by hand, there's no UI to pick
// one yet (added here, not before, since nothing consumed it until now).
// A loan with no due_date is simply never eligible; there's nothing to be
// overdue against.

// Same reasoning and pattern as Payors/Recurring Expenses' own sheets —
// this table was added well after Loans already held real data.
function ensureLoanAlertLogSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Loan Alert Log')) return;
  var sheet = ss.insertSheet('Loan Alert Log');
  var headers = TABLE_DEFINITIONS['Loan Alert Log'];
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
}

// Runs on the same 15-minute automation cycle as the email scan and
// budget checks (see runAutomation in Triggers.gs). Dedupes against Loan
// Alert Log by (loan_id, due_date) — same idea as Budget Alert Log's
// (budget_id, period, threshold) — so a loan already alerted for its
// current due date doesn't re-alert every cycle, but editing the due
// date to something new makes it alert-worthy again on its own, with no
// separate "reset" step needed.
function checkOverdueLoans() {
  // The timer and the app (checkAlertsNow) can overlap; without the lock both read the alert log before either writes and the reminder
  // goes out twice (checkBudgets and checkTripBudgets do the same). The claim (Notices.gs) does it without holding the app's lock.
  return withAlertClaim_(checkOverdueLoansLocked_);
}

// A loan repaid, forgiven, deleted or given a new due date: its overdue alert goes, and is forgotten, so the loan alerts again if it ever falls
// overdue again (a repayment taken back). Partly repaid: the alert shows what is still owed.
function syncLoanNotices_(allLoans) {
  var loanById = rowsById_(allLoans), friendById = null, forget = {}, anyForgotten = false;
  syncOpenNotices_('loan', function (notice) {
    var parts = String(notice.key).split('|');   // loan|<id>|<due date>
    var loan = loanById[parts[1]];
    if (!loan || String(loan.due_date) !== parts[2] || !isLoanOverdue_(loan, loan.remaining)) {
      forget[parts[1] + '|' + parts[2]] = true;
      anyForgotten = true;
      return CLOSE_NOTICE_;
    }
    if (!friendById) friendById = rowsById_(getAllRows('Friends'));
    var friend = friendById[loan.friend_id];
    return loanOverdueAlertText_(loan, friend ? friend.name : tr_('label.unknownFriend'));
  });
  if (anyForgotten) deleteRowsWhere_('Loan Alert Log', function (r) { return forget[r.loan_id + '|' + r.due_date] === true; });
}

function checkOverdueLoansLocked_() {
  ensureLoanAlertLogSheet_();

  var settledByLoan = buildSettlementTotalsByLoan_();
  // What is left once the debts both ways with the same person cancel out: a reminder for a debt the Loans tab shows as settled
  // must not go out, and a partly cancelled one names only what is left (loanNetRemainingById_).
  var allLoans = getAllRows('Loans');
  var netLeft = loanNetRemainingById_(allLoans, settledByLoan);
  allLoans.forEach(function (l) { l.remaining = netLeft[l.id] || 0; });
  syncLoanNotices_(allLoans);
  var overdueLoans = allLoans.filter(function (l) { return isLoanOverdue_(l, l.remaining); });

  // The first run on an existing copy only writes down what is already overdue, without alerting (Notices.gs § Alerts only from now on).
  var baseline = alertBaselinePending_('loans');
  if (!overdueLoans.length) {
    if (baseline) markAlertBaselineDone_('loans');
    return { checked: 0, alertsSent: 0 };
  }

  var alertedSet = {};
  getAllRows('Loan Alert Log').forEach(function (a) {
    alertedSet[a.loan_id + '|' + a.due_date] = true;
  });

  var friendNameById = {};
  getAllRows('Friends').forEach(function (f) { friendNameById[f.id] = f.name; });

  var alertsSent = 0;
  overdueLoans.forEach(function (loan) {
    var key = loan.id + '|' + loan.due_date;
    if (alertedSet[key]) return;

    var friendName = friendNameById[loan.friend_id] || tr_('label.unknownFriend');
    var sent = baseline ? true : deliverNotice_('loan', 'loan|' + loan.id + '|' + loan.due_date, loanOverdueAlertText_(loan, friendName));
    if (!sent) return; // a linked Telegram refused — try again next cycle (Notices.gs)

    appendRowObject('Loan Alert Log', {
      id: Utilities.getUuid(),
      loan_id: loan.id,
      due_date: loan.due_date,
      sent_at: Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd')
    });
    alertedSet[key] = true;
    if (!baseline) alertsSent++;
  });

  if (baseline) markAlertBaselineDone_('loans');
  return { checked: overdueLoans.length, alertsSent: alertsSent };
}
