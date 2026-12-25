/**
 * More numbers that identify an account (owner, 2026-12-19, plan "two numbers per account + remembering numbers from Needs review").
 *
 * 1. The interbank code (CCI), one per currency, for a bank account (type debit). Peru's CCI has 20 digits; the person may paste the
 *    whole code (dashes or spaces allowed) or type only its last 4: only the LAST 4 are ever stored (the full code never reaches the
 *    Sheet). Column `cci_last_4` = "PEN:7845,USD:1290" (a code of an account with no currency known: ":7845"). Read where an e-mail
 *    names an account by its CCI (SIP and Interbank transfers to the person's own account, a rule-pack rule of kind `cci`): an account
 *    whose CCI ends that way wins; the old guess (four digits from the middle of the code = the account number's last 4) stays for
 *    accounts with no CCI typed; last, an account whose own number IS the code's last 4 (pmByCciEnding_).
 *
 * 2. Numbers learned from Needs review (column `also_last_4` = "1234,5678"): a bank e-mail whose digits matched no account keeps them on
 *    the waiting entry (Entries `email_digits` = "1234|<bank id>"); when the person picks the account and Confirms with "From now on,
 *    •••• 1234 also identifies <account>" left ticked, the digits are ADDED to that account's numbers (never in place of one, owner
 *    2026-12-19). They then count wherever an account's own digits count for matching (pmHasLast4_), but they are not statement
 *    numbers: the coverage list keeps one row per own number only (pmLast4List_).
 */

var PM_CCI_COLUMN_ = 'cci_last_4';
var PM_ALSO_COLUMN_ = 'also_last_4';
var ENTRY_EMAIL_DIGITS_COLUMN_ = 'email_digits';

// ---- The CCI ----

// What the person typed or pasted -> its last 4, '' for nothing; null when it is neither a whole CCI (20 digits) nor 4 digits.
function cciLast4FromInput_(raw) {
  var d = String(raw == null ? '' : raw).replace(/[\s\-.]/g, '');
  if (!d) return '';
  if (!/^\d+$/.test(d)) return null;
  if (d.length === 20 || d.length === 4) return d.slice(-4);
  return null;
}

// [{ currency: 'PEN', digits: '7845' }] ('' currency = not known).
function pmCciItems_(pm) {
  var seen = {};
  return String((pm && pm[PM_CCI_COLUMN_]) || '').split(',').map(function (part) {
    var bits = part.trim().split(':');
    if (bits.length === 1) bits = ['', bits[0]];
    return { currency: String(bits[0] || '').trim().toUpperCase(), digits: covKey_(String(bits[1] || '').trim()) };
  }).filter(function (it) {
    if ((it.currency && !/^[A-Z]{3}$/.test(it.currency)) || !/^\d{4}$/.test(it.digits) || seen[it.currency]) return false;
    seen[it.currency] = true;
    return true;
  });
}
function pmCciValue_(items) {
  return (items || []).filter(function (it) { return /^\d{4}$/.test(covKey_(it.digits)); })
    .map(function (it) { return (it.currency || '') + ':' + covKey_(it.digits); }).join(',');
}
function pmHasCci_(pm, digits) {
  var k = covKey_(digits);
  return /^\d{4}$/.test(k) && pmCciItems_(pm).some(function (it) { return it.digits === k; });
}

// The last 4 of a 20-digit CCI after `label` in an e-mail (the whole code, check digits included), or null.
function cciLast4_(body, label) {
  var i = String(body || '').search(new RegExp(label, 'i'));
  if (i === -1) return null;
  var m = body.substring(i, i + 300).replace(/(\d)[ -](?=\d)/g, '$1').match(/(?:^|\D)(\d{20})(?!\d)/);
  return m ? m[1].slice(-4) : null;
}

// The one account (of `pms`) whose CCI ends in `digits`, or null (none or several).
function pmByCci_(pms, digits) {
  if (!digits) return null;
  var hits = (pms || []).filter(function (pm) { return !isPracticeAccount_(pm) && pmHasCci_(pm, digits); });
  return hits.length === 1 ? hits[0] : null;
}

// Some banks end the CCI with the account number itself, not with two check digits (AhorraMás; owner, 2026-12-24: his transfers there
// arrived with To blank). The last resort, when neither a typed CCI nor the digits in the middle of the code found an account: the one
// bank account whose OWN number in the transfer's currency is the code's last 4, or null (none or several). Only for a transfer the
// e-mail says is to the person themselves.
function pmByCciEnding_(pms, digits, currency) {
  var k = covKey_(digits), cur = String(currency || '').toUpperCase();
  if (!/^\d{4}$/.test(k)) return null;
  var hits = (pms || []).filter(function (pm) {
    if (isPracticeAccount_(pm) || pm.type === 'credit' || pm.type === 'investment' || pm.type === 'cash') return false;
    var own = pmDigitsByCurrency_(pm);
    return own[cur] === k || own[''] === k;
  });
  return hits.length === 1 ? hits[0] : null;
}

// Checked before savePaymentMethod writes anything: [{ currency, digits }] where digits may be a whole pasted CCI. For a bank account
// (`currencies` = its currency list, or null when not known yet) a code is never dropped silently (testers 2.109.2): the same currency
// twice, a code with no currency on an account in several, or a currency the account does not have refuses the save with the reason.
function pmCheckCci_(raw, currencies) {
  if (!Array.isArray(raw)) return;
  raw.forEach(function (it) { if (cciLast4FromInput_(it && it.digits) === null) throw new Error(tr_('err.pmCci')); });
  if (!currencies) return;
  var seen = {};
  raw.forEach(function (it) {
    if (!cciLast4FromInput_(it && it.digits)) return;
    var cur = String((it && it.currency) || '').trim().toUpperCase();
    if (cur && currencies.length && currencies.indexOf(cur) === -1) throw new Error(tr_('err.pmCciCurrency', { currency: cur }));
    if (!cur && currencies.length > 1) throw new Error(tr_('err.pmCciWhichCurrency'));
    if (!cur && currencies.length === 1) cur = currencies[0];
    if (seen[cur]) throw new Error(tr_('err.pmCciTwice', { currency: cur || '' }));
    seen[cur] = true;
  });
}
// The currencies a save gives a bank account (its new list, else the saved one), or null for any other type or when not known.
function pmCciCheckCurrencies_(payload, type, before) {
  if (type !== 'debit') return null;
  if (Array.isArray(payload.currencies)) { var v = accountCurrenciesValue_(payload.currencies); return v === 'none' ? [] : v.split(','); }
  return before ? applePayAccountCurrencies_(before) : null;
}

// savePaymentMethod's part. Only a bank account has a CCI (any other type keeps none). Only currencies of the account (or '' for an
// account with one or no currency). Answers the value stored, or null when the phone said nothing (an older phone keeps what is there).
function pmSaveCci_(id, payload, row) {
  var had = String(row[PM_CCI_COLUMN_] || '');
  var value;
  if (String(row.type) !== 'debit') value = '';
  else if (payload.cci_last_4 === undefined || payload.cci_last_4 === null) return null;
  else {
    var currencies = applePayAccountCurrencies_(row), seen = {}, items = [];
    (Array.isArray(payload.cci_last_4) ? payload.cci_last_4 : []).forEach(function (it) {
      var d = cciLast4FromInput_(it && it.digits);
      if (!d) return;
      var cur = String((it && it.currency) || '').trim().toUpperCase();
      if (cur && currencies.length && currencies.indexOf(cur) === -1) return;
      if (!cur && currencies.length > 1) return;
      if (!cur && currencies.length === 1) cur = currencies[0];
      if (seen[cur]) return;
      seen[cur] = true;
      items.push({ currency: cur, digits: d });
    });
    value = pmCciValue_(items);
  }
  if (value === had || (!value && !had)) return value;
  setPmTextCell_(id, PM_CCI_COLUMN_, value);
  return value;
}

// ---- Numbers learned from Needs review ----

function pmAlsoList_(pm) {
  var out = [];
  String((pm && pm[PM_ALSO_COLUMN_]) || '').split(',').forEach(function (p) {
    var k = covKey_(p.trim());
    if (/^\d{4}$/.test(k) && out.indexOf(k) === -1) out.push(k);
  });
  return out;
}

// savePaymentMethod's part: the phone sends the list it still shows (an ✕ removes a number); nothing can be ADDED this way, only kept.
function pmSaveAlso_(id, payload, row) {
  if (!Array.isArray(payload.also_last_4)) return null;
  var had = pmAlsoList_(row);
  var keep = payload.also_last_4.map(function (d) { return covKey_(String(d || '').trim()); });
  var value = had.filter(function (d) { return keep.indexOf(d) !== -1; }).join(',');
  if (value === had.join(',')) return value;
  setPmTextCell_(id, PM_ALSO_COLUMN_, value);
  return value;
}

function setPmTextCell_(pmId, column, value) {
  ensureColumn_('Payment Methods', column);
  var sheet = getSheet('Payment Methods');
  var headers = getHeaders(sheet);
  var row = findRowIndexById(sheet, headers, pmId);
  if (row === -1) return;
  sheet.getRange(row, headers.indexOf(column) + 1).setNumberFormat('@');   // "0123" stays text
  setCellByRow_(sheet, headers, row, column, value);
  if (ROWS_MEMO_) delete ROWS_MEMO_['Payment Methods'];
}

// The e-mail reader's part: a waiting entry whose e-mail named digits that matched no account keeps them, with the e-mail's bank.
function noteEntryEmailDigits_(entry, fields, rule, banks) {
  if (entry.payment_method_id || !fields || !fields.last4 || !rule || !rule.bank || rule.cardIsDestination) return;
  var k = covKey_(fields.last4);
  if (!/^\d{4}$/.test(k)) return;
  var bank = (banks || []).find(function (b) { return b.name === rule.bank; });
  if (!bank) return;
  ensureColumn_('Entries', ENTRY_EMAIL_DIGITS_COLUMN_);
  entry[ENTRY_EMAIL_DIGITS_COLUMN_] = k + '|' + bank.id;
}

// "From now on, •••• 1234 also identifies <account>" (`emailDigitsOffer_` says whether to offer it). Parsed: { digits, bankId } or null.
function entryEmailDigits_(entry) {
  var bits = String((entry && entry[ENTRY_EMAIL_DIGITS_COLUMN_]) || '').split('|');
  var k = covKey_(bits[0] || '');
  return /^\d{4}$/.test(k) ? { digits: k, bankId: String(bits[1] || '') } : null;
}

// Whether `pm` may learn the entry's digits: the e-mail's bank (or an account with no bank), it does not answer to them already, and no
// other account of that bank (or with no bank) does. Practice accounts never learn.
function emailDigitsLearnable_(ed, pm, pms) {
  if (!ed || !pm || isPracticeAccount_(pm) || pm.type === 'investment' || pm.type === 'cash') return false;
  var bankOk = function (p) { return !String(p.bank_id || '') || String(p.bank_id) === ed.bankId; };
  if (!bankOk(pm) || pmHasLast4_(pm, ed.digits)) return false;
  return !pms.some(function (p) { return String(p.id) !== String(pm.id) && bankOk(p) && pmHasLast4_(p, ed.digits); });
}

// On Confirm (saveEntryAll `learn_digits`): adds the digits to the account the entry now has, then gives that account to the other
// waiting entries with the same digits and bank and no account. Never fails the save. Answers { digits, account, filled } or null.
function learnEntryDigits_(entryId) {
  var entry = getEntryById_(entryId);
  var ed = entryEmailDigits_(entry);
  if (!ed || !entry.payment_method_id) return null;
  var pms = getAllRows('Payment Methods');
  var pm = pms.find(function (p) { return String(p.id) === String(entry.payment_method_id); });
  if (!emailDigitsLearnable_(ed, pm, pms)) return null;
  setPmTextCell_(pm.id, PM_ALSO_COLUMN_, pmAlsoList_(pm).concat([ed.digits]).join(','));
  var filled = 0;
  getAllRows('Entries').forEach(function (e) {
    if (String(e.id) === String(entryId) || String(e.status) !== 'pending' || e.payment_method_id) return;
    var o = entryEmailDigits_(e);
    if (!o || o.digits !== ed.digits || o.bankId !== ed.bankId) return;
    updateRowFields_('Entries', e.id, { payment_method_id: pm.id });
    filled++;
  });
  return { digits: ed.digits, account: pm.nickname, filled: filled };
}
