/**
 * Apple Pay capture (owner's plan, 2026-11-15; "Apple Pay shortcut - plan" in the private folder).
 *
 * The iPhone's Shortcuts app can run a shortcut by itself after every Apple Pay payment (Automation → Transaction). Ours sends what
 * iOS gives it — the amount as the phone writes it ("S/ 12.50", "US$ 4.99", "100 €"), the merchant and the Wallet card's name — to
 * this copy's web address with the person's own Apple Pay key in the link (?k=…). The payment lands in Needs review as a WAITING
 * entry (principle 6), source "shortcut".
 *
 *   - The key opens this one door only: it can add a waiting entry, nothing else (Api.gs routes it before any sign-in check).
 *   - Account: learned from the card's name. The first time a card is seen the entry has no account; once the person gives one
 *     (on Needs review, or a bank e-mail joins it), the next payment with that card gets it (`wallet_card` column).
 *   - Currency (owner's rule, 2026-11-15): a code or unambiguous sign wins; a bare "$" is the card's own currency when it has only
 *     one, else the main currency when that is a "$" currency, else US dollars; anything else waits with "check the currency".
 *   - The same purchase also brings a bank e-mail: whichever arrives second JOINS the first (same amount and currency, the account
 *     not in conflict, at most APPLE_PAY_JOIN_HOURS_ apart, the closest wins). The Apple Pay side brings the shop's name, the e-mail
 *     the account. `applepay` column: "wait" until joined, then "joined|<id of the other side>"; "check" = an amount or currency
 *     to check (owner, 2026-11-29): it never joins and is never confirmed in bulk (app, confirmEntries, the bots), only on its own card.
 *
 * Owner's copy first (owner, 2026-11-15); open to every copy since 2026-11-29 (owner), company copies included.
 */
var APPLE_PAY_OPEN_TO_FRIENDS_ = true;
var APPLE_PAY_JOIN_HOURS_ = 24;
var APPLE_PAY_COLUMN_ = 'applepay';
var APPLE_PAY_CARD_COLUMN_ = 'wallet_card';

// The owner's copy is known by its own web address (the same one docs/app.js names as OWNER_API_URL), not only by having no
// FEATURES: the owner's copy carries a FEATURES list too (found on the first ship, 2026-11-16: the tab never showed on his phone).
var OWNER_WEB_APP_ID_ = 'AKfycbxqUmzc0xqrgeF3lpy3nSsCnAhlJSrHJxNOWn-WBPGSEa-6qKeTZb8mvF_veh5MdX1H6g';

// Second try (2026-11-16): the saved WEB_APP_URL on the owner's copy is not that address either (an older one is kept: only the first
// is ever saved), so the owner's copy was marked for good (Script Property OWNER_COPY) from the address his phone used.
// No longer learned from the phone (testers 2026-11-18): the address a request carries is whatever the phone sends, so any signed-in
// copy could mark itself the owner's by sending his address. The mark already on the owner's copy stays; nothing writes it any more.
function isOwnerCopyByAddress_() {
  return getWebAppUrl_().indexOf('/s/' + OWNER_WEB_APP_ID_ + '/') !== -1 ||
    PropertiesService.getScriptProperties().getProperty('OWNER_COPY') === 'yes';
}

function applePayCheck_() {
  return {
    friendSetting: isFriendCopy_(),
    savedAddress: getWebAppUrl_().indexOf('/s/' + OWNER_WEB_APP_ID_ + '/') !== -1,
    marked: PropertiesService.getScriptProperties().getProperty('OWNER_COPY') === 'yes'
  };
}

function applePayOffered_() {
  return APPLE_PAY_OPEN_TO_FRIENDS_ || !isFriendCopy_() || isOwnerCopyByAddress_();
}

// ---- the key ----

function applePayKey_() {
  return String(PropertiesService.getScriptProperties().getProperty('APPLE_PAY_KEY') || '');
}

function newApplePayKey_() {
  var key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  PropertiesService.getScriptProperties().setProperty('APPLE_PAY_KEY', key);
  return key;
}

// More → Apple Pay capture. The key is this copy's own (a signed-in phone may see it again any time, to copy the link once more).
// For the "Automatic entries" list (start-up data): is the link made, and when did a payment last arrive? Never the key itself.
function applePayState_() {
  if (!applePayOffered_()) return null;
  var props = PropertiesService.getScriptProperties();
  return { made: !!applePayKey_(), lastAt: String(props.getProperty('APPLE_PAY_LAST_AT') || ''), count: Number(props.getProperty('APPLE_PAY_COUNT') || 0) };
}

function getApplePaySetup() {
  if (!applePayOffered_()) throw codedError_('feature_off', tr_('applepay.off'));
  var props = PropertiesService.getScriptProperties();
  return {
    key: applePayKey_(),
    lastAt: String(props.getProperty('APPLE_PAY_LAST_AT') || ''),
    count: Number(props.getProperty('APPLE_PAY_COUNT') || 0)
  };
}

// Makes the key the first time, or replaces it (`replace: true`): the old link stops working at once.
function makeApplePayKey(payload) {
  if (!applePayOffered_()) throw codedError_('feature_off', tr_('applepay.off'));
  if (applePayKey_() && !(payload && payload.replace)) return getApplePaySetup();
  newApplePayKey_();
  // A new link starts a fresh hour (testers re-check, 2026-11-29: the limit message says "make a new link", and the new one was
  // still blocked). The old link is dead at once, so whoever flooded it cannot use the fresh count.
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('APPLE_PAY_RECENT');
  props.deleteProperty('APPLE_PAY_LIMIT_WARNED_AT');
  return getApplePaySetup();
}

function isApplePayKey_(key) {
  var stored = applePayKey_();
  return !!stored && String(key || '') === stored && applePayOffered_();
}

// ---- reading the amount ----

// Currencies written with no cents: "¥1,500" or Chile's "$1.500" is a thousands mark, never decimals.
var APPLE_PAY_NO_CENTS_ = ['JPY', 'KRW', 'CLP', 'ISK', 'VND', 'PYG', 'UGX', 'HUF', 'COP', 'IDR'];

// Signs that name one currency whatever the phone's region. Longest first (so "US$" is never read as "$").
var APPLE_PAY_SIGNS_ = [
  ['S/.', 'PEN'], ['S/', 'PEN'], ['US$', 'USD'], ['U$S', 'USD'], ['USD$', 'USD'], ['MX$', 'MXN'], ['CA$', 'CAD'], ['AU$', 'AUD'],
  ['A$', 'AUD'], ['NZ$', 'NZD'], ['HK$', 'HKD'], ['R$', 'BRL'], ['RD$', 'DOP'], ['COL$', 'COP'], ['CLP$', 'CLP'],
  // French writes the country AFTER the sign ("1 000,00 $US", Canada "$ US"; owner 2026-12-04: "$US" was read as Uruguay's "$U").
  ['$ US', 'USD'], ['$US', 'USD'], ['$ CA', 'CAD'], ['$CA', 'CAD'], ['$ AU', 'AUD'], ['$AU', 'AUD'], ['$ NZ', 'NZD'], ['$NZ', 'NZD'],
  ['$ HK', 'HKD'], ['$HK', 'HKD'], ['$ SG', 'SGD'], ['$SG', 'SGD'], ['$U', 'UYU'],
  ['Bs.', 'BOB'], ['Bs', 'BOB'], ['€', 'EUR'], ['£', 'GBP'], ['¥', 'JPY'], ['₩', 'KRW'], ['₹', 'INR'], ['₡', 'CRC'], ['₲', 'PYG'],
  ['₺', 'TRY'], ['₪', 'ILS'], ['฿', 'THB'], ['₱', 'PHP'], ['₫', 'VND'], ['zł', 'PLN'], ['Fr.', 'CHF'], ['Q', 'GTQ']
];
// Currencies a bare "$" stands for in their own country.
var APPLE_PAY_DOLLAR_CURRENCIES_ = ['USD', 'MXN', 'CLP', 'COP', 'ARS', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'UYU', 'DOP', 'CUP', 'TWD', 'BSD', 'BZD', 'BMD', 'BBD', 'FJD', 'JMD', 'TTD', 'GYD', 'SRD', 'LRD', 'NAD', 'KYD', 'XCD'];

// Pure: the number in "S/ 1,234.50", "1.234,50 €", "4,99". A lone separator followed by 1-2 digits is the decimal point;
// followed by 3 digits it groups thousands. NaN when there is no number.
function applePayNumber_(text) {
  return applePayAmountInfo_(text).number;
}

// Pure: { number, odd } for the amount's text. `odd` (owner's safety fixes, 2026-11-29): something a real Apple Pay amount never has,
// so the payment waits as "check" instead of being read silently: a minus sign before the number ("-S/ 12.50", "S/ −12.50"), an
// exponent ("1e5"), thousands groups that are not 3 digits each ("1,5,5"), or more than the app's largest amount (MAX_AMOUNT_).
function applePayAmountInfo_(text) {
  var str = String(text || '');
  var m = str.match(/\d[\d.,'   ]*/);
  if (!m) return { number: NaN, odd: false };
  // Odd = anything but ONE plain number with its separators and a currency sign or code (testers re-check, 2026-11-29): any dash or
  // minus (also after the number), brackets, "×", "^", an "e" right after the digits, or a second number ("1٬234" with an Arabic mark).
  var odd = /[\p{Pd}\u2212\uFE63\uFF0D()×^*]/u.test(str) || /\d\s*[eE](?![a-zA-Z])/.test(str)
    || (str.match(/\d[\d.,'   ]*/g) || []).length > 1;
  var token = m[0].replace(/[.,'   ]+$/, '');
  var s = token.replace(/['   ]/g, '');
  var lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
  var dec = '';
  if (lastDot >= 0 && lastComma >= 0) dec = lastDot > lastComma ? '.' : ',';
  else if (lastDot >= 0 || lastComma >= 0) {
    var sep = lastDot >= 0 ? '.' : ',';
    var parts = s.split(sep);
    if (parts.length === 2 && parts[1].length <= 2) dec = sep;
  }
  if (dec && s.split(dec).length > 2) odd = true;   // the decimal mark twice ("1,234.5.6")
  // The whole part's groups: after the first, each exactly 3 digits (and the first 1-3 digits when there are groups).
  var whole = dec ? token.slice(0, token.lastIndexOf(dec)) : token;
  var groups = whole.split(/[.,'   ]+/);
  if (groups.length > 1 && (groups[0].length > 3 || groups.slice(1).some(function (g) { return g.length !== 3; }))) odd = true;
  var clean = dec ? s.split(dec).map(function (p, i, all) { return i === all.length - 1 ? p : p.replace(/[.,]/g, ''); }).join('.') : s.replace(/[.,]/g, '');
  var n = Number(clean);
  if (isNaN(n)) return { number: NaN, odd: odd };
  n = Math.round(n * 100) / 100;
  if (Math.abs(n) > MAX_AMOUNT_) odd = true;
  // One separator followed by exactly 3 digits ("12.345", "1,500"): thousands or decimals? Sure only for a currency with no cents
  // (decided by the caller, which knows the currency).
  var three = !dec && /^\d{1,3}[.,]\d{3}$/.test(s);
  return { number: n, odd: odd, three: three };
}

// Pure: { currency, sure } from the amount's text (a bare "$" on a card whose only currency has no "$": not sure). accountCurrencies = the card's own currencies ([] = not known); home = main currency.
function applePayCurrency_(text, accountCurrencies, home) {
  var s = String(text || '').replace(/\d[\d.,'   ]*/g, ' ').replace(/[-+]/g, ' ').trim();
  var code = s.toUpperCase().match(/\b[A-Z]{3}\b/);
  if (code && KNOWN_CURRENCY_CODES_.indexOf(code[0]) >= 0) return { currency: code[0], sure: true };
  for (var i = 0; i < APPLE_PAY_SIGNS_.length; i++) {
    var sign = APPLE_PAY_SIGNS_[i][0];
    // A one-letter sign ("Q") must stand alone, not be part of a word.
    var hit = sign.length === 1 && /[A-Za-z]/.test(sign) ? new RegExp('(^|\\s)' + sign + '(\\s|$)').test(s) : s.indexOf(sign) >= 0;
    if (hit) return { currency: APPLE_PAY_SIGNS_[i][1], sure: true };
  }
  var own = accountCurrencies || [];
  if (/^\$$/.test(s.replace(/\s+/g, ''))) {
    // A dollar sign never means soles (owner, 2026-11-29): a card whose only currency is not a "$" one waits for the person to check.
    if (own.length === 1 && APPLE_PAY_DOLLAR_CURRENCIES_.indexOf(own[0]) >= 0) return { currency: own[0], sure: true };
    var dollar = APPLE_PAY_DOLLAR_CURRENCIES_.indexOf(home) >= 0 ? home : 'USD';
    if (own.length === 1) return { currency: dollar, sure: false };
    return { currency: dollar, sure: true };
  }
  // No sign at all, or one we do not know: the card's only currency, else the main currency, and the person checks it.
  return { currency: own.length === 1 ? own[0] : home, sure: false };
}

// The currencies an account has, as the app reads them (accountCurrencyList_ in app.js): its own list, else what its kind names.
function applePayAccountCurrencies_(pm) {
  if (!pm || (pm.type !== 'debit' && pm.type !== 'credit')) return [];
  var own = String(pm.currencies || '');
  if (own === 'none') return [];
  if (own) return own.split(',');
  if (pm.alias_kind === 'credit') return ['PEN', 'USD'];
  if (pm.alias_kind === 'sueldo') return ['PEN'];
  var m = /^(?:debit|sueldo|credit)_([a-z]{3})$/.exec(pm.alias_kind || '');
  return m ? [m[1].toUpperCase()] : [];
}

function applePayCardKey_(card) {
  return String(card || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// The account for a Wallet card: the one this card's last payment ended up with, else the one whose last four digits the name
// carries. Null when not known yet.
function applePayAccountFor_(card, entries, paymentMethods) {
  var key = applePayCardKey_(card);
  if (!key) return null;
  var byId = {};
  paymentMethods.forEach(function (pm) { byId[pm.id] = pm; });
  var best = null;
  entries.forEach(function (e) {
    if (applePayCardKey_(e[APPLE_PAY_CARD_COLUMN_]) !== key || !e.payment_method_id || !byId[e.payment_method_id]) return;
    if (e.status !== 'pending' && e.status !== 'confirmed') return;
    if (!best || String(e.created_at) > String(best.created_at)) best = e;
  });
  if (best) return byId[best.payment_method_id];
  var digits = key.match(/\b\d{4}\b/g) || [];
  for (var i = digits.length - 1; i >= 0; i--) {
    var hits = pmsWithLast4_(paymentMethods, digits[i], {});
    if (hits.length === 1) return hits[0];
  }
  return null;
}

function applePayTime_(v) {
  if (v instanceof Date) return v.getTime();
  var t = new Date(String(v || '').replace(' ', 'T')).getTime();
  return isNaN(t) ? null : t;
}

function ensureApplePayColumns_() {
  ensureEntriesMerchantColumn_();
  ensureEntriesToPaymentMethodColumn_();
  ensureColumn_('Entries', APPLE_PAY_COLUMN_);
  ensureColumn_('Entries', APPLE_PAY_CARD_COLUMN_);
}

// The shop's words of 3 or more letters ("Corner Cafe Miraflores" -> corner, cafe, miraflores), for telling two look-alike payments apart.
// A shop's words for comparing two names: every word and number, even one letter ("Kiosko A" vs "Kiosko B"; testers re-check,
// 2026-11-29: only 3-letter words were kept, so the two looked the same), without accents or company endings (SAC, SA, EIRL…).
var APPLE_PAY_SHOP_NOISE_ = ['sac', 'sa', 'saa', 'eirl', 'srl', 'sl', 'spa', 'ltda', 'ltd', 'inc', 'llc', 'co', 'de', 'del', 'la', 'el', 'los', 'las', 'the', 'and', 'y'];
function applePayShopWords_(text) {
  return String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/)
    .filter(function (w) { return w && APPLE_PAY_SHOP_NOISE_.indexOf(w) < 0; });
}

function applePayShopScore_(words, text) {
  var other = applePayShopWords_(text);
  return words.filter(function (w, i) { return words.indexOf(w) === i && other.indexOf(w) >= 0; }).length;
}

// Of the candidates, the one whose shop shares the MOST words with this payment's shop; on a tie (or none shared), the closest in
// time (owner, 2026-11-29: two coffees of the same amount the same day joined the wrong e-mail). candidates: [{ e, gap, shop }].
function applePayPickTwin_(candidates, shop) {
  var words = applePayShopWords_(shop);
  var best = null, bestScore = -1;
  candidates.forEach(function (c) {
    var score = words.length ? applePayShopScore_(words, c.shop) : 0;
    if (score > bestScore || (score === bestScore && c.gap < best.gap)) { best = c; bestScore = score; }
  });
  return (best || {}).e || null;
}

// A bank e-mail entry this Apple Pay payment repeats (it came first), or null. shop = the shop as iOS names it.
function findApplePayEmailTwin_(entries, amount, currency, at, pm, shop) {
  var found = [];
  entries.forEach(function (e) {
    if (e.source !== 'email' || e.type !== 'expense' || String(e[APPLE_PAY_COLUMN_] || '')) return;
    if (e.status !== 'pending' && e.status !== 'confirmed') return;
    if (e.currency !== currency || Math.abs(Number(e.amount)).toFixed(2) !== amount.toFixed(2)) return;
    if (pm && e.payment_method_id && String(e.payment_method_id) !== String(pm.id)) return;
    var t = applePayTime_(e.created_at);
    if (t === null) return;
    var gap = Math.abs(t - at);
    if (gap > APPLE_PAY_JOIN_HOURS_ * 3600000) return;
    found.push({ e: e, gap: gap, shop: (e.merchant || '') + ' ' + (e.description || '') });
  });
  return applePayPickTwin_(found, shop);
}

// Called by the e-mail scan (EmailParser.gs) before it makes an entry: the Apple Pay entry this bank e-mail repeats, or null.
// Only a payment saved as "wait": one saved as "check" (an amount or currency to check) never joins anything.
function findApplePayTwin_(fields, createdAt, paymentMethod) {
  if (!fields || fields.type !== 'expense' || fields.exchangeLeg) return null;
  var at = applePayTime_(createdAt);
  if (at === null) return null;
  var amount = Math.abs(Number(fields.amount)).toFixed(2);
  var found = [];
  getAllRows('Entries').forEach(function (e) {
    if (e.source !== 'shortcut' || String(e[APPLE_PAY_COLUMN_] || '') !== 'wait') return;
    if (e.status !== 'pending' && e.status !== 'confirmed') return;
    if (e.currency !== fields.currency || Math.abs(Number(e.amount)).toFixed(2) !== amount) return;
    if (paymentMethod && e.payment_method_id && String(e.payment_method_id) !== String(paymentMethod.id)) return;
    var t = applePayTime_(e.created_at);
    if (t === null) return;
    var gap = Math.abs(t - at);
    if (gap > APPLE_PAY_JOIN_HOURS_ * 3600000) return;
    found.push({ e: e, gap: gap, shop: (e.merchant || '') + ' ' + (e.description || '') });
  });
  return applePayPickTwin_(found, (fields.merchant || '') + ' ' + (fields.description || ''));
}

// The bank e-mail came second: it only tells which account paid (the Apple Pay side keeps its shop name, date and category).
function joinApplePayTwin_(twin, externalId, paymentMethod) {
  var change = {};
  change[APPLE_PAY_COLUMN_] = 'joined|' + externalId;
  if (paymentMethod && !twin.payment_method_id) change.payment_method_id = paymentMethod.id;
  updateRowFields_('Entries', twin.id, change);
}

// The e-mail id inside a joined Apple Pay entry, so the scan counts that e-mail as already read.
function applePayJoinedId_(value) {
  var parts = String(value || '').split('|');
  return parts[0] === 'joined' && parts[1] ? parts.slice(1).join('|') : '';
}

// ---- paid in another currency (owner, 2026-12-04: a trip to Costa Rica) ----
// Apple Pay says what was paid at the shop (colones); the card charges another currency (dollars), and the bank e-mail says that.
// When the two fit the month's exchange rate (within 10%) and only one purchase fits, they become ONE entry by themselves: the
// e-mail's amount is what the card charged (amount / currency) and the Apple Pay amount what was paid (paid_amount / paid_currency,
// Charges.gs). Unclear (no rate on file, a rate further off, two purchases that fit) = no join: the Apple Pay entry waits for its
// charge (charge_pending) and the e-mail's card in Needs review asks "Is this the charge of …?" (chargeMatchForReview_).
var APPLE_PAY_RATE_SLACK_ = 0.10;

// A currency the account does not use (colones on a soles/dollars card): the card will charge something else.
function applePayForeignOn_(currency, pm) {
  var own = applePayAccountCurrencies_(pm);
  return own.length > 0 && own.indexOf(currency) < 0;
}

function applePayPmsById_() {
  var byId = {};
  withoutPracticeAccounts_(getAllRows('Payment Methods')).forEach(function (pm) { byId[pm.id] = pm; });
  return byId;
}

// A bank e-mail's entry that can still take what was paid at the shop.
function applePayForeignMailOk_(e) {
  return e.source === 'email' && e.type === 'expense' && !String(e[APPLE_PAY_COLUMN_] || '') && (e.status === 'pending' || e.status === 'confirmed') &&
    !String(e.paid_amount || '') && String(e.charge_pending || '') !== '1';
}

// An Apple Pay entry that can still take what the card charged.
function applePayForeignApOk_(e) {
  return e.source === 'shortcut' && String(e[APPLE_PAY_COLUMN_] || '') === 'wait' && (e.status === 'pending' || e.status === 'confirmed') &&
    !String(e.paid_amount || '');
}

// The Apple Pay side `ap` ({ amount, currency, pmId, at, date }) and the e-mail side `mail` ({ amount, currency, payment_method_id,
// created_at }) are one purchase in two currencies: same account (or one side has none yet), a currency the account does not use,
// at most APPLE_PAY_JOIN_HOURS_ apart, and the two amounts within 10% of the rate table.
function applePayForeignPair_(ap, mail, pmsById) {
  var charged = Math.abs(Number(mail.amount));
  if (!(ap.amount > 0) || !(charged > 0) || !mail.currency || ap.currency === mail.currency) return false;
  if (ap.pmId && mail.payment_method_id && String(ap.pmId) !== String(mail.payment_method_id)) return false;
  var pm = pmsById[ap.pmId || mail.payment_method_id];
  if (!pm || !applePayForeignOn_(ap.currency, pm)) return false;
  var t = applePayTime_(mail.created_at);
  if (t === null || ap.at === null || Math.abs(t - ap.at) > APPLE_PAY_JOIN_HOURS_ * 3600000) return false;
  var ratio = chargeExpectedRatio_(ap.currency, mail.currency, ap.date);
  return !!ratio && Math.abs(charged / ap.amount / ratio - 1) <= APPLE_PAY_RATE_SLACK_;
}

function applePaySideOf_(e) {
  return { amount: Math.abs(Number(e.amount)), currency: e.currency, pmId: e.payment_method_id || '', at: applePayTime_(e.created_at), date: String(e.date).slice(0, 10) };
}

// A waiting Apple Pay payment in a currency its card does not use: the e-mail's card in Needs review may ask "Is this the charge of
// …?" about it (listPendingEntries), like a confirmed purchase whose charge was left to fill in (isChargePending_, Charges.gs).
function applePayAwaitsCharge_(e) {
  return !!e && e.status === 'pending' && e.type === 'expense' && e.source === 'shortcut' && String(e.charge_pending || '') === '1';
}

// Apple Pay came second: the ONE bank e-mail entry it fits, else null.
function findApplePayForeignMailTwin_(entries, ap, pmsById) {
  var found = entries.filter(function (e) { return applePayForeignMailOk_(e) && applePayForeignPair_(ap, e, pmsById); });
  return found.length === 1 ? found[0] : null;
}

// The bank e-mail came second (EmailParser.gs, before it makes an entry): the ONE Apple Pay entry it is the charge of, else null.
function findApplePayForeignTwin_(fields, createdAt, paymentMethod) {
  if (!fields || fields.type !== 'expense' || fields.exchangeLeg) return null;
  var mail = { amount: fields.amount, currency: fields.currency, payment_method_id: paymentMethod ? paymentMethod.id : '', created_at: createdAt };
  var pmsById = applePayPmsById_();
  var found = getAllRows('Entries').filter(function (e) { return applePayForeignApOk_(e) && applePayForeignPair_(applePaySideOf_(e), mail, pmsById); });
  return found.length === 1 ? found[0] : null;
}

// The bank e-mail came second: the Apple Pay entry takes the card's charge (its own amount becomes what was paid) and the account.
function joinApplePayForeignTwin_(twin, fields, externalId, paymentMethod) {
  ensureEntriesChargeColumns_();
  if (String(twin.charge_pending || '') !== '1') updateRowFields_('Entries', twin.id, { charge_pending: '1' });
  fillEntryCharge({ id: twin.id, amount: Math.abs(Number(fields.amount)), currency: fields.currency });
  var change = {};
  change[APPLE_PAY_COLUMN_] = 'joined|' + externalId;
  if (paymentMethod && !twin.payment_method_id) change.payment_method_id = paymentMethod.id;
  updateRowFields_('Entries', twin.id, change);
}

// Apple Pay came second (or the heal below): the e-mail's entry keeps what the card charged and takes what was paid, the shop's
// name and category (while still waiting), the Wallet card, and the account if it had none.
// ap: { externalId, card, description, merchant, categoryId, amount, currency, pmId }
function joinApplePayForeignIntoMail_(mail, ap) {
  ensureEntriesChargeColumns_();
  var change = { paid_amount: ap.amount, paid_currency: ap.currency };
  change[APPLE_PAY_COLUMN_] = 'joined|' + ap.externalId;
  if (!String(mail[APPLE_PAY_CARD_COLUMN_] || '') && ap.card) change[APPLE_PAY_CARD_COLUMN_] = ap.card;
  if (mail.status === 'pending') {
    if (ap.description) { change.description = ap.description; change.merchant = ap.merchant || mail.merchant || ''; }
    if (!mail.category_id && ap.categoryId) change.category_id = ap.categoryId;
  }
  if (!mail.payment_method_id && ap.pmId) change.payment_method_id = ap.pmId;
  updateRowFields_('Entries', mail.id, change);
}

// Heal (Heals.gs, every copy): purchases already waiting in Needs review twice, in two currencies (the owner's Costa Rica trip,
// 2026-12-04, before this was built). A pair where each fits only the other becomes one entry, kept on the e-mail's side; a foreign
// Apple Pay payment with no such pair starts waiting for its charge, so its e-mail's card asks "Is this the charge of …?".
// Only entries that are both still waiting; nothing confirmed is touched.
function healApplePayForeignPairs_() {
  var entries = getAllRows('Entries');
  var aps = entries.filter(function (e) { return e.status === 'pending' && applePayForeignApOk_(e) && String(e.charge_pending || '') !== '1'; });
  if (!aps.length) return;
  var pmsById = applePayPmsById_();
  var mails = entries.filter(function (e) { return e.status === 'pending' && applePayForeignMailOk_(e); });
  var fits = function (ap, m) { return applePayForeignPair_(applePaySideOf_(ap), m, pmsById); };
  ensureEntriesChargeColumns_();
  aps.forEach(function (ap) {
    var mine = mails.filter(function (m) { return fits(ap, m); });
    var only = mine.length === 1 && aps.filter(function (other) { return fits(other, mine[0]); }).length === 1 ? mine[0] : null;
    if (only) {
      joinApplePayForeignIntoMail_(only, { externalId: ap.external_id, card: ap[APPLE_PAY_CARD_COLUMN_], description: ap.description,
        merchant: ap.merchant, categoryId: ap.category_id, amount: Math.abs(Number(ap.amount)), currency: ap.currency, pmId: ap.payment_method_id });
      discardEntryWithRepayments_(ap.id);
    } else if (applePayForeignOn_(ap.currency, pmsById[ap.payment_method_id])) {
      updateRowFields_('Entries', ap.id, { charge_pending: '1' });
    }
  });
}

// ---- repeats and the limit per link (owner, 2026-11-29) ----

var APPLE_PAY_REPEAT_MINUTES_ = 3;
var APPLE_PAY_LIMIT_PER_HOUR_ = 100;   // (the warning text applepay.limitedBot says 100)

// True when the shortcut already saved this payment (same card, amount, currency and shop) less than 3 minutes from `at`.
function applePayRecentRepeat_(entries, card, amount, currency, merchant, at) {
  // The shop as iOS wrote it, only case and spaces ignored: "Cafe Luna 2" is another shop (testers re-check, 2026-11-29: the
  // normalized merchant drops digits, so two branches looked like one and a real payment was dropped silently).
  var plain = function (t) { return String(t || '').toLowerCase().replace(/\s+/g, ' ').trim(); };
  var cardKey = applePayCardKey_(card), shop = plain(merchant);
  return entries.some(function (e) {
    var fromShortcut = e.source === 'shortcut' || /^joined\|applepay-/.test(String(e[APPLE_PAY_COLUMN_] || ''));
    if (!fromShortcut || applePayCardKey_(e[APPLE_PAY_CARD_COLUMN_]) !== cardKey) return false;
    // A payment joined with the card's charge in another currency keeps its own amount as what was paid.
    var same = function (cur, amt) { return cur === currency && Math.abs(Number(amt)).toFixed(2) === Number(amount).toFixed(2); };
    if (!same(e.currency, e.amount) && !same(e.paid_currency, e.paid_amount)) return false;
    var was = plain(e.description);
    if (was !== shop && was.indexOf(shop + ' (') !== 0) return false;   // an unsure one's description is "<shop> (check …)"
    var t = applePayTime_(e.created_at);
    return t !== null && Math.abs(t - at) < APPLE_PAY_REPEAT_MINUTES_ * 60000;
  });
}

// At most APPLE_PAY_LIMIT_PER_HOUR_ payments saved in any 60 minutes (Script Property APPLE_PAY_RECENT: the times of the last ones).
// Over it nothing is saved and the person hears it ONCE an hour through the review bot. Counts this payment when it is let in.
function applePayOverLimit_(props, now) {
  var times = [];
  try { times = JSON.parse(props.getProperty('APPLE_PAY_RECENT') || '[]') || []; } catch (e) { times = []; }
  times = times.filter(function (t) { return typeof t === 'number' && now - t < 3600000 && t <= now + 60000; });
  if (times.length >= APPLE_PAY_LIMIT_PER_HOUR_) {
    var warned = Number(props.getProperty('APPLE_PAY_LIMIT_WARNED_AT') || 0);
    if (!(now - warned < 3600000)) {
      props.setProperty('APPLE_PAY_LIMIT_WARNED_AT', String(now));
      try { sendTelegramText_(tr_('applepay.limitedBot')); } catch (err) { console.error('Apple Pay limit warning: ' + err); }
    }
    return true;
  }
  times.push(now);
  props.setProperty('APPLE_PAY_RECENT', JSON.stringify(times));
  return false;
}

// ---- the door ----

// payload: { amount (text as iOS writes it, or a number), merchant, card, time (optional, any date text) }
// Returns { saved, repeat, message } — `message` is what the shortcut shows on the phone.
function captureApplePay_(payload, opts) {
  payload = payload || {};
  opts = opts || {};
  var raw = String(payload.amount === undefined || payload.amount === null ? '' : payload.amount).trim().slice(0, 60);
  var merchant = tidyShopName_(String(payload.merchant || '').trim().slice(0, 120));   // without a payment company in front (CategoryGuess.gs)
  var card = String(payload.card || '').trim().slice(0, 80);
  // Pressing play on the shortcut by hand sends no payment: no amount and no shop. Nothing is saved; the reply says the link works
  // (owner, 2026-11-22: a manual test left a 0 soles entry in Needs review).
  var testNumber = applePayNumber_(raw);
  if (!merchant && !(Math.abs(isNaN(testNumber) ? 0 : testNumber) > 0)) return { saved: false, test: true, message: tr_('applepay.test') };
  var whenMs = applePayTime_(payload.time);
  var now = Date.now();
  if (whenMs === null || Math.abs(whenMs - now) > 2 * 86400000) whenMs = now;   // a time we cannot read, or far off: now
  var when = new Date(whenMs);
  var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  var dateStr = Utilities.formatDate(when, tz, 'yyyy-MM-dd');
  var createdAt = Utilities.formatDate(when, tz, "yyyy-MM-dd'T'HH:mm:ss");

  // iOS may send the same payment twice (a slow answer): same card, amount text and shop within the same minute = the same payment.
  var externalId = 'applepay-' + sha256Hex_([applePayCardKey_(card), raw, merchant.toLowerCase(), createdAt.slice(0, 16)].join('|')).slice(0, 20);
  // The same payment arriving twice at once (owner's lock screen, 2026-12-02): the second waited 30 s for the first and showed
  // Google's own "lock timeout" error, in the Google account's language. Now the first marks the payment as on its way; a second
  // copy that cannot get in is a quiet repeat, and any OTHER payment that cannot get in is kept and saved a moment later
  // (applePayKeepForLater_), never lost and never an error.
  var cache = CacheService.getScriptCache(), inFlightKey = 'applepay-busy:' + externalId;
  var onItsWay = !opts.fromWaiting && cache.get(inFlightKey) !== null;
  if (!opts.fromWaiting) cache.put(inFlightKey, '1', 120);
  // A payment from the waiting list is saved while its caller already holds the lock: it never takes or lets go of it itself.
  var lock = opts.fromWaiting ? null : LockService.getScriptLock();
  if (lock && !lock.tryLock(25000)) {
    if (onItsWay) return { saved: false, repeat: true, message: '' };
    applePayKeepForLater_({ amount: raw, merchant: merchant, card: card, time: new Date(whenMs).toISOString() });
    return { saved: false, waiting: true, message: tr_('applepay.waiting', { amount: raw || '?', shop: merchant || tr_('applepay.noShop') }) };
  }
  var notify = null, result;
  try {
    ensureApplePayColumns_();
    if (!opts.fromWaiting) applePaySaveWaiting_();   // any payment kept for later goes in first, in the order they came
    var entries = getAllRows('Entries');
    var already = entries.find(function (e) {
      return e.external_id === externalId || applePayJoinedId_(e[APPLE_PAY_COLUMN_]) === externalId;
    });
    // A repeat has nothing to show (owner, 2026-11-29): applePayDoor_ drops the empty `message`, so the shortcut's notification
    // (inside "If Dictionary Value has any value") does not run.
    if (already) return { saved: false, repeat: true, message: '' };

    var paymentMethods = withoutPracticeAccounts_(getAllRows('Payment Methods'));
    var pm = applePayAccountFor_(card, entries, paymentMethods);
    var info = applePayAmountInfo_(raw);
    var cur = applePayCurrency_(raw, applePayAccountCurrencies_(pm), homeCurrency_());
    var amount = isNaN(info.number) || Math.abs(info.number) > MAX_AMOUNT_ ? 0 : Math.abs(info.number);
    // Unsure (owner, 2026-11-29): a currency we cannot be sure of, no amount, or an odd amount (a minus sign, an exponent, odd
    // thousands groups, too large). It waits as "check": never joined with a bank e-mail, never confirmed in bulk.
    var unsure = !cur.sure || !(amount > 0) || info.odd || (info.three && APPLE_PAY_NO_CENTS_.indexOf(cur.currency) < 0);
    var shop = merchant || tr_('applepay.noShop');
    var description = unsure ? tr_('applepay.check', { shop: shop, raw: raw || '?' }) : shop;

    // The same purchase sent again a little later (a slow answer, the automation run twice): same card, amount and shop, saved by the
    // shortcut less than APPLE_PAY_REPEAT_MINUTES_ apart (both times as written in the Sheet, so its time zone cancels out).
    if (applePayRecentRepeat_(entries, card, amount, cur.currency, merchant, applePayTime_(createdAt))) return { saved: false, repeat: true, message: '' };

    var props = PropertiesService.getScriptProperties();
    // A limit per link (owner, 2026-11-29): a leaked link must not fill Needs review.
    if (applePayOverLimit_(props, now)) return { saved: false, limited: true, message: tr_('applepay.limited') };
    props.setProperty('APPLE_PAY_LAST_AT', new Date(now).toISOString());
    props.setProperty('APPLE_PAY_COUNT', String(Number(props.getProperty('APPLE_PAY_COUNT') || 0) + 1));

    var guessCtx = buildGuessContext_();
    var guess = guessCategoryForEmail_({ type: 'expense', amount: amount, currency: cur.currency, merchant: merchant }, dateStr, guessCtx);

    // The bank's e-mail came first: join it instead of making a second entry.
    var twin = (!unsure) ? findApplePayEmailTwin_(entries, amount, cur.currency, whenMs, pm, merchant) : null;
    if (twin) {
      var change = {};
      change[APPLE_PAY_COLUMN_] = 'joined|' + externalId;
      if (!String(twin[APPLE_PAY_CARD_COLUMN_] || '') && card) change[APPLE_PAY_CARD_COLUMN_] = card;   // learns which account this card is
      if (twin.status === 'pending') {
        if (merchant) { change.description = merchant; change.merchant = normalizeMerchant_(merchant) || twin.merchant || ''; }
        if (!twin.category_id && guess.categoryId) change.category_id = guess.categoryId;
      }
      if (!twin.payment_method_id && pm) change.payment_method_id = pm.id;
      updateRowFields_('Entries', twin.id, change);
      return { saved: true, joined: true, message: tr_('applepay.saved', { amount: formatAmountText_(amount, cur.currency), shop: shop }) };
    }
    // Paid in a currency the card does not use, and the bank's e-mail with the card's charge came first: one entry, both amounts.
    var pmsById = {};
    paymentMethods.forEach(function (p) { pmsById[p.id] = p; });
    var mailTwin = unsure ? null : findApplePayForeignMailTwin_(entries,
      { amount: amount, currency: cur.currency, pmId: pm ? pm.id : '', at: applePayTime_(createdAt), date: dateStr }, pmsById);
    if (mailTwin) {
      joinApplePayForeignIntoMail_(mailTwin, { externalId: externalId, card: card, description: merchant, merchant: normalizeMerchant_(merchant),
        categoryId: guess.categoryId, amount: amount, currency: cur.currency, pmId: pm ? pm.id : '' });
      return { saved: true, joined: true, message: tr_('applepay.saved', { amount: formatAmountText_(amount, cur.currency), shop: shop }) };
    }

    var entry = {
      id: Utilities.getUuid(),
      type: 'expense',
      date: dateStr,
      amount: amount,
      currency: cur.currency,
      category_id: guess.categoryId,
      description: description,
      payment_method_id: pm ? pm.id : '',
      paid_by: 'me',
      status: 'pending',
      source: 'shortcut',
      external_id: externalId,
      import_batch_id: '',
      created_at: createdAt,
      merchant: normalizeMerchant_(merchant)
    };
    entry[APPLE_PAY_COLUMN_] = unsure ? 'check' : 'wait';
    entry[APPLE_PAY_CARD_COLUMN_] = card;
    // A currency the card does not use: it waits for what the card charged (its bank e-mail joins it, or the person fills it in).
    if (!unsure && pm && applePayForeignOn_(cur.currency, pm)) { ensureEntriesChargeColumns_(); entry.charge_pending = '1'; }
    var payeeGuess = applyPayeeGuessToNewEntry_(entry, buildPayeeHistory_(), payeeLookups_());
    if (payeeGuess) guess = { categoryId: entry.type === 'investment' ? '' : entry.category_id, reason: payeeGuess.reason, quiet: payeeGuess.quiet };
    botCardComing_(entry.id);   // its message follows below: the bots' catch-up must not send a second one (WhatsAppBot.gs)
    appendRowObject('Entries', entry);
    autoTagTravelEntry_(entry);
    var guessed = guess.categoryId ? guessCtx.categoriesById[guess.categoryId] : null;
    // The bot's card is sent after the lock is let go: sending it took seconds that a second payment had to wait through.
    notify = function () {
      try { sendTelegramEntryNotification_(entry, guessed ? categoryLabel_(guessed) : null, telegramAutoReason_(guess)); }
      catch (err) { console.error('Telegram notification failed: ' + err); }
    };
    result = { saved: true, message: tr_(unsure ? 'applepay.savedCheck' : 'applepay.saved', { amount: formatAmountText_(amount, cur.currency), shop: shop }) };
  } finally {
    if (lock) lock.releaseLock();
  }
  if (notify) notify();
  return result;
}

// ---- payments kept for later (2026-12-02) ----

// One Script Property per payment (APPLE_PAY_WAITING_<time>_<id>), so two requests keeping one each never overwrite each other.
var APPLE_PAY_WAITING_PREFIX_ = 'APPLE_PAY_WAITING_';
function applePayKeepForLater_(payload) {
  PropertiesService.getScriptProperties().setProperty(APPLE_PAY_WAITING_PREFIX_ + Date.now() + '_' + Utilities.getUuid().slice(0, 8), JSON.stringify(payload));
}

// Saves every payment kept for later, oldest first, through the same checks as a new one (a repeat is dropped quietly). Called with
// the lock held: by the next payment, and by the 15-minute automation (applePaySaveWaitingNow_).
function applePaySaveWaiting_() {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  Object.keys(all).filter(function (k) { return k.indexOf(APPLE_PAY_WAITING_PREFIX_) === 0; }).sort().forEach(function (k) {
    var payload = null;
    try { payload = JSON.parse(all[k]); } catch (e) { payload = null; }
    props.deleteProperty(k);
    if (!payload) return;
    try { captureApplePay_(payload, { fromWaiting: true }); }
    catch (err) { console.error('Apple Pay payment kept for later: ' + err); }
  });
}

// The 15-minute automation's step: saves what is waiting when no payment came after it. Skips quietly when the app is busy.
function applePaySaveWaitingNow_() {
  var props = PropertiesService.getScriptProperties();
  if (!Object.keys(props.getProperties()).some(function (k) { return k.indexOf(APPLE_PAY_WAITING_PREFIX_) === 0; })) return;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try { ensureApplePayColumns_(); applePaySaveWaiting_(); } finally { lock.releaseLock(); }
}

// "PEN 1,212.50" — plain, for the shortcut's notification and the bots' short lists. Always with thousands separators (owner,
// 2026-11-28), the same as the bot's cards (moneyFmt_).
function formatAmountText_(amount, currency) {
  return currency + ' ' + moneyFmt_(Number(amount || 0));
}
