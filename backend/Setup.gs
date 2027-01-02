/**
 * Phase 0 setup: creates one tab per table from the spec, with header rows
 * only. Safe to re-run — it will not touch a tab that already has headers.
 * Run setupSpreadsheet() once from the Apps Script editor, then delete the
 * default "Sheet1" tab by hand if it's still empty.
 */

var TABLE_DEFINITIONS = {
  Entries: ['id', 'type', 'date', 'amount', 'currency', 'category_id',
    'description', 'payment_method_id', 'paid_by', 'status', 'source',
    'external_id', 'import_batch_id', 'created_at', 'recurring_expense_id', 'merchant', 'to_payment_method_id', 'updated_at', 'trip_id'],
  'Entry Splits': ['id', 'entry_id', 'friend_id', 'amount'],
  // Places the person turned into a loan / repayment (PayeeGuess.gs): the conversion deletes the entry, so this note is
  // the memory. Self-heals via ensurePayeeHabitsSheet_.
  'Payee Habits': ['key', 'kind', 'friend_id', 'direction', 'created_at'],
  // key (added 2026-10-13, see adminMigrateCategories in Migrations.gs): the
  // hidden internal name of a BUILT-IN category (e.g. 'groceries'); `name`
  // keeps the English text forever and the Spanish name is looked up by key
  // when shown (Strings.gs). Blank for categories the owner created.
  Categories: ['id', 'name', 'type', 'icon', 'color', 'parent_id', 'period_type', 'key', 'hidden'],
  Tags: ['id', 'name', 'color'],
  // Trips & events (2026-10-19, see Trips.gs and specs/trips-events.md): a named
  // period (a trip, a birthday) that entries can be linked to through
  // Entries.trip_id. `kind` is 'trip' or 'event'. The budget is optional.
  // `alert_thresholds`: comma-separated percentages of the budget at which Telegram warns (blank = the usual
  // budget ones); the column is added to an existing tab by ensureTripsSheet_. Self-heals via ensureTripsSheet_.
  // `currency` (2026-10-19): the trip's OWN main currency — every total, phase, category/day figure and its
  // budget are shown in it. Blank = budget_currency (older trips) or else the app's main currency.
  Trips: ['id', 'name', 'kind', 'start_date', 'end_date', 'emoji', 'budget_amount', 'budget_currency', 'alert_thresholds', 'currency', 'in_budgets', 'group_size', 'debt_currency'],
  'Entry Tags': ['entry_id', 'tag_id'],
  // Not part of the original spec — the bill behind a split expense (see
  // EntryBills.gs). Self-heals via ensureEntryBillsSheet_ on first save.
  'Entry Bills': ['entry_id', 'bill_json', 'updated_at'],
  // opening_balance / opening_balance_date / opening_balance_currency: an
  // optional starting balance for account-balance tracking — blank means
  // "not tracked". Self-heals via ensurePaymentMethodBalanceColumns_
  // (Balances.gs). Entries.to_payment_method_id (transfers only) likewise.
  'Payment Methods': ['id', 'nickname', 'type', 'bank_id', 'last_4',
    'opening_balance', 'opening_balance_date', 'opening_balance_currency',
    'alias_kind', 'alias_auto', 'alias_show_last4', 'hidden', 'currencies'],
  Banks: ['id', 'name'],
  'Exchange Rates': ['id', 'month', 'currency', 'rate'],
  // trip_id: set on a trip's hidden "group" friend (Trips.gs); self-heals via ensureFriendsTripColumn_.
  Friends: ['id', 'name', 'notes', 'trip_id'],
  Payors: ['id', 'name', 'notes'],
  // transfer_entry_id (added 2026-09-23, self-heals via
  // ensureLoansTransferEntryColumn_ in Loans.gs): set for a `cash`-origin
  // loan (never an `entry`-origin one — that one already has a real Entry
  // behind it, the shared expense itself) to the id of a parallel
  // `type: transfer` Entry created alongside it, purely so the real money
  // movement shows up in Recent entries / bank reconciliation without
  // affecting Overview totals (transfer is already excluded there) — see
  // createLoanTransferEntry_ in Loans.gs.
  Loans: ['id', 'friend_id', 'direction', 'origin', 'entry_id', 'amount',
    'currency', 'date', 'due_date', 'payment_method_id', 'description',
    'status', 'transfer_entry_id'],
  // offset_loan_id (added 2026-09-17, self-heals via
  // ensureSettlementsOffsetColumn_ in Loans.gs): blank for a real cash
  // repayment; set to another loan's id when this row instead represents
  // a debt-offset (opposite-direction loans cancelling each other out
  // during a friend-level repayment) — see recordRepayment in Loans.gs.
  // transfer_entry_id (added 2026-09-23, self-heals via
  // ensureSettlementsTransferEntryColumn_ in Loans.gs): set on a real
  // (non-offset) settlement row to the id of a parallel `type: transfer`
  // Entry representing the real cash applied — several settlement rows
  // from one recordRepayment call (FIFO across more than one loan) can
  // share the same transfer_entry_id, since from the owner's perspective
  // it was one real payment.
  Settlements: ['id', 'loan_id', 'date', 'amount', 'payment_method_id', 'offset_loan_id', 'transfer_entry_id'],
  Budgets: ['id', 'category_id', 'amount', 'currency', 'period_type', 'thresholds', 'name'],
  'Budget Alert Log': ['id', 'budget_id', 'threshold', 'period', 'sent_at'],
  'Budget History': ['id', 'budget_id', 'from_period', 'amount', 'currency', 'category_id', 'ended', 'changed_at'],
  // Not part of the original spec — added after Loans already held real
  // data (self-heals via ensureLoanAlertLogSheet_ in Loans.gs, same
  // pattern as Payors/Recurring Expenses). Same dedup idea as Budget
  // Alert Log: `due_date` alongside `loan_id` means editing a loan's due
  // date to something new is naturally alert-worthy again, without
  // needing a separate "reset" step.
  'Loan Alert Log': ['id', 'loan_id', 'due_date', 'sent_at'],
  // Personal bank loans (2026-10-29, BankLoans.gs): the schedule of installments of a loan; self-heals via ensureLoanInstallmentsSheet_.
  'Loan Installments': ['id', 'loan_id', 'number', 'due_date', 'principal', 'interest', 'fees', 'transfer_entry_id', 'paid_date'],
  // Not part of the original spec — added so budgets and Projections can
  // account for known fixed costs (rent, subscriptions) instead of
  // treating every expense as unpredictable. `day` is the day of the month
  // it occurs (1-31, clamped to each month's real length); `month` (1-12)
  // is only meaningful when frequency is 'yearly'. `active` lets one be
  // paused without deleting its history of use.
  // start_date / end_date (optional YYYY-MM-DD, added 2026-10-05, self-heal in
  // ensureRecurringExpensesSheet_): an item only occurs between them. Ending
  // an item with an end date keeps its past occurrences (pausing via `active`
  // removes them all).
  // trip_id (2026-10-19, self-heal in ensureRecurringExpensesSheet_): a one-time item can be an ESTIMATE
  // inside a trip or event (see Trips.gs). Blank for every other item.
  // variable / match_words (2026-10-19, self-heal in ensureRecurringExpensesSheet_):
  // a monthly item whose amount changes every time (electricity, gas). `amount`
  // is then only the starting estimate; the app uses the average of the last 3
  // payments it can recognise by `match_words` (see RecurringExpenses.gs).
  'Recurring Expenses': ['id', 'category_id', 'description', 'amount', 'currency', 'frequency', 'day', 'month', 'active', 'date', 'start_date', 'end_date', 'variable', 'match_words', 'interval', 'interval_unit', 'trip_id', 'tag_ids', 'payor_id', 'made_month', 'amount_before'],
  // One row per skipped occurrence ("rent waived this month"). `month` is the
  // occurrence's YYYY-MM, so a skip survives the item's day being edited.
  'Recurring Skips': ['id', 'recurring_expense_id', 'month'],
  // One row per signed-in device (2026-10-05). Only a SHA-256 hash of the long
  // random session key is stored, so reading the sheet can't sign anyone in.
  Sessions: ['id', 'token_hash', 'device_name', 'created_at', 'last_used_at'],
  // One row per bank email already handled (Gmail message id). Replaces the
  // per-conversation "Processed" label as the thing that decides what to read,
  // because Gmail groups same-subject emails into one conversation. Pruned after
  // 14 days (the scan only looks back 3).
  'Processed Emails': ['message_id', 'processed_at'],
  // Not part of the original spec — a programmed item (recurring or
  // one-time) can be shared with a friend just like a real expense (see
  // CLAUDE.md). Same shape as Entry Splits, deliberately: it only ever
  // affects Projections math (Programmed/Expected, the Budgets pacing
  // chart, "Programmed this month") — no loans/Entry Splits get created
  // from this table itself; that still only happens when the real
  // transaction is confirmed and split by hand, same as always.
  // Optional starting balances for account-balance tracking, one row per
  // account per currency — self-heals via ensureAccountOpeningBalancesSheet_
  // (Balances.gs). Replaces the older three-column single balance on
  // Payment Methods, which is still read as a fallback.
  'Account Opening Balances': ['id', 'payment_method_id', 'currency', 'amount', 'date', 'as_of', 'not_yet'],
  'Recurring Expense Splits': ['id', 'recurring_expense_id', 'friend_id', 'amount'],
  // Not part of the original spec — lets the owner manually override a
  // category's calculated Projections figure (see Projections.gs) for one
  // specific period, when they know better than the YTD estimate. Deleting
  // the row (via deleteProjectionOverride) is the "reset to calculated"
  // action — there's deliberately no other state to represent "no
  // override," so a missing row always means "use the calculation."
  'Projection Overrides': ['id', 'category_id', 'period_key', 'amount'],
  'Period Templates': ['id', 'name', 'recurrence_rule', 'start_anchor'],
  'Import Batches': ['id', 'filename', 'date', 'row_count'],
  'Parsing Rules': ['id', 'bank_id', 'sender', 'pattern', 'field_mappings'],
  Settings: ['key', 'value'],
  // Not part of the original spec — needed to know which entry a Telegram
  // reply is about, since Telegram only tells us which message_id someone
  // replied to.
  'Telegram Messages': ['message_id', 'entry_id', 'created_at'],
  // Not part of the original spec — an early default-category mechanism.
  // No longer consulted (2026-09-23): category guessing now learns from
  // each entry's `merchant` history instead — see CategoryGuess.gs. The
  // sheet is kept so nothing is orphaned; safe to ignore or delete.
  'Category Keywords': ['id', 'keyword', 'category_name']
};

// Columns that hold a date but must stay plain text (YYYY-MM-DD / YYYY-MM),
// otherwise Sheets silently converts them to its own Date type and every
// string comparison in the API (>=, substring, etc.) breaks.
var DATE_LIKE_COLUMNS = {
  Entries: ['date', 'created_at', 'updated_at'],
  Loans: ['date', 'due_date'],
  'Recurring Expenses': ['date', 'start_date', 'end_date', 'made_month'],
  'Recurring Skips': ['month'],
  Trips: ['start_date', 'end_date'],
  'Processed Emails': ['message_id', 'processed_at'],
  Sessions: ['token_hash', 'created_at', 'last_used_at'],
  Settlements: ['date'],
  'Exchange Rates': ['month'],
  'Budget Alert Log': ['period', 'sent_at'],
  'Budget History': ['from_period', 'changed_at'],
  'Loan Alert Log': ['due_date', 'sent_at'],
  'Loan Installments': ['due_date', 'paid_date'],
  'Import Batches': ['date'],
  'Statement Uploads': ['period_start', 'period_end', 'processed_at'],
  'Projection Overrides': ['period_key']
};

// One-time migration for the Entries sheet from before `created_at`
// existed — setupSpreadsheet() only writes headers to a brand-new tab, so
// a sheet that already has headers never picks up a newly added column on
// its own. Safe to call more than once.
function addCreatedAtColumnToEntries() {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Entries');
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (headers.indexOf('created_at') !== -1) return { done: true, alreadyExisted: true };

  var col = headers.length + 1;
  sheet.getRange(1, col).setValue('created_at').setFontWeight('bold');
  sheet.getRange(1, col, sheet.getMaxRows(), 1).setNumberFormat('@');
  return { done: true, alreadyExisted: false, column: col };
}

// Same idea as addCreatedAtColumnToEntries, for Budgets picking up a
// `currency` column (Phase 4) after the tab was already created empty
// with the Phase-0 header set.
function addCurrencyColumnToBudgets() {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Budgets');
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (headers.indexOf('currency') !== -1) return { done: true, alreadyExisted: true };

  var col = headers.length + 1;
  sheet.getRange(1, col).setValue('currency').setFontWeight('bold');
  return { done: true, alreadyExisted: false, column: col };
}

// Same idea again, for Budgets picking up an optional `name` column —
// blank means "use the category name," same as before this existed.
function addNameColumnToBudgets() {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Budgets');
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  if (headers.indexOf('name') !== -1) return { done: true, alreadyExisted: true };

  var col = headers.length + 1;
  sheet.getRange(1, col).setValue('name').setFontWeight('bold');
  return { done: true, alreadyExisted: false, column: col };
}

function setupSpreadsheet(onProgress) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  // One look at which tabs exist, instead of asking per tab; a tab created just
  // now is known to be empty, so it skips the "already has headers?" reads.
  // (Each Google call costs ~0.1-0.3 s and a fresh install makes dozens of tabs.)
  var existing = {};
  ss.getSheets().forEach(function (sh) { existing[sh.getName()] = true; });
  var names = Object.keys(TABLE_DEFINITIONS);

  names.forEach(function (tabName, i) {
    var isNew = !existing[tabName];
    var sheet = isNew ? ss.insertSheet(tabName) : ss.getSheetByName(tabName);

    var headers = TABLE_DEFINITIONS[tabName];
    var alreadyHasHeaders = false;
    if (!isNew) {
      var firstRowValues = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0];
      alreadyHasHeaders = firstRowValues.join('') !== '';
    }

    if (!alreadyHasHeaders) {
      var headerRange = sheet.getRange(1, 1, 1, headers.length);
      headerRange.setValues([headers]);
      headerRange.setFontWeight('bold');
      sheet.setFrozenRows(1);
    }

    var dateCols = DATE_LIKE_COLUMNS[tabName];
    if (dateCols) {
      dateCols.forEach(function (colName) {
        var colIndex = headers.indexOf(colName) + 1;
        if (colIndex > 0) {
          sheet.getRange(1, colIndex, sheet.getMaxRows(), 1).setNumberFormat('@');
        }
      });
    }
    // Optional: lets a caller (the setup page's progress bar) follow along.
    if (onProgress) onProgress(i + 1, names.length);
  });

  Logger.log('Setup complete. Tabs created: ' + names.join(', '));
}

/**
 * Fills empty tabs with sensible starting values (categories, banks,
 * friends, settings). Safe to re-run — skips any tab that already has
 * rows beyond the header.
 */
function seedStarterData(onProgress) {
  var seeds = [seedCategories, seedBanks, seedFriends, seedSettings, seedCategoryKeywords];
  seeds.forEach(function (seed, i) {
    seed();
    if (onProgress) onProgress(i + 1, seeds.length);
  });
  markAlertBaselineDone_();   // a new copy has nothing old to hide: its first alert is a real one (Notices.gs)
  Logger.log('Starter data seeded.');
}

// A few confident starting points, based on merchants already seen in
// real sample emails. Keep this list short — a wrong guess is worse than
// no guess, since it'd need noticing and correcting. Not used for guessing
// anymore — see CategoryGuess.gs.
function seedCategoryKeywords() {
  seedIfEmpty('Category Keywords', [
    { id: Utilities.getUuid(), keyword: 'rappi', category_name: 'Restaurants' },
    { id: Utilities.getUuid(), keyword: 'plaza vea', category_name: 'Groceries' },
    { id: Utilities.getUuid(), keyword: 'claro', category_name: 'Mobile Phone' }
  ]);
}

function seedIfEmpty(sheetName, rows) {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(sheetName);
  if (!sheet) throw new Error('Run "1. Build sheet tabs" first — missing sheet: ' + sheetName);
  if (sheet.getLastRow() > 1) return;

  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var values = rows.map(function (row) {
    return headers.map(function (h) { return row[h] !== undefined ? row[h] : ''; });
  });
  sheet.getRange(2, 1, values.length, headers.length).setValues(values);
}

var CATEGORY_COLOR_PALETTE = ['#F7C6D9', '#C9E4F7', '#FFE0B2', '#D9F2D9',
  '#E0D9F7', '#FFF3B0', '#F7D9C4', '#D9F7F0'];

// Matches the owner's real category lists (from their previous tracking
// app), with one emoji icon per category so the entry screen can show a
// tappable icon grid instead of a dropdown. Investment/Transfer don't have
// icon sets yet and keep the plain dropdown.
// The starter list for NEW installs. The owner's own copy also has "Annual
// budget" and "AELU" (personal categories, not offered to new users) and had
// "Savings" / "Loan" until the 2026-10-13 cleanup (adminMigrateCategories).
var EXPENSE_CATEGORIES = [
  ['Car', '🚗'], ['Travel', '✈️'],
  ['Restaurants', '🍽️'], ['Family & Personal', '👪'], ['Entertainment', '🎭'],
  ['Home', '🏠'], ['Shopping', '🛍️'], ['Healthcare', '🏥'], ['Other', '📦'],
  ['Transport', '🚌'], ['Groceries', '🛒'], ['Education', '🎓'],
  ['Gifts', '🎁'], ['Work', '💼'],
  ['Party', '🎉'], ['Mobile Phone', '📱'], ['Donations', '🤲'],
  ['Credit card', '💳'], ['Gym', '🏋️'], ['Sports', '⚽'],
  ['Psychologist', '🧠'], ['AI', '🤖']
];

var INCOME_CATEGORIES = [
  ['Other', '📦'], ['Gifts', '🎁'], ['Business', '👔'], ['Salary', '💰'],
  ['Insurance Payout', '🛡️'], ['Parental Leave', '👶'],
  ['Extra Income', '💵'], ['Savings return', '🪙'], ['Sales', '🏷️']
];

function seedCategories() {
  var cats = [];
  function addCatsWithIcons(list, type) {
    list.forEach(function (c, i) {
      cats.push({
        id: Utilities.getUuid(), name: c[0], type: type, icon: c[1],
        color: CATEGORY_COLOR_PALETTE[i % CATEGORY_COLOR_PALETTE.length], parent_id: '',
        key: categoryKeyFromName_(c[0])
      });
    });
  }
  function addCats(names, type) {
    names.forEach(function (name) {
      cats.push({ id: Utilities.getUuid(), name: name, type: type, icon: '', color: '', parent_id: '', key: categoryKeyFromName_(name) });
    });
  }

  // A copy made by the installer starts with the short starter lists (Profile.gs); the owner's copy keeps his own long one.
  var friend = isFriendCopy_();
  addCatsWithIcons(friend ? STARTER_EXPENSE_CATEGORIES_ : EXPENSE_CATEGORIES, 'expense');
  addCatsWithIcons(friend ? STARTER_INCOME_CATEGORIES_ : INCOME_CATEGORIES, 'income');
  addCats(['Contribution', 'Withdrawal'], 'investment');
  addCats(['Between Accounts'], 'transfer');

  seedIfEmpty('Categories', cats);
}

/**
 * Replaces whatever categories of the given type currently exist with the
 * given (name, icon) list, assigning colors from the shared palette.
 * Categories of every other type are left untouched.
 */
function resetCategoriesForType(type, list) {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Categories');
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var typeIdx = headers.indexOf('type');
  var lastRow = sheet.getLastRow();
  var data = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, headers.length).getValues() : [];

  var keep = data.filter(function (row) { return row[typeIdx] !== type; });

  var newRows = list.map(function (c, i) {
    var obj = { id: Utilities.getUuid(), name: c[0], type: type, icon: c[1],
      color: CATEGORY_COLOR_PALETTE[i % CATEGORY_COLOR_PALETTE.length], parent_id: '', key: categoryKeyFromName_(c[0]) };
    return headers.map(function (h) { return obj[h] !== undefined ? obj[h] : ''; });   // as wide as the sheet
  });

  var allRows = keep.concat(newRows);

  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, headers.length).clearContent();
  }
  if (allRows.length) {
    sheet.getRange(2, 1, allRows.length, headers.length).setValues(allRows);
  }
  Logger.log(type + ' categories reset: ' + newRows.length + ' categories, ' + keep.length + ' other rows kept.');
}

function resetExpenseCategories() {
  resetCategoriesForType('expense', EXPENSE_CATEGORIES);
}

function resetIncomeCategories() {
  resetCategoriesForType('income', INCOME_CATEGORIES);
}

var BANK_NAMES = ['BCP', 'Interbank', 'Diners', 'SIP', 'Yape', 'Plin'];

function seedBanks() {
  // An installer copy starts with the Peruvian banks a new person is most likely to use (Accounts.gs), not the owner's own list.
  var names = isFriendCopy_() ? bankCatalogNames_() : BANK_NAMES;
  seedIfEmpty('Banks', names.map(function (name) {
    return { id: Utilities.getUuid(), name: name };
  }));
}

/**
 * Replaces the Banks list with the real set the owner actually uses. Safe
 * to run any time — nothing currently references a Bank by id, since
 * Payment Methods' bank_id was never populated during Phase 1.
 */
function resetBanks() {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Banks');
  var lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, sheet.getLastColumn()).clearContent();
  }
  var rows = BANK_NAMES.map(function (name) { return [Utilities.getUuid(), name]; });
  sheet.getRange(2, 1, rows.length, 2).setValues(rows);
  Logger.log('Banks reset: ' + BANK_NAMES.join(', '));
}

/**
 * Matches each existing Payment Method's nickname to a Bank by name and
 * fills in bank_id — needed for Phase 2 email parsing to match a
 * transaction to the right payment method by bank + last_4.
 */
function linkPaymentMethodsToBanks() {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var banks = getAllRows('Banks');
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Payment Methods');
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  var nicknameCol = headers.indexOf('nickname');
  var bankIdCol = headers.indexOf('bank_id');
  var rows = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var linked = 0;

  rows.forEach(function (row, i) {
    if (row[bankIdCol]) return;
    var nickname = String(row[nicknameCol]).toLowerCase();
    var match = banks.find(function (b) { return nickname.indexOf(String(b.name).toLowerCase()) !== -1; });
    if (match) {
      sheet.getRange(2 + i, bankIdCol + 1).setValue(match.id);
      linked++;
    }
  });
  Logger.log('Linked ' + linked + ' payment method(s) to a bank.');
}

function seedFriends() {
  // The three sample friends are only for the owner's own copy and for tests. A copy made by the installer
  // (FEATURES present) starts with no friends: a real person must not see made-up ones.
  if (isFriendCopy_()) return;
  var names = ['Ana', 'Ben Ray', 'Eva Ray'];
  seedIfEmpty('Friends', names.map(function (name) {
    return { id: Utilities.getUuid(), name: name, notes: '' };
  }));
}

function seedSettings() {
  var rows = [
    { key: 'default_currency', value: 'PEN' },
    { key: 'language', value: 'en' },
    { key: 'alert_thresholds', value: '50,80,100' },
    { key: 'notification_channel', value: '' },
    { key: 'notification_target', value: '' }
  ];
  // A new person's copy gets the defaults that are not the owner's habits (PersonDefaults.gs, owner 2026-11-16).
  if (isFriendCopy_()) rows.push({ key: NEW_PERSON_DEFAULTS_SETTING_, value: 'yes' });
  if (isFriendCopy_()) rows.push({ key: STARTER_LIST_SETTING_, value: 'broad' });   // it starts with the broad categories (Profile.gs)
  rows = rows.concat(companyCopySeedRows_());   // a company copy built with the COMPANY_COPY property (CompanyCopy.gs)
  seedIfEmpty('Settings', rows);
}
