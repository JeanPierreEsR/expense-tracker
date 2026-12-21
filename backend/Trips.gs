/**
 * Trips & events (2026-10-19) — a named period (a trip to Cusco, a friend's
 * birthday) that expenses can be linked to, so the whole cost can be seen in one
 * place: before, during and after. See specs/trips-events.md.
 *
 * It is only a lens. An expense keeps its own date (the day it was paid), its
 * category, tags, budgets and account balance exactly as before; linking it to a
 * trip adds a `trip_id` on the entry and nothing else changes. One trip per entry.
 * Only the owner's share of an EXPENSE counts (principles 1, 2 and 4) — loans,
 * settlements, transfers, investments and income never do.
 */

var TRIP_KINDS_ = { trip: true, event: true };

// The tab is newer than setupSpreadsheet() — it creates itself on first use,
// same pattern as ensurePayorsSheet_. The date columns are plain text so Sheets
// never turns "2026-12-01" into a Date (see DATE_LIKE_COLUMNS in Setup.gs).
var tripsColumnsChecked_ = false;   // per execution: the column check reads the header row once

function ensureTripsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Trips')) {
    if (!tripsColumnsChecked_) {
      tripsColumnsChecked_ = true;
      ensureColumn_('Trips', 'alert_thresholds');   // a tab made before the alerts existed
      ensureColumn_('Trips', 'currency');           // ... and before each trip had its own currency
      ensureColumn_('Trips', 'in_budgets');         // ... and before "In my budgets" (2026-11-14)
      ensureColumn_('Trips', 'group_size');         // ... and before the group's head count (2026-11-15)
      ensureColumn_('Trips', 'debt_currency');      // ... and before the group's debt currencies (2026-12-09)
    }
    return;
  }
  var sheet = ss.insertSheet('Trips');
  var headers = TABLE_DEFINITIONS['Trips'];
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
  DATE_LIKE_COLUMNS['Trips'].forEach(function (colName) {
    sheet.getRange(1, headers.indexOf(colName) + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
}

// Entries from before this feature have no trip_id column; it is appended the
// first time a link is written (same self-heal as merchant / to_payment_method_id).
function ensureEntriesTripColumn_() {
  ensureColumn_('Entries', 'trip_id');
}

function getTripRows_() {
  ensureTripsSheet_();
  var rows = getAllRowsCached_('Trips');
  // "In my budgets" typed by hand as NONE / None means none (Ingrid, 2026-11-15: it counted as usual).
  rows.forEach(function (t) { if (String(t.in_budgets || '').trim().toLowerCase() === TRIP_BUDGETS_NONE_) t.in_budgets = TRIP_BUDGETS_NONE_; });
  // Debt currencies typed by hand ("usd pen") reach every screen tidied: "USD,PEN" (testers 2.109).
  rows.forEach(function (t) { if (t.debt_currency) t.debt_currency = tripDebtCurrencies_(t).join(','); });
  return rows;
}

function tripById_(id) {
  var found = null;
  getTripRows_().forEach(function (t) { if (t.id === id) found = t; });
  return found;
}

// A trip id the owner may link an entry to — an unknown or blank one means "none".
function validTripIdOrBlank_(id) {
  id = String(id || '');
  return id && tripById_(id) ? id : '';
}

// A Programmed item may carry a trip only when the trip exists and the item is an
// expense (an income category never belongs to a trip). Anything else = none.
function tripIdForProgrammed_(tripId, categoryId) {
  var id = validTripIdOrBlank_(tripId);
  if (!id) return '';
  var cat = rowsById_(getAllRows('Categories'))[categoryId];
  return cat && cat.type === 'expense' ? id : '';
}

function isIsoDate_(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00Z').getTime());
}

// Checks and tidies what the form sent; throws a plain-language error.
function cleanTripInput_(p) {
  var name = String(p.name || '').trim();
  if (!name) throw new Error(tr_('err.enterName'));
  var kind = TRIP_KINDS_[p.kind] ? p.kind : 'trip';
  var start = String(p.start_date || '').trim();
  var end = String(p.end_date || '').trim() || start;
  if (!isIsoDate_(start) || !isIsoDate_(end)) throw new Error(tr_('trip.errDates'));
  if (end < start) throw new Error(tr_('trip.errEndBeforeStart'));
  // The trip's own currency (3 letters). Blank = follow budget_currency (older callers) or the main currency.
  var currencyRaw = String(p.currency || p.budget_currency || '').trim().toUpperCase();
  if (currencyRaw && !/^[A-Z]{3}$/.test(currencyRaw)) throw new Error(tr_('err.currencyCode'));
  var amountRaw = p.budget_amount;
  var amount = '';
  if (amountRaw !== undefined && amountRaw !== null && String(amountRaw).trim() !== '') {
    var n = Number(amountRaw);
    if (!isFinite(n) || n <= 0) throw new Error(tr_('trip.errBudget'));
    amount = n;
  }
  // A budget is always in the trip's currency.
  var currency = currencyRaw || (amount !== '' ? homeCurrency_() : '');
  // Alert percentages (only meaningful with a budget). Blank = the usual budget ones; anything else is checked.
  var thresholdsRaw = String(p.alert_thresholds === undefined || p.alert_thresholds === null ? '' : p.alert_thresholds).trim();
  var thresholds = amount !== '' && thresholdsRaw !== '' ? normalizeBudgetThresholds_(thresholdsRaw) : '';
  var out = {
    name: name, kind: kind, start_date: start, end_date: end,
    emoji: String(p.emoji || '').trim(), budget_amount: amount, budget_currency: amount !== '' ? currency : '',
    alert_thresholds: thresholds, currency: currency
  };
  // Left out when the caller did not send it (an older screen), so an edit keeps what was chosen.
  if (p.in_budgets !== undefined && p.in_budgets !== null) out.in_budgets = cleanTripInBudgets_(p.in_budgets);
  // The currencies the group's debts are kept in, comma-separated, the first one = what any other converts into ('' = each
  // expense's own); left out when not sent, like in_budgets.
  if (p.debt_currency !== undefined && p.debt_currency !== null) {
    // Commas or spaces, any case, each once ("usd pen" typed by hand in the Sheet came back as one code and blocked every later
    // save); a code the app does not know is refused by name (it was kept and silently never converted; testers 2.109).
    var debtCurs = tripDebtCurrencyList_(p.debt_currency);
    var home = homeCurrency_();
    debtCurs.forEach(function (c) {
      if (!/^[A-Z]{3}$/.test(c)) throw new Error(tr_('trip.errDebtCurrency', { code: c }));
      if (c !== home && !isKnownCurrencyCode_(c)) throw new Error(tr_('trip.errDebtCurrency', { code: c }));
    });
    out.debt_currency = debtCurs.join(',');
  }
  return out;
}

// "In my budgets" (owner, 2026-11-14): '' = as usual (each expense counts in its category's budgets), 'none' = left out of every
// budget, else the comma-separated ids of the only budgets its expenses count in, whatever their category.
function cleanTripInBudgets_(raw) {
  var text = String(raw).trim();
  if (!text) return '';
  if (text.toLowerCase() === TRIP_BUDGETS_NONE_) return TRIP_BUDGETS_NONE_;
  var present = {};
  getAllRows('Budgets').forEach(function (b) { present[String(b.id)] = true; });
  var seen = {}, ids = [];
  text.split(',').forEach(function (id) { id = id.trim(); if (id && present[id] && !seen[id]) { seen[id] = true; ids.push(id); } });
  if (!ids.length) throw new Error(tr_('trip.errInBudgets'));
  return ids.join(',');
}

var TRIP_BUDGETS_NONE_ = 'none';

// trip id -> where its expenses count in budgets, only for trips that are not "as usual": {} = in none, { budgetId: true } = only
// those. A list whose budgets were all deleted counts as usual again (the trip pop-up says so: listTrips' in_budgets_lost).
function tripBudgetRoutes_(budgets) {
  var routes = {};
  var trips = getTripRows_().filter(function (t) { return String(t.in_budgets || '').trim(); });
  if (!trips.length) return routes;   // no trip is "not as usual": Budgets need not be read (speed, 2026-11-21)
  var present = {};
  (budgets || getAllRows('Budgets')).forEach(function (b) { present[String(b.id)] = true; });
  trips.forEach(function (t) {
    var raw = String(t.in_budgets || '').trim();
    if (!raw) return;
    if (raw === TRIP_BUDGETS_NONE_) { routes[t.id] = { route: {}, name: t.name }; return; }
    var set = {}, any = false;
    raw.split(',').forEach(function (id) { id = id.trim(); if (present[id]) { set[id] = true; any = true; } });
    if (any) routes[t.id] = { route: set, name: t.name };
  });
  return routes;
}

function addTrip(payload) {
  ensureTripsSheet_();
  var trip = cleanTripInput_(payload || {});
  trip.id = Utilities.getUuid();
  appendRowObject('Trips', trip);
  ensureTripGroupFriend_(trip);
  return trip;
}

// A new trip saved from the Trips list opens at once on its own screen with "Find expenses in these dates" open (owner, 2026-11-14:
// save → link took ~16 s as four calls one after another). `_open` = { lookBack }: the same answer brings the trip's screen and the
// finder's list, so the phone needs this ONE call. A failure there never undoes the save: the phone then loads them itself.
function addTripAndOpen_(payload) {
  var open = payload && payload._open;
  if (payload) delete payload._open;
  var trip = addTrip(payload);
  if (!open) return trip;
  var out = {};
  Object.keys(trip).forEach(function (k) { out[k] = trip[k]; });
  try {
    // (both read Entries: inside one memory they read each sheet once, as a get… action does)
    out.opened = withRowsMemo_(function () {
      return { detail: getTripDetail({ id: trip.id }), found: findTripCandidates({ id: trip.id, lookBack: open.lookBack }) };
    });
  } catch (e) { /* the phone loads them itself */ }
  return out;
}

function updateTrip(payload) {
  ensureTripsSheet_();
  var sheet = getSheet('Trips');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload.id);
  if (rowIndex === -1) throw new Error(tr_('trip.notFound'));
  var clean = cleanTripInput_(payload);
  var before = tripById_(String(payload.id)) || {};
  withWriteBatch_(function () {
    Object.keys(clean).forEach(function (key) { setCellByRow_(sheet, headers, rowIndex, key, clean[key]); });
  });
  clean.id = payload.id;
  renameTripGroupFriend_(clean, payload.id);
  // A new debt currency (or back to each expense's own): the group's debts not repaid yet follow it.
  if (clean.debt_currency !== undefined && clean.debt_currency !== tripDebtCurrencies_(before).join(',')) refreshTripGroupDebts_(tripById_(String(payload.id)) || clean);
  return clean;
}

// How many people share the trip's group (the owner included), the number an Equal split with the group starts at next time
// (owner, 2026-11-15). Each expense may still use another number; the phone sends it with the save (saveEntryAll
// `trip_group_size`) only when it differs from what is stored. Whole numbers 2-99; anything else is ignored.
function setTripGroupSize_(tripId, size) {
  var n = Math.round(Number(size));
  if (!tripId || !isFinite(n) || n < 2 || n > 99) return;
  ensureTripsSheet_();
  var sheet = getSheet('Trips');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, String(tripId));
  if (rowIndex === -1) return;
  setCellByRow_(sheet, headers, rowIndex, 'group_size', n);
}

// Deleting a trip never deletes expenses: they just stop belonging to it.
function deleteTrip(payload) {
  ensureTripsSheet_();
  var id = String(payload.id || '');
  var trip = tripById_(id);
  if (!trip) throw new Error(tr_('trip.notFound'));
  var entrySheet = getSheet('Entries');
  var entryHeaders = getHeaders(entrySheet);
  var col = entryHeaders.indexOf('trip_id');
  withWriteBatch_(function () {
    if (col !== -1 && entrySheet.getLastRow() >= 2) {
      var values = entrySheet.getRange(2, col + 1, entrySheet.getLastRow() - 1, 1).getValues();
      values.forEach(function (row, i) {
        if (String(row[0]) === id) setCellByRow_(entrySheet, entryHeaders, i + 2, 'trip_id', '');
      });
    }
    // Estimates (one-time Programmed items) in this trip stay, just unlinked.
    ensureRecurringExpensesSheet_();
    var recSheet = getSheet('Recurring Expenses');
    var recHeaders = getHeaders(recSheet);
    var recCol = recHeaders.indexOf('trip_id');
    if (recCol !== -1 && recSheet.getLastRow() >= 2) {
      recSheet.getRange(2, recCol + 1, recSheet.getLastRow() - 1, 1).getValues().forEach(function (row, i) {
        if (String(row[0]) === id) setCellByRow_(recSheet, recHeaders, i + 2, 'trip_id', '');
      });
    }
    releaseTripGroupFriend_(id);
    deleteRowsWhere_('Trips', function (row) { return row.id === id; });
    deleteRowsWhere_('Budget Alert Log', function (r) { return r.budget_id === id && r.period === TRIP_ALERT_PERIOD_; });
  });
  return { done: true };
}

// Several trips / events at once (More → Trips & events → Edit, owner's request 2026-11-03): what deleteTrip does, for all of them in ONE pass over the
// sheets. Expenses and estimates are never deleted, only unlinked; each trip's group friend is released (deleted when it has no loans); the trips' budget
// alert history goes. Answers { deleted: [{id,name}], missing: [ids already gone] }.
function deleteTrips(payload) {
  ensureTripsSheet_();
  var ids = [], seen = {};
  ((payload && payload.ids) || []).forEach(function (id) { id = String(id || ''); if (id && !seen[id]) { seen[id] = true; ids.push(id); } });
  var out = { deleted: [], missing: [], groupsKept: [] };
  if (!ids.length) return out;
  var byId = {};
  getAllRows('Trips').forEach(function (t) { byId[String(t.id)] = t; });
  var want = {};
  ids.forEach(function (id) {
    if (byId[id]) { want[id] = true; out.deleted.push({ id: id, name: String(byId[id].name || '') }); }
    else out.missing.push(id);
  });
  if (!out.deleted.length) return out;
  var unlink = function (sheetName, ensure) {
    if (ensure) ensure();
    var sheet = getSheet(sheetName);
    var headers = getHeaders(sheet);
    var col = headers.indexOf('trip_id');
    if (col === -1 || sheet.getLastRow() < 2) return;
    sheet.getRange(2, col + 1, sheet.getLastRow() - 1, 1).getValues().forEach(function (row, i) {
      if (want[String(row[0])] === true) setCellByRow_(sheet, headers, i + 2, 'trip_id', '');
    });
  };
  withWriteBatch_(function () {
    unlink('Entries');
    unlink('Recurring Expenses', ensureRecurringExpensesSheet_);   // estimates (one-time Programmed items) stay, just unlinked
    out.deleted.forEach(function (d) {
      var released = releaseTripGroupFriend_(d.id);
      if (released && released.kept) out.groupsKept.push({ trip: d.name, friend: released.name });
    });
    deleteRowsWhere_('Trips', function (row) { return want[String(row.id)] === true; });
    deleteRowsWhere_('Budget Alert Log', function (r) { return want[String(r.budget_id)] === true && r.period === TRIP_ALERT_PERIOD_; });
  });
  return out;
}

// The confirmed expenses linked to trips (all trips, or one), each with the
// owner's share in the main currency. Entries with no usable rate are counted
// in `missingRate` instead of silently dropped.
function tripExpenseRows_(onlyTripId) {
  var splitSum = {};
  getAllRows('Entry Splits').forEach(function (s) {
    splitSum[s.entry_id] = (splitSum[s.entry_id] || 0) + Number(s.amount);
  });
  var rows = [];
  getAllRows('Entries').forEach(function (e) {
    if (e.status !== 'confirmed' || e.type !== 'expense' || !e.trip_id) return;
    if (onlyTripId && e.trip_id !== onlyTripId) return;
    var own = ownShareOf_(e.amount, splitSum[e.id]);
    var rate = getRateForEntryCurrency_(e.currency, e.date);
    rows.push({
      entry: e, own: own, currency: e.currency,
      paidCurrency: Number(e.paid_amount) > 0 ? String(e.paid_currency || '') : '',   // a trip in what was paid uses that figure (Charges.gs)
      paidOwn: Number(e.paid_amount) > 0 ? Number(e.paid_amount) * own / Number(e.amount) : 0,
      ownMain: rate == null ? null : own * rate,
      full: Number(e.amount), fullMain: rate == null ? null : Number(e.amount) * rate
    });
  });
  return rows;
}

// ESTIMATES: the one-time Programmed items linked to trips that nothing has paid yet,
// each at the owner's own share. An item stops being an estimate as soon as a real
// confirmed entry pays it by the usual rule (same category, ~10% of the share, within
// the day window — or an explicit "Mark as paid" link; entryMatchesRecurringOccurrence_).
// `paidBy` is that entry, so the trip screen can offer to add it to the trip when it is
// not part of it yet (nothing is linked without the owner's tap).
function tripEstimateRows_(onlyTripId) {
  ensureRecurringExpensesSheet_();
  var items = getRecurringExpenseRows_().filter(function (r) {
    return r.trip_id && normalizeRecurringFrequency_(r.frequency) === 'once' && String(r.active) !== 'false' &&
      r.date && (!onlyTripId || r.trip_id === onlyTripId);
  });
  if (!items.length) return [];

  var splitSums = getRecurringExpenseSplitSums_();
  var entrySplitSum = {};
  getAllRows('Entry Splits').forEach(function (s) {
    entrySplitSum[s.entry_id] = (entrySplitSum[s.entry_id] || 0) + Number(s.amount);
  });
  var confirmed = getAllRows('Entries').filter(function (e) { return e.status === 'confirmed' && e.type === 'expense'; });
  var categoryById = rowsById_(getAllRows('Categories'));

  return items.map(function (r) {
    var paidBy = null;
    confirmed.some(function (e) {
      if (e.recurring_expense_id && e.recurring_expense_id !== r.id) return false;
      if (e.category_id !== r.category_id && e.recurring_expense_id !== r.id) return false;
      if (!entryMatchesRecurringOccurrence_(e, r, [r.date], entrySplitSum, splitSums)) return false;
      paidBy = e;
      return true;
    });
    var currency = r.currency || homeCurrency_();
    var own = recurringOwnAmount_(r, splitSums);
    var rate = getRateForEntryCurrency_(currency, r.date);
    var cat = categoryById[r.category_id];
    return {
      item: r, paidBy: paidBy, own: own, currency: currency, date: r.date,
      ownMain: rate == null ? null : own * rate,
      category: cat || null
    };
  });
}

// The currency a trip is shown in: its own, else the one its budget was set in (older trips), else the main one.
// All the "...Main" fields below (spentMain, totalMain, amount_main…) are in THIS currency, kept under their
// old names so nothing that reads them had to change.
function tripCurrency_(t) {
  return String(t.currency || t.budget_currency || '').toUpperCase() || homeCurrency_();
}

// A row's owner's-share in `cur`: exactly what was paid when it is already in `cur` (no rate needed),
// otherwise through the main currency at the rates on file around that row's own month. Null when a
// needed rate is missing (the row is then counted in `missingRate`, never silently dropped).
function tripAmountIn_(cur, r) {
  if (r.currency === cur) return r.own;
  if (r.paidCurrency === cur) return r.paidOwn;
  if (r.ownMain == null) return null;
  if (cur === homeCurrency_()) return r.ownMain;
  var rate = rateToMain_(buildRatesByCurrency_(), cur, String(tripRowDate_(r)).substring(0, 7));
  return rate == null || !(rate > 0) ? null : r.ownMain / rate;
}

// The exchange rate a row is waiting for, as { currency, month } — or null when it needs none. Mirrors
// tripAmountIn_: first the row's own currency into the main one, then the main one into the trip's currency.
function tripRateNeed_(cur, r) {
  if (r.currency === cur) return null;
  var month = String(tripRowDate_(r)).substring(0, 7);
  if (r.ownMain == null) return { currency: r.currency, month: month };
  if (cur === homeCurrency_()) return null;
  var rate = rateToMain_(buildRatesByCurrency_(), cur, month);
  return rate == null || !(rate > 0) ? { currency: cur, month: month } : null;
}

// Rows of both kinds share what the totals need: when (date), which category, and the
// owner's share in its own currency and in the main currency.
function tripRowDate_(r) { return r.entry ? r.entry.date : r.date; }
function tripRowCategory_(r) { return r.entry ? r.entry.category_id : r.item.category_id; }

// Real payments plus the estimates nothing has paid yet. Estimates whose payment exists but
// is not part of the trip are NOT counted (the payment would be, once the owner adds it).
function tripAllRows_(onlyTripId) {
  var real = tripExpenseRows_(onlyTripId);
  var estimates = tripEstimateRows_(onlyTripId).filter(function (e) { return !e.paidBy; });
  return real.concat(estimates.map(function (e) { e.isEstimate = true; return e; }));
}

// For the Trips & events list: every trip with its running total (real + estimated), in its own currency.
function listTrips() {
  var trips = getTripRows_().map(function (t) { return Object.assign({}, t); });
  var routes = tripBudgetRoutes_();
  var annual = Object.keys(routes).length ? annualTripsFromRoutes_(routes) : {};
  var byTrip = {};
  tripAllRows_(null).forEach(function (r) {
    var id = r.entry ? r.entry.trip_id : r.item.trip_id;
    (byTrip[id] = byTrip[id] || []).push(r);
  });
  trips.forEach(function (t) {
    var cur = tripCurrency_(t);
    var rows = byTrip[t.id] || [];
    var total = 0, estimated = 0;
    rows.forEach(function (r) {
      var amount = tripAmountIn_(cur, r);
      if (amount == null) return;
      total += amount;
      if (r.isEstimate) estimated += amount;
    });
    t.cur = cur;
    t.entryCount = rows.filter(function (r) { return !r.isEstimate; }).length;
    t.estimateCount = rows.filter(function (r) { return r.isEstimate; }).length;
    t.spentMain = total;
    t.estimatedMain = estimated;
    t.budgetSpent = Number(t.budget_amount) > 0 ? total : null;
    // "In my budgets" named budgets that were all deleted since: it counts as usual again, and the pop-up says so.
    var inBudgets = String(t.in_budgets || '').trim();
    t.in_budgets_lost = !!inBudgets && inBudgets !== TRIP_BUDGETS_NONE_ && !routes[t.id];
    t.counts_annual = annual[t.id] === true;   // its expenses show the Annual pill on the phone (annualTripIdSet_, AnnualTag.gs)
  });
  return trips;
}

// One trip's full picture, in the trip's own currency: totals before / during / after, by category, by day,
// the estimates still waiting, and payments that settled an estimate but are not in the trip.
function getTripDetail(payload) {
  ensureTripsSheet_();
  var trip = tripById_(String(payload.id || ''));
  if (!trip) throw new Error(tr_('trip.notFound'));
  var cur = tripCurrency_(trip);
  var rows = tripAllRows_(trip.id);
  var categoryById = rowsById_(getAllRows('Categories'));

  var phases = { before: 0, during: 0, after: 0 };
  var total = 0, estimated = 0, missingRate = 0, realCount = 0;
  var needs = {};   // currency -> { currency, month (earliest), count }
  var byCategory = {};
  var byDay = {};
  var estimates = [];
  var today = formatCalendarDate_(new Date());
  rows.forEach(function (r) {
    if (!r.isEstimate) realCount++;
    var amount = tripAmountIn_(cur, r);
    if (r.isEstimate) {
      var cat = r.category;
      estimates.push({
        id: r.item.id, description: r.item.description || '', date: r.date, category_id: r.item.category_id || '',
        category_name: cat ? categoryLabel_(cat) : tr_('label.unknownCategory'), category_icon: cat ? cat.icon : '',
        amount: r.own, currency: r.currency, own_main: amount, overdue: r.date < today
      });
    }
    if (amount == null) {
      missingRate++;
      var need = tripRateNeed_(cur, r);
      if (need) {
        var n = needs[need.currency] || (needs[need.currency] = { currency: need.currency, month: need.month, count: 0 });
        n.count++;
        if (need.month < n.month) n.month = need.month;
      }
      return;
    }
    var d = tripRowDate_(r);
    var phase = d < trip.start_date ? 'before' : (d > trip.end_date ? 'after' : 'during');
    phases[phase] += amount;
    total += amount;
    if (r.isEstimate) estimated += amount;
    addToBucket_(byCategory, tripRowCategory_(r), amount, categoryById);
    byDay[d] = (byDay[d] || 0) + amount;
  });
  estimates.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });

  // An estimate settled by a payment that is not part of this trip yet: offer it, never link on its own.
  var unlinkedPayments = [];
  tripEstimateRows_(trip.id).forEach(function (e) {
    if (!e.paidBy || e.paidBy.trip_id) return;
    unlinkedPayments.push({
      item_description: e.item.description || '',
      entry: {
        id: e.paidBy.id, date: e.paidBy.date, description: e.paidBy.description || '',
        amount: Number(e.paidBy.amount), currency: e.paidBy.currency
      }
    });
  });

  // Group debts waiting for a rate to move into the trip's debt currency are asked for the same way.
  var group = tripGroupBalance_(trip, cur);
  (group.waiting || []).forEach(function (need) {
    var n = needs[need.currency] || (needs[need.currency] = { currency: need.currency, month: need.month, count: 0 });
    n.count += need.count || 1;
    if (need.month < n.month) n.month = need.month;
  });

  return {
    trip: trip,
    currency: cur,
    purchaseRates: tripPurchaseRates_(trip.id),
    totalMain: total,
    estimatedMain: estimated,
    before: phases.before, during: phases.during, after: phases.after,
    entryCount: realCount,
    missingRate: missingRate,
    // One line per currency, at its EARLIEST month: a rate set there covers every later month, so the
    // list shrinks as the person fills it in (never one prompt per expense).
    missingRates: Object.keys(needs).sort().map(function (c) { return needs[c]; }),
    budgetSpent: Number(trip.budget_amount) > 0 ? total : null,
    byCategory: bucketToList_(byCategory, total, tr_('report.uncategorized')),
    byDay: Object.keys(byDay).sort().map(function (d) { return { date: d, amount_main: byDay[d] }; }),
    estimates: estimates,
    unlinkedPayments: unlinkedPayments,
    group: group
  };
}

// "Rates from your purchases" (owner, 2026-12-09): for the trip's expenses with a listed price in one currency and a charge in
// another (Charges.gs: paid_amount / paid_currency = listed, amount / currency = charged), one line per pair of currencies with the
// totals of both, so the phone shows total listed / total charged (bigger purchases weigh more). Shown only; nothing uses it.
// A purchase still waiting for its charge is left out.
function tripPurchaseRates_(tripId) {
  var pairs = {};
  tripExpenseRows_(tripId).forEach(function (r) {
    var e = r.entry;
    var listed = Number(e.paid_amount), charged = Number(e.amount);
    var listedCur = String(e.paid_currency || '').toUpperCase(), chargedCur = String(e.currency || '').toUpperCase();
    if (String(e.charge_pending || '') === '1' || !(listed > 0) || !(charged > 0) || !listedCur || listedCur === chargedCur) return;
    var key = listedCur + '>' + chargedCur;
    var p = pairs[key] || (pairs[key] = { listed_currency: listedCur, charged_currency: chargedCur, listed: 0, charged: 0, count: 0 });
    p.listed += listed;
    p.charged += charged;
    p.count++;
  });
  return Object.keys(pairs).sort().map(function (k) {
    var p = pairs[k];
    p.listed = Math.round(p.listed * 100) / 100;
    p.charged = Math.round(p.charged * 100) / 100;
    return p;
  });
}

// ---- Suggestions by date (always confirmed by the owner; nothing links on its own) ----

// First-use Trips practice: its trip and its expense are named like this (both languages). Every cleanup below only ever touches these names.
function isPracticeTrip_(t) {
  return /^(Practice trip|Viaje de pr\u00e1ctica)$/.test(String((t && t.name) || '').trim());
}
function isPracticeTripExpense_(e) {
  return /^(Practice trip expense|Gasto de viaje de pr\u00e1ctica)$/.test(String((e && e.description) || '').trim());
}

// The trips/events whose dates include `date` (YYYY-MM-DD). The practice trip never counts: a suggestion ("Will be linked to...",
// the review queue's pre-selected trip, Telegram's default link, "repayment" with no name) must not point a REAL entry at it, and it
// must not make a real trip ambiguous (two covering one date = no guess).
function tripsCoveringDate_(date, trips) {
  var d = String(date || '');
  return (trips || getTripRows_()).filter(function (t) { return !isPracticeTrip_(t) && d >= t.start_date && d <= t.end_date; });
}

// The one trip a date points to — or '' when none or SEVERAL cover it (never guess between two).
function suggestedTripIdForDate_(date, trips) {
  var found = tripsCoveringDate_(date, trips);
  return found.length === 1 ? found[0].id : '';
}

// "Find expenses in these dates": confirmed expenses that fall inside the trip's dates and
// belong to no trip yet. Only a list — the owner ticks which ones to add (linkEntriesToTrip).
var TRIP_CANDIDATE_LIMIT_ = 300;

function findTripCandidates(payload) {
  ensureTripsSheet_();
  var trip = tripById_(String(payload.id || ''));
  if (!trip) throw new Error(tr_('trip.notFound'));
  var splitSum = {};
  getAllRows('Entry Splits').forEach(function (s) {
    splitSum[s.entry_id] = (splitSum[s.entry_id] || 0) + Number(s.amount);
  });
  var categoryById = rowsById_(getAllRows('Categories'));
  // `lookBack` (months, up to 24): also list expenses paid before the trip starts — a flight bought months
  // ahead is dated the day it was paid (see the dating rule), which is outside the trip's own dates.
  var lookBack = Math.max(0, Math.min(24, Math.floor(Number(payload.lookBack) || 0)));
  var from = trip.start_date;
  if (lookBack) {
    var y = Number(from.substring(0, 4)), m = Number(from.substring(5, 7)) - lookBack;
    while (m < 1) { m += 12; y--; }
    from = y + '-' + (m < 10 ? '0' : '') + m + '-' + from.substring(8, 10);
  }
  var found = getAllRows('Entries').filter(function (e) {
    return e.status === 'confirmed' && e.type === 'expense' && !e.trip_id &&
      e.date >= from && e.date <= trip.end_date;
  }).sort(function (a, b) {
    // The trip's own dates first (oldest first); then, only when looking back, the nearest earlier ones first,
    // so the 300-row cap never cuts off the expenses inside the trip.
    var aBefore = a.date < trip.start_date, bBefore = b.date < trip.start_date;
    if (aBefore !== bBefore) return aBefore ? 1 : -1;
    if (aBefore) return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0);
    return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0);
  });
  var rows = found.slice(0, TRIP_CANDIDATE_LIMIT_).map(function (e) {
    var cat = categoryById[e.category_id];
    return {
      id: e.id, date: e.date, description: e.description || '', currency: e.currency,
      amount: Number(e.amount), own_share: ownShareOf_(e.amount, splitSum[e.id]),
      category_name: cat ? categoryLabel_(cat) : '', category_icon: cat ? cat.icon : ''
    };
  });
  return { total: found.length, entries: rows };
}

// Links the ticked expenses to the trip. Only a confirmed expense with no trip is touched
// (never one already in another trip), so a stale list can't overwrite anything.
function linkEntriesToTrip(payload) {
  ensureTripsSheet_();
  var trip = tripById_(String(payload.id || ''));
  if (!trip) throw new Error(tr_('trip.notFound'));
  var wanted = {};
  (payload.entryIds || []).forEach(function (id) { wanted[String(id)] = true; });
  var eligible = {};
  getAllRows('Entries').forEach(function (e) {
    if (wanted[e.id] && e.status === 'confirmed' && e.type === 'expense' && !e.trip_id) eligible[e.id] = true;
  });
  if (!Object.keys(eligible).length) return { linked: 0 };
  ensureEntriesTripColumn_();
  var sheet = getSheet('Entries');
  var headers = getHeaders(sheet);
  var idCol = headers.indexOf('id');
  var idValues = sheet.getRange(2, idCol + 1, sheet.getLastRow() - 1, 1).getValues();
  var linked = 0;
  withWriteBatch_(function () {
    idValues.forEach(function (row, i) {
      if (eligible[String(row[0])]) {
        setCellByRow_(sheet, headers, i + 2, 'trip_id', trip.id);
        linked++;
      }
    });
  });
  return { linked: linked };
}

// First-use Trips practice, since 2026-11-05 (owner): it teaches "🔎 Find expenses in these dates", so it first makes TWO made-up expenses in
// the practice trip's past days (yesterday and the day before), confirmed, no trip, no account, the first visible expense category, named like
// the practice's expense. They are dated BEFORE the practice started, so the cleanup finds them by the marker in their external_id (the person
// cannot edit it), not by date. A budget alert skips them by name (PRACTICE_ENTRY_NAMES_); nothing sends a message for a manual expense.
//   payload: { lang }  -> { ids: [two ids], dates: [two YYYY-MM-DD] }
var PRACTICE_TRIP_MARK_ = 'practice-trip-';
function createPracticeTripExpenses(payload) {
  return withScriptLockOnce_(function () {
    ensureEntriesMerchantColumn_();
    var es = String((payload && payload.lang) || '').toLowerCase().indexOf('es') === 0;
    var name = es ? 'Gasto de viaje de pr\u00e1ctica' : 'Practice trip expense';
    var cat = '';
    getAllRows('Categories').some(function (c) {
      if (c.type === 'expense' && String(c.hidden || '') !== 'yes') { cat = String(c.id); return true; }
      return false;
    });
    var ids = [], dates = [];
    [[1, 23.7], [2, 41.3]].forEach(function (d) {   // odd cents: they never look like a real entry the matchers could pair
      var id = Utilities.getUuid();
      var date = formatCalendarDate_(new Date(Date.now() - d[0] * 24 * 3600 * 1000));
      appendRowObject('Entries', {
        id: id, type: 'expense', date: date, amount: d[1], currency: homeCurrency_(), category_id: cat, description: name,
        payment_method_id: '', paid_by: 'me', status: 'confirmed', source: 'manual', external_id: PRACTICE_TRIP_MARK_ + id,
        import_batch_id: '', created_at: nowTimestamp_(), merchant: ''
      });
      ids.push(id); dates.push(date);
    });
    return { ids: ids, dates: dates };
  });
}

// First-use Trips practice cleanup in ONE call: deletes every trip named like the practice's (with its hidden group friend and alert
// history, through deleteTrip) and the expense the practice recorded for it (named like it, dated since the practice started). A REAL
// entry the person linked to the practice trip is never deleted, only unlinked (deleteTrip does that).
//   payload: { started_on }  -> { trips, entries, unlinked }
function removePracticeTrips(payload) {
  return withScriptLockOnce_(function () {
    var out = { trips: 0, entries: 0, unlinked: 0 };
    ensureTripsSheet_();
    var ids = getTripRows_().filter(isPracticeTrip_).map(function (t) { return String(t.id); });
    var startedOn = String((payload && payload.started_on) || '');
    getAllRows('Entries').forEach(function (e) {
      var marked = String(e.external_id || '').indexOf(PRACTICE_TRIP_MARK_) === 0;   // the two made-up past expenses
      if (e.type === 'expense' && (marked || (isPracticeTripExpense_(e) && (!startedOn || String(e.date) >= startedOn)))) {
        try { discardEntryWithRepayments_(e.id, 'cancel'); out.entries++; } catch (err) { /* it stays: the person can delete it by hand */ }
      } else if (ids.indexOf(String(e.trip_id)) !== -1) {
        out.unlinked++;
      }
    });
    ids.forEach(function (id) { deleteTrip({ id: id }); out.trips++; });
    return out;
  });
}

// ---- Budget alerts through Telegram (same idea and cycle as category budgets) ----
// A trip with a budget warns when what it counts (paid + estimates, the same figure as its budget bar)
// first crosses each alert percentage. Dedup is by the shared Budget Alert Log with the trip's id as
// `budget_id` and period 'trip'; falling back below a percentage forgets it, so crossing again warns
// again — exactly the category-budget rules. One message per trip per run, quoting the live percentage.
// Only trips that have not ended more than 30 days ago are looked at.
var TRIP_ALERT_PERIOD_ = 'trip';
var TRIP_ALERT_GRACE_DAYS_ = 30;

function tripDisplayName_(t) {
  return (t.emoji || (t.kind === 'event' ? '🎉' : '✈️')) + ' ' + t.name;
}

function checkTripBudgets() {
  return withAlertClaim_(checkTripBudgetsLocked_);   // one alert check at a time (Notices.gs); busy: the 15-minute run skips it quietly
}

function checkTripBudgetsLocked_() {
  var cutoff = formatCalendarDate_(new Date(Date.now() - TRIP_ALERT_GRACE_DAYS_ * 24 * 3600 * 1000));
  var allTrips = listTrips();
  var trips = allTrips.filter(function (t) {
    return Number(t.budget_amount) > 0 && t.budgetSpent != null && t.end_date >= cutoff && !isPracticeTrip_(t);   // (the first-use practice's trip never alerts)
  });
  syncTripNotices_(allTrips);
  // The first run on an existing copy only writes down what is already over a limit, without alerting (Notices.gs § Alerts only from now on).
  var baseline = alertBaselinePending_('trips');
  if (!trips.length) {
    if (baseline) markAlertBaselineDone_('trips');
    return { checked: 0, alertsSent: 0 };
  }

  var alertedSet = {};
  getAllRows('Budget Alert Log').forEach(function (a) {
    if (a.period === TRIP_ALERT_PERIOD_) alertedSet[a.budget_id + '|' + a.threshold] = true;
  });

  var alertsSent = 0;
  var staleKeys = {};
  trips.forEach(function (t) {
    var percent = Number(t.budgetSpent) / Number(t.budget_amount) * 100;
    var thresholds = String(t.alert_thresholds || budgetDefaultThresholds_())
      .split(',')
      .map(function (x) { return Number(String(x).trim()); })
      .filter(function (x) { return !isNaN(x); })
      .sort(function (a, b) { return a - b; });

    thresholds.forEach(function (threshold) {
      if (percent < threshold) {
        var staleKey = t.id + '|' + threshold;
        if (alertedSet[staleKey]) { staleKeys[staleKey] = true; delete alertedSet[staleKey]; }
      }
    });
    var newlyCrossed = thresholds.filter(function (threshold) {
      return percent >= threshold && !alertedSet[t.id + '|' + threshold];
    });
    if (!newlyCrossed.length) return;

    if (!baseline && !deliverNotice_('trip', 'trip|' + t.id, tripBudgetAlertText_(t, percent))) return;   // a linked Telegram refused: try again next cycle (Notices.gs)
    newlyCrossed.forEach(function (threshold) {
      appendRowObject('Budget Alert Log', {
        id: Utilities.getUuid(), budget_id: t.id, threshold: threshold, period: TRIP_ALERT_PERIOD_,
        sent_at: Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd')
      });
      alertedSet[t.id + '|' + threshold] = true;
    });
    if (!baseline) alertsSent++;
  });

  if (Object.keys(staleKeys).length) {
    deleteRowsWhere_('Budget Alert Log', function (r) {
      return r.period === TRIP_ALERT_PERIOD_ && staleKeys[r.budget_id + '|' + r.threshold] === true;
    });
  }
  if (baseline) markAlertBaselineDone_('trips');
  return { checked: trips.length, alertsSent: alertsSent };
}

// The same rule as a budget's alert (syncBudgetNotices_): trip deleted, budget taken off or spending under the lowest alert level = the alert goes; still over = today's figures.
function syncTripNotices_(allTrips) {
  var tripById = rowsById_(allTrips);
  syncOpenNotices_('trip', function (notice) {
    var t = tripById[String(notice.key).split('|')[1]];   // trip|<id>
    if (!t || !(Number(t.budget_amount) > 0)) return CLOSE_NOTICE_;
    if (t.budgetSpent == null) return '';
    var percent = Number(t.budgetSpent) / Number(t.budget_amount) * 100;
    var lowest = Math.min.apply(null, String(t.alert_thresholds || budgetDefaultThresholds_()).split(',').map(function (x) { return Number(String(x).trim()); }).filter(function (x) { return !isNaN(x); }));
    return percent >= lowest ? tripBudgetAlertText_(t, percent) : CLOSE_NOTICE_;
  });
}

// ---- Telegram's Confirm links the suggested trip by default ----
// In Telegram a pending entry is confirmed by the Confirm button OR by its first successful reply, so both
// go through linkSuggestedTripOnTelegramConfirm_ just before confirming. The card says beforehand which
// trip it will be linked to ("trip none" skips it). "trip none" on a pending entry stores TRIP_DECLINED_ in
// trip_id (no real trip has that id) so the skip survives until the confirmation; confirmEntryWithLearning_
// clears it, so it never stays on a confirmed entry. The app's own Confirm is NOT affected: its card sends
// the picker's value (including None) explicitly.
var TRIP_DECLINED_ = '-none-';

function linkSuggestedTripOnTelegramConfirm_(entryId) {
  var entry = getEntryById_(entryId);
  if (!entry || entry.type !== 'expense' || entry.status !== 'pending') return;
  if (entry.trip_id === TRIP_DECLINED_) { setEntryField_(entryId, 'trip_id', ''); return; }
  if (entry.trip_id) return;                       // already chosen (by reply or in the app)
  var suggested = suggestedTripIdForDate_(entry.date);
  if (!suggested) return;                          // no trip, or two cover the date: no guess
  ensureEntriesTripColumn_();
  setEntryField_(entryId, 'trip_id', suggested);
}


// ---- Group settlement (Splitwise-style trips) ----
// A trip has ONE hidden "group" friend (Friends.trip_id = the trip's id). What the owner fronted for the
// group is split with that friend, so it becomes an ordinary loan and the trip still counts only the owner's
// share. Money moving between the owner and the group is a normal repayment (never income or expense);
// only what goes beyond any debt becomes a real expense (the owner paid the group more than was owed) —
// linked to the trip — or income (the group paid more than was owed). See specs/trips-events.md.

function ensureFriendsTripColumn_() {
  ensureColumn_('Friends', 'trip_id');
}

function tripGroupName_(trip) {
  return tr_('trip.groupName', { trip: trip.name });
}

// The group friend of a trip, created on first use. Reads the sheet uncached so a repeat call can't make a second.
function ensureTripGroupFriend_(trip) {
  ensureFriendsTripColumn_();
  var found = getAllRows('Friends').find(function (f) { return f.trip_id === trip.id; });
  if (found) return found;
  var friend = { id: Utilities.getUuid(), name: tripGroupName_(trip), notes: '', trip_id: trip.id };
  appendRowObject('Friends', friend);
  return friend;
}

function ensureAllTripGroupFriends_() {
  // Friends read once for all trips (2026-11-28); only a trip with no group friend yet goes through the full check.
  var trips = getTripRows_();
  if (!trips.length) return;
  var have = {};
  getAllRows('Friends').forEach(function (f) { if (f.trip_id) have[f.trip_id] = true; });
  trips.forEach(function (t) { if (!have[t.id]) ensureTripGroupFriend_(t); });
}

function tripGroupFriend_(tripId) {
  var sheet = getSheet('Friends');
  if (getHeaders(sheet).indexOf('trip_id') === -1) return null;
  return getAllRows('Friends').find(function (f) { return f.trip_id === tripId; }) || null;
}

function renameTripGroupFriend_(trip, tripId) {
  var friend = tripGroupFriend_(tripId);
  if (friend) updateRowFields_('Friends', friend.id, { name: tripGroupName_(trip) });
}

// Deleting a trip: a group friend with no loans goes away; one that still has a balance stays as an ordinary friend.
function releaseTripGroupFriend_(tripId) {
  var friend = tripGroupFriend_(tripId);
  if (!friend) return;
  var hasLoans = getAllRows('Loans').some(function (l) { return l.friend_id === friend.id; });
  if (hasLoans) updateRowFields_('Friends', friend.id, { trip_id: '' });
  else deleteRowsWhere_('Friends', function (row) { return row.id === friend.id; });
  return { kept: hasLoans, name: String(friend.name || '') };   // (the bulk delete tells the owner which group friends stayed in Friends)
}

// The balance check: per currency what the group owes the owner (positive pending) or the owner owes it
// (negative), from the group friend's loans. Plus, in the trip's currency, what the owner paid out of pocket.
function tripGroupBalance_(trip, cur) {
  var friend = tripGroupFriend_(trip.id);
  var paidOut = 0, paidOutKnown = true;
  tripExpenseRows_(trip.id).forEach(function (r) {
    if (r.entry.paid_by !== 'me') return;
    var amount = tripAmountIn_(cur, { currency: r.currency, own: r.full, ownMain: r.fullMain, entry: r.entry });
    if (amount == null) paidOutKnown = false; else paidOut += amount;
  });
  var debtCurs = tripDebtCurrencies_(trip), debtCur = debtCurs[0] || '';
  var out = { friend_id: friend ? friend.id : '', paidOut: paidOut, paidOutKnown: paidOutKnown, rows: [], debtCurrency: debtCur, debtCurrencies: debtCurs, waiting: [] };
  if (!friend) return out;
  var settled = buildSettlementTotalsByLoan_();
  var byCur = {};
  var rates = debtCur ? buildRatesByCurrency_() : null;
  getAllRows('Loans').forEach(function (l) {
    if (l.friend_id !== friend.id || l.status === 'forgiven') return;
    // A debt from a shared expense still in another currency, nothing repaid: it waits for a rate (cash keeps its own currency).
    if (debtCur && debtCurs.indexOf(l.currency) === -1 && l.origin === 'entry' && !(settled[l.id] > 0)) {
      var month = String(l.date || '').substring(0, 7);
      var missing = rateToMain_(rates, l.currency, month) == null ? l.currency : (rateToMain_(rates, debtCur, month) == null ? debtCur : '');
      // One line per currency and month, with how many debts wait for it (two debts of one month were listed twice; Elena, 2.109).
      var same = missing && out.waiting.filter(function (w) { return w.currency === missing && w.month === month; })[0];
      if (same) same.count++;
      else if (missing) out.waiting.push({ currency: missing, month: month, count: 1 });
    }
    var c = byCur[l.currency] || (byCur[l.currency] = { currency: l.currency, fronted: 0, borrowed: 0, pending: 0 });
    var remaining = Number(l.amount) - (settled[l.id] || 0);
    if (l.direction === 'they_owe_me') { c.fronted += Number(l.amount); c.pending += remaining; }
    else { c.borrowed += Number(l.amount); c.pending -= remaining; }
  });
  out.rows = Object.keys(byCur).sort().map(function (k) {
    byCur[k].pending = Math.round(byCur[k].pending * 100) / 100;
    return byCur[k];
  });
  return out;
}

// The currencies a trip's group debts are kept in (owner, 2026-12-09, "like Splitwise"): [] = each expense's own currency (as
// before); else an expense in one of them keeps it and any other converts into the FIRST one.
function tripDebtCurrencies_(t) {
  return tripDebtCurrencyList_(t && t.debt_currency).filter(function (c) { return /^[A-Z]{3}$/.test(c); });
}

// Pure: the codes of a debt-currency value, split on commas or spaces, upper-cased, each once, in order ("usd pen" → USD, PEN).
function tripDebtCurrencyList_(raw) {
  var out = [];
  String(raw === undefined || raw === null ? '' : raw).toUpperCase().split(/[\s,;]+/).forEach(function (c) {
    if (c && out.indexOf(c) === -1) out.push(c);
  });
  return out;
}

// `amount` in `from` around `month`, in `to`, rounded to the cent; null when a rate is not on file.
function convertAtMonth_(amount, from, to, month) {
  if (from === to) return Number(amount);
  var rates = buildRatesByCurrency_();
  var a = rateToMain_(rates, from, month), b = rateToMain_(rates, to, month);
  if (a == null || b == null || !(a > 0) || !(b > 0)) return null;
  return Math.round(Number(amount) * a / b * 100) / 100;
}

// What a debt from a shared expense is kept as: { amount, currency }. Only a trip's group friend whose trip has a debt
// currency changes it (converted at the expense's month); a missing rate keeps the expense's own currency (the trip
// screen asks for the rate). keepCurrency (a debt already repaid) never moves to another currency. `charged` = the same share as the
// card charged it ({amount, currency}, Charges.gs): when that is the currency the debt goes into, its exact figure is used, never the
// month's rate (owner, 2026-12-09: a CRC dinner charged in USD owes the group what the card really charged).
function groupDebtFields_(friendId, amount, currency, date, keepCurrency, charged) {
  var out = { amount: amount, currency: currency };
  var kept = groupDebtTarget_(friendId);
  // What was paid, if it is one of the group's currencies; else what the card charged, if it is one (owner, 2026-12-09: a CRC
  // purchase on a soles card owes the group soles); else the first one, converted.
  var target = !kept.length || kept.indexOf(currency) !== -1 ? currency
    : charged && kept.indexOf(charged.currency) !== -1 ? charged.currency : kept[0];
  if (keepCurrency !== undefined && keepCurrency !== target) target = currency;
  if (target === currency) return out;
  if (charged && charged.currency === target) return { amount: Math.round(Number(charged.amount) * 100) / 100, currency: target };
  var converted = convertAtMonth_(amount, currency, target, String(date || '').substring(0, 7));
  return converted == null ? out : { amount: converted, currency: target };
}

function groupDebtTarget_(friendId) {
  if (!friendId) return [];
  var friend = rowsById_(getAllRows('Friends'))[friendId];
  if (!friend || !friend.trip_id) return [];
  var trip = tripById_(String(friend.trip_id));
  return trip ? tripDebtCurrencies_(trip) : [];
}

// The group's debts from shared expenses that nothing has repaid yet: put into the trip's debt currency, or back into each
// expense's own currency when there is none. A debt with a repayment, an offset or a forgiven part stays as it is.
// Only the currency triggers a change (a hand-edited amount in the right currency is left alone).
function refreshTripGroupDebts_(trip) {
  var friend = trip && tripGroupFriend_(trip.id);
  if (!friend) return 0;
  var locked = protectedLoanIds_();
  var changed = 0;
  getAllRows('Loans').forEach(function (l) {
    if (l.friend_id !== friend.id || l.origin !== 'entry' || !l.entry_id || locked[l.id]) return;
    var natural = entryLoanNatural_(l);
    if (!natural) return;
    var want = groupDebtFields_(friend.id, natural.amount, natural.currency, l.date, undefined, natural.charged);
    // Same currency: left alone, except a debt this setting converted whose figure is now different (the charged amount instead of
    // the month's rate, or a rate saved since); a debt in its own currency is never rewritten (it may have been edited by hand).
    if (want.currency === String(l.currency) && (want.currency === natural.currency || Math.abs(want.amount - Number(l.amount)) < 0.005)) return;
    updateRowFields_('Loans', l.id, { amount: want.amount, currency: want.currency });
    changed++;
  });
  return changed;
}

// After a rate is saved: every trip with a debt currency converts the group debts that were waiting for it.
function refreshAllTripGroupDebts_() {
  getTripRows_().forEach(function (t) { if (tripDebtCurrencies_(t).length) refreshTripGroupDebts_(t); });
}

// "Group settlement": money that moved between the owner and the trip's group. direction 'borrowed' / 'lent' = cash
// loaned inside the group (a new loan); 'received' = the
// group paid the owner, 'paid' = the owner paid the group. It is a normal repayment with the group friend
// (same engine, same linked transfer), so it never counts as income/expense — except the part beyond any debt:
// an expense when the owner paid more than was owed (the share of what others paid), linked to this trip.
function recordTripSettlement(payload) {
  ensureTripsSheet_();
  var trip = tripById_(String(payload.trip_id || ''));
  if (!trip) throw new Error(tr_('trip.notFound'));
  var friend = ensureTripGroupFriend_(trip);
  // Cash that changed hands INSIDE the group (borrowed from / lent to it) is a loan, not a repayment: the
  // balance block then shows it, and the final settlement nets it like any other debt.
  if (payload.direction === 'borrowed' || payload.direction === 'lent') {
    var lent = payload.direction === 'lent';
    return addLoan({
      friend_id: friend.id,
      direction: lent ? 'they_owe_me' : 'i_owe_them',
      amount: payload.amount,
      date: payload.date,
      currency: payload.currency || tripCurrency_(trip),
      payment_method_id: payload.payment_method_id,
      description: tr_(lent ? 'trip.cashLent' : 'trip.cashBorrowed', { trip: tripDisplayName_(trip) })
    });
  }
  var received = payload.direction === 'received';
  if (!received && payload.direction !== 'paid') throw new Error(tr_('err.invalidDirection'));
  var result = recordRepayment({
    friend_id: friend.id,
    direction: received ? 'they_owe_me' : 'i_owe_them',
    amount: payload.amount,
    date: payload.date,
    currency: payload.currency || tripCurrency_(trip),
    payment_method_id: payload.payment_method_id,
    overpay_category_id: payload.overpay_category_id,
    description: tr_(received ? 'trip.settlementReceived' : 'trip.settlementPaid', { trip: tripDisplayName_(trip) })
  });
  return result;   // recordRepayment links a "paid more than owed" leftover to the trip itself
}
