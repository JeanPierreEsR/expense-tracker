// A debt repaid in another currency at the rate the two people agreed (owner, 2026-12-28): Ana owes PEN 370.00 and pays USD 100.00
// at USD 1 = PEN 3.70. The debt drops in ITS currency (the settlement rows, as always); the account gets the money that really
// arrived (the repayment's transfer entry is USD 100.00). Each settlement row remembers its share of that money and the rate:
// paid_currency, paid_amount, paid_rate and paid_rate_base ("1 <paid_rate_base> = paid_rate of the other one", as it was typed).
// The extra beyond the debt is money too, so its income / expense entry is in the currency that arrived. specs/loans.md § Repaid in
// another currency.
var SETTLEMENT_PAID_COLUMNS_ = ['paid_currency', 'paid_amount', 'paid_rate', 'paid_rate_base'];

function ensureSettlementsPaidColumns_() {
  if (memoHasColumns_('Settlements', SETTLEMENT_PAID_COLUMNS_)) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Settlements');
  var headers = getHeaders(sheet);
  SETTLEMENT_PAID_COLUMNS_.forEach(function (name) {
    if (headers.indexOf(name) !== -1) return;
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_(name));
    headers.push(name);
  });
}

// How many units of the debt's currency one unit of the money paid is worth.
function paidPer_(paid) { return paid.rate_base === paid.currency ? paid.rate : 1 / paid.rate; }
// The most the debt's side can be off only because the money paid has cents: half a cent of it, plus the debt's own half cent.
function paidTolerance_(paid) { return 0.005 * paidPer_(paid) + 0.0051; }

// `paid_with` of a repayment: { currency, amount, rate, rate_base }, checked. Null when the money is in the debt's own currency.
function paidWith_(raw, debtCurrency) {
  if (!raw) return null;
  var debt = String(debtCurrency || '').toUpperCase();
  var paid = {
    currency: String(raw.currency || '').trim().toUpperCase(), amount: round2_(Number(raw.amount)),
    rate: Number(raw.rate), rate_base: String(raw.rate_base || '').trim().toUpperCase()
  };
  if (paid.currency === debt) return null;
  if (paid.currency !== homeCurrency_() && !isKnownCurrencyCode_(paid.currency)) throw new Error(tr_('err.validCurrency'));
  if (!isFinite(paid.amount) || paid.amount < 0.01) throw new Error(tr_('err.validAmount'));
  if (!isFinite(paid.rate) || !(paid.rate > 0) || (paid.rate_base !== paid.currency && paid.rate_base !== debt)) throw new Error(tr_('repay.rateBad'));
  if (round2_(paid.amount * paidPer_(paid)) < 0.01) throw new Error(tr_('repay.rateBad'));
  return paid;
}

// The money behind a repayment's rows ({ currency, amount, rate, rate_base }), or null for an ordinary one.
function paidOfRows_(rows) {
  var first = (rows || []).find(function (s) { return !s.offset_loan_id && s.paid_currency; });
  if (!first) return null;
  return {
    currency: String(first.paid_currency), rate: Number(first.paid_rate), rate_base: String(first.paid_rate_base),
    amount: round2_(rows.reduce(function (n, s) { return n + (s.offset_loan_id ? 0 : Number(s.paid_amount) || 0); }, 0))
  };
}

// Shares `money` (what was paid toward the loans) over the amounts each loan takes; the last one takes the rounding, so the rows
// always add up to exactly what moved.
function paidShares_(amounts, money, paid) {
  var per = paidPer_(paid), left = money;
  return amounts.map(function (a, i) {
    var share = i === amounts.length - 1 ? round2_(left) : Math.min(round2_(a / per), round2_(left));
    left -= share;
    return { currency: paid.currency, amount: share, rate: paid.rate, rate_base: paid.rate_base };
  });
}

// The cells to write when a settlement row's amount changes: its share of the money that moved follows.
function settlementAmountFields_(s, amount) {
  var fields = { amount: amount };
  if (s.paid_currency) fields.paid_amount = round2_(amount / paidPer_({ currency: String(s.paid_currency), rate: Number(s.paid_rate), rate_base: String(s.paid_rate_base) }));
  return fields;
}

// What the phone's question "Does this pay the PEN debt?" needs, in one call: the person's loans, the currencies owed this way
// (`debts`: [{ currency, per }]; empty when nothing is owed or the paid currency itself is owed) and, when there is only ONE, that
// currency and rate on their own. `per` = the month's rate, units of the debt's currency for 1 paid; null when a rate is missing.
// `debt_currency` (Loans -> Record repayment, where the debt is already chosen): that one only.
function getRepayOtherCurrency(payload) {
  var paidCur = String((payload && payload.currency) || '').trim().toUpperCase();
  var scope = projectIdForLoan_(payload.project_id);
  var loans = getFriendLoanDetail(payload.friend_id).filter(function (l) { return !scope || String(l.project_id || '') === scope; });
  var owed = {};
  loans.forEach(function (l) {
    if (l.direction === payload.direction && l.status !== 'forgiven' && l.remaining > 0.004) owed[String(l.currency).toUpperCase()] = true;
  });
  var chosen = String(payload.debt_currency || '').trim().toUpperCase();
  var list = chosen ? (owed[chosen] && chosen !== paidCur ? [chosen] : []) : owed[paidCur] ? [] : Object.keys(owed).sort();
  var debts = [];
  if (list.length) {
    var month = String(payload.date || nowTimestamp_()).substring(0, 7), by = buildRatesByCurrency_();
    var a = rateToMain_(by, paidCur, month);
    debts = list.map(function (cur) {
      var b = rateToMain_(by, cur, month);
      return { currency: cur, per: a > 0 && b > 0 ? a / b : null };
    });
  }
  var one = debts.length === 1 ? debts[0] : null;
  return { loans: loans, debts: debts, currency: one ? one.currency : '', per: one ? one.per : null };
}
