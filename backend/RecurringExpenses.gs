/**
 * Programmed income/expenses — known fixed amounts the owner enters once
 * and the app can then account for ahead of time, instead of only ever
 * knowing about them after they've been logged as a regular Entry. Two
 * kinds, both rows in the same sheet/table (kept as "Recurring Expenses"
 * on purpose so an already-created sheet tab isn't orphaned by a rename —
 * see CLAUDE.md): **recurring** (`frequency` monthly/yearly, repeats
 * forever on a `day`/`month`) — rent, subscriptions, gym, salary — and
 * **one-time** (`frequency` 'once', a single real calendar `date`,
 * added 2026-09-16) — a known future payment you don't want cluttering
 * "Recent entries" the way a pre-dated Entry would (see CLAUDE.md's
 * Recurring Expenses section). A one-time item naturally stops mattering
 * after its own date, with no separate expiry logic needed — see
 * recurringExpenseOccurrencesInRange_ below. An item's own category
 * decides whether it's income, expense, or investment; nothing here is
 * expense-only. Used by the Budgets chart (Budgets.gs, expense categories
 * only, since budgets themselves are expense-only) and the Projections
 * tab (Projections.gs, all types); managed from the More > Programmed
 * income/expenses screen.
 */

// This table was added after setupSpreadsheet() was last run for real, so
// unlike the tables from Phase 0 it can't assume its own tab already
// exists — self-heals by creating it (with headers) on first use instead
// of requiring a one-off admin step before the feature works at all.
// 'date' (the one-time-item column) came later still, after this sheet
// already held real data — self-heals by appending the missing column in
// place, same pattern as Categories' period_type in Projections.gs.
function ensureRecurringExpensesSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Recurring Expenses');
  if (!sheet) {
    sheet = ss.insertSheet('Recurring Expenses');
    var headers = TABLE_DEFINITIONS['Recurring Expenses'];
    var headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
    return;
  }
  // Columns added after the sheet already held real data are appended in
  // place, one at a time. The header row is read once and re-read only after an
  // append (this runs many times per request, and each read is a trip to Google).
  var cols = ['date', 'start_date', 'end_date', 'variable', 'match_words', 'interval', 'interval_unit', 'trip_id', 'tag_ids', 'payor_id', 'made_month', 'amount_before'];
  if (memoHasColumns_('Recurring Expenses', cols)) return;   // a looking call reads the whole sheet next anyway (Api.gs)
  var headers = getHeaders(sheet);
  cols.forEach(function (col) {
    if (headers.indexOf(col) === -1) {
      memoDrop_('Recurring Expenses');   // its remembered rows lack the new column
      sheet.getRange(1, headers.length + 1).setValue(headerAdded_(col));
      if (col !== 'date') sheet.getRange(1, headers.length + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
      headers = getHeaders(sheet);
    }
  });
}

function ensureRecurringSkipsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Recurring Skips')) return;
  var sheet = ss.insertSheet('Recurring Skips');
  var headers = TABLE_DEFINITIONS['Recurring Skips'];
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
  sheet.getRange(1, headers.indexOf('month') + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
}

// Every consumer (Budgets chart, Projections, "Programmed this month",
// category guessing) gets its rows here, so each row carries its skipped
// months (`skip_months`) and recurringExpenseOccurrencesInRange_ — also the
// one place start/end dates are applied — needs no extra sheet reads.
function getRecurringExpenseRows_() {
  // Inside a rows-memo scope (see withRowsMemo_) the finished list is reused: it
  // is called many times per projection request, and each call re-checks several
  // sheets. Valid only while the two sheets' memoed copies are the very same ones
  // (a write drops them, so the list is rebuilt).
  var memoed = ROWS_MEMO_ && ROWS_MEMO_['@recurring_rows'];
  if (memoed && memoed.src === ROWS_MEMO_['Recurring Expenses'] && memoed.skips === ROWS_MEMO_['Recurring Skips']) {
    return memoed.rows.map(function (r) {
      var copy = Object.assign({}, r);
      copy.skip_months = r.skip_months.slice();
      return copy;
    });
  }
  var built = buildRecurringExpenseRows_();
  if (ROWS_MEMO_ && ROWS_MEMO_['Recurring Expenses'] && ROWS_MEMO_['Recurring Skips']) {
    ROWS_MEMO_['@recurring_rows'] = {
      src: ROWS_MEMO_['Recurring Expenses'],
      skips: ROWS_MEMO_['Recurring Skips'],
      rows: built.map(function (r) {
        var copy = Object.assign({}, r);
        copy.skip_months = r.skip_months.slice();
        return copy;
      })
    };
  }
  return built;
}

function buildRecurringExpenseRows_() {
  ensureRecurringExpensesSheet_();
  ensureEntriesRecurringLinkColumn_();
  ensureRecurringSkipsSheet_();
  var skipsById = {};
  getAllRows('Recurring Skips').forEach(function (s) {
    (skipsById[s.recurring_expense_id] = skipsById[s.recurring_expense_id] || []).push(String(s.month));
  });
  var rows = getAllRows('Recurring Expenses').map(function (r) {
    r.skip_months = (skipsById[r.id] || []).sort();
    return r;
  });
  // Variable-amount items get their estimate (and the amount range that
  // recognises their payments) filled in here, once, so every consumer —
  // Projections, Budgets, "Programmed this month", the category guess — just
  // reads r.amount and needs no special case.
  if (rows.some(isVariableRecurring_)) applyVariableRecurringEstimates_(rows);
  return rows;
}

// ---- Variable-amount items: electricity, gas, building fees (2026-10-19) ----
//
// A monthly bill that surely arrives but never costs the same. The item keeps a
// starting estimate in `amount` and a few `match_words` ("luz", "enel") that
// recognise its payments among the real entries of its category. From then on:
//  - its estimated amount is the AVERAGE of its last 3 recognised payments
//    (set on r.amount by applyVariableRecurringEstimates_, so every consumer
//    sees it without a special case);
//  - a real entry pays an occurrence when it has the same category and
//    currency, shares a keyword, lands inside the plausible amount range
//    (0.4x to 2.5x the median of the recent payments) and falls in the same
//    calendar month or within
//    10 days — the fixed ±10% / 5-day rule can't work for an amount that moves;
//  - because it matches like any programmed item, Projections already pulls the
//    matched payments out of the category's year-to-date average, so the same
//    bill is never counted both as Programmed and as Expected.
// Deliberately plain and explainable (no AI), per the owner's request.
var RECURRING_VARIABLE_DAY_WINDOW = 10;
// The plausible range of one payment, around the MEDIAN of the recent ones (a
// median, so one odd purchase that happens to contain the keyword — a lamp
// bought as "luz LED" — can't stretch the range until it accepts itself).
var RECURRING_VARIABLE_RANGE_LOW = 0.4;   // x the median payment
var RECURRING_VARIABLE_RANGE_HIGH = 2.5;

// Words too generic to identify a bill (on top of the connector words above).
var RECURRING_VARIABLE_STOPWORDS_ = {
  pago: 1, pagos: 1, compra: 1, compras: 1, recibo: 1, boleta: 1, factura: 1,
  yape: 1, plin: 1, transferencia: 1, payment: 1, bill: 1
};

function isVariableRecurring_(r) {
  var f = normalizeRecurringFrequency_(r.frequency);
  return String(r.variable) === 'true' && (f === 'monthly' || f === 'custom');
}

// Like significantWords_ but from 3 letters, because the bills that matter are
// called "luz" and "gas". Unique, in order of appearance.
function keywordTokens_(text) {
  var seen = {}, out = [];
  String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .forEach(function (w) {
      if (w.length < 3 || /^\d+$/.test(w) || RECURRING_MATCH_STOPWORDS_[w] || RECURRING_VARIABLE_STOPWORDS_[w] || seen[w]) return;
      seen[w] = true;
      out.push(w);
    });
  return out;
}

function tokensOverlap_(a, b) {
  return a.some(function (t) { return b.indexOf(t) !== -1; });
}

// One entry per calendar month — the one closest to the item's day — newest
// month first, at most 6.
function variablePickPerMonth_(entries, day, occDates) {
  var bestByMonth = {};
  entries.forEach(function (e) {
    var m, dist;
    if (occDates) {
      // Custom frequency: one payment per OCCURRENCE (the nearest one), the one
      // closest to it — a calendar month is the wrong bucket for "every 5 months"
      // or "every week".
      var nearest = occDates[0], best = Infinity;
      occDates.forEach(function (o) {
        var gap = Math.abs(daysBetweenDates_(e.date, o));
        if (gap < best) { best = gap; nearest = o; }
      });
      m = nearest;
      dist = best;
    } else {
      m = String(e.date).substring(0, 7);
      dist = Math.abs(Number(String(e.date).substring(8, 10)) - day);
    }
    if (!bestByMonth[m] || dist < bestByMonth[m].dist) bestByMonth[m] = { date: e.date, amount: Number(e.amount), own: e._own, dist: dist, linked: !!e._linkedHere };
  });
  return Object.keys(bestByMonth).sort().reverse().slice(0, 6).map(function (m) { return bestByMonth[m]; });
}

function medianOf_(numbers) {
  var sorted = numbers.slice().sort(function (a, b) { return a - b; });
  var mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

// A payment with no splits on an item that does carry a split: is it the
// owner's share (close to base x ownFraction) rather than the whole bill (close
// to base)? Nearer in ratio terms, i.e. below base x sqrt(ownFraction).
function looksLikeOwnShare_(amount, baseAmount, ownFraction) {
  if (!(baseAmount > 0) || !(ownFraction > 0) || ownFraction >= 1) return false;
  return amount < baseAmount * Math.sqrt(ownFraction);
}

// The item's recognised payments, newest month first (at most 6), plus the
// plausible amount range {low, high}. Entries already linked to ANOTHER
// programmed item never count; entries linked to this one always do (even
// outside the range). Two passes: the first finds the typical payment (the
// median — with the typed estimate counted as one more data point while fewer
// than 3 payments exist); the second drops entries far from it.
function variablePaymentHistory_(r, categoryEntries, todayStr, splitSumByEntry, ownFraction) {
  var currency = r.currency || homeCurrency_();
  var day = r.day ? Number(r.day) : 1;
  var candidates = [];
  categoryEntries.forEach(function (e) {
    if (e.currency !== currency || !(Number(e.amount) > 0) || e.date > todayStr) return;
    // No start/end-date filter on purpose: payments from before the item's
    // start date are still the best evidence of what the bill costs (which
    // OCCURRENCES count is decided elsewhere, from the start/end dates).
    var linkedHere = e.recurring_expense_id === r.id;
    if (e.recurring_expense_id && !linkedHere) return;
    if (!linkedHere && !tokensOverlap_(r.match_tokens, keywordTokens_((e.description || '') + ' ' + (e.merchant || '')))) return;
    // _own: the owner's own share of that payment (a bill paid for the whole
    // flat has most of it split off to friends).
    var paid = Number(e.amount), own = ownShareOf_(paid, splitSumByEntry && splitSumByEntry[e.id]);
    // A shared bill whose payment was logged as the owner's share only (no
    // splits): its amount is a SHARE, not the bill. Scale it up to the whole
    // bill so the average, the range and the later split all speak about the
    // same thing (reported 2026-10-19: a 100 gas shared by 3, logged as 33.33,
    // was read as a 33.33 bill and then split again into ~11).
    if (ownFraction && own >= paid - 0.005 && looksLikeOwnShare_(paid, r.base_amount, ownFraction)) paid = paid / ownFraction;
    candidates.push({ date: e.date, amount: paid, _own: own, _linkedHere: linkedHere });
  });
  // Custom frequency: bucket the payments by the series' own dates (extended
  // one step either side of the payments), not by calendar month.
  var occDates = null;
  if (isCustomRecurring_(r) && candidates.length) {
    var sortedDates = candidates.map(function (c) { return c.date; }).sort();
    var stepDays = customPeriodDays_(r);
    var d0 = new Date(sortedDates[0] + 'T00:00:00'), d1 = new Date(sortedDates[sortedDates.length - 1] + 'T00:00:00');
    occDates = customOccurrenceDatesRaw_(r,
      formatCalendarDate_(new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - stepDays)),
      formatCalendarDate_(new Date(d1.getFullYear(), d1.getMonth(), d1.getDate() + stepDays)));
    if (!occDates.length) occDates = null;
  }
  var firstPass = variablePickPerMonth_(candidates, day, occDates).map(function (h) { return h.amount; });
  if (firstPass.length < 3) firstPass.push(r.base_amount);
  var anchor = medianOf_(firstPass);
  var low = anchor * RECURRING_VARIABLE_RANGE_LOW, high = anchor * RECURRING_VARIABLE_RANGE_HIGH;
  var history = variablePickPerMonth_(candidates.filter(function (c) {
    return c._linkedHere || (c.amount >= low && c.amount <= high);
  }), day, occDates);
  return { history: history, low: low, high: high };
}

// Fills, on every variable row: base_amount (what was typed), amount (the
// average of the last 3 payments, or the typed estimate while there are none),
// payments_used, and the plausible range amount_low..amount_high.
function applyVariableRecurringEstimates_(rows) {
  var todayStr = formatCalendarDate_(new Date());
  var entriesByCategory = {}, linked = {};
  getAllRows('Entries').forEach(function (e) {
    if (e.status !== 'confirmed') return;
    noteLinked_(linked, e);
    (entriesByCategory[e.category_id] = entriesByCategory[e.category_id] || []).push(e);
  });
  var splitSumByEntry = {};
  getAllRows('Entry Splits').forEach(function (s) {
    splitSumByEntry[s.entry_id] = (splitSumByEntry[s.entry_id] || 0) + Number(s.amount);
  });
  var savedSplitSums = getRecurringExpenseSplitSums_();
  rows.forEach(function (r) {
    if (!isVariableRecurring_(r)) return;
    r.base_amount = Number(r.amount);
    r.match_tokens = keywordTokens_(r.match_words);
    var savedFriendsShare = savedSplitSums[r.id] > 0.005 && r.base_amount > 0 ? Math.min(1, savedSplitSums[r.id] / r.base_amount) : 0;
    var ownFraction = savedFriendsShare > 0 && savedFriendsShare < 1 ? 1 - savedFriendsShare : null;
    r.own_fraction = ownFraction;
    var found = variablePaymentHistory_(r, withLinked_(entriesByCategory[r.category_id], linked, r), todayStr, splitSumByEntry, ownFraction);
    r.payments_used = Math.min(3, found.history.length);
    r.amount_low = found.low;
    r.amount_high = found.high;
    if (!found.history.length) return;   // no payment on record yet: keep the typed estimate
    var recent = found.history.slice(0, 3);
    var avg = recent.reduce(function (sum, h) { return sum + h.amount; }, 0) / recent.length;
    r.amount = Math.round(avg * 100) / 100;
    // The owner's own share = the average of what the owner's share of those
    // payments really was. A fixed split on a bill that changes every month
    // would be wrong (a PEN 12 share taken off a PEN 40 bill, then off a 60
    // one), so recurringOwnAmount_ prefers this once there is history.
    var anyPaymentSplit = recent.some(function (h) { return h.own < h.amount - 0.005; });
    if (anyPaymentSplit) {
      r.own_amount = Math.round(recent.reduce(function (sum, h) { return sum + h.own; }, 0) / recent.length * 100) / 100;
    } else if (savedSplitSums[r.id] > 0.005 && r.base_amount > 0) {
      // The real payments were logged unsplit, but the item itself carries a
      // split (set by hand, like the rent): keep it, as the share of the bill
      // it represented when typed, so it follows a bill that changes every month
      // instead of being dropped (reported 2026-10-19: the shared gas lost its
      // "Total" line).
      r.own_amount = Math.round(r.amount * (1 - savedFriendsShare) * 100) / 100;
    }
  });
}

// Does this real entry pay this variable item's occurrence? (Explicit links are
// handled by the caller before this.)
function variableEntryMatchesOccurrence_(entry, r, occurrenceDates) {
  if (entry.recurring_expense_id && entry.recurring_expense_id !== r.id) return false;
  if (entry.currency !== (r.currency || homeCurrency_())) return false;
  var amt = Number(entry.amount);
  if (!(amt > 0)) return false;
  if (r.amount_low !== undefined && (amt < r.amount_low || amt > r.amount_high)) {
    // An own-share-only payment of a shared bill is judged as the whole bill it stands for.
    var asBill = r.own_fraction ? amt / r.own_fraction : 0;
    if (!(asBill >= r.amount_low && asBill <= r.amount_high)) return false;
  }
  var tokens = r.match_tokens || keywordTokens_(r.match_words);
  if (!tokensOverlap_(tokens, keywordTokens_((entry.description || '') + ' ' + (entry.merchant || '')))) return false;
  if (isCustomRecurring_(r)) {
    // Loose real date ("every 4-6 months"): anywhere within half a step of the
    // occurrence (windows of neighbouring occurrences never overlap).
    var winDays = recurringMatchWindowDays_(r);
    return occurrenceDates.some(function (occDate) {
      return Math.abs(daysBetweenDates_(entry.date, occDate)) <= winDays;
    });
  }
  var entryMonth = String(entry.date).substring(0, 7);
  return occurrenceDates.some(function (occDate) {
    return String(occDate).substring(0, 7) === entryMonth ||
      Math.abs(daysBetweenDates_(entry.date, occDate)) <= RECURRING_VARIABLE_DAY_WINDOW;
  });
}

// "Look for variable bills": scans the last 6 complete months of confirmed
// expenses for a description word that shows up roughly once a month with an
// amount that moves — the fingerprint of a utility bill — and proposes it as a
// variable programmed item. Plain counting, no AI. Entries already explained by
// a programmed item (matched or linked) are ignored, so what comes back is only
// what isn't yet accounted for. Nothing is created here: the app opens the
// normal add form pre-filled and the owner decides.
var VARIABLE_SCAN_MONTHS = 6;
var VARIABLE_SCAN_MIN_MONTHS = 4;     // present in at least this many of them
var VARIABLE_SCAN_MAX_PER_MONTH = 2;  // a bill, not a shopping habit
var VARIABLE_SCAN_MIN_SPREAD = 0.08;  // (max-min)/average below this = a fixed amount, not variable

// A variable item must be monthly and have at least one usable keyword;
// returns the cleaned pair. Not variable = the words are dropped.
function validateVariableRecurring_(variable, matchWords, frequency) {
  if (!variable) return { variable: false, match_words: '' };
  if (frequency !== 'monthly' && frequency !== 'custom') throw new Error(tr_('rec.variableMonthlyOnly'));
  var words = String(matchWords || '').trim();
  if (!keywordTokens_(words).length) throw new Error(tr_('rec.variableNeedsWords'));
  return { variable: true, match_words: words };
}

function suggestVariableRecurring() {
  var now = new Date();
  var months = [];
  for (var i = 1; i <= VARIABLE_SCAN_MONTHS; i++) {
    months.push(formatCalendarDate_(new Date(now.getFullYear(), now.getMonth() - i, 1)).substring(0, 7));
  }
  var firstMonth = months[months.length - 1], lastMonth = months[0];
  var rangeStart = firstMonth + '-01';
  var rangeEnd = lastMonth + '-' + pad2_(new Date(Number(lastMonth.substring(0, 4)), Number(lastMonth.substring(5, 7)), 0).getDate());

  var categoryById = rowsById_(getAllRows('Categories'));
  var existing = getRecurringExpenseRows_().filter(function (r) {
    return String(r.active) !== 'false' && normalizeRecurringFrequency_(r.frequency) !== 'once';
  });
  var existingOcc = existing.map(function (r) { return recurringExpenseOccurrencesInRange_(r, rangeStart, rangeEnd); });
  var recurringSplitSums = getRecurringExpenseSplitSums_();
  var entrySplitSums = {};
  var splitsByEntry = {};   // entry id -> [{friend_id, amount}]: who the payment was shared with
  getAllRows('Entry Splits').forEach(function (s) {
    entrySplitSums[s.entry_id] = (entrySplitSums[s.entry_id] || 0) + Number(s.amount);
    (splitsByEntry[s.entry_id] = splitsByEntry[s.entry_id] || []).push({ friend_id: s.friend_id, amount: Number(s.amount) });
  });
  var friendById = rowsById_(getAllRows('Friends'));
  function explained(e) {
    if (e.recurring_expense_id) return true;
    return existing.some(function (r, idx) {
      return r.category_id === e.category_id && existingOcc[idx].length > 0 &&
        entryMatchesRecurringOccurrence_(e, r, existingOcc[idx], entrySplitSums, recurringSplitSums);
    });
  }

  // category|currency|word -> { category_id, currency, word, byMonth: { month -> [entries] } }
  var groups = {};
  getAllRows('Entries').forEach(function (e) {
    if (e.status !== 'confirmed' || e.type !== 'expense' || !(Number(e.amount) > 0)) return;
    var m = String(e.date).substring(0, 7);
    if (m < firstMonth || m > lastMonth) return;
    if (!categoryById[e.category_id] || explained(e)) return;
    keywordTokens_((e.description || '') + ' ' + (e.merchant || '')).forEach(function (w) {
      var key = e.category_id + '|' + e.currency + '|' + w;
      var g = groups[key] || (groups[key] = { category_id: e.category_id, currency: e.currency, word: w, byMonth: {} });
      (g.byMonth[m] = g.byMonth[m] || []).push(e);
    });
  });

  // Words that point at exactly the same entries are one bill ("luz", "enel").
  var bySignature = {};
  Object.keys(groups).forEach(function (key) {
    var g = groups[key];
    var monthKeys = Object.keys(g.byMonth);
    if (monthKeys.length < VARIABLE_SCAN_MIN_MONTHS) return;
    if (monthKeys.some(function (m) { return g.byMonth[m].length > VARIABLE_SCAN_MAX_PER_MONTH; })) return;
    var picks = monthKeys.sort().reverse().map(function (m) {
      return g.byMonth[m].slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; })[0];
    });
    var amounts = picks.map(function (e) { return Number(e.amount); });
    var avgAll = amounts.reduce(function (a, b) { return a + b; }, 0) / amounts.length;
    if ((Math.max.apply(null, amounts) - Math.min.apply(null, amounts)) / avgAll < VARIABLE_SCAN_MIN_SPREAD) return;
    var ids = [];
    monthKeys.forEach(function (m) { g.byMonth[m].forEach(function (e) { ids.push(e.id); }); });
    var sig = g.category_id + '|' + g.currency + '|' + ids.sort().join(',');
    var bucket = bySignature[sig] || (bySignature[sig] = { g: g, words: [], picks: picks });
    bucket.words.push(g.word);
  });

  // Skip what an existing variable item in the same category already covers.
  var variableTokensByCategory = {};
  existing.filter(isVariableRecurring_).forEach(function (r) {
    variableTokensByCategory[r.category_id] = (variableTokensByCategory[r.category_id] || []).concat(keywordTokens_(r.match_words));
  });

  var suggestions = [];
  Object.keys(bySignature).forEach(function (sig) {
    var b = bySignature[sig];
    var cat = categoryById[b.g.category_id];
    if (tokensOverlap_(b.words, variableTokensByCategory[b.g.category_id] || [])) return;
    function dayOf(e) { return Number(String(e.date).substring(8, 10)); }
    var days = b.picks.map(dayOf).sort(function (x, y) { return x - y; });
    var typicalDay = days[Math.floor(days.length / 2)];
    // Per month, the entry closest to the typical day — the same choice the
    // item makes once it exists (variablePickPerMonth_), so the proposed
    // estimate is the one the item will actually show.
    var picks = Object.keys(b.g.byMonth).sort().reverse().map(function (m) {
      return b.g.byMonth[m].slice().sort(function (x, y) { return Math.abs(dayOf(x) - typicalDay) - Math.abs(dayOf(y) - typicalDay); })[0];
    });
    var latest = picks[0];
    // Words in the order they appear in the latest description, at most 3.
    var ordered = keywordTokens_((latest.description || '') + ' ' + (latest.merchant || ''))
      .filter(function (w) { return b.words.indexOf(w) !== -1; }).slice(0, 3);
    var recent = picks.slice(0, 3);
    var avg = recent.reduce(function (sum, e) { return sum + Number(e.amount); }, 0) / recent.length;
    var amounts = picks.map(function (e) { return Number(e.amount); });
    // Shared? A bill the owner pays for the whole flat has most of it split off
    // to friends on the real entries. "Shared" = most of the recent payments
    // were; who with, and how much, come from the newest shared one. The
    // owner's own share is what the programmed item will count (the full bill
    // stays visible as the total).
    function ownOf(e) { return ownShareOf_(e.amount, entrySplitSums[e.id]); }
    var sharedRecent = recent.filter(function (e) { return (entrySplitSums[e.id] || 0) > 0.005; });
    var isShared = sharedRecent.length * 2 > recent.length;
    var ownAvg = recent.reduce(function (sum, e) { return sum + ownOf(e); }, 0) / recent.length;
    suggestions.push({
      shared: isShared,
      own_avg_amount: Math.round(ownAvg * 100) / 100,
      split: isShared ? (splitsByEntry[sharedRecent[0].id] || []).map(function (s) {
        var f = friendById[s.friend_id];
        return { friend_id: s.friend_id, name: f ? f.name : '', amount: s.amount };
      }) : [],
      key: b.g.category_id + '|' + ordered.join(' '),
      category_id: b.g.category_id,
      category_name: categoryLabel_(cat),
      category_icon: cat.icon || '',
      match_words: ordered.join(' '),
      description: latest.description || ordered.join(' '),
      currency: b.g.currency,
      months_seen: picks.length,
      avg_amount: Math.round(avg * 100) / 100,
      min_amount: Math.min.apply(null, amounts),
      max_amount: Math.max.apply(null, amounts),
      typical_day: typicalDay,
      recent: recent.map(function (e) { return { date: e.date, amount: Number(e.amount) }; })
    });
  });
  suggestions.sort(function (a, b) {
    return b.months_seen - a.months_seen || b.avg_amount - a.avg_amount;
  });
  return { suggestions: suggestions.slice(0, 20) };
}

var RECURRING_DATE_RE_ =/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

// Optional start/end dates: blank is fine; otherwise real dates, end not
// before start. Returns the cleaned pair.
function validateRecurringWindow_(startDate, endDate) {
  startDate = startDate ? String(startDate).trim() : '';
  endDate = endDate ? String(endDate).trim() : '';
  if (startDate && !RECURRING_DATE_RE_.test(startDate)) throw new Error(tr_('rec.startDate'));
  if (endDate && !RECURRING_DATE_RE_.test(endDate)) throw new Error(tr_('rec.endDate'));
  if (startDate && endDate && endDate < startDate) throw new Error(tr_('rec.endBeforeStart'));
  return { start_date: startDate, end_date: endDate };
}

// Entries already existed (Phase 0) when this column was added, so unlike
// Recurring Expenses' own self-heal above, there's no "create the sheet"
// branch here — just append the one missing column in place, same pattern.
// See entryMatchesRecurringOccurrence_'s explicit-link check, below, for
// why this exists: a true-up where the owner corrected a recurring item's
// day/currency/amount back to what they actually intend going forward
// left older Entries — logged under the old, different convention —
// unable to match by the normal heuristic (exact currency, ~10% amount,
// within a few days of the item's day) without permanently loosening it
// for everyone. This lets specific historical Entries be pointed at the
// recurring item they actually represent instead.
function ensureEntriesRecurringLinkColumn_() {
  if (memoHasColumns_('Entries', ['recurring_expense_id'])) return;   // already there (read earlier in this request)
  var sheet = headerSheet_('Entries');
  var headers = getHeaders(sheet);
  if (headers.indexOf('recurring_expense_id') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('recurring_expense_id'));
  }
}
// The month a linked payment pays when it is not its own (a salary paid on 29 July for August's; owner's plan, 2026-11-18). Added only
// when a link is written (never on a read, which would make every screen read the Sheet again).
function ensureEntriesRecurringMonthColumn_() {
  if (memoHasColumns_('Entries', ['recurring_month'])) return;
  var sheet = headerSheet_('Entries');
  var headers = getHeaders(sheet);
  if (headers.indexOf('recurring_month') === -1) sheet.getRange(1, headers.length + 1).setValue(headerAdded_('recurring_month'));
}
// What can pay a Programmed item: its own category's entries, and those linked to it from ANY other category ("Mark as paid…", or a
// category divided so that the item and its payments went to different parts, 2027-01-02). noteLinked_ collects the second kind while a
// list of entries is read; withLinked_ adds them to the category's list, each entry once.
function noteLinked_(linked, e) {
  if (e.status === 'confirmed' && e.recurring_expense_id) (linked[e.recurring_expense_id] = linked[e.recurring_expense_id] || []).push(e);
}
function withLinked_(categoryEntries, linked, r) {
  var list = categoryEntries || [];
  var more = (linked[r.id] || []).filter(function (e) { return e.category_id !== r.category_id; });
  return more.length ? list.concat(more) : list;
}
// The month a payment linked to a Programmed item pays: the one stored with the link, else its own.
function entryPlanMonth_(e) {
  var m = String((e && e.recurring_month) || '');
  var own = String((e && e.date) || '').substring(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(m) || !/^\d{4}-\d{2}$/.test(own)) return own;
  // A month more than a year from the payment is not one the app would link (only its own or the next month), so a hand-typed one
  // like that falls back to the payment's own month (Ingrid, 2026-11-18: 2019-06 counted a 2026 payment as paying 2019).
  var gap = Math.abs((+m.slice(0, 4) * 12 + +m.slice(5)) - (+own.slice(0, 4) * 12 + +own.slice(5)));
  return gap <= 12 ? m : own;
}

// Self-heals like every other post-hoc table (Payors, Loan Alert Log,
// etc.) — added well after Recurring Expenses already held real data.
function ensureRecurringExpenseSplitsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Recurring Expense Splits')) return;
  var sheet = ss.insertSheet('Recurring Expense Splits');
  var headers = TABLE_DEFINITIONS['Recurring Expense Splits'];
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
}

function getRecurringExpenseSplits(payload) {
  ensureRecurringExpenseSplitsSheet_();
  return getAllRows('Recurring Expense Splits')
    .filter(function (s) { return s.recurring_expense_id === payload.recurringExpenseId; })
    .map(function (s) { return { friend_id: s.friend_id, amount: Number(s.amount) }; });
}

// Replaces this item's whole split set with the new one — same
// recalculate-from-scratch approach saveEntrySplits uses, so editing a
// split never leaves a stale row behind. Unlike saveEntrySplits, this
// never touches Loans — a programmed item's split only feeds Projections
// math (see the "Recurring Expense Splits" note in Setup.gs); the real
// loan only ever gets created when the actual transaction is confirmed
// and split, same as any other expense.
function saveRecurringExpenseSplits(payload) {
  ensureRecurringExpenseSplitsSheet_();
  var recurringExpenseId = payload.recurringExpenseId;
  deleteRowsWhere_('Recurring Expense Splits', function (row) {
    return row.recurring_expense_id === recurringExpenseId;
  });

  var splits = (payload.splits || []).filter(function (s) { return s.friend_id && Number(s.amount) > 0; });
  if (splits.length) {
    splits.forEach(function (s) {
      appendRowObject('Recurring Expense Splits', { id: Utilities.getUuid(), recurring_expense_id: recurringExpenseId, friend_id: s.friend_id, amount: Number(s.amount) });
    });
  }
  return { splits: splits };
}

// id -> total split off to friends, for every recurring item that has
// any — read once and reused across listRecurringExpenses/Projections/
// Budgets/listExpectedRecurringItems rather than re-reading the sheet in
// each one.
function getRecurringExpenseSplitSums_() {
  ensureRecurringExpenseSplitsSheet_();
  var sums = {};
  getAllRows('Recurring Expense Splits').forEach(function (s) {
    sums[s.recurring_expense_id] = (sums[s.recurring_expense_id] || 0) + Number(s.amount);
  });
  return sums;
}

// What this item actually costs the owner — its own amount minus
// whatever's been split off to a friend (own_share, same idea as a real
// expense's own_share; see CLAUDE.md). This is what every consumer of a
// recurring item's amount (Projections, the Budgets pacing chart,
// "Programmed this month") should multiply occurrences by — the item's
// raw `amount` field stays the true full cost, same reasoning as an
// Entry's own `amount` staying the full disbursement.
function recurringOwnAmount_(r, splitSums) {
  // A variable item with payment history knows the owner's real share
  // (applyVariableRecurringEstimates_); a fixed split would not follow a bill
  // that changes every month.
  if (r.own_amount !== undefined) return Number(r.own_amount);
  return Number(r.amount) - ((splitSums && splitSums[r.id]) || 0);
}

// What an item cost before its amount was changed (testers, 2026-12-29: raising the rent in January also raised December's, still
// unpaid). `amount_before` (JSON) = [{ to: 'yyyy-MM', amount, currency, shares: [{ friend_id, amount }] }], oldest first: those figures
// hold for the months up to `to`, the last month over when it was changed. Not for a variable item (its amount is an average).
function amountsBefore_(r) {
  try { var list = JSON.parse(String((r && r.amount_before) || '[]')); return Array.isArray(list) ? list : []; } catch (err) { return []; }
}
// The item as it was in that month: a copy with those figures, or the item itself when nothing changed since.
function recurringAsOf_(r, month) {
  if (isVariableRecurring_(r)) return r;
  var was = amountsBefore_(r).filter(function (b) { return month <= String(b.to); })[0];
  if (!was) return r;
  var shares = was.shares || [];
  return Object.assign({}, r, { amount: Number(was.amount), currency: was.currency, shares_before: shares,
    own_amount: Number(was.amount) - shares.reduce(function (n, s) { return n + Number(s.amount); }, 0) });
}
// Before an edit is written: the new `amount_before` cell when it changes what the item costs, else null.
function amountBeforeEdit_(id, payload) {
  if (payload.amount === undefined && payload.currency === undefined && !Array.isArray(payload.splits)) return null;
  var r = getAllRows('Recurring Expenses').find(function (x) { return x.id === id; });
  var now = new Date(), lastMonth = formatCalendarDate_(new Date(now.getFullYear(), now.getMonth(), 0)).substring(0, 7);
  if (!r || isVariableRecurring_(r) || String(r.made_month || '') > lastMonth) return null;   // made this month: it has no earlier ones
  var list = amountsBefore_(r);
  if (list.some(function (b) { return String(b.to) >= lastMonth; })) return null;   // changed again this month: what it was stays
  ensureRecurringExpenseSplitsSheet_();
  var shares = getAllRows('Recurring Expense Splits').filter(function (s) { return s.recurring_expense_id === id; })
    .map(function (s) { return { friend_id: String(s.friend_id), amount: Number(s.amount) }; });
  var key = function (rows) { return rows.map(function (s) { return s.friend_id + ':' + Number(s.amount); }).sort().join('|'); };
  var cur = r.currency || homeCurrency_();
  var changed = (payload.amount !== undefined && Number(payload.amount) !== Number(r.amount)) || (payload.currency !== undefined && payload.currency !== cur) ||
    (Array.isArray(payload.splits) && key(payload.splits.filter(function (s) { return s.friend_id && Number(s.amount) > 0; })) !== key(shares));
  if (!changed) return null;
  return JSON.stringify(list.concat([{ to: lastMonth, amount: Number(r.amount), currency: cur, shares: shares }]).slice(-12));   // unpaid months go back a year at most
}

function listRecurringExpenses() {
  var categoryById = rowsById_(getAllRows('Categories'));
  var splitSums = getRecurringExpenseSplitSums_();
  var rows = getRecurringExpenseRows_();
  var paidOnce = paidOneTimeIds_(rows, splitSums);
  return rows.map(function (r) {
    var out = recurringExpenseForClient_(r, categoryById, splitSums);
    if (out.frequency === 'once') out.paid = !!paidOnce[r.id];   // a one-time item whose date has come and a real entry matches it: the app files it under "Past"
    return out;
  }).sort(function (a, b) {
    var aOnce = a.frequency === 'once', bOnce = b.frequency === 'once';
    if (aOnce !== bOnce) return aOnce ? 1 : -1; // one-time items sort after recurring ones
    if (aOnce) return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0);
    if (a.day !== b.day) return a.day - b.day;
    return a.category_name.localeCompare(b.category_name);
  });
}

// id -> true for the one-time items whose date has come (today or earlier) and that a confirmed entry already matches.
function paidOneTimeIds_(rows, splitSums) {
  var today = formatCalendarDate_(new Date());
  var due = rows.filter(function (r) { return normalizeRecurringFrequency_(r.frequency) === 'once' && r.date && String(r.date) <= today && String(r.active) !== 'false'; });
  var paid = {};
  if (!due.length) return paid;
  var wanted = {};
  due.forEach(function (r) { wanted[r.category_id] = true; });
  var byCategory = {}, linked = {};
  var entrySplitSums = {};
  getAllRows('Entry Splits').forEach(function (sp) { entrySplitSums[sp.entry_id] = (entrySplitSums[sp.entry_id] || 0) + Number(sp.amount); });
  getAllRows('Entries').forEach(function (e) {
    noteLinked_(linked, e);
    if (e.status === 'confirmed' && wanted[e.category_id]) (byCategory[e.category_id] = byCategory[e.category_id] || []).push(e);
  });
  due.forEach(function (r) {
    paid[r.id] = withLinked_(byCategory[r.category_id], linked, r).some(function (e) {
      return entryMatchesRecurringOccurrence_(e, r, [String(r.date)], entrySplitSums, splitSums);
    });
  });
  return paid;
}

function normalizeRecurringFrequency_(freq) {
  if (freq === 'yearly') return 'yearly';
  if (freq === 'once') return 'once';
  if (freq === 'custom') return 'custom';
  return 'monthly';
}

// ---- Frequency "Other": every N days / weeks / months / years (2026-10-19) ----
//
// `frequency = 'custom'` with `interval` (N, a whole number) and
// `interval_unit` (days | weeks | months | years). Every date is counted from
// `start_date`, which is therefore required for these items (it is the
// anchor — for something that already happened, e.g. the last car service,
// use that date; the next one follows from it). Days/weeks are exact steps.
// Months/years keep the anchor's day and clamp it in shorter months, like a
// monthly item does (31st + every 2 months = Jan 31, Mar 31, May 31…).
var RECURRING_CUSTOM_UNITS_ = { days: 1, weeks: 1, months: 1, years: 1 };

function isCustomRecurring_(r) {
  return normalizeRecurringFrequency_(r.frequency) === 'custom';
}

function customIntervalOf_(r) {
  var n = Math.max(1, Math.floor(Number(r.interval) || 1));
  var unit = RECURRING_CUSTOM_UNITS_[r.interval_unit] ? r.interval_unit : 'months';
  return { n: n, unit: unit };
}

// Roughly how many days one step is (used to size match windows).
function customPeriodDays_(r) {
  var iv = customIntervalOf_(r);
  if (iv.unit === 'days') return iv.n;
  if (iv.unit === 'weeks') return iv.n * 7;
  if (iv.unit === 'months') return Math.round(iv.n * 30.44);
  return Math.round(iv.n * 365.25);
}

// Validated pair for a custom item; throws a readable error otherwise.
function validateCustomRecurring_(interval, unit, startDate) {
  var n = parseInt(interval, 10);
  if (!(n >= 1 && n <= 999) || String(parseInt(interval, 10)) !== String(interval).trim()) throw new Error(tr_('rec.customInterval'));
  if (!RECURRING_CUSTOM_UNITS_[unit]) throw new Error(tr_('rec.customUnit'));
  if (!startDate) throw new Error(tr_('rec.customNeedsStart'));
  return { interval: n, interval_unit: unit };
}

// Every date of the series inside [startDate, endDate], INCLUDING dates before
// the anchor (the series continues backwards: past payments of a recurring
// service are matched against it). The start/end-date filter of the item is
// applied by recurringExpenseOccurrencesInRange_, not here.
function customOccurrenceDatesRaw_(r, startDate, endDate) {
  var anchorStr = r.start_date ? String(r.start_date) : '';
  if (!anchorStr) return [];
  var iv = customIntervalOf_(r);
  var a = new Date(anchorStr + 'T00:00:00');
  var start = new Date(startDate + 'T00:00:00'), end = new Date(endDate + 'T00:00:00');
  var out = [];
  var guard = 0;
  if (iv.unit === 'days' || iv.unit === 'weeks') {
    var stepDays = iv.n * (iv.unit === 'weeks' ? 7 : 1);
    var diff = Math.round((start.getTime() - a.getTime()) / 86400000);
    for (var k = Math.floor(diff / stepDays); guard++ < 5000; k++) {
      var d = new Date(a.getFullYear(), a.getMonth(), a.getDate() + k * stepDays);
      if (d > end) break;
      if (d >= start) out.push(formatCalendarDate_(d));
    }
    return out;
  }
  var stepMonths = iv.n * (iv.unit === 'years' ? 12 : 1);
  var monthDiff = (start.getFullYear() - a.getFullYear()) * 12 + (start.getMonth() - a.getMonth());
  for (var j = Math.floor(monthDiff / stepMonths) - 1; guard++ < 5000; j++) {
    var total = a.getMonth() + j * stepMonths;
    var y = a.getFullYear() + Math.floor(total / 12);
    var m = ((total % 12) + 12) % 12;
    var d2 = clampedCalendarDate_(y, m + 1, a.getDate());
    if (d2 > end) break;
    if (d2 >= start) out.push(formatCalendarDate_(d2));
  }
  return out;
}

// Days around an occurrence within which a real entry counts as its payment.
// A fixed monthly/yearly item: 5 (the long-standing rule). A custom item never
// lets two neighbouring occurrences claim the same entry, so its window is at
// most half a step; a variable one ("approximately every 4-6 months", like a
// car service) uses that whole half-step because the real date is loose.
function recurringMatchWindowDays_(r) {
  if (!isCustomRecurring_(r)) return RECURRING_MATCH_DAY_WINDOW;
  var half = Math.max(0, Math.ceil(customPeriodDays_(r) / 2) - 1);
  return isVariableRecurring_(r) ? half : Math.min(RECURRING_MATCH_DAY_WINDOW, half);
}

function recurringExpenseForClient_(r, categoryById, splitSums) {
  var cat = categoryById[r.category_id];
  var frequency = normalizeRecurringFrequency_(r.frequency);
  // split_total: what's been split off to a friend (0 for the common
  // unsplit case). The frontend uses amount - split_total as this item's
  // own "big number" in the list, same "big = my share, small = total"
  // treatment a split real expense already gets (see CLAUDE.md).
  var splitTotal = (splitSums && splitSums[r.id]) || 0;
  // A variable item with history: what is split off is whatever the owner's
  // real share of its recent payments says (see recurringOwnAmount_).
  if (r.own_amount !== undefined) splitTotal = Math.max(0, Number(r.amount) - Number(r.own_amount));
  return {
    id: r.id,
    category_id: r.category_id,
    category_name: cat ? categoryLabel_(cat) : tr_('label.unknownCategory'),
    category_icon: cat ? cat.icon : '',
    category_color: cat ? cat.color : '',
    category_type: cat ? cat.type : 'expense',
    description: r.description || '',
    amount: Number(r.amount),
    currency: r.currency || homeCurrency_(),
    frequency: frequency,
    interval: frequency === 'custom' ? customIntervalOf_(r).n : null,
    interval_unit: frequency === 'custom' ? customIntervalOf_(r).unit : '',
    day: r.day ? Number(r.day) : 1,
    month: r.month ? Number(r.month) : 1,
    date: r.date || '',
    active: String(r.active) !== 'false',
    start_date: r.start_date || '',
    end_date: r.end_date || '',
    skipped_months: (r.skip_months || []).slice(),
    split_total: splitTotal,
    // Variable-amount item (see the block near the top): `amount` above is then
    // the current estimate; `base_amount` is what the owner typed.
    variable: isVariableRecurring_(r),
    match_words: r.match_words ? String(r.match_words) : '',
    base_amount: r.base_amount !== undefined ? r.base_amount : Number(r.amount),
    payments_used: r.payments_used || 0,
    amount_low: r.amount_low !== undefined ? Math.round(r.amount_low * 100) / 100 : null,
    amount_high: r.amount_high !== undefined ? Math.round(r.amount_high * 100) / 100 : null,
    trip_id: r.trip_id ? String(r.trip_id) : '',   // a one-time item counted as an estimate in this trip/event (Trips.gs)
    tag_ids: recurringTagIds_(r),   // its tags (owner, 2026-11-16): Annual makes its planned amounts annual (recurringIsAnnual_)
    payor_id: r.payor_id ? String(r.payor_id) : '',   // who pays a programmed income (owner, 2026-11-28)
    payor_name: recurringPayorName_(r)
  };
}

// "Received from" of a programmed income (owner, 2026-11-28): a person of the payers' list (Friends once payers and friends are one
// list), kept only for an item in an income category; anything else is saved blank.
function recurringPayorFor_(payorId, categoryId) {
  var id = String(payorId || '');
  if (!id) return '';
  var cat = getAllRows('Categories').find(function (c) { return c.id === categoryId; });
  if (!cat || cat.type !== 'income') return '';
  return getPayorRows_().some(function (p) { return String(p.id) === id; }) ? id : '';
}
function recurringPayorName_(r) {
  if (!r.payor_id) return '';
  var p = getPayorRows_().find(function (x) { return String(x.id) === String(r.payor_id); });
  return p ? String(p.name || '') : '';
}

function addRecurringExpense(payload) {
  ensureRecurringExpensesSheet_();
  var frequency = normalizeRecurringFrequency_(payload.frequency);
  var windowDates = frequency === 'once' ? { start_date: '', end_date: '' } : validateRecurringWindow_(payload.start_date, payload.end_date);
  var variable = validateVariableRecurring_(!!payload.variable, payload.match_words, frequency);
  var custom = frequency === 'custom'
    ? validateCustomRecurring_(payload.interval, payload.interval_unit, windowDates.start_date)
    : { interval: '', interval_unit: '' };
  // A custom item's day/month come from its start date (the anchor).
  var startDay = frequency === 'custom' ? Number(windowDates.start_date.substring(8, 10)) : null;
  var startMonth = frequency === 'custom' ? Number(windowDates.start_date.substring(5, 7)) : null;
  var re = {
    id: Utilities.getUuid(),
    category_id: payload.category_id,
    description: payload.description ? String(payload.description).trim() : '',
    amount: payload.amount,
    currency: payload.currency || homeCurrency_(),
    frequency: frequency,
    interval: custom.interval,
    interval_unit: custom.interval_unit,
    day: frequency === 'once' ? '' : (startDay || payload.day || 1),
    month: frequency === 'once' ? '' : (startMonth || payload.month || 1),
    date: frequency === 'once' ? (payload.date || '') : '',
    active: payload.active === false ? 'false' : 'true',
    start_date: windowDates.start_date,
    end_date: windowDates.end_date,
    variable: variable.variable ? 'true' : 'false',
    match_words: variable.match_words,
    trip_id: frequency === 'once' ? tripIdForProgrammed_(payload.trip_id, payload.category_id) : '',
    tag_ids: cleanRecurringTagIds_(payload.tag_ids),
    payor_id: recurringPayorFor_(payload.payor_id, payload.category_id),
    made_month: formatCalendarDate_(new Date()).substring(0, 7)   // earlier months are never shown as unpaid (carriedFrom_)
  };
  // A future-dated shared expense from the entry form arrives with its split (capability programSplits): checked before
  // anything is written, then saved in the same call.
  var splits = Array.isArray(payload.splits) ? payload.splits.filter(function (s) { return s && s.friend_id && Number(s.amount) > 0; }) : [];
  if (splits.length) {
    var splitSum = splits.reduce(function (sum, s) { return sum + Number(s.amount); }, 0);
    if (splitSum > Number(payload.amount) + 0.005) throw new Error(tr_('err.splitOverTotal'));
  }
  // A waiting (Needs review) entry given a future date in the full form becomes this item (capability programPending): checked
  // before anything is written, and the waiting entry is removed in the same call, as its Discard would.
  var pendingId = payload.pending_entry_id ? String(payload.pending_entry_id) : '';
  if (pendingId) {
    var pending = getEntryById_(pendingId);
    if (!pending || pending.status !== 'pending') throw new Error(tr_('err.pendingAlreadyHandled'));
    refuseRepaymentPartDiscard_(pendingId);
  }
  appendRowObject('Recurring Expenses', re);
  if (splits.length) saveRecurringExpenseSplits({ recurringExpenseId: re.id, splits: splits });
  if (pendingId) discardEntryWithRepayments_(pendingId);
  var categoryById = rowsById_(getAllRows('Categories'));
  return recurringExpenseForClient_(re, categoryById);
}

function updateRecurringExpense(payload) {
  ensureRecurringExpensesSheet_();
  var sheet = getSheet('Recurring Expenses');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload.id);
  if (rowIndex === -1) throw new Error(tr_('err.recurringNotFound'));

  headers = getHeaders(sheet);   // the ensure above may have just added the date columns
  if (payload.start_date !== undefined || payload.end_date !== undefined) {
    var current = getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.id; });
    var cleaned = validateRecurringWindow_(
      payload.start_date !== undefined ? payload.start_date : current.start_date,
      payload.end_date !== undefined ? payload.end_date : current.end_date
    );
    if (payload.start_date !== undefined) payload.start_date = cleaned.start_date;
    if (payload.end_date !== undefined) payload.end_date = cleaned.end_date;
  }

  // Variable-amount settings are checked against the item as it will be AFTER
  // this update (a yearly item can't be variable; a variable one needs words).
  if (payload.variable !== undefined || payload.match_words !== undefined || payload.frequency !== undefined) {
    var cur = getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.id; });
    var checked = validateVariableRecurring_(
      payload.variable !== undefined ? !!payload.variable : String(cur.variable) === 'true',
      payload.match_words !== undefined ? payload.match_words : cur.match_words,
      normalizeRecurringFrequency_(payload.frequency !== undefined ? payload.frequency : cur.frequency)
    );
    payload.variable = checked.variable;
    payload.match_words = checked.match_words;
  }

  // A custom item needs its interval, unit and start date (the anchor).
  if (payload.frequency !== undefined || payload.interval !== undefined || payload.interval_unit !== undefined || payload.start_date !== undefined) {
    var row = getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.id; });
    var mergedFreq = normalizeRecurringFrequency_(payload.frequency !== undefined ? payload.frequency : row.frequency);
    if (mergedFreq === 'custom') {
      var mergedStart = payload.start_date !== undefined ? payload.start_date : row.start_date;
      var c = validateCustomRecurring_(
        payload.interval !== undefined ? payload.interval : row.interval,
        payload.interval_unit !== undefined ? payload.interval_unit : row.interval_unit,
        mergedStart
      );
      payload.interval = c.interval;
      payload.interval_unit = c.interval_unit;
      if (mergedStart) {   // day/month follow the anchor
        payload.day = Number(String(mergedStart).substring(8, 10));
        payload.month = Number(String(mergedStart).substring(5, 7));
      }
    } else if (payload.frequency !== undefined) {
      payload.interval = '';
      payload.interval_unit = '';
    }
  }

  // Only a one-time EXPENSE item can sit inside a trip or event: anything else drops the link.
  if (payload.trip_id !== undefined || payload.frequency !== undefined || payload.category_id !== undefined) {
    var tripRow = getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.id; });
    var tripFreq = normalizeRecurringFrequency_(payload.frequency !== undefined ? payload.frequency : tripRow.frequency);
    payload.trip_id = tripFreq === 'once'
      ? tripIdForProgrammed_(payload.trip_id !== undefined ? payload.trip_id : tripRow.trip_id, payload.category_id !== undefined ? payload.category_id : tripRow.category_id)
      : '';
  }

  if (payload.tag_ids !== undefined) payload.tag_ids = cleanRecurringTagIds_(payload.tag_ids);
  // Who pays a programmed income (owner, 2026-11-28): kept only while its category is an income one.
  if (payload.payor_id !== undefined || payload.category_id !== undefined) {
    var payorRow = getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.id; });
    payload.payor_id = recurringPayorFor_(payload.payor_id !== undefined ? payload.payor_id : payorRow.payor_id,
      payload.category_id !== undefined ? payload.category_id : payorRow.category_id);
  }
  var before = amountBeforeEdit_(payload.id, payload);
  if (before) setCellByRow_(sheet, headers, rowIndex, 'amount_before', before);
  ['category_id', 'description', 'amount', 'currency', 'frequency', 'interval', 'interval_unit', 'day', 'month', 'date', 'active', 'start_date', 'end_date', 'variable', 'match_words', 'trip_id', 'tag_ids', 'payor_id'].forEach(function (field) {
    if (payload[field] === undefined) return;
    var value = payload[field];
    if (field === 'variable') value = value ? 'true' : 'false';
    if (field === 'match_words') value = String(value || '').trim();
    if (field === 'description') value = String(value || '').trim();
    if (field === 'active') value = (value === false || value === 'false') ? 'false' : 'true';
    if (field === 'frequency') value = normalizeRecurringFrequency_(value);
    setCellByRow_(sheet, headers, rowIndex, field, value);
  });
  // Its split in the same call (capability programSplitsEdit, Speed Batch 4, 2026-12-17: it was a second call); [] clears it.
  if (Array.isArray(payload.splits)) saveRecurringExpenseSplits({ recurringExpenseId: payload.id, splits: payload.splits });
  return { done: true };
}

// One-off admin action, same spirit as adminSetCategoryPeriodType — points
// a specific historical Entry at the Recurring Expense item it actually
// represents (see entryMatchesRecurringOccurrence_'s explicit-link check,
// above). Pass recurringExpenseId: '' to unlink. Self-heals the Entries
// column here too, rather than depending on some other call having
// already gone through getRecurringExpenseRows_() first.
function adminLinkEntryToRecurring(entryId, recurringExpenseId, month) {
  ensureEntriesRecurringLinkColumn_();
  ensureEntriesRecurringMonthColumn_();
  var sheet = getSheet('Entries');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, entryId);
  if (rowIndex === -1) throw new Error(tr_('err.entryNotFound'));
  setCellByRow_(sheet, headers, rowIndex, 'recurring_expense_id', recurringExpenseId || '');
  // Only a month other than the payment's own is stored; unlinking, or linking for its own month, clears it.
  var cur = getEntryById_(entryId);
  var own = String((cur && cur.date) || '').substring(0, 7);
  var m = recurringExpenseId && /^\d{4}-\d{2}$/.test(String(month || '')) && String(month) !== own ? String(month) : '';
  setCellByRow_(sheet, headers, rowIndex, 'recurring_month', m);
  return { done: true };
}

// Connector words in French/Spanish/English that show up constantly in
// these entry descriptions regardless of what the entry actually is —
// filtered out so they can't drive a false "shared word" signal below.
var RECURRING_MATCH_STOPWORDS_ = {
  de: 1, du: 1, des: 1, le: 1, la: 1, les: 1, un: 1, une: 1, et: 1, en: 1,
  sur: 1, pour: 1, avec: 1, dans: 1, au: 1, aux: 1, ce: 1, cette: 1,
  tous: 1, que: 1, qui: 1, se: 1, pas: 1, plus: 1, sans: 1, the: 1, of: 1,
  and: 1, for: 1, mois: 1, mes: 1, moi: 1, me: 1, mi: 1, el: 1, los: 1,
  las: 1, por: 1, con: 1, paye: 1, payee: 1, paiement: 1, debut: 1
};

// Words of 4+ letters, accents stripped and lowercased, minus the
// stoplist above — a real (if blunt) signal that two descriptions are
// talking about the same thing ("Amazon Prime" / "Amazon Prime (paiement
// tous les 15)"), without needing anything AI/fuzzy.
function significantWords_(text) {
  return String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(function (w) { return w.length >= 4 && !RECURRING_MATCH_STOPWORDS_[w]; });
}

// Suggests past confirmed Entries in this item's own category that might
// be its history but the day/currency/amount heuristic
// (entryMatchesRecurringOccurrence_) doesn't — and structurally can't be
// expected to — catch, e.g. logged under an old habit from before this
// was ever set up as "recurring." Deliberately not AI: a plain,
// explainable score from (a) how close the amount is, converted to PEN
// when currencies differ using the same latest-rate fallback as
// everywhere else, and (b) whether the entry's own description shares a
// real word with the recurring item's (see significantWords_). Nothing
// here gets linked automatically — this only ranks candidates for the
// owner to review in linkEntriesToRecurring, below. An entry already
// linked to some recurring item, or one the heuristic already matches
// against any active item in this category, is left out — nothing to
// fix there.
// "Past payments" in the Programmed item window (owner, 2026-11-05): the confirmed entries this item already counts as its
// payments — linked to it, or matched automatically (same rule as everywhere: category, ~10% amount, a few days from a due
// date) and not linked to another item. Newest first, at most 60. Only looks (a list… action).
function listRecurringPayments(payload) {
  var re = getRecurringExpenseRows_().filter(function (r) { return r.id === payload.recurringExpenseId; })[0];
  if (!re) throw new Error(tr_('err.recurringItemNotFound'));
  var recurringSplitSums = getRecurringExpenseSplitSums_();
  var entrySplitSumByEntry = {};
  getAllRows('Entry Splits').forEach(function (s) {
    entrySplitSumByEntry[s.entry_id] = (entrySplitSumByEntry[s.entry_id] || 0) + Number(s.amount);
  });
  var out = [];
  getAllRows('Entries').forEach(function (e) {
    if (e.status !== 'confirmed') return;
    var linked = e.recurring_expense_id === re.id;
    if (!linked && (e.recurring_expense_id || e.category_id !== re.category_id)) return;
    var d = new Date(String(e.date).substring(0, 10) + 'T00:00:00');
    var from = formatCalendarDate_(new Date(d.getFullYear(), d.getMonth(), d.getDate() - RECURRING_MATCH_DAY_WINDOW));
    var to = formatCalendarDate_(new Date(d.getFullYear(), d.getMonth(), d.getDate() + RECURRING_MATCH_DAY_WINDOW));
    var occDate = '';
    if (!linked) {
      var occ = recurringExpenseOccurrencesInRange_(re, from, to);
      if (!entryMatchesRecurringOccurrence_(e, re, occ, entrySplitSumByEntry, recurringSplitSums)) return;
      occDate = occ.slice().sort(function (x, y) {
        return Math.abs(daysBetweenDates_(e.date, x)) - Math.abs(daysBetweenDates_(e.date, y));
      })[0] || '';
    }
    out.push({ id: e.id, date: String(e.date).substring(0, 10), amount: Number(e.amount), currency: e.currency,
      description: e.description || '', linked: linked, _occ: occDate,
      for_month: linked ? entryPlanMonth_(e) : String(occDate || e.date).substring(0, 7),   // the month it pays (Ingrid, 2026-11-18)
      _gap: Math.abs(Number(e.amount) - Number(re.amount)) * 1000 + (occDate ? Math.abs(daysBetweenDates_(e.date, occDate)) : 0) });
  });
  // Several entries can fit the same due date (same category, ~10% amount, a few days): only the closest one is shown as
  // that date's automatic payment, so the list reads as one payment per due date. Linked entries always show.
  var bestByOcc = {};
  out.forEach(function (p) { if (p._occ && (!bestByOcc[p._occ] || p._gap < bestByOcc[p._occ]._gap)) bestByOcc[p._occ] = p; });
  out = out.filter(function (p) { return p.linked || bestByOcc[p._occ] === p; })
    .map(function (p) { return { id: p.id, date: p.date, amount: p.amount, currency: p.currency, description: p.description, linked: p.linked, for_month: p.for_month }; });
  out.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  return { payments: out.slice(0, 60), total: out.length };
}

function findRecurringLinkCandidates(payload) {
  var re = getRecurringExpenseRows_().filter(function (r) { return r.id === payload.recurringExpenseId; })[0];
  if (!re) throw new Error(tr_('err.recurringItemNotFound'));

  var categoryRecurring = getRecurringExpenseRows_().filter(function (r) {
    return r.category_id === re.category_id && String(r.active) !== 'false';
  });
  var allEntries = getAllRows('Entries').filter(function (e) {
    return e.status === 'confirmed' && e.category_id === re.category_id;
  });
  var recurringSplitSums = getRecurringExpenseSplitSums_();
  var entrySplitSumByEntry = {};
  getAllRows('Entry Splits').forEach(function (s) {
    entrySplitSumByEntry[s.entry_id] = (entrySplitSumByEntry[s.entry_id] || 0) + Number(s.amount);
  });

  var ratesByCurrency = buildRatesByCurrency_();
  function toPenAmount_(amount, currency, dateStr) {
    if (currency === homeCurrency_()) return amount;
    var rate = rateToMain_(ratesByCurrency, currency, String(dateStr).substring(0, 7));
    return rate != null ? amount * rate : null;
  }

  var todayStr = formatCalendarDate_(new Date());
  var reAmountPen = toPenAmount_(Number(re.amount), re.currency || homeCurrency_(), todayStr);
  // The item's OWN share (a rent split three ways: the full USD 800 and the
  // owner's USD 266). An old entry may hold only his share and a new one the
  // full payment with splits, so each pair is compared like with like.
  var reOwnPen = toPenAmount_(recurringOwnAmount_(re, recurringSplitSums), re.currency || homeCurrency_(), todayStr);
  var reWords = significantWords_(re.description);

  var candidates = [];
  allEntries.forEach(function (e) {
    if (e.recurring_expense_id) return;

    var d = new Date(e.date + 'T00:00:00');
    var winStart = new Date(d.getFullYear(), d.getMonth(), d.getDate() - RECURRING_MATCH_DAY_WINDOW);
    var winEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate() + RECURRING_MATCH_DAY_WINDOW);
    var winStartStr = formatCalendarDate_(winStart), winEndStr = formatCalendarDate_(winEnd);
    var alreadyMatched = categoryRecurring.some(function (r) {
      var occ = recurringExpenseOccurrencesInRange_(r, winStartStr, winEndStr);
      return entryMatchesRecurringOccurrence_(e, r, occ, entrySplitSumByEntry, recurringSplitSums);
    });
    if (alreadyMatched) return;

    var entryAmountPen = toPenAmount_(Number(e.amount), e.currency, e.date);
    var entryOwnPen = toPenAmount_(ownShareOf_(e.amount, entrySplitSumByEntry[e.id]), e.currency, e.date);
    if (entryAmountPen == null || reAmountPen == null) return;
    // Closest of: full amount vs full amount, own share vs own share.
    var amountScore = 1 - Math.abs(entryAmountPen - reAmountPen) / Math.max(entryAmountPen, reAmountPen, 1);
    if (entryOwnPen != null && reOwnPen != null) {
      amountScore = Math.max(amountScore, 1 - Math.abs(entryOwnPen - reOwnPen) / Math.max(entryOwnPen, reOwnPen, 1));
    }
    if (amountScore < 0.6) return; // more than ~40% off — not worth surfacing

    var wordScore = significantWords_(e.description).some(function (w) { return reWords.indexOf(w) !== -1; }) ? 0.5 : 0;

    candidates.push({
      id: e.id,
      date: e.date,
      amount: Number(e.amount),
      currency: e.currency,
      description: e.description || '',
      score: amountScore + wordScore
    });
  });

  // Rounded to the nearest 0.05 before comparing — two candidates whose
  // raw scores differ by, say, 0.006 (a PEN 2 difference in amount
  // closeness) aren't meaningfully "more likely" than each other, but
  // full-precision comparison here always treated them as strictly
  // ordered, so within a whole tier of similarly-priced-but-unrelated
  // candidates (several gas fill-ups near a car insurance payment's own
  // amount, say) the list read as shuffled rather than sorted by
  // anything a person could see. Rounding first means genuinely
  // similar-confidence candidates actually tie, falling through to the
  // date tiebreaker — most recent first, since a recent entry is the one
  // most likely to be what the owner is currently trying to reconcile.
  candidates.sort(function (a, b) {
    var aTier = Math.round(a.score * 20) / 20;
    var bTier = Math.round(b.score * 20) / 20;
    if (bTier !== aTier) return bTier - aTier;
    return a.date < b.date ? 1 : -1;
  });

  return { candidates: candidates.slice(0, 60) };
}

// Applies the owner's picks from findRecurringLinkCandidates — plain
// batch version of adminLinkEntryToRecurring, used by the in-app "Link
// selected" flow rather than a scripted one-off.
function linkEntriesToRecurring(payload) {
  ensureEntriesRecurringLinkColumn_();
  var sheet = getSheet('Entries');
  var headers = getHeaders(sheet);
  var entryIds = payload.entryIds || [];
  // Each with the month it pays (owner, 2026-11-18): a payment picked by hand follows the same rule as "Is this your Salary for August?".
  var item = payload.recurringExpenseId ? getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.recurringExpenseId; }) : null;
  entryIds.forEach(function (entryId) {
    var rowIndex = findRowIndexById(sheet, headers, entryId);
    if (rowIndex === -1) return;
    var e = item ? getEntryById_(entryId) : null;
    adminLinkEntryToRecurring(entryId, payload.recurringExpenseId, e ? planMonthForLink_(e, item) : '');
  });
  return { linked: entryIds.length };
}

function deleteRecurringExpense(id) {
  ensureRecurringExpensesSheet_();
  var sheet = getSheet('Recurring Expenses');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, id);
  if (rowIndex !== -1) deleteSheetRows_(sheet, rowIndex, 1);
  ensureRecurringExpenseSplitsSheet_();
  deleteRowsWhere_('Recurring Expense Splits', function (row) { return row.recurring_expense_id === id; });
  ensureRecurringSkipsSheet_();
  deleteRowsWhere_('Recurring Skips', function (row) { return row.recurring_expense_id === id; });
  return { done: true };
}

// The programmed items that are still paused, just enough to name them: the app asks what to do with each one (getMeta). Reads nothing,
// and creates no sheet, for a copy that has never programmed anything.
function pausedProgrammedForApp_() {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Recurring Expenses')) return [];
  var categoryById = rowsById_(getAllRowsCached_('Categories'));
  // Only the tab itself (2026-11-28): the full Programmed list (every entry, splits, estimates) took 1.8 s of each start for this check.
  return getAllRows('Recurring Expenses').filter(function (r) { return r.id && String(r.active) === 'false'; }).map(function (r) {
    var cat = categoryById[r.category_id];
    return {
      id: String(r.id), description: r.description || '', category_name: cat ? categoryLabel_(cat) : tr_('label.unknownCategory'),
      category_icon: cat ? cat.icon : '', amount: Number(r.amount), currency: r.currency || homeCurrency_(),
      frequency: normalizeRecurringFrequency_(r.frequency), start_date: r.start_date || ''
    };
  });
}

// Pause no longer exists (2026-10-31). A PAUSED repeating item behaves like one that ended on its last paid occurrence: nothing is projected, and
// the payments it explains (every one matched up to today, even made after the pause) stay out of the averages. So a paused item becomes ACTIVE
// with end_date = its last paid occurrence (and start_date = its first paid occurrence when it had none), and NO figure changes. That only holds
// when the converted item has no UNPAID occurrence (an active item counts those as "Programmed", a paused one counted nothing) and explains
// exactly the same payments, so every candidate is simulated first (pausedConversionPlan_) and anything that would change a figure stays paused
// for the person to decide: never paid, missed months, one-time items, items whose start is still ahead. Nothing is ever deleted.
// Idempotent: a converted item is no longer paused. Returns { converted: n, remaining: [ids still paused] }.
function convertPausedProgrammed_() {
  var rows = getRecurringExpenseRows_();
  var paused = rows.filter(function (r) { return String(r.active) === 'false'; });
  if (!paused.length) return { converted: 0, remaining: [] };
  var today = formatCalendarDate_(new Date());
  var categories = rowsById_(getAllRows('Categories'));
  var recurringSplitSums = getRecurringExpenseSplitSums_();
  var entrySplitSums = {};
  getAllRows('Entry Splits').forEach(function (sp) { entrySplitSums[sp.entry_id] = (entrySplitSums[sp.entry_id] || 0) + Number(sp.amount); });
  var wanted = {};
  paused.forEach(function (r) { wanted[r.category_id] = true; });
  var byCategory = {}, linked = {};
  getAllRows('Entries').forEach(function (e) {
    var cat = categories[e.category_id];
    noteLinked_(linked, e);
    if (e.status === 'confirmed' && wanted[e.category_id] && cat && e.type === cat.type) (byCategory[e.category_id] = byCategory[e.category_id] || []).push(e);
  });
  var sheet = getSheet('Recurring Expenses');
  var headers = getHeaders(sheet);
  var converted = 0, remaining = [];
  paused.forEach(function (r) {
    var plan = normalizeRecurringFrequency_(r.frequency) === 'once' || (r.start_date && String(r.start_date) > today)
      ? null
      : pausedConversionPlan_(r, withLinked_(byCategory[r.category_id], linked, r), today, entrySplitSums, recurringSplitSums);
    var rowIndex = plan ? findRowIndexById(sheet, headers, r.id) : -1;
    if (!plan || rowIndex === -1) { remaining.push(String(r.id)); return; }
    setCellByRow_(sheet, headers, rowIndex, 'active', 'true');
    if (!r.start_date) setCellByRow_(sheet, headers, rowIndex, 'start_date', plan.start);
    if (!r.end_date) setCellByRow_(sheet, headers, rowIndex, 'end_date', plan.end);
    converted++;
  });
  return { converted: converted, remaining: remaining };
}

// The occurrence dates (ascending, up to today) of a repeating item that a confirmed entry already matches, ignoring pause and nothing else: its
// own start/end dates and skipped months still apply. [] when nothing was ever paid.
function paidOccurrenceDates_(r, entries, today, entrySplitSums, recurringSplitSums) {
  if (!entries.length) return [];
  var minDate = '9999-99-99';
  entries.forEach(function (e) { if (String(e.date) < minDate) minDate = String(e.date); });
  var history = Object.assign({}, r, { active: 'true' });
  var from = r.start_date && String(r.start_date) < minDate ? String(r.start_date) : minDate;
  return recurringExpenseOccurrencesInRange_(history, from, today).filter(function (o) {
    return entries.some(function (e) { return entryMatchesRecurringOccurrence_(e, history, [o], entrySplitSums, recurringSplitSums); });
  }).map(String).sort();
}

// { start, end } for a paused repeating item, or null when converting it would change a figure (see convertPausedProgrammed_).
function pausedConversionPlan_(r, entries, today, entrySplitSums, recurringSplitSums) {
  if (!entries.length) return null;
  var minDate = '9999-99-99';
  entries.forEach(function (e) { if (String(e.date) < minDate) minDate = String(e.date); });
  var history = Object.assign({}, r, { active: 'true' });
  function matches_(item, e, occ) { return entryMatchesRecurringOccurrence_(e, item, occ, entrySplitSums, recurringSplitSums); }
  // The entries this item explains today (what ProjectionMethods.buildMonthlySeries_ leaves out of the averages), as a set of ids.
  function explained_(item) {
    var occ = recurringExpenseOccurrencesInRange_(item, minDate, today);
    var ids = {};
    if (occ.length) entries.forEach(function (e) { if (matches_(item, e, occ)) ids[e.id] = true; });
    return ids;
  }
  var paid = paidOccurrenceDates_(r, entries, today, entrySplitSums, recurringSplitSums);
  if (!paid.length) return null;   // never paid: nothing to anchor an end date to, and its past occurrences would turn into "unpaid"
  var start = r.start_date ? String(r.start_date) : paid[0];
  var end = r.end_date ? String(r.end_date) : paid[paid.length - 1];
  var candidate = Object.assign({}, history, { start_date: start, end_date: end });
  // Every occurrence of the converted item must already be paid, or it would show up as "Programmed" ...
  var candidateFrom = start < minDate ? start : minDate;
  var unpaid = recurringExpenseOccurrencesInRange_(candidate, candidateFrom, today).some(function (o) {
    return !entries.some(function (e) { return matches_(candidate, e, [o]); });
  });
  if (unpaid) return null;
  // ... and it must explain exactly the payments it explains now, or the averages would move.
  var before = explained_(history), after = explained_(candidate);
  var same = Object.keys(before).length === Object.keys(after).length && Object.keys(before).every(function (id) { return after[id]; });
  return same ? { start: start, end: end } : null;
}

// Your own copy is not healed (heals are for friends' copies): the app calls this once when it finds paused items, and it does the same
// conversion one time (the answer is remembered). A friend's copy answers "skip": its heal did it. Returns { ran, converted, remaining }.
function convertPausedProgrammedForOwnerOnce() {
  var props = PropertiesService.getScriptProperties();
  if (isFriendCopy_() || props.getProperty('PAUSED_CONVERTED_OWNER') === 'yes') return { ran: false, converted: 0, remaining: pausedProgrammedForApp_().map(function (x) { return x.id; }) };
  var out = convertPausedProgrammed_();
  props.setProperty('PAUSED_CONVERTED_OWNER', 'yes');
  return { ran: true, converted: out.converted, remaining: out.remaining };
}

// Several items at once (the Delete choices on More → Programmed items). One pass over the three sheets.
// First-use Programmed items practice: its item is named like this (both languages). The cleanup (below) only ever touches that name.
function isPracticeProgrammed_(r) {
  return /^(Practice item|Elemento de pr\u00e1ctica)$/.test(String((r && r.description) || '').trim());
}

// The Programmed items practice cleanup in ONE call: every item named like the practice's (with its splits and skipped months), and
// the payment the practice recorded for it ("Record the payment…" fills the entry's description from the item, so it carries the same
// name). A REAL entry the person may have linked to the practice item is never deleted, only unlinked.
//   payload: { started_on }  (the practice's own entries are never older than the day it started)
function removePracticeProgrammed(payload) {
  return withScriptLockOnce_(function () {
    var out = { items: 0, entries: 0, unlinked: 0 };
    ensureRecurringExpensesSheet_();
    var ids = getAllRows('Recurring Expenses').filter(isPracticeProgrammed_).map(function (r) { return String(r.id); });
    var startedOn = String((payload && payload.started_on) || '');
    getAllRows('Entries').forEach(function (e) {
      var isMine = /^(Practice item|Elemento de pr\u00e1ctica)$/.test(String(e.description || '').trim()) && (!startedOn || String(e.date) >= startedOn);
      if (isMine && e.type !== 'transfer') {
        try { discardEntryWithRepayments_(e.id, 'cancel'); out.entries++; } catch (err) { /* it stays: the person can delete it by hand */ }
      } else if (ids.indexOf(String(e.recurring_expense_id)) !== -1) {
        setEntryField_(e.id, 'recurring_expense_id', '');
        out.unlinked++;
      }
    });
    if (ids.length) out.items = deleteRecurringExpenses({ ids: ids }).deleted.length;
    return out;
  });
}

function deleteRecurringExpenses(payload) {
  var ids = {};
  ((payload && payload.ids) || []).forEach(function (id) { ids[String(id)] = true; });
  if (!Object.keys(ids).length) return { deleted: [] };
  ensureRecurringExpensesSheet_();
  var deleted = getAllRows('Recurring Expenses').filter(function (r) { return ids[String(r.id)]; }).map(function (r) { return String(r.id); });
  deleteRowsWhere_('Recurring Expenses', function (row) { return ids[String(row.id)] === true; });
  ensureRecurringExpenseSplitsSheet_();
  deleteRowsWhere_('Recurring Expense Splits', function (row) { return ids[String(row.recurring_expense_id)] === true; });
  ensureRecurringSkipsSheet_();
  deleteRowsWhere_('Recurring Skips', function (row) { return ids[String(row.recurring_expense_id)] === true; });
  return { deleted: deleted };
}

// Bulk "Stop them" (Edit → Delete on More → Programmed items): each repeating item ends on the date of ITS OWN last matched payment (the same date the
// "choose its last day" calendar opens on), so no date is asked and no figure changes (what it explained stays explained; nothing is forecast after
// it). It also switches the item on if it was paused. Skipped, and reported back: a one-time item (no end date), an item whose start is still ahead,
// an item that was never paid (nothing to anchor to), an unknown id. An item whose end date is already on or before that date is left as it is.
// Returns { stopped: [{ id, end_date }], skipped: [{ id, reason: 'once' | 'notStarted' | 'neverPaid' | 'missing' }] }.
function stopRecurringAtLastPayment(payload) {
  ensureRecurringExpensesSheet_();
  var rows = getRecurringExpenseRows_();
  var today = formatCalendarDate_(new Date());
  var categories = rowsById_(getAllRows('Categories'));
  var recurringSplitSums = getRecurringExpenseSplitSums_();
  var entrySplitSums = {};
  getAllRows('Entry Splits').forEach(function (sp) { entrySplitSums[sp.entry_id] = (entrySplitSums[sp.entry_id] || 0) + Number(sp.amount); });
  var ids = ((payload && payload.ids) || []).map(String);
  var wanted = {};
  rows.forEach(function (r) { if (ids.indexOf(String(r.id)) !== -1) wanted[r.category_id] = true; });
  var byCategory = {}, linked = {};
  getAllRows('Entries').forEach(function (e) {
    var cat = categories[e.category_id];
    noteLinked_(linked, e);
    if (e.status === 'confirmed' && wanted[e.category_id] && cat && e.type === cat.type) (byCategory[e.category_id] = byCategory[e.category_id] || []).push(e);
  });
  var sheet = getSheet('Recurring Expenses');
  var headers = getHeaders(sheet);
  var stopped = [], skipped = [], seen = {};
  ids.forEach(function (id) {
    if (seen[id]) return;
    seen[id] = true;
    var r = rows.find(function (x) { return String(x.id) === id; });
    if (!r) { skipped.push({ id: id, reason: 'missing' }); return; }
    if (normalizeRecurringFrequency_(r.frequency) === 'once') { skipped.push({ id: id, reason: 'once' }); return; }
    if (r.start_date && String(r.start_date) > today) { skipped.push({ id: id, reason: 'notStarted' }); return; }
    var paid = paidOccurrenceDates_(r, withLinked_(byCategory[r.category_id], linked, r), today, entrySplitSums, recurringSplitSums);
    if (!paid.length) { skipped.push({ id: id, reason: 'neverPaid' }); return; }
    var last = paid[paid.length - 1];
    var rowIndex = findRowIndexById(sheet, headers, id);
    var end = r.end_date && String(r.end_date) <= last ? String(r.end_date) : last;
    if (String(r.end_date || '') !== end) setCellByRow_(sheet, headers, rowIndex, 'end_date', end);
    if (String(r.active) === 'false') setCellByRow_(sheet, headers, rowIndex, 'active', 'true');
    stopped.push({ id: id, end_date: end });
  });
  return { stopped: stopped, skipped: skipped };
}

// What deleting these programmed items would add to each category's monthly average ("Expected"), in the main currency: the payments they
// explain stop being explained and become ordinary spending. Worked out with the category's own projection method, from the same series
// Projections uses, once with the items and once without. Income and one-time items that explain nothing in the window come out as 0.
// Returns { items: [{ id, monthlyEffectPen, lastPaid }], totalPen }; the total is per category, so items sharing a category are not double counted.
function previewProgrammedDelete(payload) {
  var ids = ((payload && payload.ids) || []).map(String);
  var rows = getRecurringExpenseRows_().filter(function (r) { return ids.indexOf(String(r.id)) !== -1; });
  var categories = rowsById_(getAllRows('Categories'));
  ensureCategoryProjectionMethodColumn_();
  var asOfKey = formatCalendarDate_(new Date()).substring(0, 7);
  var defaultMethodId = getProjectionDefaultMethod_();
  function rateFor_(categoryId, excludeIds) {
    var series = buildMonthlySeries_([categoryId], excludeIds);
    var cat = categories[categoryId];
    return predictCategoryBase_(series[categoryId], parseProjectionMethod_(categoryMethodId_(cat, defaultMethodId)), asOfKey).ratePerMonth || 0;
  }
  var byCategory = {};
  rows.forEach(function (r) {
    var cat = categories[r.category_id];
    if (!cat || (cat.type !== 'expense' && cat.type !== 'investment')) return;   // income has no average to fall back on
    (byCategory[r.category_id] = byCategory[r.category_id] || []).push(String(r.id));
  });
  // The date of each repeating item's last matched payment: where the "choose its last day" calendar opens (and what it tells the person).
  var today = formatCalendarDate_(new Date());
  var recurringSplitSums = getRecurringExpenseSplitSums_();
  var entrySplitSums = {};
  var wantedCats = {};
  rows.forEach(function (r) { wantedCats[r.category_id] = true; });
  var entriesByCategory = {}, linked = {};
  getAllRows('Entry Splits').forEach(function (sp) { entrySplitSums[sp.entry_id] = (entrySplitSums[sp.entry_id] || 0) + Number(sp.amount); });
  getAllRows('Entries').forEach(function (e) {
    var cat = categories[e.category_id];
    noteLinked_(linked, e);
    if (e.status === 'confirmed' && wantedCats[e.category_id] && cat && e.type === cat.type) (entriesByCategory[e.category_id] = entriesByCategory[e.category_id] || []).push(e);
  });
  var items = rows.map(function (r) {
    var paid = normalizeRecurringFrequency_(r.frequency) === 'once' ? [] : paidOccurrenceDates_(r, withLinked_(entriesByCategory[r.category_id], linked, r), today, entrySplitSums, recurringSplitSums);
    return { id: String(r.id), monthlyEffectPen: 0, lastPaid: paid.length ? paid[paid.length - 1] : '' };
  });
  var total = 0;
  Object.keys(byCategory).forEach(function (categoryId) {
    var group = byCategory[categoryId];
    var before = rateFor_(categoryId, null);
    group.forEach(function (id) {
      var one = items.find(function (x) { return x.id === id; });
      one.monthlyEffectPen = Math.max(0, Math.round((rateFor_(categoryId, [id]) - before) * 100) / 100);
    });
    // One item in the category: its own figure IS the category's; no second pass.
    total += group.length === 1 ? items.find(function (x) { return x.id === group[0]; }).monthlyEffectPen : Math.max(0, rateFor_(categoryId, group) - before);
  });
  return { items: items, totalPen: Math.round(total * 100) / 100 };
}

// ---- Skipping one occurrence / marking an entry as the payment ----

function assertRecurringMonth_(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw new Error(tr_('err.monthFormat'));
}

function assertRecurringExists_(id) {
  ensureRecurringExpensesSheet_();
  if (!getAllRows('Recurring Expenses').some(function (r) { return r.id === id; })) {
    throw new Error(tr_('err.recurringNotFound'));
  }
}

// "This month's rent is waived / the trip was cancelled": that one
// occurrence stops counting as expected (Programmed this month, Budgets,
// Projections) without touching the item or its other months. Idempotent.
function skipRecurringOccurrence(payload) {
  assertRecurringMonth_(payload.month);
  assertRecurringExists_(payload.id);
  ensureRecurringSkipsSheet_();
  var already = getAllRows('Recurring Skips').some(function (s) {
    return s.recurring_expense_id === payload.id && String(s.month) === payload.month;
  });
  if (!already) appendRowObject('Recurring Skips', { id: Utilities.getUuid(), recurring_expense_id: payload.id, month: payload.month });
  return { done: true };
}

// "Skip all" on Home's earlier months still unpaid (testers, 2026-12-29): several occurrences in one call. { items: [{ id, month }] }.
function skipRecurringOccurrences(payload) {
  var items = ((payload && payload.items) || []).slice(0, 200);
  var known = {}, skipped = {};
  getRecurringExpenseRows_().forEach(function (r) { known[r.id] = true; });
  items.forEach(function (i) { assertRecurringMonth_(i.month); });
  ensureRecurringSkipsSheet_();
  getAllRows('Recurring Skips').forEach(function (s) { skipped[s.recurring_expense_id + '|' + s.month] = true; });
  var add = items.filter(function (i) {
    var key = i.id + '|' + i.month;
    if (!known[i.id] || skipped[key]) return false;   // deleted meanwhile, or already skipped
    return (skipped[key] = true);
  });
  appendObjectsBatch_('Recurring Skips', add.map(function (i) { return { id: Utilities.getUuid(), recurring_expense_id: i.id, month: i.month }; }));
  return { done: true, skipped: add.length };
}

function unskipRecurringOccurrence(payload) {
  assertRecurringMonth_(payload.month);
  ensureRecurringSkipsSheet_();
  deleteRowsWhere_('Recurring Skips', function (s) {
    return s.recurring_expense_id === payload.id && String(s.month) === payload.month;
  });
  return { done: true };
}

// Manual override for the rare case automatic matching (same category and
// currency, ~10% amount, within 5 days) misses a real payment: point one
// entry at the item it paid ('' to unlink). Automatic matching stays on.
// ---- "Repeat…" in the entry form (owner, 2026-11-05) ----
// Saving an entry with a frequency also makes a Programmed item from it (same category, amount, currency, description and
// split, starting on the entry's date) and links the entry as its first payment. Monthly, yearly or "Other" (every N days /
// weeks / months / years); never one-time. A repeat of the same save finds the entry already linked and makes nothing new.
function validateEntryRepeat_(rep) {
  var freq = String(rep && rep.frequency || '');
  if (freq !== 'monthly' && freq !== 'yearly' && freq !== 'custom') throw new Error(tr_('rec.repeatFrequency'));
  if (freq === 'custom') validateCustomRecurring_(rep.interval, rep.interval_unit, '2000-01-01');
  if (rep.end_date) validateRecurringWindow_('2000-01-01', rep.end_date);
}

function repeatEntryAsProgrammed_(entryId, rep) {
  var e = getEntryById_(entryId);
  if (!e) throw new Error(tr_('err.entryNotFound'));
  if (e.recurring_expense_id) return { id: e.recurring_expense_id, existing: true };
  if (e.type !== 'expense' && e.type !== 'income') throw new Error(tr_('rec.repeatType'));
  if (!e.category_id) throw new Error(tr_('rec.repeatNeedsCategory'));
  var item = addRecurringExpense({
    category_id: e.category_id,
    description: e.description || '',
    amount: Math.abs(Number(e.amount)),
    currency: e.currency,
    frequency: rep.frequency,
    interval: rep.interval,
    interval_unit: rep.interval_unit,
    start_date: String(e.date).substring(0, 10),
    day: Number(String(e.date).substring(8, 10)),     // day and month come from the start date, as in the Programmed item form
    month: Number(String(e.date).substring(5, 7)),
    end_date: rep.end_date || '',
    active: true
  });
  if (e.type === 'expense') {
    var splits = getAllRows('Entry Splits').filter(function (s) { return s.entry_id === entryId; })
      .map(function (s) { return { friend_id: s.friend_id, amount: Number(s.amount) }; });
    if (splits.length) saveRecurringExpenseSplits({ recurringExpenseId: item.id, splits: splits });
  }
  linkEntryToRecurring({ entryId: entryId, recurringExpenseId: item.id });
  return { id: item.id, frequency: item.frequency };
}

function linkEntryToRecurring(payload) {
  if (payload.recurringExpenseId) assertRecurringExists_(payload.recurringExpenseId);
  var result = adminLinkEntryToRecurring(payload.entryId, payload.recurringExpenseId, payload.month);
  // Undo of a link made by mistake (owner, 2026-11-28: a list that loaded under the finger linked the wrong entry): unlinking can
  // also take back what the link added — the item's tags it brought (`removeTagIds`) and the trip it gave (`clearTrip`).
  if (!payload.recurringExpenseId) {
    var dropTags = (payload.removeTagIds || []).map(String);
    if (dropTags.length) {
      deleteRowsWhere_('Entry Tags', function (r) { return String(r.entry_id) === String(payload.entryId) && dropTags.indexOf(String(r.tag_id)) !== -1; });
      touchEntriesById_([payload.entryId]);
    }
    if (payload.clearTrip) { setEntryField_(payload.entryId, 'trip_id', ''); touchEntriesById_([payload.entryId]); }
    return result;
  }
  // The owner just said this entry IS the payment for an estimate that sits in a
  // trip/event: the payment joins that trip too (unless it already has one).
  if (payload.recurringExpenseId) {
    var item = getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.recurringExpenseId; });
    var entry = getEntryById_(payload.entryId);
    if (item && item.trip_id && entry && entry.type === 'expense' && !entry.trip_id && validTripIdOrBlank_(item.trip_id)) {
      ensureEntriesTripColumn_();
      setEntryField_(payload.entryId, 'trip_id', String(item.trip_id));
      result.tripSet = true;
    }
    // Picked by hand in "Mark as paid…": the payment gets the item's tags (only added, never removed). The "Record the payment…" form
    // already carried them and the person may have removed one there, so it links with addTags false.
    if (item && payload.addTags !== false) {
      var added = addTagsToEntry_(payload.entryId, recurringTagIds_(item));
      if (added.length) result.tagsAdded = added;
    }
  }
  return result;
}

// "Mark as paid" when nothing was logged yet: records the payment itself as a
// confirmed entry made from the item (its category, description, currency and
// trip; the amount and date the owner confirms) and links it to the item, so
// the item counts as paid. Splits are carried only when the form sends them (same rule as a confirmed
// entry from an email). Splits: the form sends the item's saved split (scaled to the amount) unless unticked.
function recordRecurringPayment(payload) {
  var item = getAllRows('Recurring Expenses').find(function (r) { return r.id === payload.recurringExpenseId; });
  if (!item) throw new Error(tr_('err.recurringNotFound'));
  var amount = Number(payload.amount);
  if (!(amount > 0)) throw new Error(tr_('err.amountPositive'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.date || ''))) throw new Error(tr_('err.dateRequired'));
  var cat = rowsById_(getAllRows('Categories'))[item.category_id];
  var type = cat ? cat.type : 'expense';
  var entry = createEntry({
    type: type, date: payload.date, amount: amount, currency: item.currency,
    category_id: item.category_id, description: item.description || '',
    payment_method_id: payload.payment_method_id || '', paid_by: 'me',
    trip_id: type === 'expense' ? item.trip_id : ''
  });
  adminLinkEntryToRecurring(entry.id, item.id);
  // The split the owner sees (and may untick) in the form: friends owe their share as for any entry.
  if (type === 'expense' && payload.splits && payload.splits.length) saveEntrySplits(entry.id, payload.splits);
  return entry;
}

// The picker for "Mark as paid": EVERY confirmed entry of the item's own kind
// (income vs expense) in this calendar month, in any currency, plus the last
// two days of the previous month when the item falls on the 1st/2nd. The 10
// most similar come first (is_top), then all the rest by date.
function listEntriesForRecurringMonth(payload) {
  assertRecurringMonth_(payload.month);
  var re = getRecurringExpenseRows_().find(function (r) { return r.id === payload.id; });
  if (!re) throw new Error(tr_('err.recurringNotFound'));
  if (payload.carried) re = recurringAsOf_(re, payload.month);
  var categoryById = rowsById_(getAllRows('Categories'));
  var cat = categoryById[re.category_id];
  var type = cat ? cat.type : 'expense';
  var y = Number(payload.month.substring(0, 4)), m = Number(payload.month.substring(5, 7));
  var monthStart = payload.month + '-01';
  var monthEnd = payload.month + '-' + pad2_(new Date(y, m, 0).getDate());
  // The item's billing date this month (a yearly item in another month has
  // none: fall back to its day, clamped, so ranking still has a date).
  var occ = recurringExpenseOccurrencesInRange_(re, monthStart, monthEnd)[0] ||
    formatCalendarDate_(clampedCalendarDate_(y, m, re.day ? Number(re.day) : 1));
  var win = matchPickerWindow_(occ);
  if (payload.carried) win.hi = formatCalendarDate_(new Date());   // an earlier month's bill, paid late: up to today
  var entrySplitSums = {};
  getAllRows('Entry Splits').forEach(function (s) {
    entrySplitSums[s.entry_id] = (entrySplitSums[s.entry_id] || 0) + Number(s.amount);
  });
  var payerName = {};   // who paid an income, shown on its row (testers 2.85.0, Lucía: the payer-first order could not be seen)
  if (type === 'income') getPayorRows_().forEach(function (pp) { payerName[String(pp.id)] = String(pp.name || ''); });
  var candidates = getAllRows('Entries')
    .filter(function (e) {
      // An entry that already paid another item is not offered: linking it here would leave that item unpaid.
      if (e.recurring_expense_id && e.recurring_expense_id !== re.id) return false;
      return e.status === 'confirmed' && e.type === type && e.date >= win.lo && e.date <= win.hi;
    })
    .map(function (e) {
      return {
        id: e.id, date: e.date, amount: Number(e.amount), currency: e.currency,
        own_amount: ownShareOf_(e.amount, entrySplitSums[e.id]),
        description: e.description || '', category_name: categoryById[e.category_id] ? categoryLabel_(categoryById[e.category_id]) : '',
        linked_here: e.recurring_expense_id === re.id,
        payer_name: type === 'income' ? (payerName[String(e.paid_by || '')] || '') : '',
        from_payor: !!re.payor_id && String(e.paid_by || '') === String(re.payor_id)   // its payer's income goes first (2026-11-28)
      };
    });
  var ordered = orderMatchCandidates_(candidates, {
    amount: Number(re.amount), own_amount: recurringOwnAmount_(re, getRecurringExpenseSplitSums_()),
    currency: re.currency || homeCurrency_(), date: occ, description: re.description
  });
  ordered.forEach(function (c) { delete c.own_amount; delete c.from_payor; });   // only used for ranking
  return ordered;
}

// The calendar dates (YYYY-MM-DD) on which a recurring expense actually
// falls within [startDate, endDate] (inclusive). A monthly one occurs
// once per calendar month in range; a yearly one occurs once per calendar
// year, only in its own month; a one-time ('once') item occurs exactly
// once, ever, on its own stored `date` — this naturally makes it stop
// appearing in any future period on its own, with no separate "mark as
// done" or expiry step needed once it's past. `day` is clamped to each
// month's real length (e.g. day 31 in February lands on the 28th/29th)
// rather than skipping short months entirely.
function recurringExpenseOccurrencesInRange_(re, startDate, endDate) {
  if (String(re.active) === 'false') return [];
  var dates = recurringExpenseOccurrencesRaw_(re, startDate, endDate);
  if (re.frequency === 'once') return dates;
  // Optional start/end dates and skipped months (monthly/yearly only; a
  // one-time item is already a single dated payment).
  var skipped = re.skip_months || [];
  return dates.filter(function (d) {
    if (re.start_date && d < re.start_date) return false;
    if (re.end_date && d > re.end_date) return false;
    return skipped.indexOf(d.substring(0, 7)) === -1;
  });
}

function recurringExpenseOccurrencesRaw_(re, startDate, endDate) {
  var start = new Date(startDate + 'T00:00:00');
  var end = new Date(endDate + 'T00:00:00');
  var day = re.day ? Number(re.day) : 1;
  var dates = [];

  if (re.frequency === 'once') {
    if (!re.date) return [];
    var onceDate = new Date(re.date + 'T00:00:00');
    if (onceDate >= start && onceDate <= end) dates.push(String(re.date));
    return dates;
  }

  if (re.frequency === 'custom') return customOccurrenceDatesRaw_(re, startDate, endDate);

  if (re.frequency === 'yearly') {
    var month = re.month ? Number(re.month) : 1;
    for (var y = start.getFullYear(); y <= end.getFullYear(); y++) {
      var d = clampedCalendarDate_(y, month, day);
      if (d >= start && d <= end) dates.push(formatCalendarDate_(d));
    }
  } else {
    var cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    while (cursor <= end) {
      var occ = clampedCalendarDate_(cursor.getFullYear(), cursor.getMonth() + 1, day);
      if (occ >= start && occ <= end) dates.push(formatCalendarDate_(occ));
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  }
  return dates;
}

// An amount in PEN using the latest rate on file at or before the date's
// month (the app-wide rule); null when that currency has no rate at all.
function amountInPen_(amount, currency, dateStr) {
  var rate = getLatestRateOnOrBefore_(currency || homeCurrency_(), String(dateStr).substring(0, 7));
  return rate == null ? null : Number(amount) * rate;
}

// Do two amounts in possibly different currencies agree within
// RECURRING_MATCH_TOLERANCE? Used by the category guess, which doesn't go
// through entryMatchesRecurringOccurrence_.
function amountsCloseAcrossCurrencies_(amountA, currencyA, amountB, currencyB, dateStr) {
  if (currencyA === currencyB) return Math.abs(amountA - amountB) <= amountB * RECURRING_MATCH_TOLERANCE;
  var a = amountInPen_(amountA, currencyA, dateStr), b = amountInPen_(amountB, currencyB, dateStr);
  if (a == null || b == null) return false;
  return Math.abs(a - b) <= b * RECURRING_MATCH_TOLERANCE;
}

// The span a "match this to an existing entry" picker shows: the WHOLE
// calendar month of dateStr, plus the last two days of the previous month
// when dateStr falls on the 1st or 2nd (a charge dated the 1st is often
// entered on the 30th/31st). Returns { lo, hi } as YYYY-MM-DD.
function matchPickerWindow_(dateStr) {
  var y = Number(String(dateStr).substring(0, 4)), m = Number(String(dateStr).substring(5, 7));
  var day = Number(String(dateStr).substring(8, 10));
  return {
    lo: day <= 2 ? formatCalendarDate_(new Date(y, m - 1, -1)) : y + '-' + pad2_(m) + '-01',
    hi: y + '-' + pad2_(m) + '-' + pad2_(new Date(y, m, 0).getDate())
  };
}

// Orders match-picker candidates: the 10 most similar first (is_top), then
// every other candidate by date, newest first. Similarity is plain and
// explainable: amount closeness in PEN (so a USD charge can match a PEN
// item), a shared real word in the descriptions, and nearness in days.
// candidates: [{date, amount, currency, description, ...}];
// target: {amount, currency, date, description}.
function orderMatchCandidates_(candidates, target) {
  var targetWords = significantWords_(target.description);
  var targetAbs = Math.abs(Number(target.amount));
  candidates.forEach(function (c) {
    var cAmt = amountInPen_(Math.abs(Number(c.amount)), c.currency, c.date);
    var tAmt = amountInPen_(targetAbs, target.currency, c.date);
    var amountScore = cAmt == null || tAmt == null ? 0 : Math.max(0, 1 - Math.abs(cAmt - tAmt) / Math.max(cAmt, tAmt, 1));
    // Also own share vs own share (a shared item vs an entry that holds only the owner's part).
    if (c.own_amount !== undefined && target.own_amount !== undefined) {
      var cOwn = amountInPen_(Math.abs(Number(c.own_amount)), c.currency, c.date);
      var tOwn = amountInPen_(Math.abs(Number(target.own_amount)), target.currency, c.date);
      if (cOwn != null && tOwn != null) amountScore = Math.max(amountScore, Math.max(0, 1 - Math.abs(cOwn - tOwn) / Math.max(cOwn, tOwn, 1)));
    }
    var wordScore = significantWords_(c.description).some(function (w) { return targetWords.indexOf(w) !== -1; }) ? 0.5 : 0;
    var days = Math.abs(daysBetweenDates_(c.date, target.date));
    c._days = days;
    c._score = amountScore + wordScore + 0.3 * Math.max(0, 1 - days / 10) + (c.from_payor ? 1 : 0);
    c.is_top = false;
  });
  var ranked = candidates.slice().sort(function (a, b) {
    return b._score - a._score || a._days - b._days || (a.date < b.date ? 1 : -1);
  });
  var top = ranked.slice(0, 10);
  top.forEach(function (c) { c.is_top = true; });
  var rest = ranked.slice(10).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  return top.concat(rest).map(function (c) { delete c._score; delete c._days; return c; });
}

// Same ~10% tolerance the app already uses elsewhere to flag a notable
// change (an exchange rate jumping month to month) — reused here as the
// cutoff for "close enough to call this the same payment."
var RECURRING_MATCH_TOLERANCE = 0.10;
var RECURRING_MATCH_DAY_WINDOW = 5;

// Shared by listExpectedRecurringItems (below) and Projections.gs's YTD
// estimate (which needs to exclude entries already "explained by" a
// recurring item, so the same spend never counts in both the recurring
// portion and the YTD-averaged portion of a category's projection).
// occurrenceDates is that recurring item's actual billing dates within
// whatever range the caller cares about.
//
// An explicit link (entry.recurring_expense_id, see
// ensureEntriesRecurringLinkColumn_ above) skips the currency/amount/
// day-window heuristic below, but still only counts for an occurrence in
// the SAME CALENDAR MONTH as the entry's own date — set on specific
// historical Entries via admin_linkEntryToRecurring when a recurring
// item's day/currency/amount gets corrected to the owner's real,
// going-forward intent (a "true-up") and older Entries were logged under
// a different convention that will never satisfy the heuristic again.
// **Bug fixed 2026-09-16:** this used to match unconditionally regardless
// of occurrenceDates at all — harmless for callers that only ever ask
// "is this ENTRY explained by something" (matchedEntryIds-style,
// per-entry, month-scoped ranges), but a real bug for callers that ask
// "is THIS OCCURRENCE handled" one occurrence at a time across a wider
// range (programmedRemainingPen/computeCategoryProgrammedBreakdown_,
// added the same day) — a single Jan-linked entry was satisfying every
// other month's occurrence too, since nothing checked WHICH occurrence
// the link was actually for. Caught live: a year view showed PEN 0
// Programmed remaining for Car insurance despite three genuinely unpaid
// months (Oct–Dec) still ahead, because one earlier linked entry
// "explained" all twelve. Month-matching keeps the original tolerance
// for a linked entry logged on a different DAY than its occurrence
// (that's the whole point of the link) while stopping it from reaching
// into unrelated months.
//
// entrySplitSums (entry_id -> split total) and recurringSplitSums
// (recurring_expense_id -> split total) are both optional maps — pass
// them (built once by the caller, see recurringOwnAmount_ and
// getRecurringExpenseSplitSums_) so the amount check below compares each
// side's OWN share, not the full disbursement/config, since that's what
// a recurring item's `amount` is actually meant to represent when either
// side is genuinely shared (fixed 2026-09-22: a rent split three ways
// with friends never matched its own recurring item — the item was
// configured as the owner's own ~266 USD share, exactly as intended, but
// the heuristic was comparing it against the real entry's FULL 800 USD
// bill instead of that entry's own 266 USD share, a >100% "difference"
// far outside the 10% tolerance). Omitting either map falls back to the
// full amount on that side, same as before this fix — safe for any
// caller not yet passing one, just without the fix.
function entryMatchesRecurringOccurrence_(entry, recurring, occurrenceDates, entrySplitSums, recurringSplitSums) {
  if (entry.recurring_expense_id && entry.recurring_expense_id === recurring.id) {
    // A custom item (weekly, every 5 months…) can have several occurrences in a
    // month or a long gap between them: a link counts for the occurrence
    // within its window, not for "the same calendar month".
    if (isCustomRecurring_(recurring)) {
      // Linked by hand for a given month ("From December"): that month's occurrence, and no other.
      if (entry.recurring_month && carriesOver_(recurring)) {
        var linkedMonth = entryPlanMonth_(entry);
        return occurrenceDates.some(function (occDate) { return String(occDate).substring(0, 7) === linkedMonth; });
      }
      var linkWindow = Math.max(recurringMatchWindowDays_(recurring), Math.min(10, Math.floor(customPeriodDays_(recurring) / 2)));
      return occurrenceDates.some(function (occDate) { return Math.abs(daysBetweenDates_(entry.date, occDate)) <= linkWindow; });
    }
    var entryMonth = entryPlanMonth_(entry);   // the month the link pays (an early salary pays next month's)
    return occurrenceDates.some(function (occDate) { return String(occDate).substring(0, 7) === entryMonth; });
  }
  // A programmed income with a payer (owner, 2026-11-28): an income from someone else never counts as its payment, and one from that
  // payer counts even in another category (the amount and date rules below still apply).
  var payor = recurring.payor_id ? String(recurring.payor_id) : '';
  var fromPayor = !!payor && entry.type === 'income' && String(entry.paid_by || '') === payor;
  if (payor && entry.type === 'income' && entry.paid_by && !fromPayor) return false;
  if (entry.category_id !== recurring.category_id && !fromPayor) return false;
  if (isVariableRecurring_(recurring)) return variableEntryMatchesOccurrence_(entry, recurring, occurrenceDates);
  var recCurrency = recurring.currency || homeCurrency_();
  var amt = recurringOwnAmount_(recurring, recurringSplitSums);
  var entryAmt = Number(entry.amount) - ((entrySplitSums && entrySplitSums[entry.id]) || 0);
  if (entry.currency !== recCurrency) {
    // Different currency (e.g. a PEN 12.90 subscription the bank charges in
    // USD): compare both in PEN using the entry's month's rate. No rate on
    // file for either currency = no match (never guess).
    var entryPen = amountInPen_(entryAmt, entry.currency, entry.date);
    var recPen = amountInPen_(amt, recCurrency, entry.date);
    if (entryPen == null || recPen == null) return false;
    entryAmt = entryPen;
    amt = recPen;
  }
  if (Math.abs(entryAmt - amt) > amt * RECURRING_MATCH_TOLERANCE) return false;
  var winDays = recurringMatchWindowDays_(recurring);
  return occurrenceDates.some(function (occDate) {
    return Math.abs(daysBetweenDates_(entry.date, occDate)) <= winDays;
  });
}

// What's expected this month, minus whatever already has a matching real
// entry — for the Entries tab's collapsed "Programmed this month" line. A
// recurring item counts as already handled if some confirmed entry this
// month shares its category and currency, lands within ~10% of its
// amount, AND falls within a few days of its actual billing date —
// category+currency+amount alone isn't enough when a category holds
// several recurring items (e.g. three under "Mobile Phone"), since an
// unrelated one of them being confirmed could otherwise falsely mark a
// completely different, not-yet-due item as already handled just for
// sharing a similar amount somewhere else in the month. Nothing actually
// links a specific Entry to a specific recurring item (there's no such
// field), so this is still a best-effort match, not a guarantee — see
// CLAUDE.md. Grouped by type (income vs. expense — Recurring Expenses'
// own category picker never offers investment/transfer, see CLAUDE.md)
// AND currency, so each group can show a plain sum in its own currency
// without needing a rate just to render; a non-PEN group additionally
// carries its PEN-converted total using the same "latest rate at or
// before this month" rule as everywhere else. Income groups are kept
// separate from expense groups (2026-09-22) rather than netted or mixed
// together, matching the same income/expense distinction Projections and
// the Entries list already make.
// An occurrence of an earlier month that nobody paid stays on the card, "From December", until it is paid or skipped (owner, 2026-12-28:
// on 1 January the unpaid December bills disappeared without a word). Counted from the month a copy first runs this version, so
// years of old months that were never matched do not come back; never before the item was made; at most a year back. A custom item
// that comes round more than once a month is left out: its links and skips cannot tell two occurrences of one month apart.
var CARRY_FROM_KEY_ = 'EXPECTED_CARRY_FROM';
function carryFromMonth_(thisMonth) {
  var props = PropertiesService.getScriptProperties();
  var from = String(props.getProperty(CARRY_FROM_KEY_) || '');
  if (!/^\d{4}-\d{2}$/.test(from)) { from = thisMonth; props.setProperty(CARRY_FROM_KEY_, from); }
  return from;
}
function carriesOver_(r) {
  return !isCustomRecurring_(r) || customPeriodDays_(r) >= 28;
}

function listExpectedRecurringItems() {
  var now = new Date();
  var year = now.getFullYear();
  var month = now.getMonth() + 1;
  var monthStart = year + '-' + pad2_(month) + '-01';
  var monthEnd = year + '-' + pad2_(month) + '-' + pad2_(new Date(year, month, 0).getDate());

  var categoryById = rowsById_(getAllRows('Categories'));
  // Confirmed entries of ANY date, by category: a custom item's window can
  // reach well outside this month (a car service paid six weeks early), and a
  // monthly item's 5-day window can cross a month edge.
  var confirmedByCategory = {};
  var incomeByPayor = {};   // a programmed income with a payer is also paid by that payer's income in another category
  getAllRows('Entries').forEach(function (e) {
    if (e.status !== 'confirmed') return;
    (confirmedByCategory[e.category_id] = confirmedByCategory[e.category_id] || []).push(e);
    if (e.type === 'income' && e.paid_by) (incomeByPayor[e.paid_by] = incomeByPayor[e.paid_by] || []).push(e);
  });
  var splitSums = getRecurringExpenseSplitSums_();
  var entrySplitSumByEntry = {};
  getAllRows('Entry Splits').forEach(function (s) {
    entrySplitSumByEntry[s.entry_id] = (entrySplitSumByEntry[s.entry_id] || 0) + Number(s.amount);
  });

  // One occurrence at a time: a weekly item has several this month and each
  // is paid or not on its own. (An explicitly linked entry from another
  // category — "Mark as paid…" accepts any — is still found through the item's
  // own category list only when it shares it; linking an entry sets
  // recurring_expense_id, which is checked below.)
  var linkedByItem = {};
  getAllRows('Entries').forEach(function (e) {
    if (e.status === 'confirmed' && e.recurring_expense_id) (linkedByItem[e.recurring_expense_id] = linkedByItem[e.recurring_expense_id] || []).push(e);
  });
  function occurrenceHandled(r, occDate) {
    var pool = (confirmedByCategory[r.category_id] || []).concat(linkedByItem[r.id] || [], r.payor_id ? (incomeByPayor[r.payor_id] || []) : []);
    return pool.some(function (e) {
      return entryMatchesRecurringOccurrence_(e, r, [occDate], entrySplitSumByEntry, splitSums);
    });
  }

  // Kept as {row, occurrenceDate} rather than just the row — the
  // occurrence's own (clamped) date is what "overdue" below needs, not the raw
  // day field (a "day 31" item genuinely occurs on the 28th in February, not
  // the 31st). One entry per unpaid occurrence.
  var stillExpected = [];
  getRecurringExpenseRows_().forEach(function (r) {
    if (String(r.active) === 'false') return;
    recurringExpenseOccurrencesInRange_(r, monthStart, monthEnd).forEach(function (occDate) {
      if (occurrenceHandled(r, occDate)) return;
      stillExpected.push({ row: r, occurrenceDate: occDate });
    });
  });
  var thisMonth = monthStart.substring(0, 7);
  var carryFrom = carryFromMonth_(thisMonth);
  var yearBack = formatCalendarDate_(new Date(year, month - 1 - 12, 1)).substring(0, 7);
  if (carryFrom < yearBack) carryFrom = yearBack;
  if (carryFrom < thisMonth) {
    var lastMonthEnd = formatCalendarDate_(new Date(year, month - 1, 0));
    getRecurringExpenseRows_().forEach(function (r) {
      if (String(r.active) === 'false' || !carriesOver_(r)) return;
      var made = String(r.made_month || '');
      recurringExpenseOccurrencesInRange_(r, (made > carryFrom ? made : carryFrom) + '-01', lastMonthEnd).forEach(function (occDate) {
        var was = recurringAsOf_(r, occDate.substring(0, 7));   // at what it cost then
        if (!occurrenceHandled(was, occDate)) stillExpected.push({ row: was, occurrenceDate: occDate, carried: true });
      });
    });
  }

  var ctx = buildBudgetContext_();
  var cutoffMonth = monthEnd.substring(0, 7);
  var todayStr = formatCalendarDate_(now);
  var groupsByKey = {};

  stillExpected.forEach(function (entry) {
    var r = entry.row;
    var currency = r.currency || homeCurrency_();
    var cat = categoryById[r.category_id];
    var type = cat ? cat.type : 'expense';
    var key = type + '|' + currency;
    if (!groupsByKey[key]) groupsByKey[key] = { type: type, currency: currency, total: 0, items: [] };
    var group = groupsByKey[key];
    var ownAmount = recurringOwnAmount_(r, splitSums);
    group.total += ownAmount;
    group.items.push({
      id: r.id,
      description: r.description || '',
      category_name: cat ? categoryLabel_(cat) : tr_('label.unknownCategory'),
      category_icon: cat ? cat.icon : '',
      amount: ownAmount,
      category_id: r.category_id,
      trip_id: r.trip_id || '',
      tag_ids: recurringTagIds_(r),   // carried into "Record the payment…" (owner, 2026-11-16)
      payor_id: r.payor_id ? String(r.payor_id) : '',   // "Received from" of "Record the payment…" (owner, 2026-11-28)
      shares: r.shares_before,   // an earlier month's own shares, for "Record the payment…" (undefined = the item's)
      full_amount: Number(r.amount),   // the whole bill, for the "Mark as paid" pre-fill (a shared item's `amount` is only the owner's share)
      estimated: isVariableRecurring_(r),   // variable bill: the amount is an average, shown with "≈"
      // The occurrence's own actual (clamped) day, not the raw configured
      // one — matters for a 'once' item (which has no day/month at all)
      // and also fixes a latent mismatch for a monthly item whose day
      // (e.g. 31) got clamped to a shorter month's real last day.
      day: Number(entry.occurrenceDate.slice(8, 10)),
      sort_date: entry.occurrenceDate,
      from_month: entry.carried ? entry.occurrenceDate.substring(0, 7) : '',   // an earlier month, still unpaid
      overdue: entry.occurrenceDate < todayStr,
      once: normalizeRecurringFrequency_(r.frequency) === 'once',   // a one-time item has no "Skip this month" (it is not monthly)
      // Left out of Projections' MONTH view (Projections.gs, recurringForPeriod: yearly or tagged Annual; never income), so Home
      // says where it counts instead (testers, 2026-11-17: the two screens' "programmed" totals differed with no reason shown).
      yearView: type !== 'income' && (r.frequency === 'yearly' || recurringIsAnnual_(r))
    });
  });

  // Income not received yet is still to come: its own row on the card, one per currency (IncomeWaiting.gs), by expected date, or last with none.
  var waitingIncome = listWaitingIncome_();
  waitingIncome.forEach(function (w) {
    var key = 'pending_income|' + w.currency;
    if (!groupsByKey[key]) groupsByKey[key] = { type: 'income', pending: true, currency: w.currency, total: 0, items: [] };
    var cat = categoryById[(getEntryById_(w.entry_id) || {}).category_id];
    groupsByKey[key].total += w.remaining;
    groupsByKey[key].items.push({
      id: w.loan_id, waiting: true, loan_id: w.loan_id, friend_id: w.friend_id, friend_name: w.friend_name, description: w.description,
      category_name: cat ? categoryLabel_(cat) : '', category_icon: cat ? cat.icon : '', amount: w.remaining,
      expected_date: w.due_date, sort_date: w.due_date, overdue: !!w.due_date && w.due_date < todayStr
    });
  });

  // Refunds on the way (Refunds.gs): money in that is not counted yet, one group per currency, by expected date.
  listExpectedRefunds_().forEach(function (x) {
    var key = 'refund|' + x.currency;
    if (!groupsByKey[key]) groupsByKey[key] = { type: 'income', refund: true, currency: x.currency, total: 0, items: [] };
    groupsByKey[key].total += x.amount;
    groupsByKey[key].items.push({ id: x.entry_id, refund: true, entry_id: x.entry_id, description: x.description, category_name: x.category_name,
      category_icon: x.category_icon, amount: x.amount, expected_date: x.expected_by, sort_date: x.expected_by, overdue: !!x.expected_by && x.expected_by < todayStr });
  });

  var groups = Object.keys(groupsByKey).map(function (key) {
    var group = groupsByKey[key];
    if (group.currency !== homeCurrency_()) {
      var rate = latestRateAtOrBefore_(ctx, group.currency, cutoffMonth);
      group.totalPen = rate != null ? group.total * rate : null;
    }
    group.items.sort(function (a, b) {   // a stable sort: those with no expected date stay in their own order, at the end
      if (!a.sort_date || !b.sort_date) return (a.sort_date ? 0 : 1) - (b.sort_date ? 0 : 1);
      return a.sort_date < b.sort_date ? -1 : (a.sort_date > b.sort_date ? 1 : 0);
    });
    return group;
  });

  // Income groups before expense groups (matches Projections' own
  // income-first convention), then within each type PEN (the common
  // case) first, then everything else alphabetically — stable and
  // predictable rather than whatever order object keys land in.
  groups.sort(function (a, b) {
    if (a.type !== b.type) return a.type === 'income' ? -1 : 1;
    if (!!a.pending !== !!b.pending) return a.pending ? -1 : 1;   // pending income, then programmed income, then the rest
    if (!!a.refund !== !!b.refund) return a.refund ? 1 : -1;   // refunds on the way after the programmed income
    if (a.currency === homeCurrency_()) return -1;
    if (b.currency === homeCurrency_()) return 1;
    return a.currency < b.currency ? -1 : 1;
  });

  return { groups: groups, waitingIncome: waitingIncome };
}

function clampedCalendarDate_(year, month, day) {
  var lastDayOfMonth = new Date(year, month, 0).getDate();
  return new Date(year, month - 1, Math.min(day, lastDayOfMonth));
}

// Speed (2026-11-21): Projections formats ~800 occurrence dates per request, mostly the same few dozen; each date is formatted once
// and the script's time zone (fixed for a run) asked once.
var CALENDAR_DATE_MEMO_ = null;
function formatCalendarDate_(d) {
  if (!CALENDAR_DATE_MEMO_) CALENDAR_DATE_MEMO_ = { tz: Session.getScriptTimeZone(), out: {} };
  var t = d.getTime();
  return CALENDAR_DATE_MEMO_.out[t] || (CALENDAR_DATE_MEMO_.out[t] = Utilities.formatDate(d, CALENDAR_DATE_MEMO_.tz, 'yyyy-MM-dd'));
}

// Days remaining in a period, today's own day already excluded — the
// same "N days left" convention the Projections chart's caption and
// daysLeft (computeAllCategoryProjections_) use, extracted here so
// Budgets' own chart (getBudgetChartSeries) can share it exactly rather
// than risk a second, subtly different definition drifting from it.
// today itself counts as already reflected in "actual," so it isn't
// double-counted as remaining; a period that hasn't started yet counts
// its whole span as remaining; one that's already ended has none left.
function daysLeftInPeriod_(startDate, endDate) {
  var todayStr = formatCalendarDate_(new Date());
  if (todayStr < startDate) return daysBetweenDates_(endDate, startDate) + 1;
  if (todayStr > endDate) return 0;
  return daysBetweenDates_(endDate, todayStr);
}

function daysBetweenDates_(dateStrA, dateStrB) {
  var msPerDay = 24 * 60 * 60 * 1000;
  var a = new Date(dateStrA + 'T00:00:00');
  var b = new Date(dateStrB + 'T00:00:00');
  return Math.round((a.getTime() - b.getTime()) / msPerDay);
}

// ---- Tags on a Programmed item (owner, 2026-11-16; specs/recurring.md § Tags) ----
// Kept in the item's own `tag_ids` column (comma-separated tag ids): saving an item stays one call. A tag that no longer exists is
// dropped when read, so deleting a tag needs nothing here (deleteTag also cleans the column).
function recurringTagIds_(r, fresh) {
  var raw = String((r && r.tag_ids) || '');
  if (!raw) return [];
  // Matched without regard to capitals (Ingrid, 2026-11-18: an id typed in capitals in the Sheet was dropped, and lost on the next save);
  // the tag's own id is what comes back.
  var known = {};
  (fresh ? getAllRows('Tags') : getAllRowsCached_('Tags')).forEach(function (t) { known[String(t.id).toLowerCase()] = String(t.id); });
  var seen = {}, out = [];
  raw.split(',').forEach(function (s) {
    var id = known[s.trim().toLowerCase()];
    if (!id || seen[id]) return;
    seen[id] = true;
    out.push(id);
  });
  return out;
}
function cleanRecurringTagIds_(list) {
  var ids = Array.isArray(list) ? list : String(list || '').split(',');
  return recurringTagIds_({ tag_ids: ids.map(String).join(',') }, true).join(',');   // (a tag added a moment ago is known)
}
// An item tagged Annual: its planned amounts count like an annual expense (out of monthly / weekly budgets and a Projections month
// view; in yearly budgets and "Annual expenses"). A trip's "In my budgets" choice still wins, as for entries.
function recurringIsAnnual_(r) {
  return ('' + (r && r.tag_ids || '')).split(',').some(function (s) { return s.trim().toLowerCase() === ANNUAL_TAG_ID.toLowerCase(); });
}
// Adds these tags to an entry (never removes one), stamping it so every phone's search copy sees them. Returns the ids added.
function addTagsToEntry_(entryId, tagIds) {
  if (!entryId || !tagIds || !tagIds.length) return [];
  var has = {};
  getAllRows('Entry Tags').forEach(function (et) { if (String(et.entry_id) === String(entryId)) has[String(et.tag_id)] = true; });
  var add = tagIds.filter(function (id) { return !has[String(id)]; });
  if (!add.length) return [];
  appendObjectsBatch_('Entry Tags', add.map(function (id) { return { entry_id: entryId, tag_id: id }; }));
  touchEntriesById_([entryId]);
  return add;
}

// The question after a save (owner, 2026-11-16, the "ask" version): for each of these confirmed entries, the first Programmed item with
// tags that it pays (linked to it, or matched by the usual rule: category, ~10% amount, near a due date) and the item's tags the entry
// does not have yet. [{ entry_id, description, item_id, item, tag_ids }] — nothing is written here; addEntriesTags writes the answer.
function programmedTagAsk_(entryIds) {
  if (!entryIds || !entryIds.length) return [];
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Recurring Expenses')) return [];
  // A cheap look first (speed, 2026-11-30): with no active item that has tags, or none of these entries in such an item's category
  // nor linked to one, there is nothing to ask, and the full list (which reads every entry for the variable estimates) is not built.
  var tagged = getAllRows('Recurring Expenses').filter(function (r) { return String(r.active) !== 'false' && recurringTagIds_(r).length; });
  if (!tagged.length) return [];
  var taggedCats = {}, taggedIds = {};
  tagged.forEach(function (r) { taggedCats[r.category_id] = true; taggedIds[r.id] = true; });
  var byId = getEntriesByIds_(entryIds);   // nothing below writes: one read serves both looks
  if (!entryIds.some(function (id) { var e = byId[String(id)]; return e && (taggedIds[e.recurring_expense_id] || (!e.recurring_expense_id && taggedCats[e.category_id])); })) return [];
  var items = getRecurringExpenseRows_().filter(function (r) { return String(r.active) !== 'false' && recurringTagIds_(r).length; });
  if (!items.length) return [];
  var tagsByEntry = tagIdsByEntry_();
  var recurringSplitSums = getRecurringExpenseSplitSums_();
  var entrySplitSums = {};
  getAllRows('Entry Splits').forEach(function (s) { entrySplitSums[s.entry_id] = (entrySplitSums[s.entry_id] || 0) + Number(s.amount); });
  var out = [];
  entryIds.forEach(function (id) {
    var e = byId[String(id)];
    if (!e || e.status !== 'confirmed') return;
    var has = tagsByEntry[id] || [];
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      var linked = e.recurring_expense_id === r.id;
      if (!linked && (e.recurring_expense_id || e.category_id !== r.category_id)) continue;
      if (!linked) {
        var w = isCustomRecurring_(r) ? customPeriodDays_(r) : RECURRING_MATCH_DAY_WINDOW + 1;
        var d = new Date(String(e.date).substring(0, 10) + 'T00:00:00');
        var occ = recurringExpenseOccurrencesInRange_(r,
          formatCalendarDate_(new Date(d.getFullYear(), d.getMonth(), d.getDate() - w)),
          formatCalendarDate_(new Date(d.getFullYear(), d.getMonth(), d.getDate() + w)));
        if (!occ.length || !entryMatchesRecurringOccurrence_(e, r, occ, entrySplitSums, recurringSplitSums)) continue;
      }
      var missing = recurringTagIds_(r).filter(function (t) { return has.indexOf(t) < 0; });
      if (!missing.length) continue;
      out.push({ entry_id: id, description: e.description || '', item_id: r.id, item: r.description || '', tag_ids: missing });
      break;
    }
  });
  return out;
}

// The answer "Add tags": { items: [{ entry_id, tag_ids }] }. Only adds (safe to send twice). Answers { added: { entryId: [tagIds] } }.
function addEntriesTags(payload) {
  var known = {};
  getAllRows('Tags').forEach(function (t) { known[String(t.id)] = true; });
  var added = {};
  ((payload && payload.items) || []).forEach(function (it) {
    var entryId = String((it && it.entry_id) || '');
    var ids = ((it && it.tag_ids) || []).map(String).filter(function (t) { return known[t]; });
    if (!entryId || !ids.length || !getEntryById_(entryId)) return;
    var got = addTagsToEntry_(entryId, ids);
    if (got.length) added[entryId] = got;
  });
  return { added: added };
}

// Repeats every 3 months or more (owner, 2026-11-16): yearly, or "Other" every 3+ months, 13+ weeks, 90+ days, or every N years. Such an
// EXPENSE item starts tagged Annual in the form, and existing ones are tagged once (after the person sees the list: annualItemsAsk_).
function recurringEveryThreeMonthsOrMore_(r) {
  var f = normalizeRecurringFrequency_(r.frequency);
  if (f === 'yearly') return true;
  if (f !== 'custom') return false;
  var iv = customIntervalOf_(r);
  return iv.unit === 'years' || (iv.unit === 'months' && iv.n >= 3) || (iv.unit === 'weeks' && iv.n >= 13) || (iv.unit === 'days' && iv.n >= 90);
}
// The existing expense items that would be tagged Annual, until the person has answered once (Settings `annual_items_asked`).
function annualItemsAsk_() {
  if (String(getSettingsMap().annual_items_asked || '') === 'yes') return [];
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Recurring Expenses')) return [];
  var cats = rowsById_(getAllRowsCached_('Categories'));
  return getRecurringExpenseRows_().filter(function (r) {
    var c = cats[r.category_id];
    return String(r.active) !== 'false' && c && c.type === 'expense' && recurringEveryThreeMonthsOrMore_(r) && !recurringIsAnnual_(r);
  }).map(function (r) {
    var c = cats[r.category_id];
    return { id: r.id, description: r.description || categoryLabel_(c) };
  });
}
// The answer: apply = true tags them all Annual (only those still on the list); either way the question is not asked again.
function answerAnnualItems(payload) {
  var tagged = 0;
  if (payload && payload.apply) {
    ensureAnnualTag_();
    annualItemsAsk_().forEach(function (x) {
      var row = getAllRows('Recurring Expenses').find(function (r) { return r.id === x.id; });
      var ids = String((row && row.tag_ids) || '').split(',').map(function (t) { return t.trim(); }).filter(Boolean);
      if (ids.indexOf(ANNUAL_TAG_ID) >= 0) return;
      ids.push(ANNUAL_TAG_ID);
      updateRowFields_('Recurring Expenses', x.id, { tag_ids: ids.join(',') });
      tagged++;
    });
  }
  setSetting_('annual_items_asked', 'yes');
  return { tagged: tagged };
}

// ---- "Is this your Salary for August?" (owner's plan, 2026-11-17; month rule 2026-11-18) ----
// A typed or confirmed payment that its Programmed item did not match by itself (another day than planned) was counted twice in
// Projections (Andrés: 9,800 typed on the 28th + 9,800 planned for the 3rd). This finds the item and the MONTH it most likely pays, for
// the app to ASK; it never links. Same kind and category, same currency, amount within 20% of the item's amount or of the person's
// share of it (a shared rent typed either way). The month (owner, 2026-11-18): the payment's own month first, if that month has an
// occurrence and is not yet paid; only when it is paid (or has none), next month's, if its planned date is at most 15 days after the
// payment (a salary paid early). Custom frequencies keep their own day window (no next-month rule). Returns
// { recurring_id, description, month } or null.
var PLAN_EARLY_DAYS_ = 15;
// The month rule alone, for one item (also used when a payment is linked by hand in the item's "match past entries" list): the payment's
// own month if it has an occurrence and is not yet paid; else next month's if its date is at most PLAN_EARLY_DAYS_ ahead and unpaid.
// `skipIfMatched`: a payment its own month already counts by itself gives null (nothing to ask). { key, days } or null.
function planMonthForItem_(entry, r, entries, own, next, paid, skipIfMatched) {
  var date = String(entry.date || '').substring(0, 10);
  var occOwn = recurringExpenseOccurrencesInRange_(r, own.start, own.end);
  if (occOwn.length) {
    if (skipIfMatched && entryMatchesRecurringOccurrence_(entry, r, occOwn)) return null;
    if (!paid(r, occOwn, own.key)) return { key: own.key, days: Math.abs(daysBetweenDates_(occOwn[0], date)) };
  }
  if (isCustomRecurring_(r)) return null;
  var occNext = recurringExpenseOccurrencesInRange_(r, next.start, next.end);
  var ahead = occNext.length ? daysBetweenDates_(occNext[0], date) : -1;
  if (ahead > 0 && ahead <= PLAN_EARLY_DAYS_ && !paid(r, occNext, next.key)) return { key: next.key, days: ahead };
  return null;
}
// The month a payment linked by hand to item `r` pays (the same rule; its own month when the rule finds none).
function planMonthForLink_(entry, r) {
  var date = String(entry.date || '').substring(0, 10), month = date.substring(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return '';
  var y = Number(month.substring(0, 4)), m = Number(month.substring(5, 7));
  var bounds = function (yy, mm) { var d = new Date(Date.UTC(yy, mm - 1, 1)); var k = d.toISOString().substring(0, 7); return { key: k, start: k + '-01', end: k + '-' + pad2_(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()) }; };
  var own = bounds(y, m), next = bounds(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
  var entries = getAllRows('Entries');
  var paid = function (item, occ, key) {
    return entries.some(function (e) {
      if (e.id === entry.id || e.status !== 'confirmed') return false;
      if (e.recurring_expense_id === item.id) return entryPlanMonth_(e) === key;
      return !e.recurring_expense_id && String(e.date).substring(0, 7) === key && entryMatchesRecurringOccurrence_(e, item, occ);
    });
  };
  var pick = planMonthForItem_(entry, r, entries, own, next, paid, false);
  return pick ? pick.key : month;
}
// lists (optional): { recurring, splits } read once by a caller that asks for many entries (Import's preview, Needs review): the
// two sheets were read again for every line — 800 reads for a 1,000-line import, ~90 s on Google (Andrés, testers 2026-11-21).
function planMatchLists_() { return { recurring: getAllRows('Recurring Expenses'), splits: getAllRows('Recurring Expense Splits') }; }
function planMatchFor_(entry, allEntries, lists) {
  if (!entry || entry.recurring_expense_id || !entry.category_id || (entry.type !== 'expense' && entry.type !== 'income')) return null;
  var date = String(entry.date || '').substring(0, 10), month = date.substring(0, 7);
  if (!/^\d{4}-\d{2}$/.test(month)) return null;
  var amt = Math.abs(Number(entry.amount));
  if (!(amt > 0)) return null;
  var y = Number(month.substring(0, 4)), m = Number(month.substring(5, 7));
  var bounds = function (yy, mm) { var d = new Date(Date.UTC(yy, mm - 1, 1)); var k = d.toISOString().substring(0, 7); return { key: k, start: k + '-01', end: k + '-' + pad2_(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()) }; };
  var own = bounds(y, m), next = bounds(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
  var entries = allEntries || getAllRows('Entries');
  var splitSums = {};
  (lists ? lists.splits : getAllRows('Recurring Expense Splits')).forEach(function (sp) { splitSums[sp.recurring_expense_id] = (splitSums[sp.recurring_expense_id] || 0) + Number(sp.amount); });
  // Paid: another confirmed entry linked to this item for that month, or one the item matches by itself in that month.
  function paid(r, occ, key) {
    return entries.some(function (e) {
      if (e.id === entry.id || e.status !== 'confirmed') return false;
      if (e.recurring_expense_id === r.id) return entryPlanMonth_(e) === key;
      return !e.recurring_expense_id && String(e.date).substring(0, 7) === key && entryMatchesRecurringOccurrence_(e, r, occ);
    });
  }
  var items = (lists ? lists.recurring : getAllRows('Recurring Expenses')).filter(function (r) { return String(r.active) !== 'false'; });
  // Already counted by an item on its own (owner, 2026-12-01: "mantenimiento noviembre" matched Mantenimiento, and the bot still
  // asked "Is this your Luz?"): nothing to ask. Only the payment's own month counts (a salary paid on the 30th is still asked about).
  if (items.some(function (r) {
    var occ = recurringExpenseOccurrencesInRange_(r, own.start, own.end);
    return occ.length && entryMatchesRecurringOccurrence_(entry, r, occ, null, splitSums);
  })) return null;
  var entryWords = keywordTokens_((entry.description || '') + ' ' + (entry.merchant || ''));
  var best = null;
  items.forEach(function (r) {
    if (String(r.category_id) !== String(entry.category_id)) return;
    // An item with its own words (a bill whose amount changes) is only suggested for a payment that has one of them.
    if (isVariableRecurring_(r) && !tokensOverlap_(r.match_tokens || keywordTokens_(r.match_words), entryWords)) return;
    if ((r.currency || homeCurrency_()) !== entry.currency) return;
    // An item with a payer is never suggested for someone else's income (testers 2.85.0, Lucía; the payer rule).
    if (r.payor_id && entry.type === 'income' && entry.paid_by && String(entry.paid_by) !== String(r.payor_id)) return;
    var whole = Math.abs(Number(r.variable && r.base_amount != null && r.base_amount !== '' ? r.base_amount : r.amount));
    var share = Math.abs(recurringOwnAmount_(r, splitSums));
    var gapOf = function (ra) { return ra > 0 ? Math.abs(ra - amt) / Math.max(ra, amt) : Infinity; };
    var gap = Math.min(gapOf(whole), gapOf(share));
    if (!(gap <= 0.2)) return;
    var pick = planMonthForItem_(entry, r, entries, own, next, paid, true);
    if (!pick) return;
    if (!best || gap < best.gap || (gap === best.gap && pick.days < best.days)) best = { gap: gap, days: pick.days, out: { recurring_id: r.id, description: String(r.description || ''), month: pick.key } };
  });
  return best ? best.out : null;
}
