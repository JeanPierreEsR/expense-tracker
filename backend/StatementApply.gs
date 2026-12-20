/**
 * Milestone 3 — applying a REVIEWED statement upload, and undoing it.
 *
 * The phone sends the statements' lines plus the owner's decisions; nothing
 * here trusts amounts, dates or accounts from the client — everything an
 * entry needs is recomputed from the lines. One upload = one batch:
 *   - new entries carry `import_batch_id = batch` (transfers/fees confirmed,
 *     purchases pending) and a stable external_id ('stmt-' + line key);
 *   - changes to EXISTING entries (assigning an account, completing a
 *     transfer, filling a merchant) are written to `Statement Changes`
 *     (old + new value) so they can be reversed;
 *   - every decided line is remembered in `Statement Lines` (by line key), so
 *     re-uploading an overlapping statement never lists it again;
 *   - each statement is recorded in `Statement Uploads` (drives the
 *     coverage list).
 * Dry-run by default (payload.dryRun !== false writes). Idempotent: an entry
 * whose external_id already exists is skipped.
 *
 * Actions (each references a line as { stmt: index, line: index }):
 *   record_transfer  { out, in }            new transfer entry (confirmed)
 *   record_fee       { stmt, line }         new expense, category Bank fees (confirmed)
 *   add_purchase     { stmt, line, category?, description? }   new expense (pending)
 *   cancel_charge    { stmt, line, entryId }   a reversal on a card: adds a pending NEGATIVE expense (same category) that cancels the charge
 *   add_income       { stmt, line, category?, description? }   new income (pending) — e.g. interest earned
 *   add_history_pending { stmt, line }     "Send to Needs review": a PENDING expense (money out) or income (money in), no category
 *   add_history_investment { stmt, line, platformId? }   money into an investment platform (positive) or out of one (a withdrawal:
 *                    NEGATIVE amount), confirmed, filed under "Investments"; the platform is optional
 *   record_transfer_leg { stmt, line }      ONE side of a transfer whose other end is not in the app: money out has From = this
 *                    account and To empty, money in the reverse; the other statement completes it later
 *   record_exchange  { out, in }            a currency exchange: the line that left and the line that arrived in ANOTHER currency
 *                    become two one-sided transfers (confirmed) — never spending or income
 *   record_move      { stmt, line, otherPmId }   an imported line that was money moving between the person's OWN accounts (savings, cash):
 *                    one confirmed transfer, this line's account on one side and the chosen account on the other (owner, 2026-11-20)
 *   record_loan_line { stmt, line, friendId, kind }   an imported line that was a loan ('loan') or a repayment ('repayment') with a
 *                    friend: saved through Loans (addLoan / recordRepayment) AFTER everything else; every loan, repayment and money entry
 *                    it makes is recorded so Undo removes them (owner, 2026-11-20)
 *   add_history_refund { stmt, line }     a refund that does NOT cancel a charge of its own month: confirmed income in "Refunds"
 *   add_history_expense / add_history_reversal / add_history_income   { stmt, line }   "Fill my history": a new expense
 *                    (a reversal is a NEGATIVE expense) or income, CONFIRMED, no category — the owner approved the whole
 *                    batch once and can undo it in one step (StatementHistory.gs builds these)
 *   match            { stmt, line, entryId, overwriteAccount? } line IS that entry
 *   complete_transfer{ stmt, line, entryId, side } fills the blank end of a transfer
 *   fill_charge      { stmt, line, entryId }  the line is what the card charged for a purchase left pending in what was paid
 *   use_bank_charge  { stmt, line, entryId, wrong? }  the card charged this purchase in another currency: it takes the charge, keeps what was paid
 *                    (wrong: recorded in the wrong currency, same digits: it keeps nothing as paid)
 *   use_bank_amount  { stmt, line, entryId }  the card charged LESS than this purchase (a discount): it takes the line's amount
 *                    (Charges.gs fillEntryCharge); Undo puts it back to pending
 *   fix_entry_type   { stmt, line, entryId }  the line is this entry saved the wrong way round: an expense becomes an income (or the
 *                    reverse, category guessed from the place, else none), a transfer swaps From and To (owner, 2026-11-26)
 *   remove_not_charged / move_not_charged { stmt, entryId, pmId? } / keep_not_charged { stmt, entryId }   an entry on this statement's
 *                    account that no line shows (StatementBalance.gs, stmtNotCharged_): removed (safety copy in Recently deleted, Undo restores),
 *                    moved to another account, or kept (remembered as 'kept' in Statement Lines, never asked again)
 *   assign_account   { stmt, line, entryId }  entry has no account yet
 *   link             { stmt, line, entryId }  remember a matched line (no change)
 *   ignore / wait    { stmt, line }
 *   set_balance      { stmt, currency }      the statement's closing balance becomes the
 *                                            account's registered balance — only when the
 *                                            statement is NEWER than the current one
 *                                            Optional { gap, app_balance }: the leftover difference the review screen
 *                                            showed ("unexplained"). Any non-zero gap is saved
 *                                            as a note in `Statement Gaps` — never an entry
 *                                            (see below).
 */

var STATEMENT_LINES_COLUMNS_ = ['id', 'line_key', 'account_key', 'period_end', 'date', 'description',
  'amount', 'currency', 'outcome', 'entry_id', 'batch_id', 'created_at'];
var STATEMENT_CHANGES_COLUMNS_ = ['id', 'batch_id', 'sheet', 'row_id', 'field', 'old_value', 'new_value', 'created_at'];
// Statement Gaps: when a balance is set from a statement, whatever difference the
// review could not explain would otherwise vanish into the reset. Each non-zero
// one is saved here as a NOTE (open until the owner marks it resolved). It is its
// own sheet on purpose — never an Entry — so it can't touch totals, budgets,
// balances or loans. Informational only: `gap` and `app_balance` are the figures
// the phone showed, stored as-is. Undo removes the notes its upload created.
var STATEMENT_GAPS_COLUMNS_ = ['id', 'payment_method_id', 'account_key', 'account_label', 'currency', 'period_end',
  'closing', 'app_balance', 'gap', 'status', 'note', 'batch_id', 'created_at', 'resolved_at', 'likely'];
function ensureStatementGapsSheet_() {
  ensureStatementSheet_('Statement Gaps', STATEMENT_GAPS_COLUMNS_, ['account_key', 'period_end', 'created_at', 'resolved_at']);
  ensureColumn_('Statement Gaps', 'likely');   // added 2026-11-11: what the balance check named as the likely cause (a sheet made earlier lacks it)
}

var STATEMENT_HANDLED_OUTCOMES_ = { matched: true, added: true, recorded: true, completed: true, ignored: true, reversed: true, charge_filled: true };
// The card charged less than recorded (a discount; owner, 2026-11-10): the purchase takes the bank's amount, within this share of it.
var STMT_DISCOUNT_APPLY_MAX_ = 0.30;   // a pre-filled pair is within 15%, a suggestion the person picked within 30% (StatementMatch.gs)
var STMT_HIGHER_APPLY_MAX_ = 0.10;     // a picked "charged more" suggestion: at most 10% above what was recorded

function ensureStatementSheet_(name, columns, textColumns) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName(name)) return;
  var sheet = ss.insertSheet(name);
  var headerRange = sheet.getRange(1, 1, 1, columns.length);
  headerRange.setValues([columns]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
  (textColumns || []).forEach(function (col) {
    sheet.getRange(1, columns.indexOf(col) + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
}
function ensureStatementLinesSheet_() {
  ensureStatementSheet_('Statement Lines', STATEMENT_LINES_COLUMNS_, ['line_key', 'period_end', 'date', 'created_at']);
}
function ensureStatementChangesSheet_() {
  ensureStatementSheet_('Statement Changes', STATEMENT_CHANGES_COLUMNS_, ['old_value', 'new_value', 'created_at']);
}

function stmtHex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b < 0 ? b + 256 : b).toString(16)).slice(-2); }).join('');
}

/**
 * A stable identity per statement line: account + date + amount + currency +
 * text + which repeat it is (two identical lines on one day are two lines).
 */
function stmtLineKeys_(accountKey, lines) {
  var seen = {};
  return (lines || []).map(function (l) {
    var base = [covKey_(accountKey), l.date, Number(l.amount).toFixed(2), l.currency,
      String(l.description || '').replace(/\s+/g, ' ').trim().toUpperCase()].join('|');
    seen[base] = (seen[base] || 0) + 1;
    return stmtHex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, base + '|' + seen[base])).substring(0, 20);
  });
}

// A spreadsheet statement (CSV/Excel) names its account directly: the key is the account's last four digits when it has them,
// otherwise ACCT-<payment method id> (docs/statement-table.js, statements.js). Same key everywhere a statement is looked up.
var STMT_ACCT_KEY_PREFIX_ = 'ACCT-';

// An import (another app's export) can be saved with NO account: the person has none set up yet, or did not want to pick one. Its
// statement carries this key; every entry it makes has an empty payment_method_id (like the Spendee import's), and the account can be
// set later from the entry. Resolves to a stand-in whose id is '' so the entries come out account-less.
var STMT_NO_ACCOUNT_KEY_ = 'NOACCOUNT';

// src (a replaced card's old digits, AccountMove.gs): { bankName } of a statement being read — only that bank, only 6 months; a
// record already saved passes none and is found whatever its age.
function stmtPmForKey_(pms, key, src) {
  if (String(key) === STMT_NO_ACCOUNT_KEY_) return { id: '', nickname: tr_('stmt.noAccountName'), type: 'debit', last_4: '', noAccount: true };
  if (String(key).indexOf(STMT_ACCT_KEY_PREFIX_) === 0) {
    var id = String(key).substring(STMT_ACCT_KEY_PREFIX_.length);
    return pms.find(function (pm) { return String(pm.id) === id; }) || null;
  }
  if (String(key).indexOf('AHORRA-') === 0) return stmtAhorraAccount_(pms, key);   // by the statement's currency (AccountNumbers.gs)
  var k = covKey_(key);
  return pms.find(function (pm) { return k && pmHasLast4_(pm, k) && !isPracticeAccount_(pm); }) || pmOldKeyMap_(pms, src || { anyTime: true })[k] || null;
}

// Capital letter on each word. NOT `\b`: in JavaScript an accented letter is not a "word" letter, so `\b` found a word start inside "práctica" and made it
// "PrÁctica" ("Café" -> "CafÉ"). A word starts after anything that is not a letter (accents and ñ included).
function stmtTitleCase_(text) {
  return String(text || '').toLowerCase().replace(/(^|[^a-zñáéíóúü])([a-zñáéíóúü])/g, function (m, before, c) { return before + c.toUpperCase(); });
}

function stmtCleanDescription_(text) {
  var clean = String(text || '').replace(/\*/g, ' ').replace(/\s+(LIMA\s+)?PER$/i, '').replace(/\s+/g, ' ').trim();
  if (/[a-zñáéíóúü]/.test(clean) && /[A-ZÑÁÉÍÓÚÜ]/.test(clean)) return clean;   // written with care ("October pay"): only ALL CAPS or all-lowercase text is tidied
  return stmtTitleCase_(clean);
}

// A purchase line's shop as the entry's name: without the payment company that took the card ("IZI*LA BRASA NORTE", 2026-12-20).
function stmtShopDescription_(text) { return stmtCleanDescription_(tidyShopName_(String(text || ''))); }

function stmtFeeDescription_(text) {
  var d = String(text || '');
  if (/ITF/i.test(d)) return 'ITF (bank transaction tax)';
  if (/SEGURO/i.test(d)) return 'Seguro de desgravamen';
  if (/INTER[EÉ]S/i.test(d)) return 'Interés compensatorio';
  return stmtCleanDescription_(d);
}

// Appends many rows in one write (appendRow per row is far too slow for a
// whole statement).
function appendRowsBulk_(sheetName, objs) {
  if (!objs.length) return;
  if (sheetName === 'Statement Lines') STMT_COVERAGE_MEMO_ = null;
  var sheet = getSheet(sheetName);
  var headers = getHeaders(sheet);
  if (sheetName === 'Entries') objs.forEach(function (o) { companyDefaultForNewEntry_(o, headers); });   // CompanyCopy.gs
  objs.forEach(function (o) { pmForwardObject_(sheetName, o); });   // AccountMove.gs
  var rows = objs.map(function (o) { return headers.map(function (h) { return o[h] !== undefined ? (sheetName === 'Entries' ? sheetSafeText_(o[h]) : o[h]) : ''; }); });
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, headers.length).setValues(rows);
  objs.forEach(function (o) { changeNoteCreate_(sheetName, o); });   // the change log (ChangeLog.gs, company copies)
}

/**
 * Foreign-currency months among the entries a save creates that have no exchange rate of their own yet, so the phone can
 * say so. Totals still work (they use the closest earlier rate); `noRate` lists currencies with no rate at all, whose
 * entries cannot be converted until one is set under More → Exchange rates.
 */
function stmtRateNeeds_(creations) {
  var main = homeCurrency_(), seen = {}, months = [], noRate = {};
  creations.forEach(function (e) {
    var cur = String(e.currency || main).toUpperCase();
    if (cur === main) return;
    var month = String(e.date).substring(0, 7), k = cur + '|' + month;
    if (seen[k]) return;
    seen[k] = true;
    if (getExchangeRate(cur, month)) return;
    if (getLatestRateOnOrBefore_(cur, month) === null) noRate[cur] = true;
    months.push({ currency: cur, month: month });
  });
  months.sort(function (x, y) { return x.month < y.month ? -1 : (x.month > y.month ? 1 : (x.currency < y.currency ? -1 : 1)); });
  return { months: months, noRate: Object.keys(noRate).sort() };
}

/**
 * payload: { dryRun, filename, statements: [{ key, kind, period, file_name, verified, balances, lines }],
 *            actions: [...] }
 */
// Working out the save reads each sheet once (owner, 2026-12-15: a card statement's save took 51 s on Google, plus a 16 s check first).
// Everything up to the writes runs with the request's remembered rows (withRowsMemo_, Api.gs); the writes run without them, as before.
var STMT_APPLY_MEMO_OWNED_ = false;
function applyStatementDecisionsCore_(payload) {
  if (ROWS_MEMO_) return applyStatementDecisionsRun_(payload);
  ROWS_MEMO_ = {};
  STMT_APPLY_MEMO_OWNED_ = true;
  try { return applyStatementDecisionsRun_(payload); } finally { stmtApplyMemoEnd_(); }
}
function stmtApplyMemoEnd_() {
  if (!STMT_APPLY_MEMO_OWNED_) return;
  STMT_APPLY_MEMO_OWNED_ = false;
  ROWS_MEMO_ = null;
}

function applyStatementDecisionsRun_(payload) {
  var dryRun = !payload || payload.dryRun !== false;
  var stmts = payload.statements || [];
  var actions = payload.actions || [];
  var report = { dryRun: dryRun, batchId: null, created: { transfers: 0, fees: 0, purchases: 0, income: 0, reversals: 0 }, uncategorized: 0, changed: 0,
    linesRemembered: 0, statementsRecorded: 0, skippedExisting: 0, warnings: [] };

  var pms = getAllRows('Payment Methods');
  var pmsById = rowsById_(pms);
  // An account this save creates (a spreadsheet's new account name) can be where a "move" goes: in the plan and the dry run it is
  // its stand-in (the real save has swapped in the real account already, StatementAccounts.gs).
  (payload.statements || []).forEach(function (s) { if (stmtIsNewAccount_(s)) { var sb = stmtNewAccountStandIn_(s); pmsById[sb.id] = sb; } });
  var openingsByPm = buildOpeningsByPm_(pms);
  var balanceOps = [];
  var gapOps = [];
  var catByName = {};
  var cats = getAllRows('Categories');
  var catsById = rowsById_(cats);
  cats.forEach(function (c) { catByName[c.type + ':' + c.name] = c.id; });
  // A spreadsheet line may carry the category its source app gave it (Spendee's "Category name"). The person's mapping
  // (payload.categoryMap, key "type:normalized name" -> an existing category id, "create", or "" = leave it) decides what the line
  // becomes; a name with no mapping falls back to a category of the same name, else the entry stays uncategorized (it waits in
  // Tidy my history). New categories are only created in the write phase below, after everything has been validated, and each one
  // is recorded so Undo can remove it again (backend/StatementCategories.gs).
  var categoryMap = (payload && payload.categoryMap) || {};
  var categoryNames = (payload && payload.categoryNames) || {};   // key -> the name the person wants the category to have (a new one, or a rename)
  var renameCandidates = {};                                      // key -> id of an existing category the person mapped a name to
  var nameIndex = categoryNameIndex_(cats, false);
  var nameIndexAll = categoryNameIndex_(cats, true);
  var newCategories = {};   // placeholder id -> { name, type }
  var categoryMissedNames = {};
  function lineCategory(type, text) {
    var t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return { id: '', text: '' };
    var k = type + ':' + catNameNorm_(t);
    var choice = categoryMap[k];
    if (choice === '') return { id: '', text: t };                                   // the person chose to leave it
    if (choice && choice !== 'create' && catsById[choice] && catsById[choice].type === type) { renameCandidates[k] = choice; return { id: choice, text: t }; }
    if (nameIndex[k]) return { id: nameIndex[k], text: t };
    if (choice === undefined) return { id: '', text: t };                            // no mapping given: the old behaviour
    if (nameIndexAll[k]) return { id: nameIndexAll[k], text: t };                    // a hidden category of that name: use it, do not clash
    var ph = 'new-category:' + k;
    if (!newCategories[ph]) newCategories[ph] = { name: String(categoryNames[k] || t).replace(/\s+/g, ' ').trim().slice(0, 40) || t.slice(0, 40), type: type };   // the name the person chose, else the spelling of the first line that names it
    return { id: ph, text: t };
  }
  // A bank's line carries no category: take the one the person already chose for the same place, or for similar places
  // (CategoryFollow.gs). One read of the entries, made only when a line needs it, before this batch writes anything.
  var guessScan = null;
  function guessLineCategory(description) {
    if (!guessScan) guessScan = scanFollow_();
    var s = categorySuggestion_(guessScan, stmtMerchantKey_(description));
    return s ? s.categoryId : '';
  }
  // "These lines look like planned items", left ticked in the preview: the new entry is that Programmed item's payment (2026-11-17).
  var planLinks = {};
  ((payload && payload.planLinks) || []).forEach(function (p) {
    if (p && p.recurring_id && getAllRows('Recurring Expenses').some(function (r) { return r.id === p.recurring_id; })) planLinks[p.stmt + ':' + p.line] = { id: String(p.recurring_id), month: /^\d{4}-\d{2}$/.test(String(p.month || '')) ? String(p.month) : '' };
  });
  if (Object.keys(planLinks).length && !dryRun) { ensureEntriesRecurringLinkColumn_(); ensureEntriesRecurringMonthColumn_(); }
  function planLinkFor(a) { var l = planLinks[a.stmt + ':' + a.line]; return l ? l.id : ''; }
  // The month it pays when not its own (an early payment for next month's plan).
  function planMonthFor(a, date) { var l = planLinks[a.stmt + ':' + a.line]; return l && l.month && l.month !== String(date).substring(0, 7) ? l.month : ''; }
  function countLineCategory(lc) {
    if (!lc.text) return;
    if (lc.id) report.categoriesFiled = (report.categoriesFiled || 0) + 1;
    else { report.categoriesMissed = (report.categoriesMissed || 0) + 1; categoryMissedNames[lc.text] = true; }
  }

  // Lines, keys, accounts.
  var keys = [], accounts = [];
  stmts.forEach(function (s) {
    keys.push(stmtLineKeys_(s.key, s.lines));
    accounts.push(stmtIsNewAccount_(s) ? stmtNewAccountStandIn_(s) : stmtPmForKey_(pms, s.key, { bankName: s.bank || '' }));   // an account the save will create (StatementAccounts.gs)
  });
  var storedRows = null;
  function line(ref) {
    if (ref.stored) {
      // A line remembered from an earlier upload (left "waiting").
      if (!storedRows) { ensureStatementLinesSheet_(); storedRows = {}; getAllRows('Statement Lines').forEach(function (r) { storedRows[r.line_key] = r; }); }
      var row = storedRows[ref.stored];
      if (!row || row.outcome !== 'waiting') throw new Error(tr_('sa.laterNotWaiting'));
      return { s: { key: row.account_key, period: { end: row.period_end } },
        l: { date: row.date, description: row.description, amount: Number(row.amount), currency: row.currency },
        key: ref.stored, pm: stmtPmForKey_(pms, row.account_key), stmt: -1, idx: ref.stored };
    }
    var s = stmts[ref.stmt];
    if (!s || !s.lines[ref.line]) throw new Error(tr_('sa.unknownLine'));
    return { s: s, l: s.lines[ref.line], key: keys[ref.stmt][ref.line], pm: accounts[ref.stmt], stmt: ref.stmt, idx: ref.line };
  }

  // Entries, read once (values + row lookup) so changes are written column-wise.
  var sheet = getSheet('Entries');
  var headers = getHeaders(sheet);
  var lastRow = sheet.getLastRow();
  var values = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, headers.length).getValues() : [];
  var col = {};
  ['id', 'type', 'category_id', 'status', 'payment_method_id', 'to_payment_method_id', 'merchant', 'external_id', 'description', 'amount', 'currency', 'date', 'paid_by', 'purchase_id'].forEach(function (h) { col[h] = headers.indexOf(h); });
  var rowById = {};
  values.forEach(function (r, i) { rowById[String(r[col.id])] = i; });
  var existingExternal = {};
  values.forEach(function (r) { if (r[col.external_id]) existingExternal[String(r[col.external_id])] = true; });

  var batchId = Utilities.getUuid();
  var now = nowTimestamp_();
  var today = now.substring(0, 10);
  var creations = [], changes = [], outcomes = [], usedLines = {}, chargeFills = [], discountSplits = [], startOps = [], fixInbound = null;
  var loanOps = [];   // record_loan_line: written through Loans.gs after the other entries (see the write phase)
  // entry id -> { period end: true } for the entries this save's lines will cover (matched, discount taken, transfer completed). A
  // statement closing on a starting balance's own day moves the entries it covers inside that balance by itself (Balances.gs), so the
  // starting-balance correction must not count them a second time (owner, 2026-11-11).
  var coverBySave = {};
  // Purchases inside a starting balance that the accepted correction says were ALREADY charged at the bank's amount when it was typed
  // (start_not_yet's `bank_ids`, owner 2026-11-11): they take the bank's amount, but the starting number does not move for them.
  var keepStart = {};
  actions.forEach(function (a) { if (a.type === 'start_not_yet') (a.bank_ids || []).forEach(function (id) { keepStart[String(id)] = true; }); });
  actions.forEach(function (a) {
    if (!(a.type === 'match' || a.type === 'assign_account' || a.type === 'link' || a.type === 'use_bank_amount' || a.type === 'complete_transfer' || a.type === 'fix_entry_type') || !a.entryId || a.stored) return;
    var s = stmts[a.stmt];
    var end = s && s.period ? s.period.end : '';
    if (end) (coverBySave[String(a.entryId)] = coverBySave[String(a.entryId)] || {})[end] = true;
  });
  var colChanged = {};   // field -> true, so only touched columns are rewritten
  var flipsDone = {};    // entries fix_entry_type already turned around in this save
  var notChargedDone = {}, notChargedRemove = [];   // Part B's answers, one per entry; the entries to remove (after every column write)
  var flipGuardsMemo = null;
  // What a change of type must not break (the same reading as analyzeStatements'): loans' and repayments' money, shared entries.
  function flipGuards() {
    if (flipGuardsMemo) return flipGuardsMemo;
    var lt = {}, locked = {};
    ['Loans', 'Settlements'].forEach(function (t) { getAllRows(t).forEach(function (r) { if (r.transfer_entry_id) lt[r.transfer_entry_id] = true; }); });
    getAllRows('Entry Splits').forEach(function (r) { if (r.entry_id) locked[r.entry_id] = 'shared'; });
    getAllRows('Loans').forEach(function (r) { if (r.origin === 'entry' && r.entry_id) locked[r.entry_id] = 'shared'; });
    getAllRows('Settlements').forEach(function (r) { if (r.gap_entry_id) locked[r.gap_entry_id] = 'repayment'; });
    flipGuardsMemo = { loanTransfers: lt, locked: locked };
    return flipGuardsMemo;
  }

  function useLine(L) {
    var k = L.stmt + ':' + L.idx;
    if (usedLines[k]) throw new Error(tr_('sa.twoActions'));
    usedLines[k] = true;
  }
  function remember(L, outcome, entryId) {
    outcomes.push({ id: Utilities.getUuid(), line_key: L.key, account_key: covKey_(L.s.key), period_end: (L.s.period || {}).end || '',
      date: L.l.date, description: L.l.description, amount: Number(L.l.amount), currency: L.l.currency,
      outcome: outcome, entry_id: entryId || '', batch_id: batchId, created_at: now });
  }
  function setCell(entryId, field, newValue) {
    var i = rowById[String(entryId)];
    if (i === undefined) throw new Error(tr_('sa.entryNotFound', { id: entryId }));
    var old = values[i][col[field]];
    if (String(old) === String(newValue)) return;
    changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Entries', row_id: String(entryId), field: field,
      old_value: String(old === undefined || old === null ? '' : old), new_value: String(newValue), created_at: now });
    values[i][col[field]] = newValue;
    colChanged[field] = true;
    report.changed++;
  }
  function requirePm(L) { if (!L.pm) throw new Error(tr_('sa.noAccount', { key: L.s.key })); return L.pm; }
  var refundTargets = {};   // purchases refunds are linked to, with what is still refundable on them (Refunds.gs)
  var refundExpectedDone = [];   // purchases whose refund on its way arrived in this upload
  function newEntry(o) {
    if (existingExternal[o.external_id]) { report.skippedExisting++; return false; }
    existingExternal[o.external_id] = true;
    o.id = Utilities.getUuid();
    o.paid_by = o.type === 'income' ? '' : 'me'; // income's paid_by is a payor id — none here
    o.source = 'import'; o.import_batch_id = batchId; o.created_at = now;
    o.merchant = o.merchant || ''; o.to_payment_method_id = o.to_payment_method_id || '';
    creations.push(o);
    return true;
  }

  // The "is it tied to a loan, a repayment, a refund or an exchange?" check for every entry the person removes or moves as "not charged",
  // done for all of them at once with each list read ONCE (owner, 2026-12-14: removing two entries read the whole history 26 times and
  // the save took almost 4 minutes on Google). The check itself is the same one the loop below and deleteEntries use.
  var ncVerdicts = {};
  withRowsMemo_(function () {
    actions.forEach(function (a) {
      if ((a.type !== 'remove_not_charged' && a.type !== 'move_not_charged') || !a.entryId) return;
      var e = getEntryById_(String(a.entryId));
      if (e && !(e.id in ncVerdicts)) ncVerdicts[e.id] = entryBulkVerdict_(e);
    });
  });

  actions.forEach(function (a) {
    if (a.type === 'record_transfer') {
      var out = line(a.out), inn = line(a.in);
      useLine(out); useLine(inn);
      if (out.l.amount >= 0 || inn.l.amount <= 0 || out.l.currency !== inn.l.currency || Math.abs(Math.abs(out.l.amount) - inn.l.amount) >= 0.005) {
        throw new Error(tr_('sa.notSameTransfer'));
      }
      var from = requirePm(out), to = requirePm(inn);
      var catId = catByName['transfer:Between Accounts'];
      if (!catId) throw new Error(tr_('sa.catMissingBetween'));
      var made = newEntry({ type: 'transfer', date: out.l.date, amount: inn.l.amount, currency: out.l.currency, category_id: catId,
        description: tr_('desc.transfer', { from: from.nickname, to: to.nickname }), payment_method_id: from.id, to_payment_method_id: to.id,
        status: 'confirmed', external_id: 'stmt-' + out.key });
      if (made) report.created.transfers++;
      var eid = made ? creations[creations.length - 1].id : '';
      remember(out, 'recorded', eid); remember(inn, 'recorded', eid);
    } else if (a.type === 'record_exchange') {
      // A currency exchange: the money that left in one currency and the money that arrived in another are TWO one-sided
      // transfers (the way the Transfer tab records it by hand: the PEN with To empty, the USD with From "None"). Neither
      // is spending or income.
      var xo = line(a.out), xi = line(a.in);
      useLine(xo); useLine(xi);
      if (xo.l.amount >= 0 || xi.l.amount <= 0 || xo.l.currency === xi.l.currency) throw new Error(tr_('sa.notExchange'));
      var xCat = catByName['transfer:Between Accounts'];
      if (!xCat) throw new Error(tr_('sa.catMissingBetween'));
      var madeOut = newEntry({ type: 'transfer', date: xo.l.date, amount: Math.abs(xo.l.amount), currency: xo.l.currency, category_id: xCat,
        description: tr_('desc.exchangeOut', { cur: xo.l.currency }), payment_method_id: requirePm(xo).id, to_payment_method_id: '',
        status: 'confirmed', external_id: 'stmt-' + xo.key });
      var outId = madeOut ? creations[creations.length - 1].id : '';
      var madeIn = newEntry({ type: 'transfer', date: xi.l.date, amount: xi.l.amount, currency: xi.l.currency, category_id: xCat,
        description: tr_('desc.exchangeIn', { cur: xi.l.currency }), payment_method_id: '', to_payment_method_id: requirePm(xi).id,
        status: 'confirmed', external_id: 'stmt-' + xi.key });
      var inId = madeIn ? creations[creations.length - 1].id : '';
      // One link id on both sides, as the exchange form gives (owner, 2026-11-23): the two lines may be a day apart, and unlinked
      // they showed as two separate rows on Home (same-day pairing only).
      if (madeOut && madeIn) {
        var xPair = Utilities.getUuid();
        creations.forEach(function (e) { if (e.id === outId || e.id === inId) { e.exchange = '1'; e.exchange_pair = xPair; } });
      }
      report.created.exchanges = (report.created.exchanges || 0) + 1;
      if (madeOut) report.created.transfers++;
      if (madeIn) report.created.transfers++;
      remember(xo, 'recorded', outId); remember(xi, 'recorded', inId);
    } else if (a.type === 'record_transfer_leg') {
      // One side of a transfer whose other end is not in the app (yet). Money out: From = this account, To empty; money in:
      // From empty, To = this account — the shape the Transfer tab makes by hand. When the other account's statement is
      // uploaded later, its line COMPLETES this transfer (the matcher's open-transfer rule), so nothing is counted twice.
      var tl = line(a); useLine(tl);
      if (!(Math.abs(tl.l.amount) > 0)) throw new Error(tr_('sa.notTransferLeg'));
      var tCat = catByName['transfer:Between Accounts'];
      if (!tCat) throw new Error(tr_('sa.catMissingBetween'));
      var tOut = tl.l.amount < 0;
      var madeTL = newEntry({ type: 'transfer', date: tl.l.date, amount: Math.abs(tl.l.amount), currency: tl.l.currency, category_id: tCat,
        description: tr_('desc.transferLeg', { text: stmtCleanDescription_(tl.l.description) }),
        payment_method_id: tOut ? requirePm(tl).id : '', to_payment_method_id: tOut ? '' : requirePm(tl).id,
        status: 'pending', external_id: 'stmt-' + tl.key });   // pending: something is missing (the other end); confirmed when its statement completes it
      if (madeTL) report.created.transfers++;
      remember(tl, 'recorded', madeTL ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_history_pending') {
      // "Send to Needs review": a PENDING expense (money you paid out) or income (money that came in) with no category. In Needs review it
      // has Confirm / Discard and, for a payment with a person, Split, Mark as repayment and Convert to loan.
      var pd = line(a); useLine(pd);
      if (!(Math.abs(pd.l.amount) > 0)) throw new Error(tr_('sa.notPending'));
      var pdOut = pd.l.amount < 0;
      var madePd = newEntry({ type: pdOut ? 'expense' : 'income', date: pd.l.date, amount: Math.abs(pd.l.amount), currency: pd.l.currency, category_id: '',
        description: pdOut ? stmtShopDescription_(pd.l.description) : stmtCleanDescription_(pd.l.description), payment_method_id: requirePm(pd).id, status: 'pending', external_id: 'stmt-' + pd.key,
        merchant: pdOut ? stmtMerchantKey_(pd.l.description) : '' });
      if (madePd) report.created.pending = (report.created.pending || 0) + 1;
      remember(pd, 'added', madePd ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_history_investment') {
      // Money put into an investment platform (From = this account, amount positive) or taken out of one (a "withdrawal": the
      // same kind of entry with a NEGATIVE amount — see Investments.gs). Investments carry no category in the app; they are
      // quietly filed under "Investments". The platform is optional.
      var iv = line(a); useLine(iv);
      if (!(Math.abs(iv.l.amount) > 0)) throw new Error(tr_('sa.notInvestment'));
      var platformId = '';
      if (a.platformId) {
        var plat = pmsById[a.platformId];
        if (!plat || plat.type !== 'investment') throw new Error(tr_('sa.unknownPlatform'));
        platformId = plat.id;
      }
      var invCat = catByName['investment:Investments'] || 'investments-to-be-created';
      catByName['investment:Investments'] = invCat;
      var madeIv = newEntry({ type: 'investment', date: iv.l.date, amount: iv.l.amount < 0 ? Math.abs(iv.l.amount) : -iv.l.amount, currency: iv.l.currency,
        category_id: invCat, description: stmtCleanDescription_(iv.l.description), payment_method_id: requirePm(iv).id, to_payment_method_id: platformId,
        status: platformId ? 'confirmed' : 'pending', external_id: 'stmt-' + iv.key });   // no platform yet: pending, the review row asks for one
      if (madeIv) report.created.investments = (report.created.investments || 0) + 1;
      remember(iv, 'added', madeIv ? creations[creations.length - 1].id : '');
    } else if (a.type === 'record_move') {
      // Money moving between two of the person's own accounts (a file's "Savings" or "Cash" category): never spending or income.
      var mv = line(a); useLine(mv);
      if (!(Math.abs(mv.l.amount) > 0)) throw new Error(tr_('sa.notTransferLeg'));
      var other = pmsById[a.otherPmId];
      if (!other || other.type === 'investment') throw new Error(tr_('sa.moveNoAccount'));
      var here = requirePm(mv);
      // Lines saved with no account: the side the person named for them ("From" / "Into" on the Import screen), if any (2026-11-21).
      if (here.noAccount && a.herePmId && pmsById[a.herePmId] && pmsById[a.herePmId].type !== 'investment') here = pmsById[a.herePmId];
      if (here.id && here.id === other.id) throw new Error(tr_('sa.moveSameAccount', { name: other.nickname }));
      var mvCat = catByName['transfer:Between Accounts'];
      if (!mvCat) throw new Error(tr_('sa.catMissingBetween'));
      var mvOut = mv.l.amount < 0;
      var hereName = here.id ? here.nickname : stmtCleanDescription_(mv.l.description);
      var madeMv = newEntry({ type: 'transfer', date: mv.l.date, amount: Math.abs(mv.l.amount), currency: mv.l.currency, category_id: mvCat,
        description: mvOut ? tr_('desc.transfer', { from: hereName, to: other.nickname }) : tr_('desc.transfer', { from: other.nickname, to: hereName }),
        payment_method_id: mvOut ? here.id : other.id, to_payment_method_id: mvOut ? other.id : here.id,
        status: 'confirmed', external_id: 'stmt-' + mv.key });
      if (madeMv) report.created.transfers++;
      remember(mv, 'recorded', madeMv ? creations[creations.length - 1].id : '');
    } else if (a.type === 'record_loan_line') {
      // A loan or a repayment with a friend. Checked here (dry run too); written after the other entries, in date order, so a repayment
      // finds a loan the same file gives earlier. Money out: a loan the person GAVE or a debt they PAID back; money in: a loan they
      // RECEIVED or a friend paying them back.
      var ll = line(a); useLine(ll);
      if (!(Math.abs(ll.l.amount) > 0)) throw new Error(tr_('sa.notPending'));
      if (a.kind !== 'loan' && a.kind !== 'repayment') throw new Error(tr_('err.invalidDirection'));
      if (!getAllRows('Friends').some(function (f) { return f.id === a.friendId; })) throw new Error(tr_('err.friendNotFound'));
      checkMoneyFields_({ amount: Math.abs(ll.l.amount), date: ll.l.date, currency: ll.l.currency });
      var llOut = ll.l.amount < 0;
      var direction = a.kind === 'loan' ? (llOut ? 'they_owe_me' : 'i_owe_them') : (llOut ? 'i_owe_them' : 'they_owe_me');
      loanOps.push({ L: ll, kind: a.kind, friendId: a.friendId, direction: direction, pmId: requirePm(ll).id || '' });
      if (a.kind === 'loan') report.created.loans = (report.created.loans || 0) + 1;
      else report.created.repayments = (report.created.repayments || 0) + 1;
    } else if (a.type === 'record_fee') {
      var f = line(a); useLine(f);
      if (f.l.amount >= 0) throw new Error(tr_('sa.feeOut'));
      var feeCat = catByName['expense:Bank fees'];
      if (!feeCat) {
        // A new account has no "Bank fees" category (only the owner's copy got it, from a one-off migration): make it the first
        // time a fee needs it, like "Refunds". A dry run writes nothing, so it only borrows a placeholder id.
        feeCat = 'bank-fees-to-be-created';   // made in the write phase, once nothing can be refused
        catByName['expense:Bank fees'] = feeCat;
      }
      var madeFee = newEntry({ type: 'expense', date: f.l.date, amount: Math.abs(f.l.amount), currency: f.l.currency, category_id: feeCat,
        description: stmtFeeDescription_(f.l.description), payment_method_id: requirePm(f).id, status: 'confirmed', external_id: 'stmt-' + f.key });
      if (madeFee) report.created.fees++;
      remember(f, 'recorded', madeFee ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_purchase') {
      var p = line(a); useLine(p);
      if (p.l.amount >= 0) throw new Error(tr_('sa.purchaseOut'));
      var catP = '';
      if (a.category) {
        if (!catsById[a.category] || catsById[a.category].type !== 'expense') throw new Error(tr_('sa.unknownExpenseCat'));
        catP = a.category;
      }
      var madeP = newEntry({ type: 'expense', date: p.l.date, amount: Math.abs(p.l.amount), currency: p.l.currency, category_id: catP,
        description: a.description ? String(a.description) : stmtShopDescription_(p.l.description), payment_method_id: requirePm(p).id,
        status: 'pending', external_id: 'stmt-' + p.key, merchant: stmtMerchantKey_(p.l.description) });
      if (madeP) report.created.purchases++;
      remember(p, 'added', madeP ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_history_expense' || a.type === 'add_history_reversal') {
      // "Fill my history" (see StatementHistory.gs): confirmed at once, no category, the bank's own wording as the description.
      var hx = line(a); useLine(hx);
      var isRev = a.type === 'add_history_reversal';
      if (isRev ? hx.l.amount <= 0 : hx.l.amount >= 0) throw new Error(tr_(isRev ? 'sa.reversalIn' : 'sa.purchaseOut'));
      // A refund that cancels a charge already in the app takes that charge's category, so the month nets to zero in its category.
      var revFor = isRev && a.entryId ? values[rowById[String(a.entryId)]] : null;
      if (isRev && a.entryId && revFor === undefined) throw new Error(tr_('sa.chargeNotFound'));
      var hxCat = isRev ? { id: '', text: '' } : lineCategory('expense', hx.l.category);
      if (!isRev && !hxCat.text && !hxCat.id) {
        var guessed = guessLineCategory(hx.l.description);
        if (guessed) { hxCat = { id: guessed, text: '' }; report.categoriesGuessed = (report.categoriesGuessed || 0) + 1; }
      }
      var madeH = newEntry({ type: 'expense', date: hx.l.date, currency: hx.l.currency, category_id: revFor ? (revFor[col.category_id] || '') : hxCat.id, payment_method_id: requirePm(hx).id,
        recurring_expense_id: isRev ? '' : planLinkFor(a), recurring_month: isRev ? '' : planMonthFor(a, hx.l.date),
        amount: isRev ? -hx.l.amount : Math.abs(hx.l.amount),
        description: isRev ? tr_('desc.reversal', { text: stmtCleanDescription_(String(hx.l.description).replace(/^\s*REV\.?\s*/i, '')) }) : stmtShopDescription_(hx.l.description),
        status: 'confirmed', external_id: 'stmt-' + hx.key, merchant: stmtMerchantKey_(String(hx.l.description).replace(/^\s*REV\.?\s*/i, '')),
        refund_of: revFor && stmtRefundTarget_(a.entryId, hx.l, refundTargets) ? String(a.entryId) : '' });
      if (madeH && revFor) { var revT = stmtRefundTarget_(a.entryId, hx.l, refundTargets); if (revT) revT.left = Math.round((revT.left - hx.l.amount) * 100) / 100; }
      if (madeH) { if (isRev) report.created.reversals++; else { report.created.purchases++; countLineCategory(hxCat); } }
      if (madeH && !(revFor ? (revFor[col.category_id] || '') : hxCat.id)) report.uncategorized++;
      remember(hx, 'added', madeH ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_history_refund' && a.refundOf && stmtRefundTarget_(a.refundOf, line(a).l, refundTargets)) {
      // The refund of a purchase in the app (one on its way, or a charge from another month): linked to it, by the owner's month
      // rule (Refunds.gs): the purchase's own month = a minus expense in its category, later = Refunds income.
      var rfp = line(a); useLine(rfp);
      var target = stmtRefundTarget_(a.refundOf, rfp.l, refundTargets);
      var sameMonthRf = String(rfp.l.date).substring(0, 7) === String(target.date).substring(0, 7);
      var rfpCat = sameMonthRf ? (target.category_id || '') : (catByName['income:Refunds'] || 'refunds-to-be-created');
      if (!sameMonthRf) catByName['income:Refunds'] = rfpCat;
      var madeRp = newEntry({ type: sameMonthRf ? 'expense' : 'income', date: rfp.l.date, amount: sameMonthRf ? -rfp.l.amount : rfp.l.amount, currency: rfp.l.currency,
        category_id: rfpCat, description: tr_('refund.desc', { what: String(target.description || '') || stmtCleanDescription_(rfp.l.description) }),
        payment_method_id: requirePm(rfp).id, status: 'confirmed', external_id: 'stmt-' + rfp.key, refund_of: target.id,
        merchant: stmtMerchantKey_(String(rfp.l.description).replace(/^\s*REV\.?\s*/i, '')) });
      if (madeRp) {
        target.left = Math.round((target.left - rfp.l.amount) * 100) / 100;
        if (sameMonthRf) report.created.reversals++; else report.created.income++;
        if (Number(target.refund_expected) > 0) refundExpectedDone.push(target);
      }
      remember(rfp, 'added', madeRp ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_history_refund') {
      // A refund that does not cancel a charge of its own month: income in the category "Refunds" (the line-by-line comparison's rule).
      var rfd = line(a); useLine(rfd);
      if (rfd.l.amount <= 0) throw new Error(tr_('sa.reversalIn'));
      var rfCat = catByName['income:Refunds'] || 'refunds-to-be-created';
      catByName['income:Refunds'] = rfCat;
      var madeRf = newEntry({ type: 'income', date: rfd.l.date, amount: rfd.l.amount, currency: rfd.l.currency, category_id: rfCat,
        description: tr_('desc.reversal', { text: stmtCleanDescription_(String(rfd.l.description).replace(/^\s*REV\.?\s*/i, '')) }),
        payment_method_id: requirePm(rfd).id, status: 'confirmed', external_id: 'stmt-' + rfd.key,
        merchant: stmtMerchantKey_(String(rfd.l.description).replace(/^\s*REV\.?\s*/i, '')) });
      if (madeRf) report.created.income++;
      remember(rfd, 'added', madeRf ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_history_income') {
      var hi = line(a); useLine(hi);
      if (hi.l.amount <= 0) throw new Error(tr_('sa.incomeIn'));
      // Interest earned has a known home (the line-by-line comparison files it there too); every other income stays uncategorized.
      var interestCat = /INTER[EÉ]S/i.test(hi.l.description) ? (catByName['income:Savings return'] || '') : '';
      var hiCat = lineCategory('income', hi.l.category);
      // It may be an income the person was waiting for: then it goes to Needs review, which asks, instead of counting the same money twice.
      var hiWaits = !!waitingMatchFor_({ currency: hi.l.currency, amount: hi.l.amount }, listWaitingIncome_());
      var madeHI = newEntry({ type: 'income', date: hi.l.date, amount: hi.l.amount, currency: hi.l.currency, category_id: hiCat.id || interestCat, recurring_expense_id: planLinkFor(a), recurring_month: planMonthFor(a, hi.l.date),
        description: stmtCleanDescription_(hi.l.description), payment_method_id: requirePm(hi).id, status: hiWaits ? 'pending' : 'confirmed', external_id: 'stmt-' + hi.key });
      if (madeHI) { report.created.income++; countLineCategory(hiCat); }
      if (madeHI && !hiWaits && !(hiCat.id || interestCat)) report.uncategorized++;
      remember(hi, 'added', madeHI ? creations[creations.length - 1].id : '');
    } else if (a.type === 'add_income') {
      var inc = line(a); useLine(inc);
      if (inc.l.amount <= 0) throw new Error(tr_('sa.incomeIn'));
      var catI = '';
      if (a.category) {
        if (!catsById[a.category] || catsById[a.category].type !== 'income') throw new Error(tr_('sa.unknownIncomeCat'));
        catI = a.category;
      }
      var madeI = newEntry({ type: 'income', date: inc.l.date, amount: inc.l.amount, currency: inc.l.currency, category_id: catI,
        description: a.description ? String(a.description) : stmtCleanDescription_(inc.l.description), payment_method_id: requirePm(inc).id,
        status: 'pending', external_id: 'stmt-' + inc.key });
      if (madeI) report.created.income++;
      remember(inc, 'added', madeI ? creations[creations.length - 1].id : '');
    } else if (a.type === 'cancel_charge') {
      var rv = line(a); useLine(rv);
      if (rv.l.amount <= 0) throw new Error(tr_('sa.reversalIn'));
      var oi = rowById[String(a.entryId)];
      if (oi === undefined) throw new Error(tr_('sa.chargeNotFound'));
      if (values[oi][col.type] !== 'expense') throw new Error(tr_('sa.onlyExpenseCancel'));
      if (String(values[oi][col.currency] || homeCurrency_()) !== rv.l.currency || Math.abs(Number(values[oi][col.amount]) - rv.l.amount) >= 0.005) {
        throw new Error(tr_('sa.reversalMismatch'));
      }
      var madeRv = newEntry({ type: 'expense', date: rv.l.date, amount: -rv.l.amount, currency: rv.l.currency,
        category_id: values[oi][col.category_id] || '', description: tr_('desc.reversal', { text: values[oi][col.description] || '' }),
        payment_method_id: requirePm(rv).id, status: 'pending', external_id: 'stmt-' + rv.key });
      if (madeRv) report.created.reversals++;
      remember(rv, 'reversed', a.entryId);
    } else if (a.type === 'match' || a.type === 'assign_account' || a.type === 'link') {
      var m = line(a); useLine(m);
      var i = rowById[String(a.entryId)];
      if (i === undefined) throw new Error(tr_('sa.entryNotFound', { id: a.entryId }));
      if (a.type !== 'link') {
        var pm = requirePm(m);
        var curFrom = values[i][col.payment_method_id], curTo = values[i][col.to_payment_method_id];
        if (pm.noAccount) { /* an import with no account assigns nothing to an entry */ }
        else if (!curFrom && !curTo) setCell(a.entryId, 'payment_method_id', pm.id);
        else if (a.type === 'match' && a.overwriteAccount && !curTo && curFrom !== pm.id) setCell(a.entryId, 'payment_method_id', pm.id);
        if (a.type === 'match' && !values[i][col.merchant] && stmtMerchantKey_(m.l.description)) setCell(a.entryId, 'merchant', stmtMerchantKey_(m.l.description));
        if (a.type === 'match' && !values[i][col.external_id]) setCell(a.entryId, 'external_id', 'stmt-' + m.key);
      }
      remember(m, 'matched', a.entryId);
    } else if (a.type === 'fill_charge') {
      var fc = line(a); useLine(fc);
      if (!(fc.l.amount < 0)) throw new Error(tr_('sa.chargeOut'));
      var pendingE = getEntryById_(a.entryId);
      if (!pendingE) throw new Error(tr_('sa.entryNotFound', { id: a.entryId }));
      if (pendingE.type !== 'expense' || String(pendingE.charge_pending || '') !== '1' || pendingE.payment_method_id !== requirePm(fc).id) throw new Error(tr_('sa.notPendingCharge'));
      if (chargeFills.some(function (x) { return x.entryId === a.entryId; })) throw new Error(tr_('sa.chargeTwice'));
      chargeFills.push({ entryId: a.entryId, amount: Math.abs(fc.l.amount), currency: fc.l.currency });
      report.chargesFilled = (report.chargesFilled || 0) + 1;
      remember(fc, 'charge_filled', a.entryId);
    } else if (a.type === 'use_bank_charge') {
      var rc = line(a); useLine(rc);
      if (!(rc.l.amount < 0)) throw new Error(tr_('sa.chargeOut'));
      var re = getEntryById_(String(a.entryId));
      if (!re) throw new Error(tr_('sa.entryNotFound', { id: a.entryId }));
      var pmR = requirePm(rc);
      if (re.type !== 'expense' || !re.currency || re.currency === rc.l.currency || String(re.charge_pending || '') === '1' || re.paid_currency ||
          (re.payment_method_id && re.payment_method_id !== pmR.id) || repaymentOfEntry_(re.id)) throw new Error(tr_('sa.discountMismatch'));
      if (chargeFills.some(function (x) { return x.entryId === String(a.entryId); })) throw new Error(tr_('sa.chargeTwice'));
      // Recorded in the wrong currency (same digits): only when the digits really are the same; it keeps no "paid" amount.
      // A purchase split by category (PurchaseParts.gs) is ONE payment the card charged (owner, 2026-12-11: the first part took the whole
      // charge and the others were left with their soles read as dollars): each part takes its share of the charge, in proportion to
      // what it cost, the rounding cent on the first part; each keeps what it paid.
      var pidR = String(re.purchase_id || ''), partsR = [re];
      if (pidR) values.forEach(function (r) {
        if (String(r[col.purchase_id] || '') === pidR && String(r[col.id]) !== String(re.id)) partsR.push(getEntryById_(String(r[col.id])));
      });
      partsR.slice(1).forEach(function (x) {
        if (!x || x.type !== 'expense' || x.currency !== re.currency || String(x.charge_pending || '') === '1' || x.paid_currency || repaymentOfEntry_(x.id)) throw new Error(tr_('sa.discountMismatch'));
      });
      var wholeR = partsR.reduce(function (sum, x) { return sum + Number(x.amount); }, 0), chargeR = Math.abs(rc.l.amount);
      var wrongCur = !!a.wrong && Math.abs(chargeR - wholeR) < 0.005;
      if (!re.payment_method_id && !pmR.noAccount) setCell(a.entryId, 'payment_method_id', pmR.id);
      var sharesR = partsR.map(function (x) { return Math.round(chargeR * Number(x.amount) / wholeR * 100) / 100; });
      sharesR[0] = Math.round((chargeR - sharesR.slice(1).reduce(function (sum, v) { return sum + v; }, 0)) * 100) / 100;
      partsR.forEach(function (x, k) {
        chargeFills.push({ entryId: String(x.id), amount: sharesR[k], currency: rc.l.currency, force: true, wrong: wrongCur, part: k > 0 });
      });
      report.recharges = (report.recharges || 0) + 1;
      remember(rc, 'charge_filled', a.entryId);
    } else if (a.type === 'use_bank_amount') {
      var du = line(a); useLine(du);
      var di = rowById[String(a.entryId)];
      if (di === undefined) throw new Error(tr_('sa.entryNotFound', { id: a.entryId }));
      var pmD = requirePm(du), charged = Math.round(-Number(du.l.amount) * 100) / 100, recordedAmt = Number(values[di][col.amount]);
      var curFromD = values[di][col.payment_method_id];
      // A purchase split by category (PurchaseParts.gs) is ONE payment to the bank: the matcher pairs the line with the WHOLE purchase
      // (stmtCollapsePurchases_), so it is judged here on the whole too, and the difference comes off this first part (owner, 2026-12-11:
      // a split purchase charged 0.01 less was refused, and so was the whole save).
      var pidD = col.purchase_id >= 0 ? String(values[di][col.purchase_id] || '') : '';
      var otherParts = pidD ? values.reduce(function (sum, r, k) { return k !== di && String(r[col.purchase_id] || '') === pidD ? sum + Number(r[col.amount] || 0) : sum; }, 0) : 0;
      var wholeAmt = Math.round((recordedAmt + otherParts) * 100) / 100, newAmt = Math.round((charged - otherParts) * 100) / 100;
      if (values[di][col.type] !== 'expense' || String(values[di][col.currency] || homeCurrency_()) !== du.l.currency || !(charged > 0) || !(newAmt > 0) ||
          Math.abs(wholeAmt - charged) < 0.005 || charged < wholeAmt * (1 - STMT_DISCOUNT_APPLY_MAX_) - 0.004 ||
          charged > wholeAmt * (1 + STMT_HIGHER_APPLY_MAX_) + 0.004 || (curFromD && curFromD !== pmD.id)) {
        throw new Error(tr_('sa.discountMismatch'));
      }
      if (repaymentOfEntry_(String(a.entryId))) throw new Error(tr_('sa.discountMismatch'));
      if (discountSplits.some(function (x) { return x.entryId === String(a.entryId); })) throw new Error(tr_('sa.chargeTwice'));
      setCell(a.entryId, 'amount', newAmt);
      if (!curFromD && !pmD.noAccount) setCell(a.entryId, 'payment_method_id', pmD.id);
      if (!values[di][col.merchant] && stmtMerchantKey_(du.l.description)) setCell(a.entryId, 'merchant', stmtMerchantKey_(du.l.description));
      discountSplits.push({ entryId: String(a.entryId), from: recordedAmt, to: newAmt });
      // A purchase INSIDE the account's starting balance (owner, 2026-11-11): the balance was typed with the old amount in it, so it moves
      // by the same difference (else the app stays off by it, since that purchase is not counted again).
      var ownD = (openingsByPm[pmD.id] || []).find(function (o) { return o.currency === du.l.currency; });
      var entD = ownD ? getEntryById_(String(a.entryId)) : null;
      // …unless this statement closes after that balance and is the first to charge it: then it was never inside (statementChargedAfter_).
      if (entD && stmtInsideStart_(entD, ownD) && !statementChargedAfter_(String(a.entryId), ownD, (du.s.period || {}).end) && !keepStart[String(a.entryId)]) startOps.push({ pm: pmD, currency: du.l.currency, shift: Math.round((wholeAmt - charged) * 100) / 100, entryId: String(a.entryId) });
      report.discounts = (report.discounts || 0) + 1;
      remember(du, 'matched', a.entryId);
    } else if (a.type === 'fix_entry_type') {
      // Saved the wrong way round (owner, 2026-11-26): the line IS this entry, with the money going the other way. An expense becomes an
      // income (or the reverse), its category the one the person uses for that place, else none (it then waits in Tidy my history); a
      // transfer swaps From and To. Judged again here, as the matcher would: the phone's pairing is never trusted.
      var fx = line(a); useLine(fx);
      var fi = rowById[String(a.entryId)];
      if (fi === undefined) throw new Error(tr_('sa.entryNotFound', { id: a.entryId }));
      var fe = getEntryById_(String(a.entryId)), pmF = requirePm(fx);
      if (pmF.noAccount || !fe) throw new Error(tr_('sa.flipMismatch'));
      var fkind = stmtFlipKind_(fe, { pmId: pmF.id, card: pmF.type === 'credit' }, fx.l, flipGuards().loanTransfers);
      if (!fkind || stmtFlipLock_(fe, flipGuards().locked)) throw new Error(tr_('sa.flipMismatch'));
      if (!flipsDone[String(a.entryId)]) {   // a transfer's two statements in one save: turned around once
        flipsDone[String(a.entryId)] = true;
        if (fkind === 'swap') {
          var wasFrom = values[fi][col.payment_method_id], wasTo = values[fi][col.to_payment_method_id];
          setCell(a.entryId, 'payment_method_id', wasTo || '');
          setCell(a.entryId, 'to_payment_method_id', wasFrom || '');
        } else {
          var newType = fe.type === 'income' ? 'expense' : 'income';
          var gcat = guessLineCategory(fx.l.description);
          setCell(a.entryId, 'type', newType);
          setCell(a.entryId, 'category_id', gcat && catsById[gcat] && catsById[gcat].type === newType ? gcat : '');
          setCell(a.entryId, 'paid_by', newType === 'expense' ? 'me' : '');
          if (!values[fi][col.payment_method_id]) setCell(a.entryId, 'payment_method_id', pmF.id);
        }
        if (!values[fi][col.merchant] && stmtMerchantKey_(fx.l.description)) setCell(a.entryId, 'merchant', stmtMerchantKey_(fx.l.description));
        report.flips = (report.flips || 0) + 1;
      }
      remember(fx, 'matched', a.entryId);
    } else if (a.type === 'remove_not_charged' || a.type === 'move_not_charged' || a.type === 'keep_not_charged') {
      // An entry on this statement's account that no line shows (owner's plan, 2026-11-26, Part B): the person said the bank never charged
      // it (removed, with its safety copy in Recently deleted), that it was paid from another account (moved), or to keep it (remembered,
      // never asked again). Judged again here.
      var ns = stmts[a.stmt], npm = ns ? accounts[a.stmt] : null;
      var ne = getEntryById_(String(a.entryId || ''));
      if (!ns || !npm || npm.noAccount) throw new Error(tr_('sa.unknownLine'));
      if (!ne) throw new Error(tr_('sa.entryNotFound', { id: a.entryId }));
      if ((ne.type !== 'expense' && ne.type !== 'income') || ne.status !== 'confirmed' || ne.payment_method_id !== npm.id) throw new Error(tr_('sa.notChargedMismatch'));
      if (notChargedDone[ne.id]) throw new Error(tr_('sa.twoActions'));
      // What the preview showed (testers 2.75.0: an entry edited after reading was still removed): amount, date and description.
      if (a.seen && (Math.abs(Number(a.seen.amount) - Number(ne.amount)) > 0.004 || String(a.seen.date || '') !== String(ne.date || '').slice(0, 10) ||
          String(a.seen.description || '') !== String(ne.description || ''))) throw new Error(tr_('sa.notChargedChanged', { name: String(ne.description || '') }));
      notChargedDone[ne.id] = true;
      if (a.type === 'keep_not_charged') {
        outcomes.push({ id: Utilities.getUuid(), line_key: 'kept-' + ne.id, account_key: covKey_(ns.key), period_end: (ns.period || {}).end || '',
          date: String(ne.date || '').slice(0, 10), description: String(ne.description || ''), amount: Number(ne.amount), currency: ne.currency || homeCurrency_(),
          outcome: 'kept', entry_id: ne.id, batch_id: batchId, created_at: now });
        report.notChargedKept = (report.notChargedKept || 0) + 1;
      } else if (ne.id in ncVerdicts ? ncVerdicts[ne.id] : entryBulkVerdict_(ne)) {
        throw new Error(tr_('sa.notChargedLinked'));
      } else if (a.type === 'move_not_charged') {
        var to = pmsById[String(a.pmId || '')];
        if (!to || to.id === npm.id || to.type === 'investment' || isPracticeAccount_(to)) throw new Error(tr_('sa.notChargedMismatch'));
        setCell(ne.id, 'payment_method_id', to.id);
        report.notChargedMoved = (report.notChargedMoved || 0) + 1;
      } else {
        notChargedRemove.push(ne.id);
        report.notChargedRemoved = (report.notChargedRemoved || 0) + 1;
      }
    } else if (a.type === 'complete_transfer') {
      var c = line(a); useLine(c);
      var j = rowById[String(a.entryId)];
      if (j === undefined) throw new Error(tr_('sa.entryNotFound', { id: a.entryId }));
      if (values[j][col.type] !== 'transfer') throw new Error(tr_('sa.notTransfer'));
      var field = a.side === 'to' ? 'to_payment_method_id' : 'payment_method_id';
      if (values[j][col[field]]) throw new Error(tr_('sa.endFilled'));
      setCell(a.entryId, field, requirePm(c).id);
      // Both ends are known now, and the line is on the second statement: nothing is missing any more, so it is confirmed.
      if (String(values[j][col.status]) === 'pending') setCell(a.entryId, 'status', 'confirmed');
      remember(c, 'completed', a.entryId);
    } else if (a.type === 'start_not_yet') {
      // The person accepted the correction the balance check offered (StatementBalance.gs, startFix). Owner's choice (2026-11-11): the
      // starting NUMBER changes by these entries' effect (99.95 → 16.80 for a payment of 83.15 the bank had not posted yet); the entries
      // stay inside it. Written after the balances below, and skipped when this statement sets a newer balance for the same currency.
      var pmN = accounts[a.stmt];
      if (!pmN || !(openingsByPm[pmN.id] || []).some(function (o) { return o.currency === a.currency; })) throw new Error(tr_('sa.unknownBalance'));
      if (!fixInbound) fixInbound = buildInboundTransferIds_();
      var ownN = (openingsByPm[pmN.id] || []).find(function (o) { return o.currency === a.currency; });
      var fixShift = 0;
      (a.ids || []).forEach(function (id) {
        var fe = getEntryById_(String(id));   // as it is in the Sheet: an amount this save changes is not written yet
        if (!fe || fe.status !== 'confirmed' || (fe.currency || homeCurrency_()) !== a.currency) return;
        var eff = signedEffectOnPaymentMethod_(fe, pmN.id, fixInbound);
        var insideN = stmtInsideStart_(fe, ownN);
        // counted after, but a statement of this save closing on the balance's own day covers it: the save moves it inside by itself
        if (!insideN && coverBySave[String(id)] && coverBySave[String(id)][ownN.date]) return;
        // inside the balance but not posted yet: the number takes it; counted after but already posted: the number gives it back
        fixShift += insideN ? eff : -eff;
      });
      startOps.push({ pm: pmN, currency: a.currency, shift: Math.round(fixShift * 100) / 100 });
    } else if (a.type === 'set_balance') {
      var sb = stmts[a.stmt];
      var pmB = accounts[a.stmt];
      if (!sb || !pmB) throw new Error(tr_('sa.unknownBalance'));
      if (sb.verified === false) throw new Error(tr_('sa.unverifiedBalance'));
      var bal = (sb.balances || {})[a.currency];
      if (!bal || bal.closing === null || bal.closing === undefined) throw new Error(tr_('sa.noClosing', { cur: a.currency }));
      if (!sb.period || !sb.period.end) throw new Error(tr_('sa.noEnd'));
      var ownRow = (openingsByPm[pmB.id] || []).find(function (o) { return o.currency === a.currency; });
      if (ownRow && sb.period.end < ownRow.date) throw new Error(tr_('sa.balanceNotOlder', { date: ownRow.date }));   // the same day may replace it (owner, 2026-11-11)
      balanceOps.push({ pm: pmB, currency: a.currency, amount: Math.round(Number(bal.closing) * 100) / 100, date: sb.period.end });
      var gapAmt = Math.round(Number(a.gap) * 100) / 100;
      if (a.gap !== undefined && a.gap !== null && a.gap !== '' && isFinite(gapAmt) && gapAmt !== 0) {
        var appBal = Number(a.app_balance);
        gapOps.push({ pm: pmB, accountKey: covKey_(sb.key), currency: a.currency, period_end: sb.period.end,
          closing: Math.round(Number(bal.closing) * 100) / 100, app_balance: isFinite(appBal) ? Math.round(appBal * 100) / 100 : '', gap: gapAmt,
          likely: String(a.likely || '').slice(0, 300) });
      }
    } else if (a.type === 'ignore' || a.type === 'wait') {
      var g = line(a); useLine(g);
      remember(g, a.type === 'ignore' ? 'ignored' : 'waiting', '');
    } else {
      throw new Error(tr_('sa.unknownAction', { type: a.type }));
    }
  });

  // Statement Uploads: one row per statement (upsert by account + period end).
  ensureStatementUploadsSheet_();
  var uploadOps = [];
  var uploadRows = getAllRows('Statement Uploads');
  stmts.forEach(function (s, si) {
    if (!s.period || !s.period.end) return;
    var acctKey = covKey_(s.key);
    // An app's export is recorded as an IMPORT (source 'import'), never as a bank statement: Statements' coverage, inbox and recent uploads
    // look only at 'upload' rows, Import data's own list only at 'import' rows; the same account and day in both never overwrite each other.
    var isImport = s.source === 'app';
    var existing = uploadRows.find(function (u) { return covKey_(u.account_key) === acctKey && String(u.period_end) === s.period.end && (u.source === 'import') === isImport && u.source !== 'seed'; });
    uploadOps.push({ s: s, si: si, existing: existing || null, acctKey: acctKey, isImport: isImport });
  });
  report.statementsRecorded = uploadOps.length;
  report.startFixes = startOps.filter(function (o) { return !balanceOps.some(function (b) { return b.pm.id === o.pm.id && b.currency === o.currency; }); }).length;
  report.balancesSet = balanceOps.map(function (b) { return { id: b.pm.id, account: b.pm.nickname, currency: b.currency, amount: b.amount, date: b.date }; });
  report.gapsRecorded = gapOps.map(function (g) { return { account: g.pm.nickname, currency: g.currency, gap: g.gap, date: g.period_end }; });
  report.linesRemembered = outcomes.length;
  report.batchEntries = creations.slice(0, 20).map(function (e) { return { type: e.type, date: e.date, amount: e.amount, currency: e.currency, description: e.description, status: e.status }; });
  report.batchEntriesTotal = creations.length;
  report.pendingCount = creations.filter(function (e) { return e.status === 'pending'; }).length;   // how many wait in Needs review
  report.rateNeeds = stmtRateNeeds_(creations);

  report.categoryMissedNames = Object.keys(categoryMissedNames).slice(0, 10);
  report.categoriesCreatedNames = Object.keys(newCategories).map(function (ph) { return newCategories[ph].name; });
  // Existing categories the person asked to rename to the file's (or their own) name. A category is renamed once per save, a protected
  // one never, and a name another category already has is skipped — see plannedCategoryRename_.
  var renames = [], renamedIds = {}, renamesSkipped = 0;
  Object.keys(renameCandidates).forEach(function (k) {
    if (!categoryNames[k]) return;
    var id = renameCandidates[k], cat = catsById[id];
    if (renamedIds[id]) { renamesSkipped++; return; }
    var plan = plannedCategoryRename_(cat, categoryNames[k], cats.map(function (o) { return renamedIds[o.id] ? Object.assign({}, o, { name: renamedIds[o.id] }) : o; }));
    if (!plan) { if (catNameNorm_(categoryNames[k]) && categoryAllNames_(cat).indexOf(catNameNorm_(categoryNames[k])) === -1) renamesSkipped++; return; }
    renamedIds[id] = plan.to;
    renames.push(plan);
  });
  report.categoriesRenamed = renames.map(function (r) { return { from: r.from, to: r.to }; });
  report.categoriesRenameSkipped = renamesSkipped;
  if (dryRun) return report;
  stmtApplyMemoEnd_();   // the writes below read what is really in the Sheet

  // ---- writes ----
  // All or nothing (owner, 2026-12-11: a save the phone saw fail had already removed entries). The batch is marked "writing" first
  // (StatementJournal.gs); the Undo record (Statement Changes) is written AS IT GOES, each change before it is made where Undo can
  // tell (it only puts back a cell that still holds what the save wrote), else right after; anything that fails undoes the whole
  // batch before the refusal is sent; a run Google stops halfway is undone the next time the app reaches the server.
  ensureStatementLinesSheet_();
  ensureStatementChangesSheet_();
  report.batchId = batchId;
  var flushed = 0;
  function flush() {
    if (changes.length > flushed) { var part = changes.slice(flushed); flushed = changes.length; appendRowsBulk_('Statement Changes', part); }
  }
  try {
    stmtJournalStart_(batchId, payload._requestId, payload.filename || 'Statement upload', creations.length);
    // The categories the person asked to create, now that nothing else can fail. Each is recorded for Undo.
    var createdCategoryIds = {};
    var placeholders = Object.keys(newCategories);
    createCategoriesBulk_(placeholders.map(function (ph) { return newCategories[ph]; })).forEach(function (made, i) {
      createdCategoryIds[placeholders[i]] = made.id;
      if (made.created) changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Categories', row_id: made.id, field: '__created__', old_value: '', new_value: '', created_at: now });
    });
    creations.forEach(function (e) { if (String(e.category_id).indexOf('new-category:') === 0) e.category_id = createdCategoryIds[e.category_id] || ''; });
    // The app's own categories a line needs (Bank fees, Refunds, Investments): made only now, so a refused save leaves no category
    // behind (owner, 2026-12-15: the separate check call that used to catch a refusal first is gone).
    var ownCats = { 'investments-to-be-created': defaultInvestmentCategoryId_, 'bank-fees-to-be-created': function () { return ensureBankFeesCategory_().id; },
      'refunds-to-be-created': function () { return refundsCategory_().id; } }, ownCatIds = {};
    creations.forEach(function (e) {
      var make = ownCats[e.category_id];
      if (make) e.category_id = ownCatIds[e.category_id] || (ownCatIds[e.category_id] = make());
    });
    renames.forEach(function (r) {
      var cur = catsById[r.id];
      try { saveCategory({ id: r.id, name: r.to, icon: cur.icon, color: cur.color }); } catch (err) { report.categoriesRenameSkipped++; return; }   // keep icon and colour: saveCategory resets what it is not given
      changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Categories', row_id: r.id, field: 'name', old_value: r.storedFrom, new_value: r.to, created_at: now });
    });
    flush();
    report.categoriesRenamed = report.categoriesRenamed.filter(function (r) { return changes.some(function (c) { return c.sheet === 'Categories' && c.field === 'name' && c.new_value === r.to; }); });
    report.categoriesCreatedNames = Object.keys(createdCategoryIds).filter(function (ph) { return changes.some(function (c) { return c.sheet === 'Categories' && c.row_id === createdCategoryIds[ph]; }); }).map(function (ph) { return newCategories[ph].name; });
    if (creations.some(function (e) { return e.exchange_pair; })) { ensureEntriesToPaymentMethodColumn_(); ensureEntriesExchangeColumn_(); ensureColumn_('Entries', 'exchange_pair'); }
    if (creations.some(function (e) { return e.refund_of; })) ensureRefundColumns_();
    appendRowsBulk_('Entries', creations);
    // A refund on its way that arrived: its note goes (Undo puts it back).
    refundExpectedDone.forEach(function (t) {
      if (dryRun) return;
      changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Entries', row_id: t.id, field: 'refund_expected', old_value: String(t.refund_expected), new_value: '', created_at: now });
      if (t.refund_expected_by) changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Entries', row_id: t.id, field: 'refund_expected_by', old_value: String(t.refund_expected_by), new_value: '', created_at: now });
      flush();   // recorded BEFORE the write: Undo only puts back a cell that still holds what the save wrote
      updateRowFields_('Entries', t.id, { refund_expected: '', refund_expected_by: '' });
    });
    if (loanOps.length) { stmtWriteLoanOps_(loanOps, batchId, now, changes, remember, report); flush(); }
    if (payload.inboxIds && payload.inboxIds.length) {
      // Read = saved (owner, 2026-11-11). Each one is recorded so Undo puts it back as waiting in the Inbox.
      markStatementInboxProcessed_(payload.inboxIds, payload.inboxKeys).forEach(function (m) {
        changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Statement Inbox', row_id: m.id, field: 'status',
          old_value: m.from, new_value: 'processed', created_at: now });
      });
      flush();
    }
    flush();   // every cell the column writes below change (setCell) is recorded before they are written
    Object.keys(colChanged).forEach(function (f) {
      var colValues = values.map(function (r) { return [r[col[f]]]; });
      if (values.length) sheet.getRange(2, col[f] + 1, values.length, 1).setValues(colValues);
    });

    // Purchases that took the bank's lower amount: a shared one's split shrinks in the same proportion (its debts follow), and a marker
    // lets Undo put the split back too.
    if (discountSplits.length) {
      if (ROWS_MEMO_) { delete ROWS_MEMO_['Entries']; delete ROWS_MEMO_['Entry Splits']; }
      var splitsOf = {};   // read once for all of them (each purchase is here once: sa.chargeTwice)
      getAllRows('Entry Splits').forEach(function (sp) { (splitsOf[sp.entry_id] = splitsOf[sp.entry_id] || []).push(sp); });
      withSaveMemo_(function () { discountSplits.forEach(function (d) {
        var factor = d.to / d.from;
        var splits = (splitsOf[d.entryId] || [])
          .map(function (sp) { return { friend_id: sp.friend_id, amount: Math.round(Number(sp.amount) * factor * 100) / 100 }; });
        if (splits.length) {
          saveEntrySplits(d.entryId, splits);
          changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Entries', row_id: d.entryId, field: '__discount__',
            old_value: String(d.from), new_value: String(d.to), created_at: now });
          flush();
        }
      }); });
    }

    // Charges filled in from the statement: after the column writes above, through the same code as Home's "Charges to fill in", each
    // changed cell recorded for Undo, plus a marker so Undo can also put a shared expense's split back in what was paid.
    if (chargeFills.length) {
      if (ROWS_MEMO_) delete ROWS_MEMO_['Entries'];
      var wasSyncing = purchaseSyncing_;
      purchaseSyncing_ = true;   // a split purchase's parts are each filled here: one part's new currency must not be copied onto the others
      // Where each purchase's row sits is read once for all of them, as in an ordinary save (withSaveMemo_, Api.gs): each fill used to look its
      // row up about ten times (owner, 2026-12-14: three purchases charged in dollars read the history's id column ~30 times).
      try { withSaveMemo_(function () { chargeFills.forEach(function (f) {
        var before = getEntryById_(f.entryId);
        // A purchase recorded in another currency with no pending marker (StatementMatch.gs, 'recharge'): marked for this one fill only,
        // so the same code fills it in; Undo then finds the cells as they were before (no marker), and '__recharge__' brings the split back.
        if (f.force) { ensureEntriesChargeColumns_(); updateEntryFields(f.entryId, { charge_pending: '1' }); }
        fillEntryCharge({ id: f.entryId, amount: f.amount, currency: f.currency });
        if (f.wrong) updateEntryFields(f.entryId, { paid_amount: '', paid_currency: '' });
        var after = getEntryById_(f.entryId);
        ['amount', 'currency', 'paid_amount', 'paid_currency', 'charge_pending', 'charge_told'].forEach(function (field) {
          var o = before[field], n = after[field];
          if (String(o === undefined || o === null ? '' : o) === String(n === undefined || n === null ? '' : n)) return;
          changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Entries', row_id: String(f.entryId), field: field,
            old_value: String(o === undefined || o === null ? '' : o), new_value: String(n === undefined || n === null ? '' : n), created_at: now });
        });
        changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Entries', row_id: String(f.entryId), field: f.force ? '__recharge__' : '__charge_fill__',
          old_value: String(before.amount), new_value: String(f.amount), created_at: now });
        flush();
      }); }); } finally { purchaseSyncing_ = wasSyncing; }
    }

    var usheet = getSheet('Statement Uploads');
    var uheaders = getHeaders(usheet);
    var newUploadRows = [];   // written in ONE call after the loop: a year of statements is dozens of rows
    uploadOps.forEach(function (op) {
      // A card's pay-by date travels with its closing balance (`_due`; only the card's own screens read it, Balances.gs).
      var closing = JSON.stringify(Object.assign({}, op.s.balances || {}, /^\d{4}-\d{2}-\d{2}$/.test(String(op.s.due || '')) ? { _due: String(op.s.due) } : {}));
      var fields = { closing_json: closing, file_name: op.s.file_name || '', processed_at: today, batch_id: batchId,
        lines_total: (op.s.lines || []).length, verified: op.s.verified === false ? 'false' : 'true', source: op.isImport ? 'import' : 'upload' };
      if (op.existing) {
        var ri = findRowIndexById(usheet, uheaders, op.existing.id);
        Object.keys(fields).forEach(function (f) {
          var old = op.existing[f];
          changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Statement Uploads', row_id: op.existing.id, field: f,
            old_value: String(old === undefined || old === null ? '' : old), new_value: String(fields[f]), created_at: now });
          setCellByRow_(usheet, uheaders, ri, f, fields[f]);
        });
      } else {
        var newId = Utilities.getUuid();
        newUploadRows.push(Object.assign({ id: newId, account_key: op.acctKey,
          account_label: (accounts[op.si] ? accounts[op.si].nickname + (accounts[op.si].noAccount || String(op.acctKey).indexOf(STMT_ACCT_KEY_PREFIX_) === 0 ? '' : ' …' + op.acctKey) : op.acctKey),
          payment_method_id: accounts[op.si] ? accounts[op.si].id : '', kind: op.s.kind,
          period_start: (op.s.period || {}).start || '', period_end: op.s.period.end }, fields));
        changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Statement Uploads', row_id: newId, field: '__created__',
          old_value: '', new_value: '', created_at: now });
      }
    });
    flush();
    appendRowsBulk_('Statement Uploads', newUploadRows);

    // Balances: the newest balance prevails, so a statement only ever replaces an OLDER
    // snapshot (checked above). The replaced row is logged so undo can bring it back.
    balanceOps.forEach(function (b) {
      var oldRows = getAllRows('Account Opening Balances').filter(function (r) {
        return r.payment_method_id === b.pm.id && String(r.currency).toUpperCase() === b.currency;
      });
      oldRows.forEach(function (r) {
        changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Account Opening Balances', row_id: r.id, field: '__deleted__',
          old_value: JSON.stringify(r), new_value: '', created_at: now });
      });
      flush();
      if (oldRows.length) deleteRowsWhere_('Account Opening Balances', function (row) {
        return row.payment_method_id === b.pm.id && String(row.currency).toUpperCase() === b.currency;
      });
      var newRowId = addOpeningRow_(b.pm.id, b.currency, b.amount, b.date, b.date + 'T23:59:59');
      changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Account Opening Balances', row_id: newRowId, field: '__created__',
        old_value: '', new_value: '', created_at: now });
      flush();
    });

    // Starting-balance corrections (owner, 2026-11-11): "Not yet" marks and amount shifts, each cell recorded so Undo puts it back. A
    // currency whose balance this statement replaced is left alone (the newer balance prevails).
    var startByRow = {};
    startOps.forEach(function (o) {
      var k = o.pm.id + '|' + o.currency;
      var g = startByRow[k] || (startByRow[k] = { pm: o.pm, currency: o.currency, ids: [], shift: 0 });
      (o.ids || []).forEach(function (id) { if (g.ids.indexOf(id) === -1) g.ids.push(id); });
    });
    // Every shift adds up: a correction moves the number by the entries' recorded effect, a bank amount by its difference (Elena's case,
    // 2026-11-11: −100 − 50 + 5 = −145, the statement's figure).
    startOps.forEach(function (o) { if (o.shift) startByRow[o.pm.id + '|' + o.currency].shift += o.shift; });
    Object.keys(startByRow).forEach(function (k) {
      var o = startByRow[k];
      if (balanceOps.some(function (b) { return b.pm.id === o.pm.id && b.currency === o.currency; })) return;
      var row = getAllRows('Account Opening Balances').find(function (r) { return r.payment_method_id === o.pm.id && String(r.currency).toUpperCase() === o.currency; });
      if (!row) return;
      var fields = {};
      if (o.ids.length) {
        var list = notYetList_(row.not_yet);
        o.ids.forEach(function (id) { if (list.indexOf(id) === -1) list.push(id); });
        fields.not_yet = list.join(',');
      }
      if (Math.abs(o.shift) > 0.004) fields.amount = Math.round((Number(row.amount) + o.shift) * 100) / 100;
      Object.keys(fields).forEach(function (f) {
        if (String(row[f] === undefined ? '' : row[f]) === String(fields[f])) return;
        changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Account Opening Balances', row_id: row.id, field: f,
          old_value: String(row[f] === undefined ? '' : row[f]), new_value: String(fields[f]), created_at: now });
        flush();
        updateRowFields_('Account Opening Balances', row.id, (function () { var x = {}; x[f] = fields[f]; return x; })());
      });
    });

    // Gap notes (see Statement Gaps, above).
    if (gapOps.length) {
      ensureStatementGapsSheet_();
      gapOps.forEach(function (g) {
        var gid = Utilities.getUuid();
        appendRowObject('Statement Gaps', { id: gid, payment_method_id: g.pm.id, account_key: g.accountKey, account_label: g.pm.nickname,
          currency: g.currency, period_end: g.period_end, closing: g.closing, app_balance: g.app_balance, gap: g.gap,
          status: 'open', note: '', batch_id: batchId, created_at: now, resolved_at: '', likely: g.likely || '' });
        changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Statement Gaps', row_id: gid, field: '__created__',
          old_value: '', new_value: '', created_at: now });
        flush();
      });
    }

    // Entries the bank never charged (Part B): removed LAST of the entry writes (a deleted row would shift the column writes above), through
    // Home's bulk delete, so each has its safety copy in Recently deleted; Undo restores it from there.
    if (notChargedRemove.length) {
      if (ROWS_MEMO_) { delete ROWS_MEMO_['Entries']; delete ROWS_MEMO_['Entry Splits']; delete ROWS_MEMO_['Loans']; }
      // Recorded BEFORE they go, under the safety copy's id chosen here: a save stopped right after the delete is still undone in full.
      var removeIds = expandPurchaseIds_(notChargedRemove), copyId = Utilities.getUuid();
      removeIds.forEach(function (id) {
        var r = getEntryById_(id);
        var what = r ? JSON.stringify({ description: String(r.description || ''), amount: Number(r.amount), currency: r.currency || homeCurrency_(), date: String(r.date || '').slice(0, 10) }) : '';
        changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Entries', row_id: String(id), field: '__removed__', old_value: what, new_value: copyId, created_at: now });
      });
      flush();
      var gone = withSaveMemo_(function () { return deleteEntries({ ids: notChargedRemove, snapshotBatchId: copyId }); });   // row positions read once
      report.notChargedRemoved = (gone.deleted || []).length;
      if ((gone.kept || []).length) report.warnings.push(tr_('sa.notChargedLinked'));
    }

    // Remember the lines. A line decided before is replaced, not duplicated.
    var newKeys = {};
    outcomes.forEach(function (o) { newKeys[o.line_key] = true; });
    var oldLines = getAllRows('Statement Lines').filter(function (r) { return newKeys[r.line_key]; });
    oldLines.forEach(function (r) {
      changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Statement Lines', row_id: r.id, field: '__deleted__',
        old_value: JSON.stringify(r), new_value: '', created_at: now });
    });
    flush();
    if (oldLines.length) deleteRowsWhere_('Statement Lines', function (row) { return newKeys[row.line_key]; });
    appendRowsBulk_('Statement Lines', outcomes);
    flush();
    if (!payload._journalOpen) stmtJournalDone_(batchId);   // a save that makes accounts first closes it itself (StatementAccounts.gs)
  } catch (err) {
    stmtJournalRollback_(batchId, function () { flush(); });
    throw err;
  }
  return report;
}

/**
 * The loans and repayments an import asked for (record_loan_line), through the same code as the Loans tab, oldest first (a loan before a
 * repayment of the same day). Whatever they write — loans, repayments (Settlements), the money entries behind them, an extra beyond what
 * was owed in Needs review — is found by comparing the tabs before and after and recorded for Undo: new entries take this batch's id,
 * new loans and settlements get a '__created__' row in Statement Changes. One that the Loans code refuses is reported, not fatal: what
 * was saved before it stays, and Undo still removes everything.
 */
function stmtWriteLoanOps_(loanOps, batchId, now, changes, remember, report) {
  ensureLoansTransferEntryColumn_();
  ensureSettlementsTransferEntryColumn_();
  if (ROWS_MEMO_) { delete ROWS_MEMO_['Entries']; delete ROWS_MEMO_['Loans']; delete ROWS_MEMO_['Settlements']; }
  var idsOf = function (sheet) { var o = {}; getAllRows(sheet).forEach(function (r) { o[r.id] = true; }); return o; };
  var loansBefore = idsOf('Loans'), settleBefore = idsOf('Settlements'), entriesBefore = idsOf('Entries');
  var friends = {};
  getAllRows('Friends').forEach(function (f) { friends[f.id] = f; });
  loanOps.sort(function (x, y) {
    if (x.L.l.date !== y.L.l.date) return x.L.l.date < y.L.l.date ? -1 : 1;
    return (x.kind === 'loan' ? 0 : 1) - (y.kind === 'loan' ? 0 : 1);
  });
  var failed = [];
  loanOps.forEach(function (op) {
    var fields = { friend_id: op.friendId, direction: op.direction, amount: Math.abs(op.L.l.amount), currency: op.L.l.currency, date: op.L.l.date,
      payment_method_id: op.pmId, description: stmtCleanDescription_(op.L.l.description) };
    try {
      if (op.kind === 'loan') addLoan(fields);
      else recordRepayment(fields);   // an extra beyond what was owed waits in Needs review (recordRepayment's own rule)
      remember(op.L, 'added', '');
    } catch (err) {
      failed.push({ date: op.L.l.date, description: op.L.l.description, amount: op.L.l.amount, currency: op.L.l.currency,
        friend: (friends[op.friendId] || {}).name || '', error: String(err && err.message || err) });
    }
  });
  if (ROWS_MEMO_) { delete ROWS_MEMO_['Entries']; delete ROWS_MEMO_['Loans']; delete ROWS_MEMO_['Settlements']; }
  getAllRows('Loans').forEach(function (l) {
    if (!loansBefore[l.id]) changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Loans', row_id: l.id, field: '__created__', old_value: '', new_value: l.friend_id, created_at: now });
  });
  getAllRows('Settlements').forEach(function (st) {
    if (!settleBefore[st.id]) changes.push({ id: Utilities.getUuid(), batch_id: batchId, sheet: 'Settlements', row_id: st.id, field: '__created__', old_value: '', new_value: st.loan_id + '|' + (st.offset_loan_id || ''), created_at: now });
  });
  // The new money entries take this batch's id (one write per column, not one per entry): Undo deletes them with the rest.
  var esh = getSheet('Entries'), eh = getHeaders(esh), elast = esh.getLastRow();
  var ci = eh.indexOf('id'), cb = eh.indexOf('import_batch_id'), cs = eh.indexOf('source');
  if (elast > 1 && ci >= 0 && cb >= 0) {
    var vals = esh.getRange(2, 1, elast - 1, eh.length).getValues(), hit = false;
    vals.forEach(function (r) { if (r[ci] && !entriesBefore[String(r[ci])]) { r[cb] = batchId; if (cs >= 0) r[cs] = 'import'; hit = true; } });
    if (hit) {
      esh.getRange(2, cb + 1, vals.length, 1).setValues(vals.map(function (r) { return [r[cb]]; }));
      if (cs >= 0) esh.getRange(2, cs + 1, vals.length, 1).setValues(vals.map(function (r) { return [r[cs]]; }));
      if (ROWS_MEMO_) delete ROWS_MEMO_['Entries'];
    }
  }
  report.loanFailures = failed;
}

/**
 * Undo one upload: reverts the changes it made to existing entries (only where
 * the cell still holds what the upload wrote), deletes the entries it created,
 * forgets its line outcomes (restoring any it replaced) and un-records its
 * statements.
 */
function undoStatementBatch(payload) {
  var batchId = payload.batchId;
  if (!batchId) throw new Error('batchId required');
  ensureStatementLinesSheet_();
  ensureStatementChangesSheet_();
  var res = { reverted: 0, skipped: 0, deletedEntries: 0, forgottenLines: 0, uploadsRestored: 0 };
  var changes = getAllRows('Statement Changes').filter(function (c) { return c.batch_id === batchId; });

  // Entries: revert changed cells.
  var esheet = getSheet('Entries');
  var eheaders = getHeaders(esheet);
  var elast = esheet.getLastRow();
  var evalues = elast > 1 ? esheet.getRange(2, 1, elast - 1, eheaders.length).getValues() : [];
  var eid = eheaders.indexOf('id');
  var rowById = {};
  evalues.forEach(function (r, i) { rowById[String(r[eid])] = i; });
  var touched = {}, backIds = {};   // backIds: the ENTRIES put back as they were (one per entry, however many cells; testers 2.75.0)
  changes.filter(function (c) { return c.sheet === 'Entries' && c.field.indexOf('__') !== 0; }).forEach(function (c) {
    var i = rowById[c.row_id], ci = eheaders.indexOf(c.field);
    if (i === undefined || ci === -1) { res.skipped++; return; }
    if (String(evalues[i][ci]) !== String(c.new_value)) { res.skipped++; return; } // changed since — leave it
    evalues[i][ci] = c.old_value;
    touched[c.field] = true;
    res.reverted++;
    backIds[c.row_id] = true;
  });
  res.entriesPutBack = Object.keys(backIds).length;
  Object.keys(touched).forEach(function (f) {
    var ci = eheaders.indexOf(f);
    esheet.getRange(2, ci + 1, evalues.length, 1).setValues(sheetSafeRows_(evalues.map(function (r) { return [r[ci]]; })));
  });
  if (Object.keys(touched).length) bumpStructureVersion_();   // bulk column write — phones reload fully
  // Entries this upload removed as never charged (Part B): back from their safety copy.
  // One deleted for good from Recently deleted meanwhile cannot come back: it is named (testers 2.75.0: Undo said nothing).
  var removedByBatch = {}, removedInfo = {};
  changes.filter(function (c) { return c.sheet === 'Entries' && c.field === '__removed__' && c.new_value; }).forEach(function (c) {
    (removedByBatch[c.new_value] = removedByBatch[c.new_value] || []).push(c.row_id);
    try { removedInfo[c.row_id] = JSON.parse(c.old_value || '{}'); } catch (e) { removedInfo[c.row_id] = {}; }
  });
  res.restoredEntries = 0;
  res.notRestored = [];
  // Recorded before the delete (StatementJournal.gs): one still in Entries was never removed (a save stopped first), nothing to bring back.
  var stillThere = {};
  if (Object.keys(removedByBatch).length) evalues.forEach(function (r) { stillThere[String(r[eid])] = true; });
  Object.keys(removedByBatch).forEach(function (b) { removedByBatch[b] = removedByBatch[b].filter(function (id) { return !stillThere[id]; }); if (!removedByBatch[b].length) delete removedByBatch[b]; });
  Object.keys(removedByBatch).forEach(function (b) {
    var back = restoreDeletedEntries({ batch_id: b, ids: removedByBatch[b] });
    var ok = {};
    (back.restored || []).concat((back.skipped || []).map(function (x) { return x.id; })).forEach(function (id) { ok[id] = true; });
    res.restoredEntries += (back.restored || []).length;
    removedByBatch[b].forEach(function (id) {
      if (ok[id]) return;
      var info = removedInfo[id] || {};
      res.notRestored.push({ description: String(info.description || ''), amount: info.amount, currency: String(info.currency || ''), date: String(info.date || '') });
    });
  });
  // A charge this upload filled in is pending again: a shared expense's split goes back to what was paid (its debts already are).
  var chargeMarks = changes.filter(function (c) { return c.sheet === 'Entries' && c.field === '__charge_fill__'; });
  if (chargeMarks.length) {
    if (ROWS_MEMO_) { delete ROWS_MEMO_['Entries']; delete ROWS_MEMO_['Entry Splits']; }
    chargeMarks.forEach(function (c) {
      var e = getEntryById_(c.row_id);
      if (!e || String(e.charge_pending || '') !== '1') return;
      var factor = Number(c.old_value) / Number(c.new_value);
      var splits = getAllRows('Entry Splits').filter(function (s) { return s.entry_id === e.id; })
        .map(function (s) { return { friend_id: s.friend_id, amount: Math.round(Number(s.amount) * factor * 100) / 100 }; });
      if (splits.length) saveEntrySplits(e.id, splits);
    });
  }

  // A shared purchase that took the bank's lower amount, or the charge in another currency: its split goes back in the same proportion.
  var discountMarks = changes.filter(function (c) { return c.sheet === 'Entries' && (c.field === '__discount__' || c.field === '__recharge__'); });
  if (discountMarks.length) {
    if (ROWS_MEMO_) { delete ROWS_MEMO_['Entries']; delete ROWS_MEMO_['Entry Splits']; }
    discountMarks.forEach(function (c) {
      var e = getEntryById_(c.row_id);
      if (!e || Math.abs(Number(e.amount) - Number(c.old_value)) > 0.004) return;   // the amount was not put back (changed since)
      var factor = Number(c.old_value) / Number(c.new_value);
      var splits = getAllRows('Entry Splits').filter(function (s) { return s.entry_id === e.id; })
        .map(function (s) { return { friend_id: s.friend_id, amount: Math.round(Number(s.amount) * factor * 100) / 100 }; });
      if (splits.length) saveEntrySplits(e.id, splits);
    });
  }

  // The entries this upload created go FIRST: it is the slow part, and the upload stays in "Recent uploads" (its Statement
  // Uploads row) until everything is done, so an Undo that is cut short can simply be tapped again. It used to remove the
  // bookkeeping first, and a cut-short Undo left the entries behind with no way back (found 2026-10-22).
  // Loans and repayments this upload recorded (record_loan_line): the repayments go first, then the loans; every other loan a repayment
  // paid down (or cancelled out) is worked out again from what is left. Their money entries carry the batch id and go with the rest.
  var madeSettle = {}, madeLoans = {}, touchedLoans = {};
  changes.forEach(function (c) {
    if (c.field !== '__created__') return;
    if (c.sheet === 'Settlements') { madeSettle[c.row_id] = true; String(c.new_value || '').split('|').forEach(function (id) { if (id) touchedLoans[id] = true; }); }
    if (c.sheet === 'Loans') madeLoans[c.row_id] = true;
  });
  if (Object.keys(madeSettle).length || Object.keys(madeLoans).length) {
    getAllRows('Settlements').forEach(function (st) { if (madeSettle[st.id]) { touchedLoans[st.loan_id] = true; if (st.offset_loan_id) touchedLoans[st.offset_loan_id] = true; } });
    if (Object.keys(madeSettle).length) deleteRowsWhere_('Settlements', function (r) { return madeSettle[r.id]; });
    if (Object.keys(madeLoans).length) deleteRowsWhere_('Loans', function (r) { return madeLoans[r.id]; });
    if (ROWS_MEMO_) { delete ROWS_MEMO_['Loans']; delete ROWS_MEMO_['Settlements']; }
    var leftLoans = {};
    getAllRows('Loans').forEach(function (l) { leftLoans[l.id] = true; });
    Object.keys(touchedLoans).forEach(function (id) { if (leftLoans[id] && !madeLoans[id]) updateLoanStatusFromSettlements_(id); });
    res.loansRemoved = Object.keys(madeLoans).length;
    res.repaymentsRemoved = Object.keys(madeSettle).length;
  }
  res.deletedEntries = getAllRows('Entries').filter(function (e) { return e.import_batch_id === batchId; }).length;
  deleteRowsWhere_('Entries', function (row) { return row.import_batch_id === batchId; });

  // Categories this upload renamed: back to their old names, unless the person has changed them since.
  var csheet = getSheet('Categories'), cheaders = getHeaders(csheet), restored = 0;
  changes.filter(function (c) { return c.sheet === 'Categories' && c.field === 'name'; }).forEach(function (c) {
    var ri = findRowIndexById(csheet, cheaders, c.row_id);
    if (ri === -1) return;
    var cur = csheet.getRange(ri, cheaders.indexOf('name') + 1).getValue();
    if (String(cur) !== String(c.new_value)) return;
    setCellByRow_(csheet, cheaders, ri, 'name', c.old_value);
    restored++;
  });
  if (restored) { res.categoriesRenamedBack = restored; bumpStructureVersion_(); if (ROWS_MEMO_) delete ROWS_MEMO_['Categories']; }

  // Categories this upload created: removed again unless something else (an entry the person filed there since, a budget…) uses them.
  var createdCategoryIds = changes.filter(function (c) { return c.sheet === 'Categories' && c.field === '__created__'; }).map(function (c) { return c.row_id; });
  if (createdCategoryIds.length) {
    var usage = categoryUsageMany_(createdCategoryIds), unused = {};
    createdCategoryIds.forEach(function (id) {
      if (usage[String(id)] !== 0) res.categoriesKept = (res.categoriesKept || 0) + 1;
      else { unused[String(id)] = true; res.categoriesRemoved = (res.categoriesRemoved || 0) + 1; }
    });
    if (Object.keys(unused).length) deleteRowsWhere_('Categories', function (row) { return unused[String(row.id)]; });   // one call for all of them
    bumpStructureVersion_();
  }

  // Inbox statements this upload marked as read: waiting again (only if nothing else changed them since).
  changes.filter(function (c) { return c.sheet === 'Statement Inbox' && c.field === 'status'; }).forEach(function (c) {
    var row = getAllRows('Statement Inbox').find(function (r) { return r.id === c.row_id; });
    if (row && String(row.status) === String(c.new_value)) updateRowFields_('Statement Inbox', c.row_id, { status: c.old_value || 'new' });
  });

  // Starting-balance corrections: back to what they were, newest first (only where nothing changed them since).
  changes.filter(function (c) { return c.sheet === 'Account Opening Balances' && (c.field === 'amount' || c.field === 'not_yet'); }).reverse().forEach(function (c) {
    var row = getAllRows('Account Opening Balances').find(function (r) { return r.id === c.row_id; });
    if (!row || String(row[c.field] === undefined ? '' : row[c.field]) !== String(c.new_value)) return;
    var x = {}; x[c.field] = c.field === 'amount' ? Number(c.old_value) : c.old_value;
    updateRowFields_('Account Opening Balances', c.row_id, x);
    res.startFixesUndone = (res.startFixesUndone || 0) + 1;
  });

  // Account Opening Balances: remove the rows this batch created, bring back the ones it replaced.
  var createdBalanceIds = {};
  changes.filter(function (c) { return c.sheet === 'Account Opening Balances' && c.field === '__created__'; }).forEach(function (c) { createdBalanceIds[c.row_id] = true; });
  if (Object.keys(createdBalanceIds).length) deleteRowsWhere_('Account Opening Balances', function (row) { return createdBalanceIds[row.id]; });
  changes.filter(function (c) { return c.sheet === 'Account Opening Balances' && c.field === '__deleted__'; }).forEach(function (c) {
    try {
      var r = JSON.parse(c.old_value);
      // An Undo that is tapped again after being cut short must not bring the same balance back twice.
      var there = getAllRows('Account Opening Balances').some(function (o) {
        return o.payment_method_id === r.payment_method_id && String(o.currency).toUpperCase() === String(r.currency).toUpperCase() && String(o.date).substring(0, 10) === String(r.date).substring(0, 10);
      });
      if (there) return;
      addOpeningRow_(r.payment_method_id, String(r.currency).toUpperCase(), Number(r.amount), String(r.date), String(r.as_of || ''), String(r.not_yet || ''));
      res.balancesRestored = (res.balancesRestored || 0) + 1;
    } catch (e) { /* unreadable — leave */ }
  });

  // Statement Gaps: remove the notes this batch created.
  var createdGapIds = {};
  changes.filter(function (c) { return c.sheet === 'Statement Gaps' && c.field === '__created__'; }).forEach(function (c) { createdGapIds[c.row_id] = true; res.gapsRemoved = (res.gapsRemoved || 0) + 1; });
  if (Object.keys(createdGapIds).length) deleteRowsWhere_('Statement Gaps', function (row) { return createdGapIds[row.id]; });

  // Statement Lines: forget this batch's, restore what it replaced.
  var forgotten = getAllRows('Statement Lines').filter(function (r) { return r.batch_id === batchId; }).length;
  deleteRowsWhere_('Statement Lines', function (row) { return row.batch_id === batchId; });
  res.forgottenLines = forgotten;
  var restore = [];
  changes.filter(function (c) { return c.sheet === 'Statement Lines' && c.field === '__deleted__'; }).forEach(function (c) {
    try { restore.push(JSON.parse(c.old_value)); } catch (e) { /* skip unreadable */ }
  });
  // (a retried Undo must not bring the same remembered line back twice)
  var present = {};
  getAllRows('Statement Lines').forEach(function (r) { present[r.line_key] = true; });
  appendRowsBulk_('Statement Lines', restore.filter(function (r) { return !present[r.line_key]; }));

  // Statement Uploads LAST: while its row is there the upload is still listed in Recent uploads, so an Undo cut short
  // before this point can be tapped again. (Delete rows this batch created, restore rows it updated.)
  var usheet = getSheet('Statement Uploads');
  var uheaders = getHeaders(usheet);
  var createdUploadIds = {};
  changes.filter(function (c) { return c.sheet === 'Statement Uploads'; }).forEach(function (c) {
    if (c.field === '__created__') {
      createdUploadIds[c.row_id] = true;
      res.uploadsRestored++;
    } else {
      var ri = findRowIndexById(usheet, uheaders, c.row_id);
      if (ri !== -1) setCellByRow_(usheet, uheaders, ri, c.field, c.old_value);
    }
  });
  // One call for all of them (one per statement took ~1 s each on a real Sheet: 60 statements outlast the app's patience).
  if (Object.keys(createdUploadIds).length) deleteRowsWhere_('Statement Uploads', function (row) { return createdUploadIds[row.id]; });


  // Accounts this upload created (a spreadsheet's new account names): removed once nothing uses them (StatementAccounts.gs).
  stmtUndoFileAccounts_(changes, res);

  deleteRowsWhere_('Import Batches', function (row) { return row.id === batchId; });
  deleteRowsWhere_('Statement Changes', function (row) { return row.batch_id === batchId; });
  stmtJournalForget_(batchId);   // a batch undone while still listed as writing is no longer waiting to be undone
  return res;
}

/**
 * The gap notes, open ones first, then newest statement first. Amounts are numbers.
 * `gap` > 0: the statement shows MORE money than the app; < 0: LESS.
 */
function listStatementGaps() {
  ensureStatementGapsSheet_();
  var rows = getAllRows('Statement Gaps').map(function (r) {
    return { id: r.id, payment_method_id: r.payment_method_id, account_key: r.account_key, account_label: r.account_label,
      currency: r.currency, period_end: String(r.period_end), closing: Number(r.closing),
      app_balance: r.app_balance === '' ? null : Number(r.app_balance), gap: Number(r.gap),
      status: r.status === 'resolved' ? 'resolved' : 'open', note: String(r.note || ''), likely: String(r.likely || ''),
      created_at: String(r.created_at), resolved_at: String(r.resolved_at || '') };
  });
  rows.sort(function (x, y) {
    if (x.status !== y.status) return x.status === 'open' ? -1 : 1;
    return x.period_end < y.period_end ? 1 : (x.period_end > y.period_end ? -1 : 0);
  });
  return { gaps: rows, open: rows.filter(function (r) { return r.status === 'open'; }).length };
}

/** payload: { id, resolved (default true), note? } — marks a gap note resolved, or reopens it. */
function resolveStatementGap(payload) {
  ensureStatementGapsSheet_();
  var sheet = getSheet('Statement Gaps');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload.id);
  if (rowIndex === -1) throw new Error(tr_('err.gapNotFound'));
  var resolved = payload.resolved !== false;
  setCellByRow_(sheet, headers, rowIndex, 'status', resolved ? 'resolved' : 'open');
  setCellByRow_(sheet, headers, rowIndex, 'resolved_at', resolved ? nowTimestamp_().substring(0, 10) : '');
  if (payload.note !== undefined) setCellByRow_(sheet, headers, rowIndex, 'note', String(payload.note || '').trim().slice(0, 300));
  return { done: true };
}

/**
 * What one upload did besides the entries it created (those come from listEntries with `importBatchId`): the statements it read,
 * how its lines were decided, the lines it set aside and remembered (waiting for their other statement), and how many existing
 * entries it changed. Read-only. payload: { batchId }.
 */
function getStatementBatchDetails(payload) {
  var batchId = payload && payload.batchId;
  if (!batchId) throw new Error('batchId required');
  ensureStatementLinesSheet_();
  ensureStatementChangesSheet_();
  ensureStatementUploadsSheet_();
  var pms = getAllRows('Payment Methods');
  var statements = getAllRows('Statement Uploads').filter(function (u) { return u.batch_id === batchId; }).map(function (u) {
    return { label: u.account_label || u.account_key, period_start: String(u.period_start), period_end: String(u.period_end), file_name: u.file_name || '', lines_total: Number(u.lines_total) || 0, processed_at: String(u.processed_at) };
  });
  var outcomes = {}, waiting = [];
  getAllRows('Statement Lines').forEach(function (r) {
    if (r.batch_id !== batchId) return;
    outcomes[r.outcome] = (outcomes[r.outcome] || 0) + 1;
    if (r.outcome === 'waiting') {
      var pm = stmtPmForKey_(pms, r.account_key);
      waiting.push({ date: String(r.date), description: r.description, amount: Number(r.amount), currency: r.currency, account: pm ? pm.nickname : r.account_key });
    }
  });
  waiting.sort(function (x, y) { return x.date < y.date ? -1 : 1; });
  // The entries it changed, with what a person would notice (owner, 2026-12-15: "See what it added" should also show them). The
  // entries themselves come from listEntries ({ importBatchId, withChanged }); one it removed is described from its safety record.
  var cats = {}, accts = {};
  getAllRows('Categories').forEach(function (c) { cats[c.id] = categoryLabel_(c); });
  pms.forEach(function (pm) { accts[pm.id] = pm.nickname; });
  var label = function (field, v) {
    v = String(v || '');
    if (!v) return '';
    if (field === 'payment_method_id' || field === 'to_payment_method_id') return accts[v] || v;
    if (field === 'category_id') return cats[v] || '';
    return v;
  };
  var byEntry = {}, order = [];
  stmtVisibleChanges_(batchId).forEach(function (c) {
    if (!byEntry[c.row_id]) { byEntry[c.row_id] = { id: c.row_id, what: [] }; order.push(c.row_id); }
    var item = byEntry[c.row_id];
    if (c.field === '__removed__') {
      var was = {};
      try { was = JSON.parse(c.old_value || '{}'); } catch (e) { was = {}; }
      item.removed = { date: was.date || '', description: was.description || '', amount: Number(was.amount) || 0, currency: was.currency || '' };
      return;
    }
    item.what.push({ field: c.field, old: label(c.field, c.old_value), new: label(c.field, c.new_value) });
  });
  var changes = order.map(function (id) { return byEntry[id]; });
  return { statements: statements, outcomes: outcomes, waiting: waiting, changedEntries: changes.length, changes: changes };
}

// What an upload changed in entries that a person would notice: an amount, a currency, an account, a type, a category, an entry
// confirmed or removed, a friend's share scaled to the charge, a refund on its way that arrived. Bookkeeping it also writes on every
// matched entry (its shop key, the bank's reference, the "charged in another currency" markers) is not a change (owner, 2026-12-15).
var STMT_VISIBLE_CHANGE_FIELDS_ = { amount: true, currency: true, payment_method_id: true, to_payment_method_id: true, type: true,
  category_id: true, status: true, refund_expected: true, __removed__: true, __discount__: true };
function stmtVisibleChanges_(batchId) {
  return getAllRows('Statement Changes').filter(function (c) {
    return (!batchId || c.batch_id === batchId) && c.sheet === 'Entries' && STMT_VISIBLE_CHANGE_FIELDS_[c.field];
  });
}

/** The most recent uploads that can still be undone (5 by default; the screen asks for more with payload.limit). */
function listStatementBatches(payload) {
  var limit = Math.max(1, Math.min(200, Math.floor(Number((payload || {}).limit) || 5)));
  var wanted = (payload || {}).kind === 'import' ? 'import' : 'upload';   // Statements lists bank statements, Import data lists imports
  ensureStatementChangesSheet_();
  ensureStatementUploadsSheet_();
  var byBatch = {};
  getAllRows('Statement Uploads').forEach(function (u) {
    if (u.source !== wanted || !u.batch_id) return;
    var b = byBatch[u.batch_id] || (byBatch[u.batch_id] = { batchId: u.batch_id, processed_at: String(u.processed_at), statements: [], spreadsheet: true });
    b.statements.push(u.account_label || u.account_key);
    if (u.kind !== 'csv') b.spreadsheet = false;   // only a spreadsheet can be moved to the other list (setBatchOrigin)
  });
  var created = {};
  getAllRows('Entries').forEach(function (e) { if (byBatch[e.import_batch_id]) created[e.import_batch_id] = (created[e.import_batch_id] || 0) + 1; });
  var changed = {};   // batch -> { entry id: true }: entries changed (or removed), each counted once however many cells (testers 2.75.0)
  stmtVisibleChanges_('').forEach(function (c) { if (byBatch[c.batch_id]) (changed[c.batch_id] = changed[c.batch_id] || {})[c.row_id] = true; });
  return Object.keys(byBatch).map(function (k) {
    var b = byBatch[k]; b.entriesCreated = created[k] || 0; b.entriesChanged = Object.keys(changed[k] || {}).length; return b;
  }).sort(function (x, y) { return x.processed_at < y.processed_at ? 1 : -1; }).slice(0, limit);
}

/**
 * Moves a saved spreadsheet upload between Statements and Import data (for an upload saved before the two were kept apart, or one filed on
 * the wrong side). payload: { batchId, origin: 'import' | 'statement' }. Only spreadsheet uploads (kind csv) move; the entries it created are
 * not touched, and Undo works the same from either list.
 */
function setBatchOrigin(payload) {
  var batchId = String((payload || {}).batchId || '');
  var source = (payload || {}).origin === 'import' ? 'import' : 'upload';
  if (!batchId) throw new Error('batchId required');
  ensureStatementUploadsSheet_();
  var sheet = getSheet('Statement Uploads');
  var headers = getHeaders(sheet);
  var moved = 0;
  getAllRows('Statement Uploads').forEach(function (u) {
    if (u.batch_id !== batchId || (u.source !== 'upload' && u.source !== 'import')) return;
    if (u.kind !== 'csv') throw new Error(tr_('sa.onlySpreadsheetMoves'));
    if (u.source === source) return;
    var ri = findRowIndexById(sheet, headers, u.id);
    if (ri < 2) return;
    setCellByRow_(sheet, headers, ri, 'source', source);
    moved++;
  });
  if (ROWS_MEMO_) delete ROWS_MEMO_['Statement Uploads'];
  return { moved: moved };
}

/**
 * Existing entries for the "match this line to an entry" picker: the whole
 * calendar month of the line's date (plus the last two days of the previous
 * month when the line falls on the 1st/2nd), in ANY currency. The 10 most
 * similar come first (is_top), then everything else by date.
 * payload: { date, amount, currency, description, kind ('income' or other) }
 */
function getEntriesNear(payload) {
  var win = matchPickerWindow_(payload.date);
  var wantIncome = payload.kind === 'income';
  var catsById = rowsById_(getAllRows('Categories'));
  var pmsById = rowsById_(getAllRows('Payment Methods'));
  var candidates = getAllRows('Entries').filter(function (e) {
    return e.date >= win.lo && e.date <= win.hi && ((e.type === 'income') === wantIncome) && !isPracticeReview_(e);
  }).map(function (e) { return stmtEntrySummary_(e, catsById, pmsById); });
  return orderMatchCandidates_(candidates, {
    amount: payload.amount, currency: payload.currency, date: payload.date, description: payload.description
  });
}


/** The expense category "Bank fees" (ITF tax, card insurance…); created on first use when the account does not have it. */
function ensureBankFeesCategory_() {
  var found = getAllRows('Categories').filter(function (c) { return c.type === 'expense' && (c.name === 'Bank fees' || c.key === 'bank_fees'); })[0];
  if (found) return found;
  var row = { id: Utilities.getUuid(), name: 'Bank fees', type: 'expense', icon: '🧾',
    color: CATEGORY_COLOR_PALETTE[getAllRows('Categories').length % CATEGORY_COLOR_PALETTE.length], parent_id: '', key: 'bank_fees' };
  appendRowObject('Categories', row);
  return row;
}

// A purchase a statement's refund line can be linked to (Refunds.gs): a confirmed expense with at least this much still refundable.
function stmtRefundTarget_(id, l, targets) {
  if (!id) return null;
  if (targets[id] === undefined) {
    var p = getEntryById_(id);
    if (!p || p.type !== 'expense' || p.status !== 'confirmed' || String(p.refund_of || '')) { targets[id] = null; return null; }
    var parts = refundedParts_(p.id, getAllRows('Entries'), getAllRows('Loans'));
    p.left = Math.round((Number(p.amount) - sumParts_(parts)) * 100) / 100;
    targets[id] = p;
  }
  var t = targets[id];
  return t && Math.abs(l.amount) <= t.left + 0.004 && String(l.date) >= String(t.date).substring(0, 10) ? t : null;
}

/** The income category "Refunds" (money coming back for a purchase); created on first use. */
function ensureRefundsCategory_() {
  var found = getAllRows('Categories').filter(function (c) { return c.type === 'income' && c.name === 'Refunds'; })[0];
  if (found) return found;
  var row = { id: Utilities.getUuid(), name: 'Refunds', type: 'income', icon: '↩️',
    color: CATEGORY_COLOR_PALETTE[getAllRows('Categories').length % CATEGORY_COLOR_PALETTE.length], parent_id: '', key: 'refunds' };
  appendRowObject('Categories', row);
  return row;
}

/**
 * One-off: forget that some statement lines were "ignored" so the next Review
 * shows them again. payload: { contains (text in the line description), outcome
 * (default 'ignored'), dryRun (default true) }. Only touches the remembered
 * outcome, never an entry.
 */
function adminReopenStatementLines(payload) {
  var dryRun = !payload || payload.dryRun !== false;
  var needle = String((payload && payload.contains) || '').toLowerCase();
  var outcome = (payload && payload.outcome) || 'ignored';
  if (!needle) throw new Error('contains is required');
  ensureStatementLinesSheet_();
  var hits = getAllRows('Statement Lines').filter(function (r) {
    return r.outcome === outcome && String(r.description).toLowerCase().indexOf(needle) >= 0;
  });
  var report = { dryRun: dryRun, lines: hits.map(function (r) { return { date: r.date, description: r.description, amount: r.amount, currency: r.currency }; }) };
  if (!dryRun) {
    var ids = {};
    hits.forEach(function (r) { ids[r.id] = true; });
    deleteRowsWhere_('Statement Lines', function (r) { return ids[r.id]; });
  }
  return report;
}
