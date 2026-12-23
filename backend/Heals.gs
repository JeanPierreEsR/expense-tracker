/**
 * Heals: one-time repairs a copy needs because an UPDATE only swaps the code (2026-10-28).
 *
 * A fresh install builds its Sheet with today's rules (time zone, formats, starter data); a copy installed earlier keeps whatever it was built
 * with — the update page replaces the files and nothing else (docs/setup/Install.gs builds the Sheet once, never again). Anything a fix needs to
 * change in an EXISTING Sheet or its settings therefore goes here, as an entry in HEALS_: each runs once per copy (the ids already done are kept in
 * the script property HEALS_DONE), on the first app open after the update (getMeta), on friends' copies only (a heal marked `owner: true`
 * also runs on the owner's copy; one marked `ownerOnly: true` runs on the owner's copy and never on a friend's). Rules for a heal:
 *  - idempotent: running it twice must change nothing the second time;
 *  - it never loses or rewrites the person's data (it may fix a setting or add structure);
 *  - a failure is only logged and leaves the id undone, so the next open tries again; it never breaks the request;
 *  - add new ones at the END and never reuse or rename an id.
 * What a heal cannot do: repair data already damaged (a date a wrong server stored); that needs a tool of its own.
 */

var HEALS_DONE_PROPERTY_ = 'HEALS_DONE';

var HEALS_ = [
  // Sheets made before 2026-10-25 have no time zone of their own (GMT, most likely) while the script runs in another: the app then had to read
  // dates through two zones, and a server that did not (an old one) read them a day early. Aligning the Sheet's zone with the script's removes
  // the mismatch for every version of the code. A date cell holds the day as written (a serial number), so changing the zone changes no date.
  { id: 'sheet-time-zone', run: healSheetTimeZone_ },
  // Pause was removed from Programmed items (2026-10-31). A paused repeating item is turned into an ended one (end date = its last paid occurrence)
  // so every figure stays exactly the same and nobody has to decide. DELIBERATE EXCEPTION to "a heal never rewrites data" (owner's OK, 2026-11-01):
  // it changes two fields of those items (Active, End date) and loses nothing. See convertPausedProgrammed_ in RecurringExpenses.gs.
  { id: 'paused-programmed-to-ended', run: function () { convertPausedProgrammed_(); } },
  // The built-in cash account was named before the welcome chose the language, so Spanish copies show "Cash" (2026-11-04). It is renamed
  // to the copy's language only while it still has the built-in name (relocalizeCashName_, Accounts.gs); a typed name stays.
  { id: 'cash-name-language', run: function () { relocalizeCashName_(currentLang_()); } },
  // More -> Bank emails names the inbox the app reads. A copy that cannot ask Google for its own address (the owner's: full Gmail access,
  // no "see your address" permission) showed "the account you signed in with" instead (2026-11-05). This heal reads the address once from
  // the To line of a bank e-mail already in the inbox and keeps it (MAILBOX_ADDRESS). Runs on the owner's copy too (`owner: true`).
  { id: 'mailbox-address-to-line', owner: true, run: healMailboxAddressFromToLine_ },
  // Payors and friends became one list of people (2026-11-09). A payor with a friend's exact name is that friend; everyone else is added with their own id,
  // so past income keeps its payer. DELIBERATE EXCEPTION to "a heal never rewrites data" (owner's OK, 2026-11-09): only the payer of those same-name incomes
  // changes, and the old Payors tab stays as it was. Since 1.76.1 (owner) a copy where a payer and a friend share a name is asked first, in the
  // app, like the owner's (payorMergeAskForApp_); the heal merges by itself only when no name is shared.
  { id: 'payors-into-friends', run: function () { mergePayorsIfNothingShared_(); } },
  // Repayments saved before 2026-10-27 that came in as two entries (what the loans took + an extra income/expense) were linked only when
  // someone opened that person's repayment history, so a bank statement showed their single line as "not in the app" (owner, 2026-11-10).
  // Links every unambiguous one once (linkAllEarlierGapEntries_, Loans.gs). Adds a link only; no amount, date or entry changes.
  { id: 'link-old-repayment-extras', owner: true, run: function () { linkAllEarlierGapEntries_(); } },
  // That linking once paired a repayment with an extra entry in another currency (shown as one total in the wrong currency; testers,
  // 2026-11-10). Takes back only such links; the linking itself now checks the currency.
  { id: 'unlink-cross-currency-extras', owner: true, run: function () { unlinkCrossCurrencyGapEntries_(); } },
  // The owner's budgets alert at 75%, 100% and 125% only (owner, 2026-11-16: "change all of my past and future budgets"). DELIBERATE EXCEPTION to
  // "a heal never rewrites data" (owner's request): only the alert percentages of his budgets change; amounts, history and alerts already sent stay.
  { id: 'owner-budget-alerts-75-100-125', ownerOnly: true, run: function () { setAllBudgetThresholds_(OWNER_BUDGET_THRESHOLDS_); } },
  // A construction company copy gets the "Land" category its pack now has (owner, 2026-11-26). Adds one category; nothing else changes.
  { id: 'company-land-category', run: function () { addLandCategoryToConstruction_(); } },
  // The Banco de la Nación (detracciones) account gets a starting balance of 0, so Balances and the month close list it (testers 2.80.0).
  { id: 'detraction-account-opening', run: function () { healDetractionOpening_(); } },
  // The Sheet's tabs in six groups, coloured; the app's logs hidden; header rows frozen; an empty "Sheet1" removed (owner, 2026-11-28,
  // every copy). Order, colour and hiding only: no name, column or cell changes (SheetTabs.gs). Done in pieces (it took ~45 s at once):
  // by the 15-minute timer where there is one, else a short piece per app open; `run` answers false until it is finished.
  { id: 'tidy-sheet-tabs', owner: true, run: function () { return tidySheetTabsAtOpen_(); } },
  // An Apple Pay payment in another currency (colones) and its bank e-mail (dollars) waiting as two entries become one (owner's Costa
  // Rica trip, 2026-12-04; ApplePay.gs healApplePayForeignPairs_). Waiting entries only.
  { id: 'applepay-foreign-pairs', owner: true, run: function () { healApplePayForeignPairs_(); } },
  // Purchases confirmed from Needs review in a currency their card does not charge in never waited for the charge (owner's Costa Rica
  // trip, 2026-12-06). DELIBERATE EXCEPTION to "a heal never rewrites data" (owner's OK): the last 30 days' get the waiting mark only.
  { id: 'charges-waiting-recent', ownerOnly: true, run: function () { healChargesWaitingRecent_(); } },
  // Group debts of a trip kept in the currency the card charged were converted from the listed price at the month's rate (built and
  // fixed 2026-12-09). DELIBERATE EXCEPTION to "a heal never rewrites data" (owner's OK): only unpaid group debts from shared
  // expenses, on trips with debt currencies, get the charged figure. Friends never had the feature before the fix.
  { id: 'trip-group-debts-charged', ownerOnly: true, run: function () { refreshAllTripGroupDebts_(); } },
  // A restored expense whose friend's share had been FORGIVEN came back without its debt linked, and its next save made a second, open
  // debt for the same share (fixed 2026-12-14). DELIBERATE EXCEPTION to "a heal never rewrites data" (owner's OK): only a pair that
  // matches exactly is repaired (the forgiven debt is linked back, the duplicate removed).
  { id: 'relink-forgiven-shares', owner: true, run: function () { healRelinkForgivenShares_(); } },
  // A shared purchase made smaller (a bank statement's lower amount, an edit) after the friend repaid it left the repayments above
  // the debt, "the extra isn't counted anywhere" (fixed 2026-12-15, fitRepaymentsToShare_). DELIBERATE EXCEPTION to "a heal never
  // rewrites data" (owner's OK): the same fix is applied once to the debts already in that state, so the extra waits in Needs review.
  { id: 'fit-repaid-shares', owner: true, run: function () { healFitRepaidShares_(); } },
  // A company copy made before 2026-12-22 gets its "Cheques" account (CompanyCopy.gs). Adds one account; no entry changes.
  // Not a dental practice (owner, 2026-12-23), nor a copy whose welcome has not run yet: its sector is not known, and the welcome adds it.
  { id: 'company-cheque-account', run: function () { if (isCompanyCopy_() && companyRowsExist_() && copySector_() !== 'dental') ensureChequeAccount_(); } },
  // A company copy's payments to lenders recorded before 2026-12-22 get the mark that joins their entries (LoanPayments.gs). No figure changes.
  { id: 'loan-pay-marks', run: function () { markOldLoanPayments_(); } }
];

// Debts made from a shared expense whose repayments (with a money entry, or a cancel-out) add up to more than the debt: fitted to
// it, the extra into the repayment's "Overpayment" entry, pending. Rows typed in the Sheet by hand are never touched.
function healFitRepaidShares_() {
  var settled = buildSettlementTotalsByLoan_();
  getAllRows('Loans').forEach(function (l) {
    if (l.origin !== 'entry' || l.status === 'forgiven' || !String(l.entry_id || '')) return;
    if (!((settled[l.id] || 0) - Number(l.amount) > 0.004)) return;
    fitRepaymentsToShare_(l, Number(l.amount));
    updateLoanStatusFromSettlements_(l.id);
  });
}

// A forgiven debt left unlinked by a delete (entry_id empty) + an open debt from an expense, same friend, direction, currency, amount
// and date, with nothing repaid or forgiven on it: that open debt is the duplicate. Only when each side has exactly one match.
function healRelinkForgivenShares_() {
  var loans = getAllRows('Loans');
  var paid = {};
  getAllRows('Settlements').forEach(function (st) { paid[String(st.loan_id)] = true; });
  var same = function (a, b) {
    return String(a.friend_id) === String(b.friend_id) && a.direction === b.direction && String(a.currency) === String(b.currency) &&
      Math.abs(Number(a.amount) - Number(b.amount)) < 0.005 && String(a.date || '').slice(0, 10) === String(b.date || '').slice(0, 10);
  };
  var kept = loans.filter(function (l) { return l.origin === 'entry' && l.status === 'forgiven' && !String(l.entry_id || ''); });
  if (!kept.length) return;   // nothing to relink (most copies)
  // Which entries exist: one read for all, not one lookup per debt (speed audit finding 10: up to 140 reads of Entries in one open).
  var entryIds = {};
  getAllRows('Entries').forEach(function (e) { entryIds[e.id] = true; });
  var open = loans.filter(function (l) {
    return l.origin === 'entry' && String(l.entry_id || '') && l.status === 'outstanding' && !paid[String(l.id)] && !loanForgivenParts_(l).length &&
      entryIds[String(l.entry_id)] === true;
  });
  var fixes = [];
  kept.forEach(function (f) {
    var dups = open.filter(function (d) { return same(f, d); });
    if (dups.length !== 1) return;
    if (kept.filter(function (k) { return same(k, dups[0]); }).length !== 1) return;
    // The expense must not already carry a debt for this friend other than the duplicate.
    var d = dups[0];
    if (loans.some(function (l) { return l.id !== d.id && l.origin === 'entry' && String(l.entry_id) === String(d.entry_id) && String(l.friend_id) === String(d.friend_id) && l.direction === d.direction; })) return;
    fixes.push({ keep: f.id, drop: d.id, entry: String(d.entry_id) });
  });
  if (!fixes.length) return;
  var drop = {};
  fixes.forEach(function (x) { updateRowFields_('Loans', x.keep, { entry_id: x.entry }); drop[x.drop] = true; });
  deleteRowsWhere_('Loans', function (l) { return drop[String(l.id)] === true; });
}

function healIsDone_(id) {
  return String(PropertiesService.getScriptProperties().getProperty(HEALS_DONE_PROPERTY_) || '').split(',').indexOf(id) !== -1;
}

function markHealDone_(id) {
  var props = PropertiesService.getScriptProperties();
  var done = String(props.getProperty(HEALS_DONE_PROPERTY_) || '').split(',').filter(function (x) { return x; });
  if (done.indexOf(id) === -1) { done.push(id); props.setProperty(HEALS_DONE_PROPERTY_, done.join(',')); }
}

function healMailboxAddressFromToLine_() {
  var props = PropertiesService.getScriptProperties();
  if (!featureOn_('gmail') || props.getProperty('MAILBOX_ADDRESS') || mailboxAddress_()) return;
  var senders = uniqueSenders_();
  for (var i = 0; i < senders.length; i++) {
    var msgs = gmailSearchMessages_('from:' + senders[i] + ' newer_than:180d', { max: 3 });
    for (var j = 0; j < msgs.length; j++) {
      var address = firstAddressIn_(msgs[j].getTo());
      if (address) { props.setProperty('MAILBOX_ADDRESS', address); return; }
    }
  }
}

/** Pure: the first e-mail address in a header such as 'Ana Lo <ana@example.com>, b@example.com' ('' when none). */
function firstAddressIn_(header) {
  var m = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/i.exec(String(header || ''));
  return m ? m[0].toLowerCase() : '';
}

function healSheetTimeZone_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (PropertiesService.getScriptProperties().getProperty(TZ_FROM_PHONE_PROPERTY_) === 'yes') return;   // the phone already set the person's own zone
  var want = Session.getScriptTimeZone();
  if (!want) return;
  if (ss.getSpreadsheetTimeZone() !== want) ss.setSpreadsheetTimeZone(want);
}

function runHealsOnce_() {
  var friend = isFriendCopy_();   // the owner's own copy is looked after by hand, except for a heal marked `owner: true`
  if (!friend && !HEALS_.some(function (h) { return h.owner || h.ownerOnly; })) return;
  var props = PropertiesService.getScriptProperties();
  var done = String(props.getProperty(HEALS_DONE_PROPERTY_) || '').split(',').filter(function (id) { return id; });
  HEALS_.forEach(function (heal) {
    if (done.indexOf(heal.id) !== -1 || (!friend && !heal.owner && !heal.ownerOnly) || (friend && heal.ownerOnly)) return;
    try {
      if (heal.run() === false) return;   // a heal done in pieces that is not finished yet: the next open carries on
      done.push(heal.id);
      props.setProperty(HEALS_DONE_PROPERTY_, done.join(','));
    } catch (err) {
      console.error('heal ' + heal.id + ': ' + err);   // tried again at the next open
    }
  });
}
