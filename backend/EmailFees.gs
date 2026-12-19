/**
 * A bank fee read from the same e-mail as its operation (owner, 2026-12-18; BCP transfers abroad: USD 1,000.00 sent + USD 15.00 fee).
 *
 * The operation keeps its own kind (a transfer, by default) and the fee becomes a SECOND waiting entry: an expense in "Bank fees", same
 * date, account and currency, whose `fee_of` column holds the operation's entry id. Why two entries and not one: the fee is spending
 * whatever the transfer turns out to be, and a transfer has no category to hold it.
 * A bank statement may show the operation and its fee as ONE line (their sum) or as two: `feeTotalsForMatching_` lets the matcher pair one
 * line with both entries, the same way a repayment that came in two entries is matched (Loans.gs, buildRepaymentTotalsForMatching_).
 */
var FEE_OF_COLUMN_ = 'fee_of';

// Saves the fee of an e-mail entry just made (`fields.fee` > 0, from a pack rule's `fee`). Returns { entry, categoryLabel }, or null.
function appendEmailFeeEntry_(entry, fields) {
  var fee = Number(fields && fields.fee) || 0;
  if (!(fee > 0)) return null;
  ensureColumn_('Entries', FEE_OF_COLUMN_);
  var category = ensureBankFeesCategory_();
  var row = {
    id: Utilities.getUuid(),
    type: 'expense',
    date: entry.date,
    amount: fee,
    currency: entry.currency,
    category_id: category.id,
    description: tr_('desc.operationFee', { what: entry.description || '' }),
    payment_method_id: entry.payment_method_id || '',
    paid_by: 'me',
    status: 'pending',
    source: 'email',
    external_id: entry.external_id + '|fee',
    import_batch_id: '',
    created_at: entry.created_at,
    merchant: ''
  };
  row[FEE_OF_COLUMN_] = entry.id;
  botCardComing_(row.id);   // its bot message follows: the bots' catch-up must not send a second one (WhatsAppBot.gs)
  appendRowObject('Entries', row);
  return { entry: row, categoryLabel: categoryLabel_(category) };
}

// operation entry id -> { gapEntryId: the fee entry's id, total: operation + fee }, for the statement matcher. Same currency only.
function feeTotalsForMatching_(entries) {
  var byId = {}, out = {};
  (entries || []).forEach(function (e) { byId[e.id] = e; });
  (entries || []).forEach(function (f) {
    var of = String(f[FEE_OF_COLUMN_] || '');
    var op = of ? byId[of] : null;
    if (!op || out[op.id] || String(op.currency) !== String(f.currency)) return;
    out[op.id] = { gapEntryId: f.id, total: Math.round((Number(op.amount) + Number(f.amount)) * 100) / 100 };
  });
  return out;
}
