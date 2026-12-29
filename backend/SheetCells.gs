/**
 * Cells typed by hand in the Sheet (owner's decision, 2026-11-06). The app reads what is clear (`Confirmed`, `Expense`, `usd`, `12,50`,
 * `2026/11/06`) as if it had been saved properly. A row still unclear (`abc`, `1,234`, `06/11/2026`, an empty date) gets the status
 * `unreadable` and an amount of 0 IN MEMORY, so every list and total leaves it out and nothing can turn a month into NaN; Home names it on
 * one card (getHomeGlance). The Sheet itself is never changed. Runs on every read of Entries and Entry Splits, so a healthy row takes the
 * short way through. See specs/home-tab.md § Rows the app cannot read.
 */

var ENTRY_STATUSES_ = { confirmed: true, pending: true, discarded: true };
var ENTRY_TYPES_ = { expense: true, income: true, transfer: true, investment: true };
var ENTRY_DAY_RE_ = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

// A number, or null when the cell does not clearly say one. `1,234` and `1.234` could each be two amounts: never guessed.
function readableAmount_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (v === '' || v == null || v instanceof Date) return null;
  var s = String(v).trim();
  if (/^-?\d+$/.test(s)) return Number(s);
  if (/^-?\d+[.,]\d{1,2}$/.test(s)) return Number(s.replace(',', '.'));
  if (/^-?\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s) || /^-?\d{1,3}(,\d{3}){2,}$/.test(s)) return Number(s.replace(/,/g, ''));
  if (/^-?\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) return Number(s.replace(/\./g, '').replace(',', '.'));
  if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) return Number(s.replace(/\./g, ''));
  return null;
}

// 'yyyy-mm-dd', or null. The year must come first: 06/11/2026 could be June or November.
function readableDay_(v) {
  var m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[T ].*)?$/.exec(String(v == null ? '' : v).trim());
  if (!m) return null;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(y, mo, 0).getDate()) return null;
  return m[1] + '-' + pad2_(mo) + '-' + pad2_(d);
}

function sheetColumnLetter_(index) {
  var out = '';
  for (var n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + (n - 1) % 26) + out;
  return out;
}

function markUnreadable_(obj, headers, rowNumber, fields, original) {
  obj._unreadable = {
    row: rowNumber,
    cells: fields.map(function (f) {
      return { field: f, cell: sheetColumnLetter_(headers.indexOf(f)) + rowNumber, value: String(original[f] == null ? '' : original[f]) };
    })
  };
}

function cleanEntryRow_(obj, headers, rowNumber) {
  if (typeof obj.amount === 'number' && isFinite(obj.amount) && ENTRY_STATUSES_[obj.status] && ENTRY_TYPES_[obj.type] &&
      /^[A-Z]{3}$/.test(obj.currency) && ENTRY_DAY_RE_.test(obj.date)) return obj;
  if (headers.every(function (h) { return obj[h] === '' || obj[h] == null; })) return obj;   // a blank row

  var original = { status: obj.status, type: obj.type, currency: obj.currency, date: obj.date, amount: obj.amount };
  var bad = [];
  var has = function (f) { return headers.indexOf(f) !== -1; };

  var status = String(obj.status == null ? '' : obj.status).trim().toLowerCase();
  if (has('status')) { if (ENTRY_STATUSES_[status]) obj.status = status; else bad.push('status'); }
  var type = String(obj.type == null ? '' : obj.type).trim().toLowerCase();
  if (has('type')) { if (ENTRY_TYPES_[type]) obj.type = type; else bad.push('type'); }
  var currency = String(obj.currency == null ? '' : obj.currency).trim().toUpperCase();
  if (has('currency')) { if (/^[A-Z]{3}$/.test(currency)) obj.currency = currency; else bad.push('currency'); }
  if (has('date')) {
    var day = readableDay_(obj.date);
    if (day) obj.date = day;
    else { bad.push('date'); obj.date = ''; }
  }
  if (has('amount')) {
    // A waiting entry may have no amount yet: the person fills it in on its Needs review card.
    var waitingEmpty = status === 'pending' && (obj.amount === '' || obj.amount == null);
    var amount = readableAmount_(obj.amount);
    if (amount !== null) obj.amount = amount;
    else if (!waitingEmpty) { bad.push('amount'); obj.amount = 0; }
  }
  if (bad.length && status !== 'discarded') {
    obj.status = 'unreadable';
    markUnreadable_(obj, headers, rowNumber, bad, original);
  }
  return obj;
}

function cleanSplitRow_(obj, headers, rowNumber) {
  if (typeof obj.amount === 'number' && isFinite(obj.amount)) return obj;
  if (headers.every(function (h) { return obj[h] === '' || obj[h] == null; })) return obj;
  var original = { amount: obj.amount };
  var amount = readableAmount_(obj.amount);
  if (amount !== null) { obj.amount = amount; return obj; }
  obj.amount = 0;
  markUnreadable_(obj, headers, rowNumber, ['amount'], original);
  return obj;
}

// The money columns of the company tabs (testers 2.119.2, Ingrid: "S/ 1,200.00" in a unit's price or a payment counted as 0 and nothing
// said so). Same rule as everywhere: a clear text is read as its number, an empty cell stays empty, anything else counts 0 and Home names it.
var COMPANY_MONEY_COLUMNS_ = {
  'Units': ['price'], 'Contracts': ['amount', 'advance_pct', 'retention_pct'], 'Contract Payments': ['gross', 'advance_amortized', 'retention_held'],
  'Distributions': ['gross', 'withholding'], 'Loan Installments': ['principal', 'interest', 'fees', 'withholding', 'interest_due'],
  'Loan Interest': ['value', 'principal'], 'Expected Payments': ['amount'], 'Project Budgets': ['amount'], 'Project Splits': ['amount'],
  'IGV Payments': ['amount'], 'Business Openings': ['income', 'igv_collected', 'costs', 'igv_credit']
};
function cleanCompanyMoneyRow_(obj, headers, rowNumber, columns) {
  var bad = [], original = {};
  columns.forEach(function (c) {
    var v = obj[c];
    if (typeof v === 'number' || v === '' || v === null || v === undefined) return;
    var n = readableAmount_(v);
    if (n !== null) { obj[c] = n; return; }
    original[c] = v;
    obj[c] = 0;
    bad.push(c);
  });
  if (bad.length) markUnreadable_(obj, headers, rowNumber, bad, original);
  return obj;
}

function cleanSheetRow_(sheetName, obj, headers, rowNumber) {
  if (COMPANY_MONEY_COLUMNS_[sheetName]) return cleanCompanyMoneyRow_(obj, headers, rowNumber, COMPANY_MONEY_COLUMNS_[sheetName]);
  if (sheetName === 'Entries') return cleanEntryRow_(obj, headers, rowNumber);
  if (sheetName === 'Entry Splits') return cleanSplitRow_(obj, headers, rowNumber);
  return obj;
}

// What Home's card lists: the rows above; and, apart (`noRate`), confirmed entries in a currency that has no rate at all (they are left
// out of the totals too, and otherwise nothing would ever say so). At most 5 rows travel; `count` is all of them.
function unreadableSheetRows_() {
  var main = homeCurrency_();
  var rates = buildRatesByCurrency_();
  var base = rateBase_();   // the currency rates are stored against has no rows of its own (it is 1): the US dollar once rates go through it
  var rows = [], noRate = {}, noRateSettled = {};
  var entries = getAllRows('Entries');
  var settlements = getAllRows('Settlements');
  // The money of a debt repaid in another currency: that debt is already settled at the rate agreed, so the card says so.
  var paidOther = {};
  settlements.forEach(function (st) { if (st.paid_currency && st.transfer_entry_id) paidOther[st.transfer_entry_id] = true; });
  entries.forEach(function (e, i) {
    if (e._unreadable) {
      e._unreadable.cells.forEach(function (c) {
        rows.push({ sheet: 'Entries', row: e._unreadable.row, cell: c.cell, field: c.field, value: c.value, description: String(e.description || '') });
      });
    } else if (e.status === 'confirmed' && e.currency !== main && e.currency !== base && !rates[e.currency]) {
      // Not an unreadable cell: the currency simply has no exchange rate yet (journeys run, 2026-11-17: Mark was told 645 cells of his
      // Sheet could not be read and should be fixed there). Counted apart, so the card says what is really missing.
      noRate[e.currency] = (noRate[e.currency] || 0) + 1;
      if (paidOther[e.id]) noRateSettled[e.currency] = (noRateSettled[e.currency] || 0) + 1;
    }
  });
  var byId = null;
  getAllRows('Entry Splits').forEach(function (s) {
    if (!s._unreadable) return;
    if (!byId) { byId = {}; entries.forEach(function (e) { byId[e.id] = e; }); }
    var parent = byId[s.entry_id];
    s._unreadable.cells.forEach(function (c) {
      rows.push({ sheet: 'Entry Splits', row: s._unreadable.row, cell: c.cell, field: c.field, value: c.value, description: parent ? String(parent.description || '') : '' });
    });
  });
  // A repayment row whose amount cannot be read counts as 0 (cleanHandTypedMoneyRow_, Api.gs): named here too, with the person it was
  // from (testers, 2026-11-11: it was left out silently; unreadable loans are named on the Loans tab).
  if (settlements.some(function (st) { return st.unreadable_amount !== undefined || st.unreadable_paid; })) {
    var loanFriend = {}, friendName = {};
    getAllRows('Loans').forEach(function (l) { loanFriend[l.id] = l.friend_id; });
    getAllRows('Friends').forEach(function (f) { friendName[f.id] = f.name; });
    settlements.forEach(function (st, i) {
      var name = function (field, value) {
        rows.push({ sheet: 'Settlements', row: i + 2, cell: sheetColumnLetter_(Object.keys(st).indexOf(field)) + (i + 2), field: field,
          value: String(value == null ? '' : value), description: String(friendName[loanFriend[st.loan_id]] || '') });
      };
      if (st.unreadable_amount !== undefined) name('amount', st.unreadable_amount);
      Object.keys(st.unreadable_paid || {}).forEach(function (field) { name(field, st.unreadable_paid[field]); });
    });
  }
  // The company tabs, on a company copy only: a personal copy never reads them for this.
  if (isCompanyCopy_()) {
    var ss = SpreadsheetApp.getActiveSpreadsheet(), entryName = {};
    entries.forEach(function (e) { entryName[e.id] = String(e.description || ''); });
    Object.keys(COMPANY_MONEY_COLUMNS_).forEach(function (tab) {
      if (!ss.getSheetByName(tab)) return;
      getAllRows(tab).forEach(function (r) {
        if (!r._unreadable) return;
        r._unreadable.cells.forEach(function (c) {
          rows.push({ sheet: tab, row: r._unreadable.row, cell: c.cell, field: c.field, value: c.value,
            description: String(r.name || r.description || entryName[r.entry_id] || r.client || r.note || '') });
        });
      });
    });
  }
  var missing = Object.keys(noRate).sort().map(function (c) { 
    var out = { currency: c, n: noRate[c] };
    if (noRateSettled[c]) out.settled = noRateSettled[c];
    return out;
  });
  if (!rows.length && !missing.length) return null;
  return { count: rows.length, rows: rows.slice(0, 5), noRate: missing };
}

// Text starting with = + - @ would become a formula in a real Sheet (text can come from a bank e-mail, so this is also a safety matter).
// The leading apostrophe tells Google "this is text": it is not part of the value and reading the cell gives the text back unchanged.
// That also means a whole column read and written back must pass through here again. A plain number sent as text ("-5") stays a number.
// Only for the Entries tab, whose free text is not in a plain-text column: a plain-text column (a phone on another tab) could keep the
// apostrophe as part of the value.
// Spaces, tabs or line breaks before the sign count too (Rafael, 2.110): a Sheet keeps " =1+1" as text, but a file exported from it
// may not be opened the same way; the apostrophe costs nothing and the value reads back unchanged.
function sheetSafeText_(v) {
  if (typeof v !== 'string' || !v) return v;
  var c = v.replace(/^[ \t\r\n]+/, '').charAt(0);
  if (c !== '=' && c !== '+' && c !== '-' && c !== '@') return v;
  if (v.trim().length > 1 && !isNaN(Number(v))) return v;
  return "'" + v;
}

// Free-text columns of the other tabs, none of them plain-text columns (Rafael, 2026-11-09: a friend named =IMPORTDATA(...) was stored as a formula).
// Testers, 2026-11-15: also the names typed on newer screens (tags, trips, banks, payers, budgets, Programmed items) and Settings
// values (the WhatsApp reminder template), on add AND on update (updateRowFields_, setSetting_). Never a plain-text ('@') column here.
// Rafael, 2026-11-21: an account's name is its 'nickname' column (it was listed as 'name', a column that does not exist, so account
// names were never guarded; an import can now create accounts from a file). Every column listed here must exist (sheet-cells test).
var SHEET_SAFE_COLUMNS_ = { Friends: ['name', 'notes'], Loans: ['description'], Categories: ['name'], 'Payment Methods': ['nickname'],
  Tags: ['name'], Trips: ['name', 'emoji'], Banks: ['name'], Payors: ['name', 'notes'], Budgets: ['name'], 'Recurring Expenses': ['description'], Settings: ['value'],
  // Business pack tabs (2026-11-21, found when step 4's CSV test met the formula-aware fake: a project named "=Casa, Lima" was stored as a formula).
  Companies: ['name', 'emoji', 'tax_id'], Projects: ['name', 'emoji'], 'Expected Payments': ['invoice_no', 'note'], 'IGV Payments': ['note'],
  'Business Openings': ['note'], 'Accountant Figures': ['note'],
  // Bank e-mails the app could not read (ManualGaps.gs): the sender and subject come from outside (testers 2.109). Its `id` is a
  // plain-text column, so it is stored as is and rows are still found by it.
  'Unread Emails': ['sender', 'subject'],
  // Rafael, 2.110: text from statements, e-mails and file names (a statement line's shop, a file named "=evil.csv", a PDF's name,
  // the bank's label, a gap's note). None is a plain-text column; rows are found by their ids, never by these columns.
  'Statement Lines': ['description'], 'Import Batches': ['filename'], 'Statement Inbox': ['attachment_name', 'bank_label'],
  'Statement Uploads': ['account_label', 'file_name'], Notices: ['text'], 'Statement Gaps': ['account_label', 'note'],
  'Statement Senders': ['label'], 'Parsing Rules': ['sender', 'pattern'], 'Category Keywords': ['keyword'] };
function safeCellValue_(sheetName, column, value) {
  value = pmForwardCell_(sheetName, column, value);   // a deleted account's id → the account that took its history (AccountMove.gs)
  if (sheetName === 'Entries') return sheetSafeText_(value);
  return (SHEET_SAFE_COLUMNS_[sheetName] || []).indexOf(column) >= 0 ? sheetSafeText_(value) : value;
}

// Whether a column's text goes through the guard (a whole column written back, Migrations.gs rewriteColumn_).
function sheetSafeColumn_(sheetName, column) {
  return sheetName === 'Entries' || (SHEET_SAFE_COLUMNS_[sheetName] || []).indexOf(column) >= 0;
}

function sheetSafeRows_(rows) {
  return rows.map(function (r) { return r.map(sheetSafeText_); });
}
