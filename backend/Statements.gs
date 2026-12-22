/**
 * Applying reviewed bank-statement results to the Sheet. The statement is
 * read and matched elsewhere (docs/statement-parsers.js, StatementMatch.gs);
 * this only writes what the owner has approved:
 *   - new entries (transfers between the owner's accounts, bank fees, …),
 *     created CONFIRMED with source 'import' — the owner approved each one
 *     in review — tied to one Import Batch so the whole run can be undone;
 *   - account assignments for existing entries that have none yet (the
 *     Spendee import left the payment method blank).
 * Idempotent: an entry whose external_id already exists is skipped, and an
 * assignment only fills a payment method that is still blank.
 *
 * payload: { dryRun (default TRUE), filename,
 *   entries: [{ type, date, amount, currency, category, description,
 *               from, to, external_id, status, merchant }],  // from/to = payment method nicknames;
 *                                               // status defaults to 'confirmed'; category may be '' (pending only)
 *   merchantUpdates: [{ entryId, merchant }],   // fills a blank `merchant` on an existing entry
 *   assignments: [{ entryId, account }] }      // account = payment method nickname
 */
function adminApplyStatementActions(payload) {
  var dryRun = !payload || payload.dryRun !== false;
  var report = { dryRun: dryRun, entriesCreated: 0, entriesSkippedExisting: 0, assigned: 0, assignSkipped: [], batchId: null, errors: [] };

  var pmByNick = {};
  getAllRows('Payment Methods').forEach(function (p) { pmByNick[String(p.nickname).trim()] = p.id; });
  var catByName = {};
  getAllRows('Categories').forEach(function (c) { catByName[c.type + ':' + c.name] = c.id; });
  function pmId(nick) {
    if (!nick) return '';
    if (!pmByNick[nick]) throw new Error('Unknown payment method: ' + nick);
    return pmByNick[nick];
  }

  var existingExternal = {};
  getAllRows('Entries').forEach(function (e) { if (e.external_id) existingExternal[e.external_id] = true; });

  var batchId = Utilities.getUuid();
  var toCreate = [];
  (payload.entries || []).forEach(function (e) {
    if (e.external_id && existingExternal[e.external_id]) { report.entriesSkippedExisting++; return; }
    var catType = e.type === 'transfer' ? 'transfer' : 'expense';
    var categoryId = e.category ? catByName[catType + ':' + e.category] : '';
    if (e.category && !categoryId) throw new Error('Unknown ' + catType + ' category: ' + e.category);
    if (!e.category && e.status !== 'pending') throw new Error('A confirmed entry needs a category: ' + e.description);
    toCreate.push({
      id: Utilities.getUuid(), type: e.type, date: e.date, amount: Number(e.amount), currency: e.currency,
      category_id: categoryId, description: e.description || '',
      payment_method_id: pmId(e.from), to_payment_method_id: pmId(e.to),
      paid_by: 'me', status: e.status === 'pending' ? 'pending' : 'confirmed', source: 'import', external_id: e.external_id || '',
      import_batch_id: batchId, created_at: nowTimestamp_(), merchant: e.merchant || ''
    });
  });
  report.entriesCreated = toCreate.length;

  // Assignments: only entries still without an account.
  var sheet = getSheet('Entries');
  var headers = getHeaders(sheet);
  var lastRow = sheet.getLastRow();
  var idCol = headers.indexOf('id'), pmCol = headers.indexOf('payment_method_id'), toCol = headers.indexOf('to_payment_method_id');
  var values = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, headers.length).getValues() : [];
  var rowById = {};
  values.forEach(function (r, i) { rowById[r[idCol]] = i; });
  var pmColumn = values.map(function (r) { return [r[pmCol]]; });
  var toAssign = 0;
  (payload.assignments || []).forEach(function (a) {
    var i = rowById[a.entryId];
    if (i === undefined) { report.assignSkipped.push(a.entryId + ' (not found)'); return; }
    if (values[i][pmCol] || (toCol !== -1 && values[i][toCol])) { report.assignSkipped.push(a.entryId + ' (already has an account)'); return; }
    pmColumn[i][0] = pmId(a.account);
    toAssign++;
  });
  report.assigned = toAssign;

  // Merchant names for existing entries (blank only) — training data for
  // category guessing, taken from the statement's own merchant text.
  var merchCol = headers.indexOf('merchant');
  var merchColumn = values.map(function (r) { return [merchCol === -1 ? '' : r[merchCol]]; });
  var toMerchant = 0;
  (payload.merchantUpdates || []).forEach(function (m) {
    var i = rowById[m.entryId];
    if (i === undefined || merchCol === -1 || merchColumn[i][0] || !m.merchant) return;
    merchColumn[i][0] = m.merchant;
    toMerchant++;
  });
  report.merchantsSet = toMerchant;

  if (!dryRun) {
    if (toCreate.length) {
      ensureImportBatchRow_(batchId, payload.filename || 'statement-reconciliation', toCreate.length);
      toCreate.forEach(function (e) { appendRowObject('Entries', e); autoTagTravelEntry_(e); });   // Travel is Annual by default
      report.batchId = batchId;
    }
    if (toAssign) sheet.getRange(2, pmCol + 1, pmColumn.length, 1).setValues(pmColumn);
    if (toMerchant) sheet.getRange(2, merchCol + 1, merchColumn.length, 1).setValues(merchColumn);
    if (toAssign || toMerchant) bumpStructureVersion_();   // bulk column write — phones reload fully
  }
  return report;
}

function ensureImportBatchRow_(batchId, filename, count) {
  appendRowObject('Import Batches', {
    id: batchId, filename: filename,
    date: Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd'),
    row_count: count
  });
}

/** Undoes one import batch: deletes its entries and its batch row. */
function adminUndoImportBatch(payload) {
  var id = payload.batchId;
  if (!id) throw new Error('batchId required');
  var before = getAllRows('Entries').filter(function (e) { return e.import_batch_id === id; }).length;
  deleteRowsWhere_('Entries', function (row) { return row.import_batch_id === id; });
  deleteRowsWhere_('Import Batches', function (row) { return row.id === id; });
  return { deletedEntries: before };
}

// ---- Statement coverage: which statement was processed last, per account ----
//
// Data-driven on purpose (nothing about the owner's accounts is hard-coded —
// this repo is public): an account is any credit/debit Payment Method that
// has a last_4, plus any account_key that already has a Statement Uploads
// row (e.g. a product with no card number, like a savings sub-account keyed
// by currency). A statement finds its account by `account_key`: the last
// four digits of the account/card number printed on it.

var STATEMENT_UPLOADS_COLUMNS_ = ['id', 'account_key', 'account_label', 'payment_method_id', 'kind',
  'period_start', 'period_end', 'closing_json', 'file_name', 'processed_at', 'batch_id',
  'lines_total', 'verified', 'source'];

function ensureStatementUploadsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Statement Uploads')) return;
  var sheet = ss.insertSheet('Statement Uploads');
  var headerRange = sheet.getRange(1, 1, 1, STATEMENT_UPLOADS_COLUMNS_.length);
  headerRange.setValues([STATEMENT_UPLOADS_COLUMNS_]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
  // Dates stay plain text (YYYY-MM-DD) — same reason as every other table.
  ['period_start', 'period_end', 'processed_at'].forEach(function (col) {
    sheet.getRange(1, STATEMENT_UPLOADS_COLUMNS_.indexOf(col) + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
}

// Sheets stores a card's last_4 as a NUMBER and drops leading zeros
// (0123 -> 123), while a statement prints "0123" — so every account key is
// normalised to four digits before comparing.
function covKey_(v) {
  var s = String(v === undefined || v === null ? '' : v).trim();
  return /^\d{1,4}$/.test(s) ? ('0000' + s).slice(-4) : s;
}

function covPad_(n) { return (n < 10 ? '0' : '') + n; }

// Same day next month; a month-END date stays a month-end (Aug 31 -> Sep 30).
function covAddMonth_(iso) {
  var p = String(iso).split('-').map(Number);
  var y = p[0], m = p[1], d = p[2];
  var isEnd = d === new Date(Date.UTC(y, m, 0)).getUTCDate();
  var ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
  var lastNext = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return ny + '-' + covPad_(nm) + '-' + covPad_(isEnd ? lastNext : Math.min(d, lastNext));
}

function covAddDays_(iso, n) {
  var p = String(iso).split('-').map(Number);
  var t = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return t.getUTCFullYear() + '-' + covPad_(t.getUTCMonth() + 1) + '-' + covPad_(t.getUTCDate());
}

// How long after its period ends a statement typically becomes available:
// credit cards bill a few days after close; BCP's monthly statement email
// arrives weeks later; everything else (downloaded from the bank's app) is
// there the next day.
function covLagDays_(pm, bankName) {
  if (bankName === 'BCP') return 23;
  if (pm && pm.type === 'credit') return 8;
  return 1;
}

// AhorraMás statements are saved by currency (AHORRA-PEN / AHORRA-USD), not by number. When the account they belong to has a number for
// that currency, they count under that number, so the coverage list and the month table show ONE row per number (owner, 2026-12-11: an
// account with …1234 and …5678 showed "AhorraMás soles" / "dólares" AND "AhorraMás …1234" / "…5678"). '' = no such number: the row
// stays as the statement named it.
function covAhorraDigits_(pms, key) {
  if (String(key).indexOf('AHORRA-') !== 0) return '';
  var pm = stmtAhorraAccount_(pms, key);
  if (!pm) return '';
  var byCur = pmDigitsByCurrency_(pm), list = pmLast4List_(pm);
  var cur = String(key).substring('AHORRA-'.length).toUpperCase();
  return byCur[cur] || (byCur[''] && list.length === 1 ? byCur[''] : '');
}

// The key a statement counts under: its own (four digits normalised), or the account number of an AhorraMás statement's currency.
function covUploadKeyFn_(pms) {
  var memo = {};
  return function (key) {
    var k = covKey_(key);
    if (!(k in memo)) memo[k] = covAhorraDigits_(pms, k) || k;
    return memo[k];
  };
}

// The uploads with account_key replaced by the key they count under (copies; the Sheet is not touched).
function covKeyedUploads_(uploads, pms) {
  var keyOf = covUploadKeyFn_(pms);
  return uploads.map(function (u) {
    if (!u.account_key) return u;
    var k = keyOf(u.account_key);
    return k === covKey_(u.account_key) ? u : Object.assign({}, u, { account_key: k });
  });
}

function listStatementCoverage() {
  ensureStatementUploadsSheet_();
  var pmsAll = getAllRows('Payment Methods');
  var uploads = covKeyedUploads_(getAllRows('Statement Uploads').filter(function (u) { return u.source !== 'import'; }), pmsAll);   // an import is not a statement to keep up to date
  var banksById = rowsById_(getAllRows('Banks'));
  var accounts = {};
  pmsAll.forEach(function (pm) {
    if ((pm.type !== 'credit' && pm.type !== 'debit') || isPracticeAccount_(pm)) return;
    var bank = banksById[pm.bank_id] ? banksById[pm.bank_id].name : '';
    // One row per number: an account in soles and dollars gets one statement per number from its bank (AccountNumbers.gs).
    pmLast4List_(pm).forEach(function (key) { accounts[key] = { key: key, label: pm.nickname + ' …' + key, lag: covLagDays_(pm, bank) }; });
  });
  var replaced = pmOldKeyMap_(getAllRows('Payment Methods'), { all: true });   // a card replaced by another (AccountMove.gs) has no statements to wait for
  uploads.forEach(function (u) {
    if (!u.account_key || covKey_(u.account_key) === STMT_NO_ACCOUNT_KEY_) return;   // an import saved with no account is not an account to keep up to date
    var uk = covKey_(u.account_key);
    if (replaced[uk] && !accounts[uk]) return;
    if (!accounts[uk]) accounts[uk] = { key: uk, label: u.account_label || uk, lag: 1 };
  });

  var today = Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd');
  var rows = Object.keys(accounts).map(function (key) {
    var a = accounts[key];
    var mine = uploads.filter(function (u) { return covKey_(u.account_key) === key; })
      .sort(function (x, y) { return String(x.period_end) < String(y.period_end) ? 1 : -1; });
    var last = mine[0] || null;
    var out = { key: key, label: a.label, last: null, next_expected: null, status: 'never' };
    if (last) {
      out.last = {
        period_start: String(last.period_start), period_end: String(last.period_end),
        processed_at: String(last.processed_at), file_name: last.file_name,
        verified: String(last.verified) !== 'false', source: last.source
      };
      out.next_expected = covAddDays_(covAddMonth_(String(last.period_end)), a.lag);
      out.status = today > out.next_expected ? 'due' : 'ok';
    }
    return out;
  });
  var waiting = stmtInboxWaitingByAccount_(pmsAll, banksById, uploads);
  rows.forEach(function (r) { r.inbox_waiting = waiting[r.key] || 0; });
  ensureStatementGapsSheet_();
  var openGaps = {}, gapKey = covUploadKeyFn_(pmsAll);
  getAllRows('Statement Gaps').forEach(function (g) {
    if (g.status === 'resolved') return;
    var gk = gapKey(g.account_key);
    openGaps[gk] = (openGaps[gk] || 0) + 1;
  });
  rows.forEach(function (r) { r.open_gaps = openGaps[r.key] || 0; });
  var rank = { due: 0, never: 1, ok: 2 };
  rows.sort(function (x, y) { return (rank[x.status] - rank[y.status]) || (x.label < y.label ? -1 : 1); });
  return { today: today, accounts: rows };
}

/**
 * History by month (More → Statements → Past uploads → "Statements by month"):
 * accounts as rows, months as columns. A statement counts in the month its
 * period ENDS in (billing cycles do not follow calendar months). Per account:
 * `cells[yyyy-mm]` = number of statements ending that month; months between the
 * account's first and last statement with none are the holes the table is for.
 * Imports are not statements. Read-only.
 */
function getStatementMonthMatrix() {
  ensureStatementUploadsSheet_();
  var pmsAll = getAllRows('Payment Methods');
  var uploads = covKeyedUploads_(getAllRows('Statement Uploads').filter(function (u) {
    return u.source !== 'import' && u.account_key && covKey_(u.account_key) !== STMT_NO_ACCOUNT_KEY_ && String(u.period_end).length >= 7;
  }), pmsAll);
  var pmByKey = {};
  pmsAll.forEach(function (pm) {
    pmLast4List_(pm).forEach(function (k) { pmByKey[k] = pm; });
  });
  var accounts = {}, first = '', last = '';
  uploads.forEach(function (u) {
    var key = covKey_(u.account_key);
    var ym = String(u.period_end).substring(0, 7);
    var a = accounts[key] || (accounts[key] = {
      key: key,
      label: pmByKey[key] ? pmByKey[key].nickname + ' …' + key : (u.account_label || key),
      cells: {}, first: ym, last: ym
    });
    a.cells[ym] = (a.cells[ym] || 0) + 1;
    if (ym < a.first) a.first = ym;
    if (ym > a.last) a.last = ym;
    if (!first || ym < first) first = ym;
    if (!last || ym > last) last = ym;
  });
  var months = [];
  if (first) {
    var y = Number(first.substring(0, 4)), m = Number(first.substring(5, 7));
    var endY = Number(last.substring(0, 4)), endM = Number(last.substring(5, 7));
    while (y < endY || (y === endY && m <= endM)) {
      months.push(y + '-' + (m < 10 ? '0' : '') + m);
      m++; if (m > 12) { m = 1; y++; }
    }
  }
  var rows = Object.keys(accounts).map(function (k) { return accounts[k]; })
    .sort(function (a, b) { return a.label < b.label ? -1 : (a.label > b.label ? 1 : 0); });
  return { months: months, accounts: rows };
}

/**
 * One-off seed of Statement Uploads from statements already reconciled by
 * hand (payload.rows: [{ account_key, account_label, kind, period_start,
 * period_end, closing_json, file_name, processed_at, lines_total, verified }]).
 * Idempotent on (account_key, period_end).
 */
function adminSeedStatementUploads(payload) {
  ensureStatementUploadsSheet_();
  if (payload.replaceSeed) deleteRowsWhere_('Statement Uploads', function (row) { return row.source === 'seed'; });
  var existing = {};
  getAllRows('Statement Uploads').forEach(function (u) { existing[covKey_(u.account_key) + '|' + u.period_end] = true; });
  var pmByLast4 = {};
  getAllRows('Payment Methods').forEach(function (pm) { pmLast4List_(pm).forEach(function (k) { pmByLast4[k] = pm.id; }); });
  var created = 0, skipped = 0;
  (payload.rows || []).forEach(function (r) {
    if (existing[covKey_(r.account_key) + '|' + r.period_end]) { skipped++; return; }
    appendRowObject('Statement Uploads', {
      id: Utilities.getUuid(), account_key: covKey_(r.account_key), account_label: r.account_label || '',
      payment_method_id: pmByLast4[covKey_(r.account_key)] || '', kind: r.kind,
      period_start: r.period_start, period_end: r.period_end, closing_json: r.closing_json || '',
      file_name: r.file_name || '', processed_at: r.processed_at, batch_id: r.batch_id || '',
      lines_total: r.lines_total || 0, verified: r.verified === false ? 'false' : 'true', source: r.source || 'seed'
    });
    created++;
  });
  return { created: created, skipped: skipped };
}

// ---- Review: analyse parsed statements against the entries in the Sheet ----
//
// READ-ONLY. The phone reads the PDFs (docs/statement-parsers.js) and sends
// just the extracted lines; this runs the matcher (StatementMatch.gs) and the
// category guess (CategoryGuess.gs) and returns what it found. Nothing here
// writes to the Sheet — applying decisions is a later step.

// A statement's merchant text ("RAPPI PERU LIMA PER") reduced to the same
// normalised form entries store, with the trailing city/country dropped.
function stmtMerchantKey_(description) {
  var t = normalizeMerchant_(description).split(' ');
  while (t.length > 1 && ['per', 'pe', 'lima', 'li'].indexOf(t[t.length - 1]) !== -1) t.pop();
  return t.join(' ');
}

function stmtEntrySummary_(e, catsById, pmsById) {
  if (e && e.purchase_id) return purchaseStmtSummary_(e, catsById, pmsById);   // a split purchase: the whole amount, every category
  return {
    id: e.id, date: e.date, type: e.type, description: e.description,
    amount: Number(e.amount), currency: e.currency, status: e.status,
    category: catsById[e.category_id] ? categoryLabel_(catsById[e.category_id]) : '',
    account: pmsById[e.payment_method_id] ? pmsById[e.payment_method_id].nickname : '',
    to_account: pmsById[e.to_payment_method_id] ? pmsById[e.to_payment_method_id].nickname : ''
  };
}

/**
 * payload: { statements: [{ key, kind, period:{start,end}, lines:[{date,description,amount,currency,section}] }] }
 * `key` is the account key printed on the statement (last four digits, or
 * AHORRA-<currency>). Returns, per statement, every line with its outcome.
 */
function analyzeStatements(payload) {
  var T0 = Date.now(), timing = {};
  function tick(name) { timing[name] = Date.now() - T0; }
  var stmts = payload.statements || [];
  // The holder printed at the top of each statement teaches the app who the person is (OwnerNames.gs): the name is
  // confirmed once two different accounts show it, and takes effect in this very analysis.
  learnOwnNames_(stmts.filter(function (s) { return s.holder; }).map(function (s) { return { name: s.holder, source: 'stmt:' + s.key }; }));
  var pms = getAllRows('Payment Methods');
  var pmsById = rowsById_(pms);
  var catsById = rowsById_(getAllRows('Categories'));
  var savingsReturn = Object.keys(catsById).map(function (k) { return catsById[k]; })
    .find(function (c) { return c.type === 'income' && c.name === 'Savings return'; }) || null;
  var pmByKey = {};
  pms.forEach(function (pm) { if (!isPracticeAccount_(pm)) pmLast4List_(pm).forEach(function (k) { pmByKey[k] = pm; }); });   // every number of the account (AccountNumbers.gs)
  // A replaced card's old digits find the account that took its history (AccountMove.gs): only for a statement of that card's bank, 6 months.
  stmts.forEach(function (s) {
    var k = covKey_(s.key);
    if (!/^\d{4}$/.test(k) || pmByKey[k]) return;
    var old = pmsWithOldLast4_(pms, k, { bankName: s.bank || '' });
    if (old.length === 1) pmByKey[k] = old[0];
  });
  var newByKey = {};   // statements for an account the save will create (a spreadsheet's new account name): a stand-in plays it
  stmts.forEach(function (s) { if (stmtIsNewAccount_(s)) newByKey[String(s.key)] = stmtNewAccountStandIn_(s); });
  function pmFor(key) {
    if (newByKey[String(key)]) return newByKey[String(key)];
    // An import with no account: a stand-in with a made-up id that no entry carries (so only account-less entries can match it,
    // and nothing pairs with it as a transfer); the apply step writes '' (see stmtPmForKey_).
    if (String(key) === STMT_NO_ACCOUNT_KEY_) return { id: 'unknown:' + STMT_NO_ACCOUNT_KEY_, nickname: tr_('stmt.noAccountName'), type: 'debit', last_4: '', noAccount: true };
    if (String(key).indexOf(STMT_ACCT_KEY_PREFIX_) === 0) return stmtPmForKey_(pms, key);
    if (String(key).indexOf('AHORRA-') === 0) return stmtAhorraAccount_(pms, key);   // by the statement's currency (AccountNumbers.gs)
    return pmByKey[covKey_(key)] || null;
  }

  // Only entries near the statements' dates can match.
  var lo = null, hi = null;
  stmts.forEach(function (s) {
    (s.lines || []).forEach(function (l) {
      if (lo === null || l.date < lo) lo = l.date;
      if (hi === null || l.date > hi) hi = l.date;
    });
  });
  tick('small_tables');
  var allEntries = getAllRows('Entries').filter(function (e) { return !isPracticeReview_(e); });   // the Needs review practice never pairs with a statement line
  var entries = lo === null ? [] : allEntries.filter(function (e) {
    return e.date >= covAddDays_(lo, -12) && e.date <= covAddDays_(hi, 12);
  });

  tick('entries_read');
  // Lines whose outcome the owner already decided (recorded / matched by hand /
  // ignored earlier) are remembered by a stable key — they are shown as handled
  // and can't pair with new lines.
  ensureStatementLinesSheet_();
  var handledRows = {};
  var waitingRows = {};   // lines an earlier upload already set aside as "waiting": there is nothing new to remember about them
  getAllRows('Statement Lines').forEach(function (r) {
    if (STATEMENT_HANDLED_OUTCOMES_[r.outcome]) handledRows[r.line_key] = r;
    else if (r.outcome === 'waiting') waitingRows[r.line_key] = true;
  });
  var lineKeys = stmts.map(function (s) { return stmtLineKeys_(s.key, s.lines); });
  var matcherInput = stmts.map(function (s, idx) {
    var pm = pmFor(s.key);
    return { key: s.key + '#' + idx, pmId: pm ? pm.id : ('unknown:' + s.key), kind: s.kind, card: !!(pm && pm.type === 'credit'),
      lines: (s.lines || []).map(function (l, i) {
        var flags = {};
        if (handledRows[lineKeys[idx][i]]) flags.handled = true;
        if (l.transfer) flags.transferMark = true;       // the file itself says this line is a transfer (a Type column): the only thing that makes an app line one
        else if (s.source === 'app') flags.appLine = true;   // an app's export: no bank-wording rules (see stmtClassifyLine_)
        return Object.keys(flags).length ? Object.assign({}, l, flags) : l;
      }) };
  });
  // Lines the owner left "waiting" in an EARLIER upload can pair with lines in this one.
  var currentKeys = {};
  lineKeys.forEach(function (arr) { arr.forEach(function (k) { currentKeys[k] = true; }); });
  var storedByAcct = {};
  getAllRows('Statement Lines').forEach(function (r) {
    if (r.outcome !== 'waiting' || currentKeys[r.line_key]) return;
    (storedByAcct[covKey_(r.account_key)] = storedByAcct[covKey_(r.account_key)] || []).push(r);
  });
  var storedInput = {};
  Object.keys(storedByAcct).forEach(function (acctKey) {
    var pmS = pmFor(acctKey);
    if (!pmS) return;
    var pk = 'stored#' + acctKey;
    storedInput[pk] = { key: pk, pmId: pmS.id, kind: 'stored', account: pmS.nickname, rows: storedByAcct[acctKey],
      lines: storedByAcct[acctKey].map(function (r) {
        return { date: r.date, description: r.description, amount: Number(r.amount), currency: r.currency, stored: true, lineKey: r.line_key };
      }) };
    matcherInput.push(storedInput[pk]);
  });
  // Transfers created by loans/repayments are one-sided by nature; the matcher
  // must not offer to "complete" them with another of the owner's accounts.
  var loanTransferIds = {};
  ['Loans', 'Settlements'].forEach(function (t) {
    getAllRows(t).forEach(function (r) { if (r.transfer_entry_id) loanTransferIds[r.transfer_entry_id] = true; });
  });
  // What forgiving a debt booked moved no money, so no bank line is ever that entry.
  var forgivenIds = forgivenessEntryIds_();
  // Entries a change of type would break (StatementMatch.gs, "saved the wrong way round"): shared with a friend, or a repayment's extra.
  var lockedIds = {};
  getAllRows('Entry Splits').forEach(function (r) { if (r.entry_id) lockedIds[r.entry_id] = 'shared'; });
  getAllRows('Loans').forEach(function (r) { if (r.origin === 'entry' && r.entry_id) lockedIds[r.entry_id] = 'shared'; });
  getAllRows('Settlements').forEach(function (r) { if (r.gap_entry_id) lockedIds[r.gap_entry_id] = 'repayment'; });
  entries.forEach(function (e) { if (e[LOAN_PAY_COLUMN_]) lockedIds[e.id] = 'repayment'; });
  var payTotals = loanPayTotalsForMatching_(entries);   // payments to lenders made of several entries (LoanPayments.gs)
  var result = matchStatements_(matcherInput, entries.filter(function (e) { return !forgivenIds[e.id]; }), { loanTransferIds: loanTransferIds, payTotals: payTotals, repaymentTotals: Object.assign(feeTotalsForMatching_(entries), buildRepaymentTotalsForMatching_()), chargeRatio: chargeExpectedRatio_, lockedIds: lockedIds, flips: !!payload.flips });
  tick('matcher');
  var entryById = {};
  entries.forEach(function (e) { entryById[e.id] = e; });

  var ctx = buildGuessContext_();
  tick('guess_context');
  // Reversals on a credit card: which charges are already cancelled by an earlier one.
  var reversedIds = {};
  getAllRows('Statement Lines').forEach(function (r) { if (r.outcome === 'reversed' && r.entry_id) reversedIds[r.entry_id] = true; });
  var refundsCat = ensureRefundsCategory_();
  catsById[refundsCat.id] = refundsCat;
  var counts = { lines: 0, matched: 0, unregistered: 0, transferPairs: 0, fees: 0, income: 0, possible: 0, assignAccount: 0, completes: 0, waiting: 0, handled: 0 };

  var out = stmts.map(function (s, idx) {
    var pm = pmFor(s.key);
    var per = result.perLine[matcherInput[idx].key];
    var lines = (s.lines || []).map(function (l, i) {
      var r = per[i];
      var o = { i: i, date: l.date, description: l.description, amount: l.amount, currency: l.currency,
        section: l.section, status: r.status, guess: r.guess };
      counts.lines++;
      if (waitingRows[lineKeys[idx][i]]) o.rememberedWaiting = true;
      var hr = handledRows[lineKeys[idx][i]];
      if (hr) {
        o.handled = { outcome: hr.outcome, entryId: hr.entry_id || '', entry: hr.entry_id && entryById[hr.entry_id] ? stmtEntrySummary_(entryById[hr.entry_id], catsById, pmsById) : null };
        if (o.handled.entry && payTotals[hr.entry_id]) o.handled.entry.amount = payTotals[hr.entry_id].net;
        o.status = 'handled';
        counts.handled++;
        return o;
      }
      if (r.status === 'recharge') {
        o.recharge = { clear: r.recharge.clear, entryId: r.recharge.entryId, options: r.recharge.options.map(function (c) {
          return Object.assign(stmtEntrySummary_(entryById[c.entryId], catsById, pmsById), { dayDiff: c.dd, wrong: !!c.wrong }); }) };
        counts.recharges = (counts.recharges || 0) + 1;
        return o;
      }
      if (r.status === 'flipped') {
        o.flip = { clear: r.flip.clear, entryId: r.flip.entryId, options: r.flip.options.map(function (c) {
          return Object.assign(stmtEntrySummary_(entryById[c.entryId], catsById, pmsById), { dayDiff: c.dd, kind: c.kind, locked: c.locked }); }) };
        counts.flips = (counts.flips || 0) + 1;
        return o;
      }
      if (r.status === 'discount') {
        o.discount = { clear: r.discount.clear, suggested: !!r.discount.suggested, higher: !!r.discount.higher, entryId: r.discount.entryId, options: r.discount.options.map(function (c) {
          return Object.assign(stmtEntrySummary_(entryById[c.entryId], catsById, pmsById), { dayDiff: c.dd }); }) };
        counts.discounts = (counts.discounts || 0) + 1;
        return o;
      }
      if (r.status === 'fills') {
        o.fillsCharge = { clear: r.fillsCharge.clear, entryId: r.fillsCharge.entryId, options: r.fillsCharge.options.map(function (c) {
          return Object.assign(stmtEntrySummary_(entryById[c.entryId], catsById, pmsById), { dayDiff: c.dd, rateOk: c.rateOk }); }) };
        counts.charges = (counts.charges || 0) + 1;
        return o;
      }
      if (r.status === 'completes') {
        o.completesTransfer = { entry: stmtEntrySummary_(entryById[r.completesTransfer.entryId], catsById, pmsById), side: r.completesTransfer.side, dayDiff: r.completesTransfer.dd };
        counts.completes++;
      } else if (r.status === 'matched') {
        var e = entryById[r.entryId];
        o.entry = stmtEntrySummary_(e, catsById, pmsById);
        o.dayDiff = r.dayDiff;
        o.viaTotal = !!r.viaTotal;
        o.viaRepayment = !!r.viaRepayment;
        if (r.gapEntryId) o.gapEntryId = r.gapEntryId;
        if (r.payTotal) o.entry.amount = r.payTotal;   // a payment to a lender made of several entries: what left the account
        o.entryHadNoAccount = !!r.entryHadNoAccount;
        counts.matched++;
        if (r.entryHadNoAccount) counts.assignAccount++;
      } else {
        counts.unregistered++;
        if (r.possibleEntry) {
          o.possible = { entry: stmtEntrySummary_(entryById[r.possibleEntry.entryId], catsById, pmsById), dayDiff: r.possibleEntry.dd, shareOf: r.possibleEntry.shareOf || 0 };
          counts.possible++;
        }
        if (r.pairedWith) {
          var pk = r.pairedWith.key, at = pk.lastIndexOf('#');
          if (pk.indexOf('stored#') === 0 && storedInput[pk]) {
            var sl = storedInput[pk].lines[r.pairedWith.i];
            o.pairedWith = { stored: true, lineKey: sl.lineKey, account: storedInput[pk].account, date: sl.date,
              description: sl.description, amount: sl.amount, currency: sl.currency };
          } else {
            o.pairedWith = { statement: Number(pk.substring(at + 1)), line: r.pairedWith.i };
          }
        }
        if (r.guess === 'fee') counts.fees++;
        var cardRefund = stmtCardCreditIsRefund_(pm, s.source, l, r);
        if (cardRefund) o.guess = 'income';
        if (r.guess === 'income' || cardRefund) {
          counts.income++;
          // Interest earned is the one kind of income worth registering.
          if (savingsReturn && /INTER[EÉ]S/i.test(l.description)) {
            o.suggestion = { categoryId: savingsReturn.id, categoryName: categoryLabel_(savingsReturn), reason: tr_('guess.interest') };
          } else if (pm && pm.type === 'credit' && s.source !== 'app') {
            o.reversal = stmtReversalCandidates_(l, pm, allEntries, reversedIds, refundsCat);
          }
        }
        // Looks like money moving between accounts but no partner line and no open
        // transfer to complete: its other statement simply isn't here (yet).
        if (!r.pairedWith && !o.possible && r.guess !== 'fee' && (s.source !== 'app' || l.transfer) && !cardRefund && (r.guess === 'payment' || stmtLooksLikeTransfer_(l.description))) {
          o.waiting = true;
          // Money arriving on a card set aside as a card payment can still be counted as a refund ("Count as a refund"): the
          // charges it may reverse, kept apart from `reversal` so the balance check does not treat them as explained.
          if (pm && pm.type === 'credit' && l.amount > 0 && s.source !== 'app') o.refundCands = stmtReversalCandidates_(l, pm, allEntries, reversedIds, refundsCat);
          counts.waiting++;
          // It may really be an ordinary purchase: offer a category in case the owner adds it as an expense.
          if (l.amount < 0) {
            var gw = guessFromMerchantHistory_(stmtMerchantKey_(l.description), ctx);
            if (gw) o.suggestion = { categoryId: gw.categoryId, categoryName: ctx.categoriesById[gw.categoryId] ? categoryLabel_(ctx.categoriesById[gw.categoryId]) : '', reason: gw.reason };
          }
        }
        // A suggested category for a purchase (history first, then Programmed items).
        if (r.guess === 'expense' && l.amount < 0 && !r.pairedWith) {
          var g = guessFromMerchantHistory_(stmtMerchantKey_(l.description), ctx) ||
            guessFromProgrammed_({ currency: l.currency, amount: Math.abs(l.amount) }, l.date, ctx);
          if (g) o.suggestion = { categoryId: g.categoryId, categoryName: ctx.categoriesById[g.categoryId] ? categoryLabel_(ctx.categoriesById[g.categoryId]) : '', reason: g.reason };
        }
      }
      return o;
    });
    return {
      key: s.key, kind: s.kind, source: s.source || '', period: s.period,
      bank: String(s.bank || ''), last4: String((s.account && s.account.last4) || s.accountLast4 || ''), balances: s.balances || {},   // what a NEW account is proposed from (StatementAccounts.gs)
      account: pm ? { id: pm.id, nickname: pm.nickname, type: pm.type } : null,
      lines: lines
    };
  });
  counts.transferPairs = result.pairs.length;

  // Balance check per statement and currency (see StatementBalance.gs).
  var openingsByPm = buildOpeningsByPm_(pms);
  var confirmedAll = allEntries.filter(function (e) { return e.status === 'confirmed'; });
  var inboundIds = buildInboundTransferIds_();
  var allById = {};
  allEntries.forEach(function (e) { allById[e.id] = e; });
  var balanceChecks = [];
  // Each account's statements in this upload by closing day: a later one is checked knowing what a same-day one will cover (StatementBalance.gs).
  var linesByPmDay = {};
  stmts.forEach(function (s, idx) {
    var pm = pmFor(s.key);
    if (!pm || !s.period || !s.period.end) return;
    var byDay = linesByPmDay[pm.id] || (linesByPmDay[pm.id] = {});
    (byDay[s.period.end] || (byDay[s.period.end] = [])).push({ idx: idx, lines: out[idx].lines });
  });
  var otherLinesByDay = function (pmId, idx) {
    var res = {}, byDay = linesByPmDay[pmId] || {};
    Object.keys(byDay).forEach(function (d) {
      var l = byDay[d].filter(function (x) { return x.idx !== idx; }).map(function (x) { return x.lines; });
      if (l.length) res[d] = l;
    });
    return res;
  };
  stmts.forEach(function (s, idx) {
    var pm = pmFor(s.key);
    if (!pm || !s.period || !s.period.end || !s.balances) return;
    Object.keys(s.balances).forEach(function (cur) {
      var b = s.balances[cur];
      if (!b || b.closing === null || b.closing === undefined) return;
      var chk = stmtBalanceCheck_({ pm: pm, currency: cur, closing: b.closing, start: s.period.start, end: s.period.end,
        lines: out[idx].lines, openings: openingsByPm[pm.id] || [], confirmed: confirmedAll, inboundIds: inboundIds, entryById: allById,
        sameDayLines: otherLinesByDay(pm.id, idx), startBank: !!payload.startBank });
      chk.stmt = idx;
      chk.verified = s.verified !== false;
      // A "charged differently" option on a purchase inside this account's starting balance (owner, 2026-11-11): picking it also moves
      // that balance, so the screen can count it at once.
      out[idx].lines.forEach(function (l) {
        if (l.currency !== cur || !l.discount) return;
        var own = (openingsByPm[pm.id] || []).find(function (o) { return o.currency === cur; });
        (l.discount.options || []).forEach(function (o) { var e = allById[o.id]; if (own && e && stmtInsideStart_(e, own)) o.insideStart = true; });
      });
      if (!chk.verified) chk.canSet = false;
      balanceChecks.push(chk);
    });
  });
  // Entries on a statement's account, inside its period, that no line explains: the bank may never have charged them (owner's plan,
  // 2026-11-26, Part B). Only for a phone that shows them (`notCharged`); see stmtNotCharged_ (StatementBalance.gs).
  if (payload.notCharged) {
    var keptIds = {};
    getAllRows('Statement Lines').forEach(function (r) { if (r.outcome === 'kept' && r.entry_id) keptIds[r.entry_id] = true; });
    var asked = {};
    // Who shares each entry and how much (the remove note names them; testers 2.75.0).
    var sharesOf = {}, friendNames = {};
    getAllRows('Friends').forEach(function (f) { friendNames[f.id] = f.name; });
    getAllRows('Entry Splits').forEach(function (r) {
      if (r.entry_id && Number(r.amount) > 0) (sharesOf[r.entry_id] = sharesOf[r.entry_id] || []).push({ name: friendNames[r.friend_id] || '', amount: Number(r.amount) });
    });
    stmts.forEach(function (s, idx) {
      var pm = pmFor(s.key);
      if (!pm || pm.noAccount || String(pm.id).indexOf('new:') === 0 || pm.type === 'investment' || pm.type === 'cash') return;
      if (s.source === 'app' || (s.kind !== 'csv' && s.verified === false) || Number(s.unclear) > 0) return;
      var sameAccount = out.filter(function (o, j) { var p2 = pmFor(stmts[j].key); return p2 && p2.id === pm.id; }).map(function (o) { return o.lines; });
      var waitingOut = [];
      out[idx].notCharged = stmtNotCharged_({ pm: pm, statement: s, lines: out[idx].lines, sameAccount: sameAccount, confirmed: confirmedAll,
        openings: openingsByPm[pm.id] || [], inboundIds: inboundIds, kept: keptIds, locked: lockedIds, asked: asked, sharesOf: sharesOf,
        pending: allEntries.filter(function (e) { return e.status === 'pending'; }), waitingOut: waitingOut });
      out[idx].waitingMissing = waitingOut;
    });
  }
  tick('done');
  var expenseCats = getAllRows('Categories').filter(function (c) { return c.type === 'expense'; })
    .map(function (c) { return { id: c.id, name: c.name }; });
  var storedConsidered = Object.keys(storedInput).map(function (k) { return { key: k, lines: storedInput[k].lines.length, pmId: storedInput[k].pmId }; });
  var incomeCats = Object.keys(catsById).map(function (k) { return catsById[k]; })
    .filter(function (c) { return c.type === 'income'; }).map(function (c) { return { id: c.id, name: c.name }; });
  return { counts: counts, statements: out, categories: expenseCats, income_categories: incomeCats, balance_checks: balanceChecks, timing_ms: timing, stored_considered: storedConsidered };
}


/**
 * A positive line on a credit card (money back). Finds the charges it could be
 * reversing: same account, currency and exact amount, dated up to 45 days
 * before, not already cancelled. Best first: a shared word in the name, then the
 * closest date. `sameMonth` says whether the reversal falls in the charge's own
 * month (then it cancels the charge; otherwise it is Refunds income).
 */
function stmtReversalCandidates_(l, pm, allEntries, reversedIds, refundsCat) {
  var lo = covAddDays_(l.date, -45);
  var words = significantWords_(String(l.description || '').replace(/^\s*REV\.?\s*/i, ''));
  var cands = allEntries.filter(function (e) {
    return e.type === 'expense' && e.payment_method_id === pm.id && (e.currency || homeCurrency_()) === l.currency &&
      Math.abs(Number(e.amount) - l.amount) < 0.005 && e.date >= lo && e.date <= l.date && !reversedIds[e.id];
  }).map(function (e) {
    var ew = significantWords_(String(e.description || '') + ' ' + String(e.merchant || ''));
    var shared = words.some(function (w) { return ew.indexOf(w) >= 0; });
    return { e: e, shared: shared, gap: Math.round((new Date(l.date) - new Date(e.date)) / 86400000) };
  });
  cands.sort(function (a, b) { return (b.shared - a.shared) || (a.gap - b.gap); });
  var catsById = rowsById_(getAllRows('Categories')), pmsById = rowsById_(getAllRows('Payment Methods'));
  return {
    refundCategoryId: refundsCat.id,
    candidates: cands.slice(0, 6).map(function (c) {
      return { entry: stmtEntrySummary_(c.e, catsById, pmsById), sharedWord: c.shared, daysBefore: c.gap,
        sameMonth: String(c.e.date).substring(0, 7) === String(l.date).substring(0, 7) };
    })
  };
}
