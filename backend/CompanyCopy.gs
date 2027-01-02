/**
 * Business 2, Phase 1, piece 1 (2026-11-22): the COMPANY COPY and its welcome by sector. See specs/business.md § Company copy.
 *
 * A company copy is a copy of the app made for ONE company (the first one: a construction company). It is TEMPORARY: the goal is
 * one mixed copy (personal + companies), so everything is saved against the company (company_id), never against "this copy".
 *
 *  - The MARK. Only the owner sets it, by hand, on a copy the installer made (isFriendCopy_), never on his own copy:
 *      * the usual way, on a copy that is already installed: in that copy's Google Sheet, tab Settings, add the row
 *        `company_copy` = `yes` BEFORE the person first opens the app (the welcome reads it);
 *      * or the Script Property COMPANY_COPY = yes (Apps Script → Project settings → Script properties); seedSettings copies it
 *        into Settings when a copy is built, and isCompanyCopy_ reads it too.
 *    With the mark, the Business pack is offered and ON (unless the person later turns it off: Settings business_features = no).
 *  - The WELCOME (docs/app.js, step 2): instead of "What fits you?" it asks the company's SECTOR, its NAME and, optionally, its
 *    PROJECTS. `saveCompanySetup` saves it all in one call: the company (with its sector), its projects, and the sector's categories.
 *    The personal starter categories nobody has used yet are hidden (never deleted): the copy starts business-only.
 *  - Contributions (aportes) and loans are NEVER categories: they move balances (a loan adds to what is owed to the lender, a
 *    partner's contribution to the company's capital), never income or an expense.
 */

var COMPANY_COPY_SETTING_ = 'company_copy';
var COMPANY_COPY_PROPERTY_ = 'COMPANY_COPY';

// The sectors, in the order the welcome shows them ("other" last). A new sector = one more entry here, its texts
// (`sector.<id>` in docs/strings.js) and its category names in CATEGORY_TRANSLATIONS_ (Strings.gs).
var SECTOR_ORDER_ = ['construction', 'dental', 'other'];
var SECTOR_PACKS_ = {
  construction: {
    expense: [['Land', '🏞️'], ['Materials', '🧱'], ['Labor', '👷'], ['Design & permits', '📐'], ['Notary & registries', '📜'],
      ['Loan interest', '💸'], ['Bank fees', '🧾'], ['Other', '📦']],   // Land: the plot bought for a project is its cost (owner, 2026-11-26)
    income: [['Reservation deposits', '🔖'], ['Down payments', '🏷️'], ['Sale balances', '🔑'], ['Other', '📦']]
  },
  // A dental practice (owner, 2026-12-23): its projects are places of work, its units are treatments ("<key>.dental" texts).
  dental: {
    expense: [['Dental materials', '🦷'], ['Laboratory', '🔬'], ['Assistants & staff', '👥'], ['Rent', '🏢'], ['Services & utilities', '💡'],
      ['Equipment & maintenance', '🛠️'], ['Courses & association fees', '🎓'], ['Loan interest', '💸'], ['Bank fees', '🧾'], ['Other', '📦']],
    income: [['Consultations', '🩺'], ['Treatments', '😁'], ['Payments from clinics', '🏥'], ['Other', '📦']]
  },
  other: {
    expense: [['Supplies', '📦'], ['Salaries & fees', '👥'], ['Rent', '🏢'], ['Services & utilities', '💡'], ['Transport', '🚌'],
      ['Loan interest', '💸'], ['Bank fees', '🧾'], ['Other', '📦']],
    income: [['Sales', '🏷️'], ['Services provided', '🤝'], ['Other', '📦']]
  }
};
// The personal starter categories (Profile.gs) a company copy does not need. Hidden, never deleted, and only while nothing uses them.
var COMPANY_HIDE_STARTERS_ = {
  expense: ['food', 'groceries', 'restaurants', 'home', 'transport', 'health', 'shopping', 'going_out_entertainment', 'subscriptions',
    'personal_care', 'travel', 'interest'],
  income: ['salary', 'business', 'gifts']
};

// The sector this copy speaks as: the one all its companies share (a company with none typed does not count), else ''. Two companies of
// different sectors read as before, in the general company words, with nothing hidden. The phone works it out the same way (companySector_).
function companyRowsExist_() {
  return !!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Companies') && getAllRowsCached_('Companies').length > 0;
}
function copySector_() {
  if (!isCompanyCopy_() || !companyRowsExist_()) return '';
  var seen = {};
  getAllRowsCached_('Companies').forEach(function (c) { if (String(c.sector || '')) seen[String(c.sector)] = true; });
  var list = Object.keys(seen);
  return list.length === 1 ? list[0] : '';
}

function isCompanyCopy_() {
  if (!isFriendCopy_()) return false;   // never the owner's own copy, whatever a row says
  if (String(getSettingsMap()[COMPANY_COPY_SETTING_] || '') === 'yes') return true;
  return String(PropertiesService.getScriptProperties().getProperty(COMPANY_COPY_PROPERTY_) || '') === 'yes';
}

// seedSettings (Setup.gs): a copy built with the property carries the row from the start.
function companyCopySeedRows_() {
  var prop = String(PropertiesService.getScriptProperties().getProperty(COMPANY_COPY_PROPERTY_) || '');
  return isFriendCopy_() && prop === 'yes' ? [{ key: COMPANY_COPY_SETTING_, value: 'yes' }] : [];
}

/**
 * The welcome's company step. payload: { sector: 'construction' | 'dental' | 'other', name: 'Acme', projects: ['Obra Norte', …] }.
 * Safe to send again (a retry after a lost reply): a company or project with the same name is reused, never doubled.
 * Returns { company, projects: [..], sector, added: [{ name, type }], hidden: n }.
 */
function saveCompanySetup(payload) {
  payload = payload || {};
  if (!isCompanyCopy_()) throw codedError_('not_allowed', tr_('company.notCompanyCopy'));
  var sector = String(payload.sector || '');
  if (!SECTOR_PACKS_[sector]) throw new Error(tr_('company.errSector'));
  var name = String(payload.name || '').trim().substring(0, 60);
  if (!name) throw new Error(tr_('company.errName'));
  var projectNames = [];
  (Array.isArray(payload.projects) ? payload.projects : []).forEach(function (p) {
    p = String(p || '').trim().substring(0, 60);
    if (p && !projectNames.some(function (q) { return businessNameKey_(q) === businessNameKey_(p); })) projectNames.push(p);
  });

  if (String(getSettingsMap().business_features || '') !== 'yes') setSetting_('business_features', 'yes');
  ensureBusinessSheets_();
  ensureBusinessColumn_('Companies', 'sector', true);

  // The company: reuse one with the same name (a retry), else make it.
  var company = getAllRows('Companies').filter(function (c) { return businessNameKey_(c.name) === businessNameKey_(name); })[0];
  if (company) {
    var sheet = getSheet('Companies');
    var headers = getHeaders(sheet);
    setCellByRow_(sheet, headers, findRowIndexById(sheet, headers, company.id), 'sector', sector);
    company.sector = sector;
  } else {
    company = { id: Utilities.getUuid(), name: name, emoji: sector === 'dental' ? '🦷' : '🏢', sector: sector };
    appendRowObject('Companies', company);
  }

  var existing = getAllRows('Projects').filter(function (p) { return String(p.company_id) === String(company.id); });
  var projects = [];
  projectNames.forEach(function (pName) {
    var same = existing.filter(function (p) { return businessNameKey_(p.name) === businessNameKey_(pName); })[0];
    if (same) { projects.push(same); return; }
    var project = { id: Utilities.getUuid(), company_id: company.id, name: pName, emoji: '', status: 'active', client_id: '' };
    appendRowObject('Projects', project);
    projects.push(project);
  });

  var cats = applySectorPack_(sector);
  if (sector !== 'dental') ensureChequeAccount_();   // a dental practice does not start with one (it can be added by hand)
  if (ROWS_MEMO_) { delete ROWS_MEMO_['Companies']; delete ROWS_MEMO_['Projects']; }
  bumpStructureVersion_();
  return { company: company, projects: projects, sector: sector, added: cats.added, hidden: cats.hidden };
}

// Heal (Heals.gs): a construction company copy made before "Land" joined its pack gets it once. Only when no category of that name
// exists at all (one the person hid stays hidden); nothing else is touched.
function addLandCategoryToConstruction_() {
  if (!isCompanyCopy_()) return;
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Companies')) return;
  if (!getAllRows('Companies').some(function (c) { return String(c.sector || '') === 'construction'; })) return;
  var cats = getAllRows('Categories');
  var key = categoryKeyFromName_('Land');
  if (cats.some(function (c) { return c.type === 'expense' && (String(c.key || '') === key || String(c.name || '').trim().toLowerCase() === 'land'); })) return;
  appendRowObject('Categories', { id: Utilities.getUuid(), name: 'Land', type: 'expense', icon: '🏞️',
    color: CATEGORY_COLOR_PALETTE[cats.length % CATEGORY_COLOR_PALETTE.length], parent_id: '', key: key, hidden: '' });
  bumpStructureVersion_();
}

// ---- The "Cheques" account (owner, 2026-12-22) ----
// A company copy has one account for the cheques it RECEIVES: the income goes in here and depositing it is a transfer to the bank, so the
// bank's balance rises only then. (A cheque the company writes is recorded on its bank.) Made once, by the welcome or the heal, and
// remembered in Settings `cheque_account_id`; after that it is an ordinary account: renamed, hidden or deleted, it is never made again.
var CHEQUE_ACCOUNT_SETTING_ = 'cheque_account_id';
function isChequeAccount_(pm) {
  return !!pm && (pm.type === 'cheque' || (!!pm.id && String(pm.id) === String(getSettingsMap()[CHEQUE_ACCOUNT_SETTING_] || '')));
}
function ensureChequeAccount_() {
  if (!isCompanyCopy_() || getSettingsMap()[CHEQUE_ACCOUNT_SETTING_]) return;
  var pm = addPaymentMethod({ nickname: tr_('pm.chequesName'), type: 'cheque' });   // one the person already calls "Cheques" is adopted as it is
  // It starts at 0 well before any cheque, so Balances shows what is waiting to be deposited, in every currency.
  if (!getAllRows('Account Opening Balances').some(function (r) { return String(r.payment_method_id) === String(pm.id); })) {
    var year = Number(Utilities.formatDate(new Date(), personTz_(), 'yyyy'));
    setPaymentMethodOpeningBalance({ id: pm.id, balances: [{ currency: homeCurrency_(), amount: 0, date: (year - 2) + '-12-31' }] });
  }
  setSetting_(CHEQUE_ACCOUNT_SETTING_, String(pm.id));
  bumpStructureVersion_();
}

// Adds the sector's categories (a hidden one with the same name is shown again) and hides the personal starters nobody used.
function applySectorPack_(sector) {
  var pack = SECTOR_PACKS_[sector];
  var headers = ensureCategoriesHiddenColumn_();
  var sheet = getSheet('Categories');
  var cats = getAllRows('Categories');
  var wantedKeys = {};
  ['expense', 'income'].forEach(function (type) {
    (pack[type] || []).forEach(function (c) { wantedKeys[type + ':' + categoryKeyFromName_(c[0])] = true; });
  });

  // 1. Hide the personal starters the sector does not use, only while no entry, budget or Programmed item points at them.
  var used = {};
  ['Entries', 'Budgets', 'Recurring Expenses'].forEach(function (tab) {
    var rows = [];
    try { rows = getAllRows(tab); } catch (err) { rows = []; }   // a tab a copy does not have yet
    rows.forEach(function (r) { if (r.category_id) used[String(r.category_id)] = true; });
  });
  var hidden = 0;
  cats.forEach(function (c) {
    var list = COMPANY_HIDE_STARTERS_[c.type];
    if (!list || list.indexOf(String(c.key || '')) === -1) return;
    if (wantedKeys[c.type + ':' + c.key] || used[String(c.id)] || String(c.hidden || '') === 'yes') return;
    setCellByRow_(sheet, headers, findRowIndexById(sheet, headers, c.id), 'hidden', 'yes');
    c.hidden = 'yes';
    hidden++;
  });

  // 2. Add the sector's categories: shown again when hidden, made when missing.
  var rows = [], added = [];
  ['expense', 'income'].forEach(function (type) {
    (pack[type] || []).forEach(function (c) {
      if (starterVisible_(cats.concat(rows), type, c[0])) return;
      var hiddenRow = starterHiddenRow_(cats, type, c[0]);
      if (hiddenRow) {
        setCellByRow_(sheet, headers, findRowIndexById(sheet, headers, hiddenRow.id), 'hidden', '');
        hiddenRow.hidden = '';
        return;
      }
      var n = cats.length + rows.length;
      rows.push({ id: Utilities.getUuid(), name: c[0], type: type, icon: c[1], color: CATEGORY_COLOR_PALETTE[n % CATEGORY_COLOR_PALETTE.length],
        parent_id: '', key: categoryKeyFromName_(c[0]), hidden: '' });
      added.push({ name: categoryLabel_({ key: categoryKeyFromName_(c[0]), name: c[0] }), type: type });
    });
  });
  if (rows.length) appendRowsBulk_('Categories', rows);
  if (ROWS_MEMO_) delete ROWS_MEMO_['Categories'];
  return { added: added, hidden: hidden };
}

// ---- Piece 2: everything belongs to the company (Business 2 plan, 2026-11-22) ----
// On a company copy with exactly ONE company, every new expense or income belongs to it, whatever made it (the "+" form,
// bank e-mails, Apple Pay, the bots, photos, statements), and Confirm checks again. Two or more companies: nothing is
// guessed (''). Outside a company copy: always '' (the owner's and friends' copies never change).
function defaultCompanyId_() {
  if (!isCompanyCopy_() || !businessOn_()) return '';
  var ids = getCompanyRows_().map(function (c) { return String(c.id || ''); }).filter(function (id) { return id; });
  return ids.length === 1 ? ids[0] : '';
}

// Called for every row written to Entries (appendRowObject, appendRowsBulk_). A row that already says something about its
// company (the "+" form sends '' for "Personal") is left alone; so are transfers, investments, practice entries and an
// income not received yet (it may not belong to a company: checkWaitingIncome_).
function companyDefaultForNewEntry_(obj, headers) {
  if (!obj || (obj.type !== 'expense' && obj.type !== 'income')) return;
  if (obj.company_id !== undefined || obj.project_id !== undefined) return;
  if (headers.indexOf('company_id') === -1 || headers.indexOf('project_id') === -1) return;
  if (obj.income_waiting || isPracticeEntry_(obj)) return;
  var id = defaultCompanyId_();
  if (id) { obj.company_id = id; obj.project_id = ''; }
}

// Confirm's second check (confirmEntryWithLearning_): an expense or income still with no company gets it, unless the person
// chose "Personal" on the card or in the form (`personal`).
function companyDefaultOnConfirm_(entry, personal) {
  if (personal || !entry || (entry.type !== 'expense' && entry.type !== 'income')) return;
  if (entry.company_id || entry.project_id || String(entry.income_waiting || '') !== '' || String(entry.personal_kept || '') === '1') return;
  var id = defaultCompanyId_();
  if (id) setEntryField_(entry.id, 'company_id', id);
}

// ---- The extra of a repayment and a forgiven debt follow the original money (owner, 2026-12-25) ----
// Company copies only (any number of companies). `loans` = the loans the repayment paid, or the one forgiven, or a loan's fee. Answers
// { company_id, project_id, personal_kept } to spread into createOverpaymentEntry_'s payload, or null where the rule does not apply (not a
// company copy, or no loan at all): the caller then does what it always did.
//  - a loan's company: its own, else that of the entry that made it; an income "Not received yet" can carry none and is the company's on a
//    one-company copy (PersonalApart.gs), so its extra is too;
//  - company and personal loans paid together (`extra_ask`): it always waits in Needs review, starting on Personal, and saving it as
//    Personal asks first (extraAsks_, below); loans of two different companies: nothing is guessed (blank);
//  - the project only when every loan paid is on the same one.
// personal_kept = '1': its blank company means Personal, so a Confirm (and the card) must not put the company there.
function companyOfLoans_(loans) {
  if (!loans || !loans.length || !isCompanyCopy_() || !businessOn_()) return null;
  var made = getEntriesByIds_(loans.filter(function (l) { return l.origin === 'entry' && l.entry_id && !(l.company_id && l.project_id); }).map(function (l) { return l.entry_id; }));
  var companies = {}, projects = {}, personal = false;
  loans.forEach(function (l) {
    var e = made[String(l.entry_id)] || {};
    var company = companyIdForLoan_(l.company_id, l.project_id) || companyIdForLoan_(e.company_id, e.project_id);
    if (!company && String(l.pending_income || '') === '1') company = defaultCompanyId_();
    if (company) companies[company] = true;
    else if (String(l.pending_income || '') !== '1') personal = true;   // (two companies: an income not received yet does not say whose it is)
    projects[projectIdForLoan_(l.project_id) || projectIdForLoan_(e.project_id)] = true;
  });
  var ids = Object.keys(companies), pids = Object.keys(projects);
  if (ids.length && personal) return { company_id: '', project_id: '', personal_kept: '1', extra_ask: '1' };
  if (ids.length !== 1) return { company_id: '', project_id: '', personal_kept: ids.length ? '' : '1' };
  return { company_id: ids[0], project_id: pids.length === 1 ? pids[0] : '', personal_kept: '' };
}

function loansByIds_(ids) {
  var want = {};
  ids.forEach(function (id) { want[String(id)] = true; });
  return getAllRows('Loans').filter(function (l) { return want[String(l.id)] === true; });
}

// A repayment changed to pay other loans: its extra follows, unless the person had chosen something else than the default (an extra saved
// before this rule reads as chosen, so it stays as it is). Company and personal loans now: back to Needs review as Personal, to be asked
// about. Answers the fields to write, {} for none.
function extraFollowsLoans_(extra, before, after) {
  var was = companyOfLoans_(before), now = companyOfLoans_(after);
  if (!was || !now) return {};
  if (String(extra.company_id || '') !== was.company_id || String(extra.project_id || '') !== was.project_id) return {};
  var mark = String(extra.extra_ask || '');
  if (mark === 'done' || (was.extra_ask && mark !== '1')) return {};   // answered "Yes, it's personal", or made Personal by hand before the question existed
  if (now.extra_ask) return Object.assign({ company_id: '', project_id: '', status: 'pending' }, personalKeptField_(true), extraAskField_());
  if (!mark && now.company_id === was.company_id && now.project_id === was.project_id) return {};
  return Object.assign({ company_id: now.company_id, project_id: now.project_id }, personalKeptField_(extra.status === 'pending' && now.personal_kept), mark ? { extra_ask: '' } : {});
}

// ---- The extra of ONE repayment that paid company AND personal loans (owner, 2026-12-25) ----
// Entries.extra_ask: '1' = saving it as Personal must be asked first; 'done' = confirmed, so the person's choice is never asked again or
// changed by a later change to the repayment. The column is made on first use, so only company copies ever have it.
function extraAskField_() {
  ensureColumn_('Entries', 'extra_ask');
  return { extra_ask: '1' };
}
// Must this waiting entry be asked about before it is confirmed? Not once a company or project is picked. Every way of confirming looks
// here: the app's Confirm needs `personal_yes`, "Confirm all" (app and bots) leaves it waiting, the bots' Confirm asks with two buttons.
function extraAsks_(entry) {
  return !!entry && String(entry.extra_ask || '') === '1' && !entry.company_id && !entry.project_id && (entry.type === 'expense' || entry.type === 'income');
}

// Personal, a company or a project picked on a Needs review card is kept as soon as it is picked (testers 2.119.2, Nico: reopening the app
// put the card back on the company, and the bots' Confirm never knew). The entry stays waiting; only a waiting one is touched.
// payload: { id, company_id, project_id }.
function setReviewBusiness(payload) {
  requireBusiness_();
  if (!isCompanyCopy_()) return { kept: false };
  return withScriptLockOnce_(function () {
    var entry = getEntryById_(String((payload && payload.id) || ''));
    if (!entry || entry.status !== 'pending' || (entry.type !== 'expense' && entry.type !== 'income')) return { kept: false };
    var fields = { company_id: String(payload.company_id || ''), project_id: String(payload.project_id || '') };
    updateEntryFields(entry.id, Object.assign(fields, personalKeptField_(!fields.company_id && !fields.project_id)));
    return { kept: true };
  });
}

// The mark as fields to write: only a one-company copy needs it (nowhere else does Confirm give a company), and its column is made on first use.
function personalKeptField_(on) {
  if (!defaultCompanyId_()) return {};
  if (on) ensureColumn_('Entries', 'personal_kept');
  return { personal_kept: on ? '1' : '' };
}

// ---- Piece 4: the company's Overview (Business 2 plan, 2026-11-22) ----
// Two of its three cards, sent with getPeriodSummary so Overview needs no extra call (the third is the Balances card as it is):
// owed = every LENDER (Business 2 piece 3; SUNAT's withholding included) with what the company still owes them, per currency, never
// converted, by name; owedTotals = the same added per currency. funding = every project still open with the amount "still to finance"
// the person typed and the day it was true (the app never works it out: owner, plan "Fase 1 en detalle", answer 4: one per project).
// Everything the company owes, per person and currency, never converted (owner, 2026-11-27; testers 2.80.0, Lucho: a loan from an
// ordinary contact was left out): every person it owes money to, whatever their role (lenders, partners, contacts), the tax office's
// withholding as what it is, and the guarantee funds kept from subcontractors. `past` (YYYY-MM-DD) = what was owed at the end of that
// day (a period that ended, the month close: a statement shared for a past month never changes afterwards, testers 2.68.2, Elena);
// '' = now. Answers { owed: [{ friend_id, name, role, lines: [{ currency, amount }] }], owedTotals: [{ currency, amount }] }.
function companyOwed_(past) {
  var owed = [], totals = {};
  var asOf = past ? owedAsOf_(past) : null;
  var sunatId = companySunatId_();
  listLoanBalances({}).forEach(function (f) {
    var nets = asOf ? (asOf[f.friend_id] || {}) : null;
    var lines = (nets ? Object.keys(nets).map(function (c) { return { currency: c, net: nets[c] }; }) : f.balances)
      .filter(function (b) { return b.net < -0.004; })
      .map(function (b) { return { currency: b.currency, amount: round2_(-b.net) }; });
    if (!lines.length) return;
    lines.forEach(function (l) { totals[l.currency] = round2_((totals[l.currency] || 0) + l.amount); });
    owed.push({ friend_id: f.friend_id, name: f.friend_id === sunatId ? tr_('coOv.sunatOwed') : f.friend_name, role: f.role, lines: lines });
  });
  // Guarantee funds kept from subcontractors are their money (Contracts.gs, owner's plan 2026-11-26): what is still to give back.
  var held = {};
  contractsForApp_().forEach(function (c) {
    var left = c.retention_left;
    if (past) {
      left = 0;
      (c.payments || []).forEach(function (p) {
        if (p.date > past) return;
        if (p.kind === 'valuation') left += Number(p.retention_held) || 0;
        else if (p.kind === 'retention_return') left -= Number(p.amount) || 0;
      });
      left = round2_(left);
    }
    if (!(left > 0.004)) return;
    var k = c.supplier_id;
    held[k] = held[k] || { friend_id: k, name: tr_('contract.owedName', { name: c.supplier || tr_('label.unknownFriend') }), role: 'supplier', lines: {} };
    held[k].lines[c.currency] = round2_((held[k].lines[c.currency] || 0) + left);
  });
  Object.keys(held).forEach(function (k) {
    var lines = Object.keys(held[k].lines).map(function (cur) { return { currency: cur, amount: held[k].lines[cur] }; });
    lines.forEach(function (l) { totals[l.currency] = round2_((totals[l.currency] || 0) + l.amount); });
    owed.push({ friend_id: k, name: held[k].name, role: 'supplier', lines: lines });
  });
  owed.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  var home = homeCurrency_();
  var owedTotals = Object.keys(totals).sort(function (a, b) { return a === home ? -1 : (b === home ? 1 : (a < b ? -1 : 1)); })
    .map(function (c) { return { currency: c, amount: totals[c] }; });
  return { owed: owed, owedTotals: owedTotals };
}

function companyOverview_(startDate, endDate) {
  var past = endDate && String(endDate).slice(0, 10) < businessToday_() ? String(endDate).slice(0, 10) : '';
  var debts = companyOwed_(past);
  var owed = debts.owed, owedTotals = debts.owedTotals, home = homeCurrency_();
  var funding = getProjectRows_().filter(function (p) { return String(p.status || 'active') !== 'closed'; }).map(function (p) {
    var has = p.funding_gap !== undefined && p.funding_gap !== '' && p.funding_gap !== null;
    return { project_id: String(p.id), company_id: String(p.company_id || ''), name: String(p.name || ''), emoji: String(p.emoji || ''),
      amount: has ? Number(p.funding_gap) : null, currency: String(p.funding_currency || home), as_of: has ? String(p.funding_as_of || '') : '' };
  }).sort(function (a, b) { return a.name.localeCompare(b.name); });
  return { owed: owed, owedTotals: owedTotals, funding: funding, partners: companyPartners_(startDate, endDate), partnersPending: pendingContributions_(),
    interestOverdue: past ? [] : companyInterestOverdue_(),   // interest past its date, apart from the capital owed (LoanInterest.gs)
    sales: companySales_(),   // piece 11 (Sales.gs)
    share_sections: shareSectionsSaved_(),   // piece 12 (ShareStatement.gs): the sections the share sheet opens with
    close: wholeMonthOf_(startDate, endDate) ? monthCloseState_(wholeMonthOf_(startDate, endDate)) : null };   // piece 8 (MonthClose.gs)   // piece 7 (Partners.gs)
}

// The tax office's withholding person (BankLoans.gs withholdingPersonId_), by name, without making it: '' when there is none.
function companySunatId_() {
  var name = String(tr_('bank.withholdingPerson')).trim().toLowerCase();
  var f = getAllRows('Friends').find(function (x) { return String(x.name).trim().toLowerCase() === name; });
  return f ? String(f.id) : '';
}

// What was owed with each person on `day`, per currency (they owe me = positive, I owe them = negative): loans dated up to that day,
// less the repayments, offsets and forgiving dated up to that day. For the company's cards of a period that has ended.
function owedAsOf_(day) {
  var paid = {};
  getAllRows('Settlements').forEach(function (s) {
    if (String(s.date).slice(0, 10) > day) return;
    paid[s.loan_id] = (paid[s.loan_id] || 0) + (Number(s.amount) || 0);
  });
  var entryDate = {};
  getAllRows('Entries').forEach(function (e) { entryDate[e.id] = String(e.date).slice(0, 10); });
  var out = {};
  getAllRows('Loans').forEach(function (l) {
    if (String(l.date).slice(0, 10) > day) return;
    var left = (Number(l.amount) || 0) - (paid[l.id] || 0);
    loanForgivenParts_(l).forEach(function (p) { if (String(p.date || '').slice(0, 10) <= day) left -= Number(p.amount) || 0; });
    if (l.status === 'forgiven' && l.forgiveness_entry_id && (entryDate[l.forgiveness_entry_id] || '9999') <= day) left = 0;
    if (Math.abs(left) < 0.005) return;
    var cur = String(l.currency || homeCurrency_());
    var byCur = out[l.friend_id] || (out[l.friend_id] = {});
    byCur[cur] = round2_((byCur[cur] || 0) + (l.direction === 'i_owe_them' ? -left : left));
  });
  return out;
}

// "Still to finance" for one project: a figure the person types and updates when they like, with the day it is true. Blank amount clears it.
// payload: { project_id, amount, currency, as_of }
function setProjectFunding(payload) {
  requireBusiness_();
  var project = projectById_(payload && payload.project_id);
  if (!project) throw new Error(tr_('business.projectNotFound'));
  var blank = payload.amount === '' || payload.amount === null || payload.amount === undefined;
  var amount = blank ? '' : Number(payload.amount);
  if (!blank && !(isFinite(amount) && amount >= 0)) throw new Error(tr_('err.validAmount'));
  var asOf = String(payload.as_of || '');
  if (!blank && !/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error(tr_('err.dateRequired'));
  ensureBusinessSheets_();
  ensureBusinessColumn_('Projects', 'funding_gap', false);
  ensureBusinessColumn_('Projects', 'funding_currency', true);
  ensureBusinessColumn_('Projects', 'funding_as_of', true);   // a date as TEXT (Sheets would turn it into a Date)
  var sheet = getSheet('Projects');
  var headers = getHeaders(sheet);
  var row = findRowIndexById(sheet, headers, project.id);
  setCellByRow_(sheet, headers, row, 'funding_gap', blank ? '' : round2_(amount));
  setCellByRow_(sheet, headers, row, 'funding_currency', blank ? '' : String(payload.currency || homeCurrency_()).toUpperCase());
  setCellByRow_(sheet, headers, row, 'funding_as_of', blank ? '' : asOf);
  return { done: true };
}
