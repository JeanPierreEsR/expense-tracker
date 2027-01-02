/**
 * Dividing a broad category into separate ones (owner's design, 2027-01-01, "App review, phase 1: onboarding").
 * A new copy starts with a few wide categories; when one has enough expenses the app offers to divide it: the person picks the parts
 * (Food: Groceries, Restaurants, Delivery, Snacks, or a name they type), the app groups the past expenses and suggests a part for each,
 * and one save files them. Separate categories, never sub-categories (owner, 2026-10-19).
 *
 *   getCategoryDivision({ id })   what the window needs, in one call; writes nothing
 *   divideCategory({...})         makes the parts, files the expenses and programmed items, widens the budgets; answers what Undo needs
 *   undoDivideCategory(undo)      puts everything back, except what the person changed since
 *
 * - A part the person already has (same name in either language) is used, never made twice; a hidden one is shown again. A category that
 *   means the same ("Supermarket" for Groceries) is offered by the window first; the person may still make the new one.
 * - Expenses are grouped by shop (`merchant`), else by description; those with neither come one by one. The window says which.
 * - From then on the usual guessing files new expenses by their history (CategoryGuess.gs: 2 entries, 80%), which now names the parts. A
 *   rule that pins a category (DiDi: Transport) steps aside for that history once the category was divided (`category_divided`).
 * - A programmed item and its past payments may end in different parts (or one of them stay): those payments are then linked to the item,
 *   or the app would stop seeing them as its payments and expect the bill again (testers 2027-01-02, #1).
 * - Totals count the person's own share, and a refund subtracts.
 * - A budget on the category covers its parts too, in every period, and keeps the name it showed.
 */

// Suggested parts, by the divided category's key: [name, icon]. Each is a built-in (CATEGORY_TRANSLATIONS_).
var DIVIDE_PARTS_ = {
  food: [['Groceries', '🛒'], ['Restaurants', '🍽️'], ['Delivery', '🛵'], ['Snacks', '☕']],
  transport: [['Taxi & apps', '🚕'], ['Public transport', '🚌'], ['Fuel', '⛽'], ['Parking & tolls', '🅿️']],
  home: [['Rent', '🔑'], ['Utilities', '💡'], ['Internet & phone', '📶'], ['Repairs', '🔧']],
  travel: [['Flights', '🛫'], ['Lodging', '🏨'], ['Tours & activities', '🎟️']]
};
// Names of the person's own that mean a part (normalized, catNameNorm_), next to CATEGORY_ALIASES_.
var DIVIDE_ALIASES_ = {
  delivery: ['pedidos', 'comida a domicilio', 'takeaway', 'take away', 'takeout'], snacks: ['antojos', 'cafe', 'cafes', 'coffee', 'postres', 'desserts'],
  taxi_apps: ['taxi', 'taxis', 'uber', 'apps de taxi'], public_transport: ['bus', 'buses', 'metro', 'pasajes'],
  fuel: ['gas', 'gasolina', 'petrol', 'nafta', 'bencina'], parking_tolls: ['parking', 'estacionamiento', 'cochera', 'tolls', 'peajes', 'peaje'],
  rent: ['renta', 'arriendo', 'mortgage', 'hipoteca'], utilities: ['servicios', 'servicios basicos', 'bills', 'luz', 'agua', 'recibos'],
  internet_phone: ['internet', 'phone', 'mobile phone', 'celular', 'telefono', 'telefonia'], repairs: ['mantenimiento', 'maintenance', 'arreglos'],
  flights: ['pasajes', 'pasajes aereos', 'airfare', 'plane tickets'], lodging: ['hotel', 'hotels', 'hoteles', 'hospedaje', 'accommodation'],
  tours_activities: ['tours', 'activities', 'actividades', 'paseos']
};
// Words that place an expense in a part: whole words of its shop or description, accents and case aside. Only looked at inside its own
// category ("metro" is a supermarket in Food and a train in Transport). The first part that matches wins, so the narrow ones go first.
var DIVIDE_WORDS_ = {
  food: [
    ['delivery', 'rappi|pedidosya|pedidos ya|uber eats|ubereats|didi food|glovo|ifood|doordash|deliveroo|just eat|grubhub|delivery'],
    ['groceries', 'plaza vea|plazavea|vivanda|wong|metro|tottus|makro|mass|tambo|oxxo|listo|flora y fauna|supermercado|supermercados|supermarket|super|market|minimarket|mercado|bodega|abarrotes|groceries|carrefour|walmart|costco|mercadona|lidl|aldi|tesco|jumbo|exito|compras de la semana|compras del mes|verduras|frutas|carniceria|panaderia'],
    ['snacks', 'starbucks|cafe|cafeteria|coffee|dunkin|altomayo|juan valdez|helado|helados|heladeria|ice cream|postre|postres|dessert|pasteleria|dulces|snack|snacks|jugo|jugueria|galletas|antojo'],
    ['restaurants', 'almuerzo|cena|desayuno|comida|lunch|dinner|breakfast|brunch|menu|restaurante|restaurant|resto|pizza|pizzeria|polleria|pollo|pollo a la brasa|chifa|cevicheria|ceviche|sushi|burger|hamburguesa|kfc|mcdonalds|mcdonald s|bembos|burger king|popeyes|papa johns|pizza hut|dominos|norkys|rockys|parrilla|sandwich|tacos']
  ],
  transport: [
    ['parking_tolls', 'estacionamiento|cochera|parking|playa de estacionamiento|los portales|peaje|peajes|toll|tolls|rutas de lima|lamsac|vias expresas|pex'],
    ['fuel', 'gasolina|combustible|petroleo|grifo|gasolinera|repsol|primax|petroperu|pecsa|shell|texaco|esso|mobil|glp|gnv|fuel|petrol|gas station'],
    ['taxi_apps', 'uber|cabify|didi|indrive|in drive|indriver|yango|beat|lyft|bolt|taxi|taxis|cab'],
    ['public_transport', 'bus|buses|metro|metropolitano|linea 1|tren|train|subway|corredor|micro|combi|colectivo|pasaje|pasajes|transmilenio|transantiago|atu|lima pass']
  ],
  home: [
    ['internet_phone', 'internet|wifi|celular|telefono|phone|mobile|movistar|claro|entel|bitel|win|wow|cable|directv|tigo|vodafone|telefonica'],
    ['utilities', 'luz|agua|gas|electricidad|electricity|water|enel|pluz|luz del sur|sedapal|calidda|recibo de luz|recibo de agua|power'],
    ['rent', 'alquiler|renta|arriendo|rent|mantenimiento edificio|hipoteca|mortgage'],
    ['repairs', 'reparacion|reparaciones|repair|repairs|gasfitero|plomero|plumber|electricista|electrician|pintor|sodimac|maestro|promart|ferreteria|hardware|arreglo']
  ],
  travel: [
    ['flights', 'latam|sky airline|sky|jetsmart|avianca|copa|iberia|american airlines|delta|united|vuelo|vuelos|flight|flights|aerolinea|airline|airlines|pasaje|pasajes|boleto aereo'],
    ['lodging', 'hotel|hotels|hoteles|hostal|hostel|hospedaje|alojamiento|airbnb|booking|expedia|casa andina|resort|lodge'],
    ['tours_activities', 'tour|tours|excursion|museo|museum|entrada|entradas|ticket|tickets|guia|paseo|civitatis|getyourguide|viator']
  ]
};
var DIVIDE_MAX_PARTS_ = 8;
var DIVIDED_SETTING_ = 'category_divided';   // ids of the categories divided so far, comma-separated

function dividedCategoryIds_() {
  return String(getSettingsMap()[DIVIDED_SETTING_] || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
}

// The expense category to divide, or an error. Any of them can be divided; Other too (it stays: the app falls back on it).
function dividableCategory_(id, cats) {
  var cat = cats.filter(function (c) { return String(c.id) === String(id || ''); })[0];
  if (!cat) throw new Error(tr_('err.catNotFound'));
  if (cat.type !== 'expense') throw new Error(tr_('err.catProtected'));
  return cat;
}

// The person's category that already is this suggested part: by its name in either language (theirs may be typed: "Restaurantes"), or its key.
function divideExistingPart_(name, cats, index, byId) {
  var key = categoryKeyFromName_(name);
  var hit = ['en', 'es'].map(function (l) { return byId[index['expense:' + catNameNorm_(categoryLabel_({ key: key, name: name }, l))]]; }).filter(Boolean)[0];
  return hit || cats.filter(function (c) { return c.type === 'expense' && c.key === key; })[0] || null;
}

// The part whose words appear in this text, or ''.
function divideHint_(catKey, text) {
  var t = ' ' + catNameNorm_(text) + ' ';
  var hit = (DIVIDE_WORDS_[catKey] || []).filter(function (p) {
    return p[1].split('|').some(function (w) { return t.indexOf(' ' + w + ' ') !== -1; });
  })[0];
  return hit ? hit[0] : '';
}

// The confirmed entries of a category that pay one of its programmed items (`rows`, paused ones too: their past payments stay out of the
// averages): [{ entry, item, month }], month = the one it pays ('yyyy-MM'). The same test every screen uses. An entry may pay several.
function dividePayments_(rows, entries, entrySplits, itemSplits) {
  if (!rows.length || !entries.length) return [];
  var dates = entries.map(function (e) { return String(e.date).substring(0, 10); }).sort();
  var from = shiftIsoDays_(dates[0], -62), to = shiftIsoDays_(dates[dates.length - 1], 62), out = [];
  rows.forEach(function (r) {
    var item = Object.assign({}, r, { active: 'true' });
    var occ = recurringExpenseOccurrencesInRange_(item, from, to);
    if (!occ.length) return;
    entries.forEach(function (e) {
      if (e.recurring_expense_id && e.recurring_expense_id !== r.id) return;
      if (!entryMatchesRecurringOccurrence_(e, item, occ, entrySplits, itemSplits)) return;
      var far = function (o) { return Math.abs(daysBetweenDates_(e.date, o)); };
      var paid = occ.filter(function (o) { return entryMatchesRecurringOccurrence_(e, item, [o], entrySplits, itemSplits); }).sort(function (a, b) { return far(a) - far(b); })[0];
      out.push({ entry: String(e.id), item: String(r.id), month: String(paid || e.date).substring(0, 7), linked: !!e.recurring_expense_id });
    });
  });
  return out;
}

function splitSumsByEntry_() {
  var sums = {};
  getAllRows('Entry Splits').forEach(function (s) { sums[s.entry_id] = (sums[s.entry_id] || 0) + Number(s.amount); });
  return sums;
}

// Links entries to programmed items (or unlinks them), in one pass: changes { entryId: { from: item id it must have now ('' = none), to,
// month } }. Answers the ids written.
function setEntryItemLinks_(changes) {
  if (!Object.keys(changes).length) return [];
  ensureEntriesRecurringLinkColumn_();
  ensureEntriesRecurringMonthColumn_();
  var stampCol = ensureEntriesUpdatedAtColumn_();
  var sheet = getSheet('Entries'), headers = getHeaders(sheet), last = sheet.getLastRow();
  if (last < 2) return [];
  var column = function (c) { return sheet.getRange(2, c, last - 1, 1); };
  var linkCol = headers.indexOf('recurring_expense_id') + 1, monthCol = headers.indexOf('recurring_month') + 1;
  var ids = column(headers.indexOf('id') + 1).getValues(), dates = column(headers.indexOf('date') + 1).getValues();
  var links = column(linkCol).getValues(), months = column(monthCol).getValues(), stamps = column(stampCol).getValues();
  var stamp = nowStamp_(), done = [];
  ids.forEach(function (row, i) {
    var c = changes[String(row[0])];
    if (!c || String(links[i][0] || '') !== String(c.from)) return;
    var own = (dates[i][0] instanceof Date ? formatCalendarDate_(dates[i][0]) : String(dates[i][0])).substring(0, 7);
    links[i][0] = c.to;
    months[i][0] = c.to && c.month && c.month !== own ? c.month : '';   // only a month other than its own is kept (adminLinkEntryToRecurring)
    stamps[i][0] = stamp;
    done.push(String(row[0]));
  });
  if (!done.length) return [];
  column(linkCol).setValues(links);
  column(monthCol).setValues(months);
  column(stampCol).setValues(stamps);
  if (ROWS_MEMO_) delete ROWS_MEMO_['Entries'];
  bumpVersion_('ENTRIES_VERSION');
  return done;
}

/**
 * Answers { id, parts: [{ key, name, icon, existing: { id, hidden } | null, similar: { id, name, icon } | null }],
 *   groups: [{ key, by: 'shop' | 'description' | 'one', label, hint, total, entries: [{ id, date, description, amount, currency }] }],
 *   items: [{ id, name, amount, currency, hint, payments: [entry ids] }] (active programmed items), others: n (what would still point at it: entries waiting in
 *   Needs review, programmed items that ended), canHide, main }.
 */
function getCategoryDivision(payload) {
  var cats = getAllRows('Categories');
  var cat = dividableCategory_(payload && payload.id, cats);
  var id = String(cat.id), catKey = String(cat.key || '');
  var index = categoryNameIndex_(cats, true), byId = rowsById_(cats);
  var parts = (DIVIDE_PARTS_[catKey] || []).map(function (p) {
    var key = categoryKeyFromName_(p[0]);
    var have = divideExistingPart_(p[0], cats, index, byId);
    if (have && String(have.id) === id) have = null;
    var alias = (DIVIDE_ALIASES_[key] || []).concat((CATEGORY_ALIASES_.expense || {})[key] || []);
    var near = have ? null : cats.filter(function (c) {
      return c.type === 'expense' && String(c.id) !== id && String(c.hidden || '') !== 'yes' && !DIVIDE_PARTS_[c.key] &&
        categoryAllNames_(c).some(function (n) { return alias.indexOf(n) !== -1; });
    })[0];
    return { key: key, name: have ? categoryLabel_(have) : categoryLabel_({ key: key, name: p[0] }), icon: (have && have.icon) || p[1],
      existing: have ? { id: have.id, hidden: String(have.hidden || '') === 'yes' } : null,
      similar: near ? { id: near.id, name: categoryLabel_(near), icon: near.icon || '' } : null };
  });

  var rates = buildRatesByCurrency_(), main = homeCurrency_();
  var groups = {}, order = [], others = 0, mine = [], splits = splitSumsByEntry_();
  getAllRows('Entries').forEach(function (e) {
    if (String(e.category_id || '') !== id) return;
    if (e.status !== 'confirmed') { others++; return; }
    mine.push(e);
    var shop = e.merchant ? normalizeMerchant_(e.merchant) : '';
    var key = shop.length >= 2 ? shop : followKey_(e);
    var by = shop.length >= 2 ? 'shop' : key ? 'description' : 'one';
    // The same place typed by hand and named by the bank is one group, and it is a shop.
    var k = key || 'one:' + e.id;
    var g = groups[k];
    if (!g) { g = groups[k] = { key: k, by: by, labels: {}, shops: {}, total: 0, entries: [] }; order.push(g); }
    if (by === 'shop') g.by = 'shop';
    var label = String(e.description || e.merchant || '');
    if (label) g.labels[label] = (g.labels[label] || 0) + 1;
    if (by === 'shop') { var place = String(e.merchant).trim(); g.shops[place] = (g.shops[place] || 0) + 1; }
    var own = ownShareOf_(e.amount, splits[e.id]);
    var rate = e.currency === main ? 1 : rateToMain_(rates, e.currency, String(e.date).substring(0, 7));
    g.total += rate != null ? own * rate : 0;
    g.entries.push({ id: e.id, date: e.date, description: String(e.description || ''), amount: Math.round(own * 100) / 100, currency: e.currency });
  });
  var most = function (names) { return Object.keys(names).sort(function (a, b) { return names[b] - names[a]; })[0] || ''; };
  order.forEach(function (g) {
    g.label = (g.by === 'shop' && most(g.shops)) || most(g.labels);   // a shop's group is called by the shop, never by what one visit was for
    g.hint = divideHint_(catKey, g.key.indexOf('one:') === 0 ? '' : g.key) || divideHint_(catKey, Object.keys(g.labels).join(' '));
    g.total = Math.round(g.total * 100) / 100;
    g.entries.sort(compareEntriesRecency_);
    delete g.labels;
    delete g.shops;
  });
  order.sort(function (a, b) { return b.entries.length - a.entries.length || b.total - a.total; });

  var items = [], itemSplits = getRecurringExpenseSplitSums_(), paidBy = {};
  var programmed = getRecurringExpenseRows_().filter(function (r) { return String(r.category_id || '') === id; });
  dividePayments_(programmed, mine, splits, itemSplits).forEach(function (p) { (paidBy[p.item] = paidBy[p.item] || []).push(p.entry); });
  programmed.forEach(function (r) {
    if (String(r.active).toLowerCase() === 'false') { others++; return; }
    items.push({ id: r.id, name: String(r.description || ''), amount: Math.round(recurringOwnAmount_(r, itemSplits) * 100) / 100, currency: r.currency || main,
      hint: divideHint_(catKey, r.description), payments: paidBy[String(r.id)] || [] });
  });
  return { id: id, parts: parts, groups: order, items: items, others: others, canHide: !categoryIsProtected_(cat) && !isTravelCategoryRow_(cat), main: main };
}

/**
 * payload: { id, parts: [{ ref, key } | { ref, name } | { ref, use: categoryId }], moves: [{ to: ref, ids }], items: [{ id, to: ref }], hide }.
 * Order: the parts first, then what moves into them, so a repeat of a half-saved one finds its parts by name and finishes it.
 * Answers { moved, parts: [names], hidden, undo }.
 */
function divideCategory(payload) {
  payload = payload || {};
  var headers = ensureCategoriesHiddenColumn_();
  var cats = getAllRows('Categories');
  var cat = dividableCategory_(payload.id, cats);
  var id = String(cat.id), wasName = categoryLabel_(cat);
  var wanted = payload.parts || [];
  if (!wanted.length) throw new Error(tr_('err.dividePick'));
  if (wanted.length > DIVIDE_MAX_PARTS_) throw new Error(tr_('err.divideMany', { n: DIVIDE_MAX_PARTS_ }));
  var index = categoryNameIndex_(cats, true), byId = rowsById_(cats);
  var offered = {};
  (DIVIDE_PARTS_[cat.key] || []).forEach(function (p) { offered[categoryKeyFromName_(p[0])] = p; });

  // 1. The parts: checked first, then written together.
  var idOf = {}, rows = [], show = [], partIds = [], names = [];
  wanted.forEach(function (w) {
    var row = null;
    if (w.use) {
      row = byId[String(w.use)];
      if (!row || row.type !== 'expense') throw new Error(tr_('err.catNotFound'));
    } else {
      var p = w.key ? offered[String(w.key)] : null;
      if (w.key && !p) throw new Error(tr_('err.catNotFound'));
      var typed = p ? p[0] : String(w.name || '').replace(/\s+/g, ' ').trim();
      if (!typed) throw new Error(tr_('err.enterName'));
      if (typed.length > 40) throw new Error(tr_('err.catNameLong'));
      var k = 'expense:' + catNameNorm_(typed);
      row = p ? divideExistingPart_(typed, cats, index, byId) : byId[index[k]];
      if (!row) {
        row = { id: Utilities.getUuid(), name: typed, type: 'expense', icon: p ? p[1] : CATEGORY_DEFAULT_ICON_,
          color: CATEGORY_COLOR_PALETTE[(cats.length + rows.length) % CATEGORY_COLOR_PALETTE.length], parent_id: '', key: p ? String(w.key) : '', hidden: '' };
        rows.push(row);
        byId[row.id] = row;
        index[k] = row.id;
      }
    }
    if (String(row.id) === id) throw new Error(tr_('err.divideSame', { name: wasName }));
    if (String(row.hidden || '') === 'yes' && show.indexOf(String(row.id)) === -1) show.push(String(row.id));
    idOf[String(w.ref)] = String(row.id);
    if (partIds.indexOf(String(row.id)) === -1) { partIds.push(String(row.id)); names.push(categoryLabel_(row)); }
  });
  (payload.moves || []).concat(payload.items || []).forEach(function (m) { if (!idOf[String(m.to)]) throw new Error(tr_('err.catNotFound')); });
  if (rows.length) appendRowsBulk_('Categories', rows);
  show.forEach(function (pid) { setCategoryCell_(headers, pid, 'hidden', ''); });

  // 2. The budgets that count this category count its parts too, in every period; one with no name of its own keeps the one it showed.
  var budgets = widenBudgetsFor_(id, partIds, byId);

  // 3. A payment that will not be in the category of any item it pays is linked to one, whichever of the two moves. Before the moves: what
  // pays an item is read while both are still here, and a save cut in half leaves a link too many, never a payment lost.
  var payments = withRowsMemo_(function () {
    var programmed = getRecurringExpenseRows_().filter(function (r) { return String(r.category_id || '') === id; });
    return dividePayments_(programmed, programmed.length ? getAllRows('Entries').filter(function (e) { return e.status === 'confirmed' && String(e.category_id || '') === id; }) : [],
      splitSumsByEntry_(), getRecurringExpenseSplitSums_());
  });

  var entryAt = {}, itemAt = {}, together = {}, links = {};
  (payload.moves || []).forEach(function (m) { (m.ids || []).forEach(function (eid) { entryAt[String(eid)] = idOf[String(m.to)]; }); });
  (payload.items || []).forEach(function (m) { itemAt[String(m.id)] = idOf[String(m.to)]; });
  payments.forEach(function (p) { if (p.linked || (entryAt[p.entry] || id) === (itemAt[p.item] || id)) together[p.entry] = true; });
  payments.forEach(function (p) { if (!together[p.entry] && !links[p.entry]) links[p.entry] = { from: '', to: p.item, month: p.month }; });
  var linked = setEntryItemLinks_(links).map(function (eid) { return { id: eid, to: links[eid].to }; });

  // 4. The expenses and the programmed items, only those still in the category.
  var changes = [];
  (payload.moves || []).forEach(function (m) {
    (m.ids || []).forEach(function (eid) { changes.push({ id: String(eid), categoryId: idOf[String(m.to)], expect: id }); });
  });
  var done = {};
  bulkSetEntryCategories_(changes).forEach(function (eid) { done[eid] = true; });
  var moved = changes.filter(function (c) { return done[c.id]; }).map(function (c) { return { id: c.id, to: c.categoryId }; });
  var items = [];
  if (Object.keys(itemAt).length) {
    rewriteColumn_('Recurring Expenses', 'category_id', function (v, row) {
      var to = itemAt[String(row.id)];
      if (!to || String(v) !== id) return v;
      items.push({ id: String(row.id), to: to });
      return to;
    }, false);
  }

  // 5. Nothing left in it: out of the lists, if the person said so (never one the app itself uses).
  if (ROWS_MEMO_) ['Categories', 'Entries', 'Recurring Expenses'].forEach(function (s) { delete ROWS_MEMO_[s]; });
  var hidden = false;
  if (payload.hide === true && String(cat.hidden || '') !== 'yes' && !categoryIsProtected_(cat) && !isTravelCategoryRow_(cat)) {
    var left = getAllRows('Entries').some(function (e) { return String(e.category_id || '') === id; }) ||
      getAllRows('Recurring Expenses').some(function (r) { return String(r.category_id || '') === id; });
    if (!left) { setCategoryCell_(headers, id, 'hidden', 'yes'); hidden = true; }
  }
  var divided = dividedCategoryIds_(), already = divided.indexOf(id) !== -1;
  if (!already) setSetting_(DIVIDED_SETTING_, divided.concat(id).join(','));
  if (ROWS_MEMO_) delete ROWS_MEMO_['Categories'];
  bumpStructureVersion_();
  return { moved: moved.length, parts: names, hidden: hidden,
    undo: { id: id, entries: moved, items: items, links: linked, created: rows.map(function (r) { return String(r.id); }), shown: show, budgets: budgets, hidden: hidden, mark: !already } };
}

function setCategoryCell_(headers, id, col, value) {
  var sheet = getSheet('Categories');
  var row = findRowIndexById(sheet, headers, id);
  if (row !== -1) setCellByRow_(sheet, headers, row, col, value);
}

// Adds the parts to every budget (and its earlier periods) that names the category. Answers what changed: [{ sheet, id, col, from, to }].
function widenBudgetsFor_(id, partIds, byId) {
  var out = [];
  ['Budgets', 'Budget History'].forEach(function (name) {
    if (name === 'Budget History' && !budgetHistorySheetExists_()) return;
    var renamed = {};
    rewriteColumn_(name, 'category_id', function (v, row) {
      if (String(v) === '' && name === 'Budget History') return v;
      var ids = parseBudgetCategoryIds_(v);
      if (ids === null || isAnnualBudgetIds_(ids) || ids.indexOf(id) === -1) return v;
      var add = partIds.filter(function (p) { return ids.indexOf(p) === -1; });
      if (!add.length) return v;
      var to = ids.concat(add).join(',');
      out.push({ sheet: name, id: String(row.id), col: 'category_id', from: String(v), to: to });
      if (name === 'Budgets' && !String(row.name || '').trim()) renamed[String(row.id)] = resolveBudgetCategoryDisplay_(ids, byId).name;
      return to;
    }, false);
    if (Object.keys(renamed).length) {
      rewriteColumn_('Budgets', 'name', function (v, row) {
        var n = renamed[String(row.id)];
        if (!n) return v;
        out.push({ sheet: 'Budgets', id: String(row.id), col: 'name', from: '', to: n });
        return n;
      }, false);
    }
  });
  return out;
}

// `undo` = what divideCategory answered. Each thing goes back only if it is still as the division left it; a part that was made for it
// is deleted only if nothing uses it by now.
function undoDivideCategory(undo) {
  undo = undo || {};
  var headers = ensureCategoriesHiddenColumn_();
  var id = String(undo.id || '');
  dividableCategory_(id, getAllRows('Categories'));
  if (undo.hidden) setCategoryCell_(headers, id, 'hidden', '');
  var back = bulkSetEntryCategories_((undo.entries || []).map(function (e) { return { id: String(e.id), categoryId: id, expect: String(e.to) }; }));
  var item = {};
  (undo.items || []).forEach(function (r) { item[String(r.id)] = String(r.to); });
  if (Object.keys(item).length) rewriteColumn_('Recurring Expenses', 'category_id', function (v, row) { return item[String(row.id)] === String(v) ? id : v; }, false);
  var unlink = {};
  (undo.links || []).forEach(function (l) { unlink[String(l.id)] = { from: String(l.to), to: '' }; });
  setEntryItemLinks_(unlink);
  ['Budgets', 'Budget History'].forEach(function (sheet) {
    ['category_id', 'name'].forEach(function (col) {
      var want = {}, any = false;
      (undo.budgets || []).forEach(function (b) { if (b.sheet === sheet && b.col === col) { want[String(b.id)] = b; any = true; } });
      if (any) rewriteColumn_(sheet, col, function (v, row) { var b = want[String(row.id)]; return b && String(v) === String(b.to) ? b.from : v; }, false);
    });
  });
  if (ROWS_MEMO_) ['Categories', 'Entries', 'Recurring Expenses', 'Budgets', 'Budget History'].forEach(function (s) { delete ROWS_MEMO_[s]; });
  (undo.shown || []).forEach(function (pid) { setCategoryCell_(headers, String(pid), 'hidden', 'yes'); });
  var made = (undo.created || []).map(String);
  if (made.length) {
    var used = categoryUsageMap_(made).used;
    deleteRowsWhere_('Categories', function (r) { return made.indexOf(String(r.id)) !== -1 && !used[String(r.id)]; });
  }
  if (undo.mark) setSetting_(DIVIDED_SETTING_, dividedCategoryIds_().filter(function (x) { return x !== id; }).join(','));
  if (ROWS_MEMO_) delete ROWS_MEMO_['Categories'];
  bumpStructureVersion_();
  return { reverted: back.length };
}
