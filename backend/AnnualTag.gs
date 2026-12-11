/**
 * The "Annual" tag (added 2026-10-14) — a built-in tag, available on any
 * entry in any category. Its only job is to CLEAN the monthly picture: an
 * expense carrying it is a lump that happens once in a while (car
 * maintenance, a yearly fee), so it must not be smoothed into every month's
 * "Expected" figure on Projections, nor eat into a MONTHLY budget. It never
 * creates a projection of its own — only items set up as Programmed
 * (recurring) are projected. See specs/entries-and-categories.md § Tags.
 *
 * Identified by a fixed id (not by name), so it keeps working whichever
 * language is shown. Stored with the English name; shown translated
 * (tagLabel_), like a built-in category.
 */

var ANNUAL_TAG_ID = 'system-annual';

// Creates the tag the first time it is needed (getMeta calls this). Exactly one row: a brand-new copy's first calls used to arrive
// together, both find it missing and both add it (two "Annual" chips, owner 2026-11-26), so the make step runs under the lock and
// looks again first (underCreateLock_), and a copy that already has two keeps only the top one (same id, so no entry changes).
function ensureAnnualTag_() {
  var count = function (rows) { return rows.filter(function (t) { return t.id === ANNUAL_TAG_ID; }).length; };
  if (count(getAllRowsCached_('Tags')) === 1) return;
  underCreateLock_(['Tags'], function () {
    var n = count(getAllRows('Tags'));
    if (!n) appendRowObject('Tags', { id: ANNUAL_TAG_ID, name: 'Annual', color: '#E8C9A0' });
    else if (n > 1) {
      var extra = n - 1;   // deleteRowsWhere_ walks from the bottom: the extras go, the top row stays
      deleteRowsWhere_('Tags', function (t) { return t.id === ANNUAL_TAG_ID && extra-- > 0; });
    }
  });
}

// "annual"/"anual" typed as a new tag's name means the built-in one.
function isAnnualTagName_(name) {
  var n = searchNormalize_(String(name || '').trim());
  return n === 'annual' || n === 'anual';
}

// What to SHOW for a tag. Only the built-in one is translated; tags the
// owner created show exactly as typed.
function tagLabel_(tag, langOverride) {
  if (!tag) return '';
  if (tag.id === ANNUAL_TAG_ID) {
    var lang = langOverride || currentLang_();
    return tr_('tag.annual', null, lang);
  }
  return tag.name;
}

// A copy of the tag rows with `name` as it should be shown (what the app receives).
function localizeTags_(rows, langOverride) {
  return rows.map(function (t) {
    var copy = {};
    Object.keys(t).forEach(function (k) { copy[k] = t[k]; });
    copy.name = tagLabel_(t, langOverride);
    return copy;
  });
}

// Both languages, so a search finds the tag whichever one is typed.
function tagSearchNames_(tag) {
  if (tag.id === ANNUAL_TAG_ID) return tagLabel_(tag, 'en') + ' ' + tagLabel_(tag, 'es');
  return tag.name;
}

// { entryId: true } for every entry carrying the Annual tag.
function annualEntryIdSet_() {
  var set = {};
  getAllRows('Entry Tags').forEach(function (et) {
    if (et.tag_id === ANNUAL_TAG_ID) set[et.entry_id] = true;
  });
  return set;
}

// ---- What counts as ANNUAL (owner, 2026-11-14; plan "Annual expenses") ----
// One rule everywhere (budgets, Overview, Projections, lists): an expense is annual when its trip's "In my budgets" counts it in an
// "Annual expenses" budget (category_id ANNUAL), or when it is tagged Annual and its trip (if any) is "as usual". A trip's own
// choice wins: a trip sent only to another budget, or left out of budgets, is not annual even if its expenses carry the tag (Travel
// tags itself).
function annualKindBudgetIdSet_(budgets) {
  var set = {};
  (budgets || getAllRows('Budgets')).forEach(function (b) { if (String(b.category_id) === ANNUAL_BUDGET_CATEGORY_) set[String(b.id)] = true; });
  return set;
}
// trip id -> true/false, only for trips that are not "as usual" (tripBudgetRoutes_ in Trips.gs).
function annualTripsFromRoutes_(routes, budgets) {
  var annualBudgets = annualKindBudgetIdSet_(budgets), out = {};
  Object.keys(routes).forEach(function (t) {
    out[t] = Object.keys(routes[t].route).some(function (id) { return annualBudgets[id] === true; });
  });
  return out;
}
// The trips whose "In my budgets" makes every expense on them annual, as { tripId: true } (owner, 2026-12-11): the phone shows
// the Annual pill on their rows and finds them with the Annual filter, though nothing is stored on the expenses.
function annualTripIdSet_() {
  var routes = tripBudgetRoutes_();
  return Object.keys(routes).length ? annualTripsFromRoutes_(routes) : {};
}
// The entry ids that count as annual (the tag decides only for entries outside a trip with its own choice).
function annualMarkedIdSet_() {
  var tagged = annualEntryIdSet_();
  var routes = tripBudgetRoutes_();
  if (!Object.keys(routes).length) return tagged;
  var tripAnnual = annualTripsFromRoutes_(routes);
  var out = {};
  getAllRows('Entries').forEach(function (e) {
    var t = e.trip_id && routes[e.trip_id] ? e.trip_id : '';
    if (t ? tripAnnual[t] : tagged[e.id]) out[e.id] = true;
  });
  return out;
}

// ---- Travel is Annual by default (2026-10-19) ----
// Since 2026-11-16 only where travelAnnualOn_() (PersonDefaults.gs): the owner's copy and copies installed earlier; a new person
// is asked when they make an "Everything marked Annual" budget.
// A trip is a lump, not month-to-month spend, so every confirmed Travel
// expense carries the Annual tag. Past entries get it once through the sheet
// menu (adminTagTravelAnnual); new ones get it here, whichever door they come
// in by. On the entry form the chip is pre-selected when Travel is picked and
// can still be un-ticked by hand. See specs/entries-and-categories.md § Tags.

function isTravelCategoryRow_(c) {
  return !!c && (c.key === 'travel' || (!c.key && String(c.name).trim() === 'Travel'));
}

// { categoryId: true } for the Travel category and its sub-categories.
function travelCategoryIdSet_() {
  var cats = getAllRows('Categories').filter(function (c) { return c.type === 'expense'; });
  var set = {};
  cats.forEach(function (c) { if (isTravelCategoryRow_(c)) set[c.id] = true; });
  cats.forEach(function (c) { if (c.parent_id && set[c.parent_id]) set[c.id] = true; });
  return set;
}

function isTravelExpense_(entry, travelIds) {
  return !!entry && entry.type === 'expense' && !!(travelIds || travelCategoryIdSet_())[entry.category_id];
}

// Adds Annual to this entry unless it already has it. Returns true if it added one.
function ensureAnnualOnEntry_(entryId) {
  ensureAnnualTag_();
  var has = getAllRows('Entry Tags').some(function (et) { return et.entry_id === entryId && et.tag_id === ANNUAL_TAG_ID; });
  if (has) return false;
  appendRowObject('Entry Tags', { entry_id: entryId, tag_id: ANNUAL_TAG_ID });
  return true;
}

// For an entry that was just written (any door): Annual if it is a Travel expense.
function autoTagTravelEntry_(entry) {
  if (isTravelExpense_(entry) && travelAnnualOn_()) ensureAnnualOnEntry_(entry.id);
}

// One-off for the entries already in the sheet: every confirmed Travel expense
// gets Annual. Preview by default (dryRun !== false), never double-tags.
function adminTagTravelAnnual(payload) {
  var dryRun = !payload || payload.dryRun !== false;
  var travelIds = travelCategoryIdSet_();
  var annual = annualEntryIdSet_();
  var report = { dryRun: dryRun, travelCategories: Object.keys(travelIds).length, expenses: 0, alreadyAnnual: 0, tagged: 0 };
  var toTag = [];
  getAllRows('Entries').forEach(function (e) {
    if (e.status !== 'confirmed' || !isTravelExpense_(e, travelIds)) return;
    report.expenses++;
    if (annual[e.id]) report.alreadyAnnual++;
    else toTag.push(e.id);
  });
  report.tagged = toTag.length;
  if (!dryRun && toTag.length) {
    ensureAnnualTag_();
    withWriteBatch_(function () {
      toTag.forEach(function (id) { appendRowObject('Entry Tags', { entry_id: id, tag_id: ANNUAL_TAG_ID }); });
    });
  }
  return report;
}

function travelAnnualText_(r) {
  if (!r.travelCategories) return 'No Travel category was found, so nothing would change.';
  return (r.dryRun ? 'Would tag ' : 'Tagged ') + r.tagged + ' Travel expense(s) as Annual.\n' +
    r.alreadyAnnual + ' of the ' + r.expenses + ' confirmed Travel expense(s) already had it.';
}

function menuTagTravelAnnualPreview() {
  SpreadsheetApp.getUi().alert('Tag Travel as Annual', travelAnnualText_(adminTagTravelAnnual({ dryRun: true })), SpreadsheetApp.getUi().ButtonSet.OK);
}

function menuTagTravelAnnualApply() {
  var ui = SpreadsheetApp.getUi();
  var preview = travelAnnualText_(adminTagTravelAnnual({ dryRun: true }));
  var answer = ui.alert('Tag Travel as Annual?', preview + '\n\nApply now?', ui.ButtonSet.YES_NO);
  if (answer !== ui.Button.YES) return;
  ui.alert('Tag Travel as Annual', travelAnnualText_(adminTagTravelAnnual({ dryRun: false })), ui.ButtonSet.OK);
}

// ---- What the Annual expenses bubbles need (owner, 2026-11-14) ----
// usual: each expense category's usual month in the main currency = its average over the last 3 COMPLETE months, annual expenses
// and trips kept out of category budgets left out (the same sum as the suggested budgets, Budgets.gs); count: how many expenses this
// year are annual (the one rule, annualMarkedIdSet_). Read-only; the phone asks once per session, only when a bubble could still show.
function getAnnualHints() {
  var today = new Date();
  var end = new Date(today.getFullYear(), today.getMonth(), 0);   // last day of last month
  var start = new Date(end.getFullYear(), end.getMonth() - 2, 1);
  var iso = function (x) { return x.getFullYear() + '-' + pad2_(x.getMonth() + 1) + '-' + pad2_(x.getDate()); };
  var usual = computeCategoryMonthlyAverages_(iso(start), iso(end), 3);
  Object.keys(usual).forEach(function (k) { usual[k] = Math.round(usual[k] * 100) / 100; });
  var year = String(today.getFullYear());
  var marked = annualMarkedIdSet_();
  var count = getAllRows('Entries').filter(function (e) {
    return marked[e.id] && e.type === 'expense' && e.status === 'confirmed' && String(e.date).slice(0, 4) === year;
  }).length;
  return { usual: usual, count: count };
}
