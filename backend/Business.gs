/**
 * Business pack, step 1 (2026-10-26) — companies, projects and a per-currency profit and loss.
 * See specs/business.md.
 *
 * OPT-IN, OFF BY DEFAULT (owner's rule): everything here is switched on by the Settings row
 * `business_features` = 'yes' (More → My profile → What fits me, or the welcome question). While it is off nothing in this
 * file reads or writes a sheet, `getMeta` carries no companies/projects, every action answers with a plain sentence,
 * and the link fields in a payload are ignored. Turning it off later deletes nothing.
 *
 * A company or project is only a LABEL on entries (Entries.company_id / Entries.project_id), never a separate account:
 * the owner mixes business and personal money in the same bank accounts. A project belongs to exactly one company.
 * Only a confirmed EXPENSE (counted at the owner's share) or INCOME can be linked. Every figure is kept in the
 * entry's own currency and never converted; one optional "≈ in the main currency" total is derived from the rate
 * table (CLAUDE.md principles 5 and 8).
 */

// Created on first use (not in TABLE_DEFINITIONS, so a copy that never opts in never gets these tabs).
var BUSINESS_TABLES_ = {
  'Companies': ['id', 'name', 'emoji', 'igv_enabled', 'tax_id'],   // step 3B: "Charges IGV" ('yes' or blank) and a text-only Tax ID (RUC)
  'Projects': ['id', 'company_id', 'name', 'emoji', 'status', 'client_id'],
  'Project Budgets': ['id', 'project_id', 'currency', 'amount'],
  // Step 3A: money a client still owes on a project (a reminder, never income). due_date is text (see DATE_LIKE_COLUMNS).
  'Expected Payments': ['id', 'project_id', 'client_id', 'amount', 'currency', 'due_date', 'invoice_no', 'note', 'status', 'igv_included'],
  // Step 3B: IGV paid to the tax office. Information only (never an expense, never touches an account); `date` is text.
  'IGV Payments': ['id', 'company_id', 'date', 'amount', 'currency', 'note'],
  // Step 4: figures typed "as of" a date, so nobody re-enters the past (BusinessOpenings.gs), and the accountant's own figures for a
  // date, kept to compare with the app's (BusinessStatement.gs). Same shape; project_id blank = the company's own level. `as_of` is text.
  'Business Openings': ['id', 'project_id', 'company_id', 'currency', 'as_of', 'income', 'igv_collected', 'costs', 'igv_credit', 'note'],
  'Accountant Figures': ['id', 'project_id', 'company_id', 'currency', 'as_of', 'income', 'igv_collected', 'costs', 'igv_credit', 'note'],
  // Business 2 piece 6: one entry shared between a company's projects, an amount each, in the entry's currency (ProjectSplits.gs).
  'Project Splits': ['id', 'entry_id', 'project_id', 'amount'],
  // Business 2 piece 7 (Partners.gs, company copies): a partner's money IN (kind 'contribution' or 'pending' = to be decided) and a profit
  // distribution OUT (gross, withholding typed as data). Amount, currency, date and account live on the entry (a transfer).
  'Contributions': ['id', 'entry_id', 'partner_id', 'company_id', 'project_id', 'kind', 'note'],
  'Distributions': ['id', 'entry_id', 'partner_id', 'company_id', 'project_id', 'gross', 'withholding', 'note'],
  // What a loan to the company pays in interest while its capital stays (LoanInterest.gs, 2026-12-22): one row per stretch of terms.
  'Loan Interest': ['id', 'loan_id', 'first_due', 'freq', 'mode', 'value', 'rate_per', 'principal'],
  // Business 2 piece 11 (Sales.gs, company copies): a tag a project takes as one of its units, with its buyer, price and free status.
  'Units': ['id', 'tag_id', 'project_id', 'buyer_id', 'price', 'currency', 'status', 'note', 'name'],
  // Construction contracts (Contracts.gs, company copies, 2026-11-26): a project's contract with a subcontractor, and its payments (each an
  // expense, linked with its kind; a valuation keeps its gross, the advance it took back and the guarantee kept).
  'Contracts': ['id', 'project_id', 'company_id', 'supplier_id', 'description', 'amount', 'currency', 'advance_pct', 'retention_pct', 'note'],
  'Contract Payments': ['id', 'contract_id', 'entry_id', 'kind', 'gross', 'advance_amortized', 'retention_held']
};

var PROJECT_STATUSES_ = { active: true, closed: true };
var businessEnsured_ = false;   // per execution: the tabs/columns are checked once

// OWNER'S RULE (2026-10-27): the Business pack is HIDDEN FROM NEW PEOPLE until the owner says otherwise. "New people" = a copy made by
// the installer (isFriendCopy_). On such a copy the pack does not exist: no welcome question, no More row, every business action
// refuses, and businessOn_() is false even if a Settings row says yes — one choke point, so nothing else in the backend needs to know.
// The owner's own copy is always offered. To open it:
//   - to everyone: set BUSINESS_OPEN_TO_FRIENDS_ to true (a code change, only when the owner says so; it ships with a "promote"), or
//   - to ONE friend's copy (a prospect who is trying it): add the Settings row `business_offered` = `yes` in that copy's sheet.
var BUSINESS_OPEN_TO_FRIENDS_ = false;

function businessOffered_() {
  if (!isFriendCopy_() || BUSINESS_OPEN_TO_FRIENDS_) return true;
  return String(getSettingsMap().business_offered || '') === 'yes' || isCompanyCopy_();   // a company copy (CompanyCopy.gs) is always offered
}

// A company copy has the pack ALWAYS on (owner, 2026-11-25), whatever business_features says.
function businessOn_() {
  if (!businessOffered_()) return false;
  if (isCompanyCopy_()) return true;
  return String(getSettingsMap().business_features || '') === 'yes';
}

// Business actions answer with a plain sentence while the pack is off (like requireFeature_).
function requireBusiness_() {
  if (businessOn_()) return;
  var err = new Error(tr_('business.off'));
  err.code = 'feature_off';
  throw err;
}

// Speed (2026-11-28, owner's real start: this check took 3.2 s of the 13 s, every start): once a copy's business tabs and columns are
// all made, it is remembered (Script Property BUSINESS_SETUP_DONE = the signature below). Afterwards one look at the tab names is
// enough; a tab missing (deleted by hand) makes the full check run again. BUMP BUSINESS_SETUP_V_ when adding a line below.
var BUSINESS_SETUP_V_ = 1;
var BUSINESS_SETUP_PROPERTY_ = 'BUSINESS_SETUP_DONE';
function businessSetupSignature_() { return BUSINESS_SETUP_V_ + ':' + Object.keys(BUSINESS_TABLES_).join('|'); }

function ensureBusinessSheets_() {
  if (businessEnsured_) return;
  businessEnsured_ = true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(BUSINESS_SETUP_PROPERTY_) === businessSetupSignature_()) {
    var have = {};
    ss.getSheets().forEach(function (sh) { have[sh.getName()] = true; });
    if (Object.keys(BUSINESS_TABLES_).every(function (n) { return have[n]; })) return;
  }
  Object.keys(BUSINESS_TABLES_).forEach(function (name) {
    if (ss.getSheetByName(name)) return;
    var sheet = ss.insertSheet(name);
    var headers = BUSINESS_TABLES_[name];
    var headerRange = sheet.getRange(1, 1, 1, headers.length);
    headerRange.setValues([headers]);
    headerRange.setFontWeight('bold');
    sheet.setFrozenRows(1);
    // A date written as text must stay text (Sheets would turn "2026-11-15" into a Date).
    if (name === 'Expected Payments') sheet.getRange(1, headers.indexOf('due_date') + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
    if (name === 'Loan Interest') sheet.getRange(1, headers.indexOf('first_due') + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
    if (name === 'IGV Payments') sheet.getRange(1, headers.indexOf('date') + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
    if (name === 'Companies') sheet.getRange(1, headers.indexOf('tax_id') + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
    if (name === 'Business Openings' || name === 'Accountant Figures') sheet.getRange(1, headers.indexOf('as_of') + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  });
  // Step 3B on a copy whose Companies / Expected Payments tabs already existed (the columns are added on first use).
  ensureBusinessColumn_('Companies', 'igv_enabled', false);
  ensureBusinessColumn_('Companies', 'tax_id', true);        // a RUC is text: Sheets must never turn it into a number
  ensureBusinessColumn_('Expected Payments', 'igv_included', false);
  ensureBusinessColumn_('Entries', 'igv_amount', false);     // the IGV inside an expense's / income's amount (blank = none)
  ensureColumn_('Entries', 'company_id');
  ensureColumn_('Entries', 'expected_payment_id');   // step 3A: the expected payment an income entry settles
  ensureColumn_('Entries', 'project_id');
  // Step 2: a person's business role and the project a debt belongs to (both created only on first use of the pack).
  ensureColumn_('Friends', 'role');
  ensureColumn_('Loans', 'project_id');
  ensureColumn_('Loans', 'company_id');     // Business 2, piece 3: a loan to the company with no project
  ensureColumn_('Projects', 'client_id');   // the person who repays this project's reimbursable costs (optional)
  props.setProperty(BUSINESS_SETUP_PROPERTY_, businessSetupSignature_());
}

// Adds one column to an existing tab (a text one is formatted as plain text so a number-like value keeps its form).
function ensureBusinessColumn_(sheetName, header, asText) {
  var sheet = headerSheet_(sheetName);
  var headers = getHeaders(sheet);
  if (headers.indexOf(header) !== -1) return;
  ensureColumn_(sheetName, header);
  if (asText) sheet.getRange(1, headers.length + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
}

// IGV rate in percent (Peru's is 18). A Settings row `igv_rate` can change it; anything unusable falls back to 18.
function igvRate_() {
  var n = Number(getSettingsMap().igv_rate);
  return isFinite(n) && n > 0 && n < 100 ? n : 18;
}

// The switch itself (More → My profile → What fits me, welcome question). Turning it off keeps every row.
// A company copy cannot turn it off (owner, 2026-11-25): everything there is the company.
function setBusinessFeatures(payload) {
  var on = !!payload && (payload.on === true || payload.on === 'yes');
  if (on && !businessOffered_()) {   // switching OFF is always allowed; switching ON is refused where the pack is not offered yet
    var notOffered = new Error(tr_('business.notOffered'));
    notOffered.code = 'feature_off';
    throw notOffered;
  }
  if (!on && isCompanyCopy_()) {
    var alwaysOn = new Error(tr_('business.alwaysOnCompany'));
    alwaysOn.code = 'feature_off';
    throw alwaysOn;
  }
  setSetting_('business_features', on ? 'yes' : 'no');
  if (on) ensureBusinessSheets_();
  return { business: on, capabilities: getCapabilities_() };
}

// The OWNER'S own copy only (owner's request, 2026-10-27: "as if I had answered yes in the onboarding"): switches the pack on once,
// when nobody ever chose. The server decides, not the phone — a phone's saved copy of the settings can be stale, and a stale "nothing
// chosen" must never undo a later "no". A friend's copy never gets this (it chooses in the welcome question / More).
function enableBusinessForOwnerOnce() {
  if (isFriendCopy_() || String(getSettingsMap().business_features || '') !== '') {
    return { changed: false, capabilities: getCapabilities_() };
  }
  setSetting_('business_features', 'yes');
  ensureBusinessSheets_();
  return { changed: true, capabilities: getCapabilities_() };
}

function getCompanyRows_() {
  if (!businessOn_()) return [];
  ensureBusinessSheets_();
  return getAllRowsCached_('Companies');
}

function getProjectRows_() {
  if (!businessOn_()) return [];
  ensureBusinessSheets_();
  return getAllRowsCached_('Projects');
}

function getProjectBudgetRows_() {
  if (!businessOn_()) return [];
  ensureBusinessSheets_();
  return getAllRowsCached_('Project Budgets');
}

function companyById_(id) {
  var found = null;
  getCompanyRows_().forEach(function (c) { if (String(c.id) === String(id)) found = c; });
  return found;
}

function projectById_(id) {
  var found = null;
  getProjectRows_().forEach(function (p) { if (String(p.id) === String(id)) found = p; });
  return found;
}

// What an entry may carry: only an expense or income, only while the pack is on, only ids that exist. A project
// forces its own company. Returns { project_id, company_id } (both '' = personal).
function businessLinkFor_(type, projectId, companyId) {
  var none = { project_id: '', company_id: '' };
  if (!businessOn_() || (type !== 'expense' && type !== 'income')) return none;
  var project = projectId ? projectById_(projectId) : null;
  if (project) return { project_id: String(project.id), company_id: String(project.company_id) };
  var company = companyId ? companyById_(companyId) : null;
  return company ? { project_id: '', company_id: String(company.id) } : none;
}

// The IGV inside an entry's amount: only an expense or income that belongs to a company, a positive number smaller than the
// amount, rounded to cents. Blank means none. A figure that cannot be right is refused with a plain sentence (never guessed).
function cleanIgv_(type, amount, link, raw) {
  if (!businessOn_() || !link || !link.company_id || (type !== 'expense' && type !== 'income')) return '';
  if (raw === '' || raw === null || raw === undefined) return '';
  var n = Number(raw);
  if (!isFinite(n) || n <= 0) return '';
  if (n >= Math.abs(Number(amount))) throw new Error(tr_('business.errIgv'));
  return round2_(n);
}

// The fields of an entry update, with the business link cleaned. The app sends BOTH keys whenever it touches the link
// (a missing one counts as blank). A conversion to a type that cannot carry a link (transfer, investment) clears it
// whether or not the pack is on, so a hidden label never survives on the wrong kind of entry.
function businessFieldsForUpdate_(entryId, fields) {
  fields = fields || {};
  var touches = fields.project_id !== undefined || fields.company_id !== undefined || fields.expected_payment_id !== undefined || fields.igv_amount !== undefined;
  var typeChanges = fields.type !== undefined && fields.type !== 'expense' && fields.type !== 'income';
  var leavesIncome = fields.type !== undefined && fields.type !== 'income';   // an expense / transfer / investment settles nothing
  if (!touches && !typeChanges && !leavesIncome) return fields;
  var out = Object.assign({}, fields);
  delete out.project_id;
  delete out.company_id;
  delete out.expected_payment_id;
  delete out.igv_amount;
  var headers = getHeaders(getSheet('Entries'));
  var hasColumns = headers.indexOf('project_id') !== -1 && headers.indexOf('company_id') !== -1;
  if (typeChanges) {
    if (hasColumns) { out.project_id = ''; out.company_id = ''; }
    if (headers.indexOf('expected_payment_id') !== -1) out.expected_payment_id = '';
    if (headers.indexOf('igv_amount') !== -1) out.igv_amount = '';   // only an expense or income carries IGV
    return out;
  }
  if (leavesIncome && !touches) {                 // an expense no longer settles anything
    if (headers.indexOf('expected_payment_id') !== -1) out.expected_payment_id = '';
    return out;
  }
  if (!touches || !businessOn_()) return out;     // while off, a link in the payload is ignored
  var existing = getEntryById_(entryId);
  var link = businessLinkFor_(fields.type || (existing && existing.type), fields.project_id, fields.company_id);
  ensureBusinessSheets_();
  out.project_id = link.project_id;
  out.company_id = link.company_id;
  // The expected payment an income settles: kept only when it is on this project and in this currency.
  var type = fields.type || (existing && existing.type);
  var expectedId = fields.expected_payment_id !== undefined ? fields.expected_payment_id : (existing && existing.expected_payment_id);
  var currency = fields.currency || (existing && existing.currency);
  out.expected_payment_id = leavesIncome ? '' : expectedLinkFor_(type, expectedId, link.project_id, currency);
  // IGV: what the form sent, else what the entry already had; dropped when the entry is no longer a company's.
  var igvRaw = fields.igv_amount !== undefined ? fields.igv_amount : (existing && existing.igv_amount);
  var amount = fields.amount !== undefined ? fields.amount : (existing && existing.amount);
  out.igv_amount = cleanIgv_(type, amount, link, igvRaw);
  return out;
}

// getPeriodSummary / Overview filter: 'all' (or blank), 'personal', 'company:<id>', 'project:<id>'. Ignored while off.
function filterEntriesByScope_(entries, scope) {
  scope = String(scope || '');
  if (!scope || scope === 'all' || !businessOn_()) return entries;
  if (scope === 'personal') return entries.filter(function (e) { return !e.company_id && !e.project_id; });
  var parts = scope.split(':');
  var id = parts.slice(1).join(':');
  if (parts[0] === 'company') return entries.filter(function (e) { return String(e.company_id || '') === id; });
  if (parts[0] === 'project') return expandProjectSplits_(entries).filter(function (e) { return String(e.project_id || '') === id; });   // its part of a split
  return entries;
}

// ---- Input checks ----

function businessNameKey_(s) { return searchNormalize_(String(s || '').trim()); }

function cleanCompanyInput_(p, ownId) {
  var name = String(p.name || '').trim();
  if (!name) throw new Error(tr_('err.enterName'));
  getCompanyRows_().forEach(function (c) {
    if (String(c.id) !== String(ownId || '') && businessNameKey_(c.name) === businessNameKey_(name)) {
      throw new Error(tr_('business.errCompanyExists'));
    }
  });
  var out = { name: name, emoji: String(p.emoji || '').trim() };
  // Step 3B. A key left out of the payload leaves the stored value alone (older phones never send them).
  if (p.igv_enabled !== undefined) out.igv_enabled = (p.igv_enabled === true || p.igv_enabled === 'yes') ? 'yes' : '';
  if (p.tax_id !== undefined) out.tax_id = String(p.tax_id || '').trim().replace(/\s+/g, ' ').substring(0, 30);
  if (p.detraction_rate !== undefined && p.detraction_rate !== '') {   // a company copy's usual detracción % (Detractions.gs)
    var rate = Number(p.detraction_rate);
    if (!isFinite(rate) || rate <= 0 || rate >= 100) throw new Error(tr_('detr.badRate'));
    ensureBusinessColumn_('Companies', 'detraction_rate', false);
    out.detraction_rate = round2_(rate);
  }
  return out;
}

function companyChargesIgv_(company) {
  return !!company && String(company.igv_enabled || '') === 'yes';
}

function cleanBudgetsInput_(list) {
  var seen = {};
  var out = [];
  (list || []).forEach(function (b) {
    var cur = String((b && b.currency) || '').trim().toUpperCase();
    var raw = b && b.amount;
    if (!cur && (raw === undefined || raw === null || String(raw).trim() === '')) return;   // an empty row
    if (!/^[A-Z]{3}$/.test(cur)) throw new Error(tr_('err.currencyCode'));
    var n = Number(raw);
    if (!isFinite(n) || n <= 0) throw new Error(tr_('business.errBudget'));
    if (seen[cur]) throw new Error(tr_('business.errBudgetDuplicate'));
    seen[cur] = true;
    out.push({ currency: cur, amount: n });
  });
  return out;
}

function writeProjectBudgets_(projectId, budgets) {
  deleteRowsWhere_('Project Budgets', function (row) { return String(row.project_id) === String(projectId); });
  budgets.forEach(function (b) {
    appendRowObject('Project Budgets', { id: Utilities.getUuid(), project_id: projectId, currency: b.currency, amount: b.amount });
  });
}

function entriesUsing_(field, id) {
  var n = 0;
  getAllRows('Entries').forEach(function (e) { if (String(e[field] || '') === String(id)) n++; });
  return n;
}

// ---- Companies and projects ----

function addCompany(payload) {
  requireBusiness_();
  ensureBusinessSheets_();
  var company = cleanCompanyInput_(payload || {}, '');
  company.id = Utilities.getUuid();
  appendRowObject('Companies', company);
  return company;
}

function updateCompany(payload) {
  requireBusiness_();
  ensureBusinessSheets_();
  var clean = cleanCompanyInput_(payload, payload.id);   // first: it may add a column (detraction_rate)
  var sheet = getSheet('Companies');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload.id);
  if (rowIndex === -1) throw new Error(tr_('business.companyNotFound'));
  withWriteBatch_(function () {
    Object.keys(clean).forEach(function (key) { setCellByRow_(sheet, headers, rowIndex, key, clean[key]); });
  });
  clean.id = payload.id;
  return clean;
}

// A company that still has projects or entries is kept (nothing is ever deleted behind the owner's back).
function deleteCompany(payload) {
  requireBusiness_();
  var id = String((payload && payload.id) || '');
  if (!companyById_(id)) throw new Error(tr_('business.companyNotFound'));
  var hasProjects = getProjectRows_().some(function (p) { return String(p.company_id) === id; });
  if (hasProjects || entriesUsing_('company_id', id) > 0) throw new Error(tr_('business.errCompanyInUse'));
  ensureBusinessSheets_();
  deleteRowsWhere_('IGV Payments', function (row) { return String(row.company_id) === id; });   // information-only records go with it
  deleteOpeningsFor_('', id);
  deleteRowsWhere_('Companies', function (row) { return String(row.id) === id; });
  return { done: true };
}

// ---- Several companies / projects at once (More → Companies & projects → Edit, owner's request 2026-11-03) ----
// What deleteProject and deleteCompany do, for a whole batch in ONE call: projects first (their entries keep the company and lose the project; the
// project's budgets and expected payments go), then companies: a company that still has projects or entries is kept, never deleted behind the owner's
// back. Answers { projects: { deleted: [{id,name}], missing: [ids] }, companies: { deleted: [{id,name}], kept: [{id,name,reason: projects|entries|missing}] } }.
function deleteBusinessItems(payload) {
  requireBusiness_();
  ensureBusinessSheets_();
  payload = payload || {};
  var out = { projects: { deleted: [], missing: [] }, companies: { deleted: [], kept: [] } };
  var projectIds = uniqueIds_(payload.project_ids), companyIds = uniqueIds_(payload.company_ids);
  var projectsById = {};
  getProjectRows_().forEach(function (p) { projectsById[String(p.id)] = p; });
  var goneProjects = {};
  projectIds.forEach(function (id) {
    if (projectsById[id]) { goneProjects[id] = true; out.projects.deleted.push({ id: id, name: String(projectsById[id].name || '') }); }
    else out.projects.missing.push(id);
  });
  if (out.projects.deleted.length) {
    var entrySheet = getSheet('Entries');
    var entryHeaders = getHeaders(entrySheet);
    var col = entryHeaders.indexOf('project_id');
    withWriteBatch_(function () {
      if (col !== -1 && entrySheet.getLastRow() >= 2) {
        entrySheet.getRange(2, col + 1, entrySheet.getLastRow() - 1, 1).getValues().forEach(function (row, i) {
          if (goneProjects[String(row[0])] === true) setCellByRow_(entrySheet, entryHeaders, i + 2, 'project_id', '');
        });
      }
      deleteRowsWhere_('Project Budgets', function (row) { return goneProjects[String(row.project_id)] === true; });
      clearLoanProjects_(goneProjects);
      deleteUnitsAndContractsOf_(goneProjects);
      out.projects.deleted.forEach(function (d) { deleteExpectedForProject_(d.id); deleteOpeningsFor_(d.id, ''); });
      deleteRowsWhere_('Projects', function (row) { return goneProjects[String(row.id)] === true; });
    });
  }
  if (companyIds.length) {
    var companiesById = {};
    getCompanyRows_().forEach(function (c) { companiesById[String(c.id)] = c; });
    var withProjects = {};
    getProjectRows_().forEach(function (p) { withProjects[String(p.company_id)] = true; });
    var withEntries = {};
    getAllRows('Entries').forEach(function (e) { if (e.company_id) withEntries[String(e.company_id)] = true; });
    var goneCompanies = {};
    companyIds.forEach(function (id) {
      var c = companiesById[id];
      if (!c) { out.companies.kept.push({ id: id, name: '', reason: 'missing' }); return; }
      var name = String(c.name || '');
      if (withProjects[id]) { out.companies.kept.push({ id: id, name: name, reason: 'projects' }); return; }
      if (withEntries[id]) { out.companies.kept.push({ id: id, name: name, reason: 'entries' }); return; }
      goneCompanies[id] = true;
      out.companies.deleted.push({ id: id, name: name });
    });
    if (out.companies.deleted.length) {
      deleteRowsWhere_('IGV Payments', function (row) { return goneCompanies[String(row.company_id)] === true; });   // information-only records go with it
      deleteRowsWhere_('Companies', function (row) { return goneCompanies[String(row.id)] === true; });
    }
  }
  return out;
}

// What a bulk delete of companies / projects takes with it besides the items themselves (More → Companies & projects → Edit), so the confirmation can say it:
// the expected payments of the projects (count and what is still expected per currency) and the IGV payment records of the companies that would really go
// (a company with projects left or with entries is kept). Answers { expected: { count, byCurrency: [{ currency, amount }] }, igv: { count } }.
function previewBusinessDelete(payload) {
  requireBusiness_();
  ensureBusinessSheets_();
  payload = payload || {};
  var projectIds = uniqueIds_(payload.project_ids), companyIds = uniqueIds_(payload.company_ids);
  var goneProjects = {};
  var known = {};
  getProjectRows_().forEach(function (p) { known[String(p.id)] = p; });
  projectIds.forEach(function (id) { if (known[id]) goneProjects[id] = true; });
  var byCur = {}, count = 0;
  getExpectedRows_().forEach(function (x) {
    if (goneProjects[String(x.project_id)] !== true) return;
    count++;
    if (x.status === 'covered') return;
    byCur[x.currency] = (byCur[x.currency] || 0) + Number(x.amount || 0);
  });
  var withProjectsLeft = {}, withEntries = {};
  getProjectRows_().forEach(function (p) { if (goneProjects[String(p.id)] !== true) withProjectsLeft[String(p.company_id)] = true; });
  getAllRows('Entries').forEach(function (e) { if (e.company_id) withEntries[String(e.company_id)] = true; });
  var goneCompanies = {};
  var companyKnown = {};
  getCompanyRows_().forEach(function (c) { companyKnown[String(c.id)] = true; });
  companyIds.forEach(function (id) { if (companyKnown[id] && !withProjectsLeft[id] && !withEntries[id]) goneCompanies[id] = true; });
  var igv = getAllRows('IGV Payments').filter(function (r) { return goneCompanies[String(r.company_id)] === true; }).length;
  return {
    expected: { count: count, byCurrency: Object.keys(byCur).sort().map(function (c) { return { currency: c, amount: Math.round(byCur[c] * 100) / 100 }; }) },
    igv: { count: igv },
    units: { count: rowsOfProjects_('Units', goneProjects) },
    contracts: { count: rowsOfProjects_('Contracts', goneProjects) }
  };
}

function rowsOfProjects_(tab, projects) {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName(tab)) return 0;
  return getAllRows(tab).filter(function (r) { return projects[String(r.project_id)] === true; }).length;
}

// Several clients / suppliers / partners at once (More → Companies & projects → People → Edit). The single delete's rule for each: a person who has loans,
// shares or paid entries is kept (nothing is deleted behind the owner's back), and so is a trip's group. Answers
// { deleted: [{id,name}], kept: [{id,name,reason: inUse|client|group|notPerson|missing}] }.
function deleteBusinessPeople(payload) {
  requireBusiness_();
  var ids = uniqueIds_(payload && payload.ids);
  var out = { deleted: [], kept: [] };
  if (!ids.length) return out;
  var byId = {};
  getAllRows('Friends').forEach(function (f) { byId[String(f.id)] = f; });
  var used = {};
  getAllRows('Loans').forEach(function (l) { used[String(l.friend_id)] = true; });
  getAllRows('Entry Splits').forEach(function (sp) { used[String(sp.friend_id)] = true; });
  getAllRows('Entries').forEach(function (e) { if (e.type !== 'income' && e.paid_by) used[String(e.paid_by)] = true; });
  var progSplits = recurringSplitFriendIds_();
  Object.keys(progSplits).forEach(function (id) { used[id] = true; });
  Object.keys(businessRecordPeople_()).forEach(function (id) { used[id] = true; });
  var clients = businessClientIds_();
  var gone = {};
  ids.forEach(function (id) {
    var f = byId[id];
    if (!f) { out.kept.push({ id: id, name: '', reason: 'missing' }); return; }
    var name = String(f.name || '');
    if (f.trip_id) { out.kept.push({ id: id, name: name, reason: 'group' }); return; }
    if (friendRoleOf_(f) === 'friend') { out.kept.push({ id: id, name: name, reason: 'notPerson' }); return; }   // a plain friend is deleted from More → Friends
    if (used[id]) { out.kept.push({ id: id, name: name, reason: 'inUse' }); return; }
    if (clients[id]) { out.kept.push({ id: id, name: name, reason: 'client' }); return; }
    gone[id] = true;
    out.deleted.push({ id: id, name: name });
  });
  if (out.deleted.length) deleteRowsWhere_('Friends', function (row) { return gone[String(row.id)] === true; });
  return out;
}

function cleanProjectInput_(p, ownId, ownCompanyId) {
  var name = String(p.name || '').trim();
  if (!name) throw new Error(tr_('err.enterName'));
  var companyId = String(p.company_id || ownCompanyId || '');
  if (!companyById_(companyId)) throw new Error(tr_('business.companyNotFound'));
  getProjectRows_().forEach(function (o) {
    if (String(o.id) !== String(ownId || '') && String(o.company_id) === companyId && businessNameKey_(o.name) === businessNameKey_(name)) {
      throw new Error(tr_('business.errProjectExists'));
    }
  });
  var status = PROJECT_STATUSES_[p.status] ? p.status : 'active';
  // The project's client (optional): an existing person that is not a trip's group. Anything else = none.
  var clientId = '';
  if (p.client_id) {
    var person = getAllRows('Friends').find(function (f) { return String(f.id) === String(p.client_id); });
    if (person && !person.trip_id) clientId = String(person.id);
  }
  return { company_id: companyId, name: name, emoji: String(p.emoji || '').trim(), status: status, client_id: clientId };
}

function addProject(payload) {
  requireBusiness_();
  ensureBusinessSheets_();
  payload = payload || {};
  var project = cleanProjectInput_(payload, '', '');
  var budgets = cleanBudgetsInput_(payload.budgets);
  project.id = Utilities.getUuid();
  appendRowObject('Projects', project);
  writeProjectBudgets_(project.id, budgets);
  project.budgets = budgets;
  return project;
}

function updateProject(payload) {
  requireBusiness_();
  ensureBusinessSheets_();
  var sheet = getSheet('Projects');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload.id);
  if (rowIndex === -1) throw new Error(tr_('business.projectNotFound'));
  var existing = projectById_(payload.id);
  var clean = cleanProjectInput_(payload, payload.id, existing.company_id);
  if (payload.client_id === undefined) clean.client_id = String(existing.client_id || '');   // not sent: keep what is there
  // A project with entries stays in its company: moving it would silently move their company label too.
  if (clean.company_id !== String(existing.company_id) && entriesUsing_('project_id', payload.id) > 0) {
    throw new Error(tr_('business.errProjectMove'));
  }
  var budgets = payload.budgets === undefined ? null : cleanBudgetsInput_(payload.budgets);
  withWriteBatch_(function () {
    Object.keys(clean).forEach(function (key) { setCellByRow_(sheet, headers, rowIndex, key, clean[key]); });
    if (budgets) writeProjectBudgets_(payload.id, budgets);
  });
  clean.id = payload.id;
  return clean;
}

// A project's units and contracts go with it (testers 2.119.2, Nico: they stayed behind and Overview went on counting them as sales).
// The money is the entries, which stay in the company: they only lose the unit, and the link to the contract.
function deleteUnitsAndContractsOf_(goneProjects) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var isGone = function (row) { return goneProjects[String(row.project_id)] === true; };
  if (ss.getSheetByName('Units')) {
    var units = {};
    getAllRows('Units').filter(isGone).forEach(function (u) { units[String(u.id)] = true; });
    if (Object.keys(units).length) {
      if (getHeaders(getSheet('Entries')).indexOf('unit_id') !== -1) rewriteColumn_('Entries', 'unit_id', function (v) { return units[String(v)] === true ? '' : v; }, false);
      deleteRowsWhere_('Units', isGone);
      bumpStructureVersion_();   // the phones' search copy reads unit names
    }
  }
  if (ss.getSheetByName('Contracts')) {
    var contracts = {};
    getAllRows('Contracts').filter(isGone).forEach(function (c) { contracts[String(c.id)] = true; });
    if (Object.keys(contracts).length) {
      if (ss.getSheetByName('Contract Payments')) deleteRowsWhere_('Contract Payments', function (r) { return contracts[String(r.contract_id)] === true; });
      deleteRowsWhere_('Contracts', isGone);
    }
  }
}

// The people a unit, a contract, a contribution or a profit distribution names: friend id -> true (none of them may be deleted).
function businessRecordPeople_() {
  var out = {}, ss = SpreadsheetApp.getActiveSpreadsheet();
  [['Contributions', 'partner_id'], ['Distributions', 'partner_id'], ['Units', 'buyer_id'], ['Contracts', 'supplier_id']].forEach(function (t) {
    if (ss.getSheetByName(t[0])) getAllRows(t[0]).forEach(function (r) { if (r[t[1]]) out[String(r[t[1]])] = t[0]; });
  });
  return out;
}

// Deleting a project never deletes entries: they keep their company and lose the project.
function deleteProject(payload) {
  requireBusiness_();
  var id = String((payload && payload.id) || '');
  if (!projectById_(id)) throw new Error(tr_('business.projectNotFound'));
  var entrySheet = getSheet('Entries');
  var entryHeaders = getHeaders(entrySheet);
  var col = entryHeaders.indexOf('project_id');
  withWriteBatch_(function () {
    if (col !== -1 && entrySheet.getLastRow() >= 2) {
      entrySheet.getRange(2, col + 1, entrySheet.getLastRow() - 1, 1).getValues().forEach(function (row, i) {
        if (String(row[0]) === id) setCellByRow_(entrySheet, entryHeaders, i + 2, 'project_id', '');
      });
    }
    deleteRowsWhere_('Project Budgets', function (row) { return String(row.project_id) === id; });
    var goneOne = {}; goneOne[id] = true;
    clearLoanProjects_(goneOne);
    deleteUnitsAndContractsOf_(goneOne);
    deleteExpectedForProject_(id);
    deleteOpeningsFor_(id, '');   // its typed opening figures and the accountant's go with it (its entries come back to the company level)
    deleteRowsWhere_('Projects', function (row) { return String(row.id) === id; });
  });
  return { done: true };
}

// ---- Per-currency profit and loss ----

function round2_(n) { return Math.round(n * 100) / 100; }

// The confirmed expense/income entries a screen counts: income in full, an expense at the owner's share, both in
// the entry's own currency. `match` picks the entries; the period is optional (blank = all time).
// Step 4: an entry dated on or before its project's (or company level's) opening date, in the opening's currency, is left out —
// the typed opening figures already contain it. `keepOpened` (the company IGV screen) counts them anyway.
function businessRows_(match, startDate, endDate, keepOpened) {
  var cutoffs = keepOpened ? {} : openingCutoffs_();
  var splitSum = {};
  getAllRows('Entry Splits').forEach(function (s) {
    splitSum[s.entry_id] = (splitSum[s.entry_id] || 0) + Number(s.amount);
  });
  var rows = [];
  // A split entry counts as one row per project part (ProjectSplits.gs); the company's totals still add the whole amount once.
  expandProjectSplits_(getAllRows('Entries')).forEach(function (e) {
    if (e.status !== 'confirmed' || (e.type !== 'expense' && e.type !== 'income')) return;
    if (!e.company_id && !e.project_id) return;
    if (startDate && e.date < startDate) return;
    if (endDate && e.date > endDate) return;
    if (!match(e)) return;
    var currency = e.currency || homeCurrency_();
    var cutoff = cutoffs[openingKey_(e.project_id, e.company_id, currency)];
    if (cutoff && String(e.date) <= cutoff) return;
    var own = typeCanSplit_(e.type) ? ownShareOf_(e.amount, splitSum[e.id]) : Number(e.amount);
    rows.push({ entry: e, own: own, igv: igvShareOf_(e, own), currency: currency });
  });
  return rows;
}

// The IGV inside the owner's share of an entry: all of it on an income, the owner's fraction of it on a split expense (the
// client who repays part of a cost carries that part of its IGV too). Never more than the share itself.
function igvShareOf_(e, own) {
  var igv = Number(e.igv_amount);
  var amount = Number(e.amount);
  if (!isFinite(igv) || igv <= 0 || !(amount > 0)) return 0;
  var share = e.type === 'expense' ? igv * (own / amount) : igv;
  return Math.max(0, Math.min(round2_(share), own));
}

function orderedCurrencies_(map) {
  var main = homeCurrency_();
  return Object.keys(map).sort(function (a, b) {
    if (a === main) return -1;
    if (b === main) return 1;
    return a < b ? -1 : (a > b ? 1 : 0);
  });
}

// Income, costs and margin per currency (never converted), plus one optional converted total.
function businessTotals_(rows, budgetByCurrency, openings) {
  var cur = {};
  var approx = { income: 0, costs: 0, missing: 0 };
  // Step 4: figures typed "as of" a date (already limited to the period by the caller) join the totals as one lump per currency.
  (openings || []).forEach(function (o) {
    var c = cur[o.currency] || (cur[o.currency] = { currency: o.currency, income: 0, costs: 0, igvIn: 0, igvOut: 0 });
    c.income += o.income; c.costs += o.costs; c.igvIn += o.igv_collected; c.igvOut += o.igv_credit;
    var rate = getRateForEntryCurrency_(o.currency, o.as_of);
    if (rate == null) { approx.missing++; return; }
    approx.income += o.income * rate; approx.costs += o.costs * rate;
  });
  // Step 3B: every figure here is WITHOUT IGV (the entry's own amount minus the IGV inside it); the IGV is reported apart.
  rows.forEach(function (r) {
    var c = cur[r.currency] || (cur[r.currency] = { currency: r.currency, income: 0, costs: 0, igvIn: 0, igvOut: 0 });
    var isCost = r.entry.type === 'expense';
    var net = r.own - (r.igv || 0);
    if (isCost) { c.costs += net; c.igvOut += r.igv || 0; } else { c.income += net; c.igvIn += r.igv || 0; }
    var rate = getRateForEntryCurrency_(r.currency, r.entry.date);
    if (rate == null) { approx.missing++; return; }
    if (isCost) approx.costs += net * rate; else approx.income += net * rate;
  });
  budgetByCurrency = budgetByCurrency || {};
  Object.keys(budgetByCurrency).forEach(function (k) {
    if (!cur[k]) cur[k] = { currency: k, income: 0, costs: 0 };
  });
  var currencies = orderedCurrencies_(cur).map(function (k) {
    var c = cur[k];
    var out = { currency: k, income: round2_(c.income), costs: round2_(c.costs), margin: round2_(c.income - c.costs), budget: null, budgetPct: null };
    // Only when some entry in this currency carries IGV, so a screen without any looks exactly as before.
    if (c.igvIn > 0.004 || c.igvOut > 0.004) out.igv = { collected: round2_(c.igvIn), credit: round2_(c.igvOut), position: round2_(c.igvIn - c.igvOut) };
    if (budgetByCurrency[k] > 0) {
      out.budget = budgetByCurrency[k];
      out.budgetPct = Math.round(c.costs / budgetByCurrency[k] * 100);
    }
    return out;
  });
  return {
    currencies: currencies,
    approx: { currency: homeCurrency_(), income: round2_(approx.income), costs: round2_(approx.costs), margin: round2_(approx.income - approx.costs), missing: approx.missing },
    entryCount: rows.length,
    openingCount: (openings || []).length
  };
}

// The typed opening figures a screen counts: the ones `match` picks, limited to the period that contains their date.
function openingsFor_(match, startDate, endDate) {
  return openingsInPeriod_(businessOpenings_().filter(match), startDate, endDate);
}

// Costs and income by category, one list per currency.
function businessByCategory_(rows) {
  var categoryById = rowsById_(localizeCategories_(getAllRowsCached_('Categories')));
  var acc = { expense: {}, income: {} };
  rows.forEach(function (r) {
    var byCur = acc[r.entry.type][r.currency] || (acc[r.entry.type][r.currency] = {});
    var id = r.entry.category_id || '';
    byCur[id] = (byCur[id] || 0) + r.own - (r.igv || 0);   // without IGV, like the cards above it
  });
  var out = { expense: {}, income: {} };
  ['expense', 'income'].forEach(function (type) {
    Object.keys(acc[type]).forEach(function (currency) {
      var byCat = acc[type][currency];
      var total = 0;
      Object.keys(byCat).forEach(function (id) { total += byCat[id]; });
      out[type][currency] = Object.keys(byCat).map(function (id) {
        var cat = categoryById[id];
        return {
          id: id, name: cat ? cat.name : tr_('report.uncategorized'), icon: cat ? cat.icon : '', color: cat ? cat.color : '',
          amount: round2_(byCat[id]), pct: total > 0 ? Math.round(byCat[id] / total * 1000) / 10 : 0
        };
      }).filter(function (x) { return Math.abs(x.amount) > 0.004; })   // a cost the client repays in full has nothing left to show
        .sort(function (a, b) { return b.amount - a.amount; });
      if (!out[type][currency].length) delete out[type][currency];
    });
  });
  return out;
}

function budgetsOfProject_(projectId) {
  var map = {};
  getProjectBudgetRows_().forEach(function (b) {
    if (String(b.project_id) === String(projectId)) map[String(b.currency).toUpperCase()] = Number(b.amount);
  });
  return map;
}

function getProjectDetail(payload) {
  requireBusiness_();
  var project = projectById_(payload && payload.id);
  if (!project) throw new Error(tr_('business.projectNotFound'));
  var company = companyById_(project.company_id);
  var rows = businessRows_(function (e) { return String(e.project_id || '') === String(project.id); }, payload.startDate, payload.endDate);
  var totals = businessTotals_(rows, budgetsOfProject_(project.id), openingsFor_(function (o) { return o.project_id === String(project.id); }, payload.startDate, payload.endDate));
  return {
    project: { id: project.id, name: project.name, emoji: project.emoji, status: project.status || 'active', company_id: project.company_id, client_id: project.client_id || '' },
    company: company ? { id: company.id, name: company.name, emoji: company.emoji, igv_enabled: String(company.igv_enabled || ''), tax_id: String(company.tax_id || '') } : null,
    currencies: totals.currencies, approx: totals.approx, entryCount: totals.entryCount,
    openings: businessOpenings_().filter(function (o) { return o.project_id === String(project.id); }).map(openingOut_),
    byCategory: businessByCategory_(rows),
    expected: listExpectedPayments({ project_id: project.id, today: payload.today }).items
  };
}

function getCompanyDetail(payload) {
  requireBusiness_();
  var company = companyById_(payload && payload.id);
  if (!company) throw new Error(tr_('business.companyNotFound'));
  var rows = businessRows_(function (e) { return String(e.company_id || '') === String(company.id); }, payload.startDate, payload.endDate);
  var totals = businessTotals_(rows, null, openingsFor_(function (o) { return o.company_id === String(company.id); }, payload.startDate, payload.endDate));
  var projects = getProjectRows_().filter(function (p) { return String(p.company_id) === String(company.id); }).map(function (p) {
    var mine = rows.filter(function (r) { return String(r.entry.project_id || '') === String(p.id); });
    var t = businessTotals_(mine, budgetsOfProject_(p.id), openingsFor_(function (o) { return o.project_id === String(p.id); }, payload.startDate, payload.endDate));
    return { id: p.id, name: p.name, emoji: p.emoji, status: p.status || 'active', currencies: t.currencies, approx: t.approx, entryCount: t.entryCount };
  });
  var levelRows = rows.filter(function (r) { return !r.entry.project_id; });
  var levelOpenings = function (o) { return o.company_id === String(company.id) && !o.project_id; };
  var level = businessTotals_(levelRows, null, openingsFor_(levelOpenings, payload.startDate, payload.endDate));
  return {
    company: { id: company.id, name: company.name, emoji: company.emoji, igv_enabled: String(company.igv_enabled || ''), tax_id: String(company.tax_id || '') },
    currencies: totals.currencies, approx: totals.approx, entryCount: totals.entryCount,
    openings: businessOpenings_().filter(levelOpenings).map(openingOut_),
    projects: projects,
    companyLevel: { currencies: level.currencies, approx: level.approx, entryCount: level.entryCount },
    byCategory: businessByCategory_(rows),
    expected: listExpectedPayments({ company_id: company.id, today: payload.today }).items
  };
}

// The More → Companies & projects list: each company with its projects and the period's margin per currency.
function listCompaniesAndProjects(payload) {
  requireBusiness_();
  payload = payload || {};
  var companies = getCompanyRows_();
  var projects = getProjectRows_();
  var rows = companies.length ? businessRows_(function () { return true; }, payload.startDate, payload.endDate) : [];
  var openings = companies.length ? businessOpenings_() : [];
  return companies.map(function (c) {
    var mine = rows.filter(function (r) { return String(r.entry.company_id || '') === String(c.id); });
    var t = businessTotals_(mine, null, openingsInPeriod_(openings.filter(function (o) { return o.company_id === String(c.id); }), payload.startDate, payload.endDate));
    return {
      id: c.id, name: c.name, emoji: c.emoji, igv_enabled: String(c.igv_enabled || ''), tax_id: String(c.tax_id || ''), detraction_rate: String(c.detraction_rate || ''), sector: String(c.sector || ''),
      currencies: t.currencies, approx: t.approx, entryCount: t.entryCount,
      projects: projects.filter(function (p) { return String(p.company_id) === String(c.id); }).map(function (p) {
        var pr = mine.filter(function (r) { return String(r.entry.project_id || '') === String(p.id); });
        var pt = businessTotals_(pr, budgetsOfProject_(p.id), openingsInPeriod_(openings.filter(function (o) { return o.project_id === String(p.id); }), payload.startDate, payload.endDate));
        return { id: p.id, name: p.name, emoji: p.emoji, status: p.status || 'active', currencies: pt.currencies, approx: pt.approx, entryCount: pt.entryCount };
      })
    };
  });
}

// ---- Step 2: people with a business role, and debts that belong to a project ----
// A person keeps ONE role (friend by default). It only decides where they are listed; the debts themselves are the ordinary Loans,
// each now optionally carrying the project it belongs to (Loans.project_id). Everything stays per currency, never converted.

var BUSINESS_ROLES_ = { friend: true, client: true, supplier: true, partner: true, lender: true };   // lender: Business 2, piece 3

function friendRoleOf_(f) {
  var role = f && f.role;
  return BUSINESS_ROLES_[role] ? role : 'friend';
}

// The role a request asks for; anything unknown (or while the pack is off) is a plain friend.
function businessRoleFromPayload_(role) {
  return businessOn_() && BUSINESS_ROLES_[role] ? role : 'friend';
}

// The company a debt belongs to (Business 2, piece 3: a lender's loan to the company): a project forces its own company; else a
// real company id; '' while the pack is off or for anything unknown.
function companyIdForLoan_(companyId, projectId) {
  if (!businessOn_()) return '';
  var project = projectId ? projectById_(projectId) : null;
  if (project) return String(project.company_id || '');
  var company = companyId ? companyById_(companyId) : null;
  return company ? String(company.id) : '';
}

// A project id a debt may carry: only a real one, only while the pack is on. Anything else = none.
function projectIdForLoan_(id) {
  if (!businessOn_() || !id) return '';
  var project = projectById_(id);
  return project ? String(project.id) : '';
}

// '' = every loan (the default), 'personal' = loans with no project, otherwise a project id. Ignored while the pack is off.
function loanProjectScope_(payload) {
  if (!businessOn_() || !payload) return '';
  if (payload.personal) return 'personal';
  return projectIdForLoan_(payload.project_id);
}

function loanInProjectScope_(loan, scope) {
  if (!scope) return true;
  var mine = String(loan.project_id || '');
  return scope === 'personal' ? !mine && !String(loan.company_id || '') : mine === scope;   // a company's loan with no project is not personal
}

// Puts an expense/income entry (an overpayment, a forgiveness) on a project and its company.
function linkEntryToProject_(entryId, projectId) {
  if (!businessOn_() || !projectId) return;
  var project = projectById_(projectId);
  if (!project) return;
  updateEntryFields(entryId, { project_id: String(project.id), company_id: String(project.company_id) });
}

// An entry's debts follow its project (also when it already has repayments: the label moves, the money history does not).
function syncEntryLoanProject_(entryId) {
  if (!businessOn_()) return;
  ensureBusinessSheets_();
  var entry = getEntryById_(entryId);
  var projectId = entry ? String(entry.project_id || '') : '';
  var onCompanyCopy = isCompanyCopy_() && !!entry && entry.type === 'expense';
  var companyId = onCompanyCopy ? companyIdForLoan_(entry.company_id, entry.project_id) : '';
  getAllRows('Loans').forEach(function (l) {
    if (l.origin === 'entry' && String(l.entry_id) === String(entryId) && String(l.project_id || '') !== projectId) {
      updateRowFields_('Loans', l.id, { project_id: projectId });
    }
    // A company copy: its company too, or a purchase moved to Personal kept a debt that still said the company (2026-12-25).
    if (onCompanyCopy && l.origin === 'entry' && String(l.entry_id) === String(entryId) && String(l.company_id || '') !== companyId) {
      updateRowFields_('Loans', l.id, { company_id: companyId });
    }
  });
}

function netMapToList_(byCur) {
  return Object.keys(byCur).filter(function (cur) { return Math.abs(byCur[cur]) > 0.004; })
    .sort(function (a, b) { return a === homeCurrency_() ? -1 : (b === homeCurrency_() ? 1 : (a < b ? -1 : 1)); })
    .map(function (cur) { return { currency: cur, net: Math.round(byCur[cur] * 100) / 100 }; });
}

// More → Companies & projects → People: everyone with a business role, with what is still owed per project and in total
// (net per currency: they owe me positive, I owe them negative).
function listBusinessPeople() {
  requireBusiness_();
  var settled = buildSettlementTotalsByLoan_();
  var byFriend = {};
  getAllRows('Loans').forEach(function (l) {
    if (l.status === 'forgiven') return;
    var remaining = Number(l.amount) - (settled[l.id] || 0);
    if (remaining <= 0.004) return;
    var slot = byFriend[l.friend_id] || (byFriend[l.friend_id] = {});
    var key = String(l.project_id || '');
    var byCur = slot[key] || (slot[key] = {});
    byCur[l.currency] = (byCur[l.currency] || 0) + (l.direction === 'they_owe_me' ? remaining : -remaining);
  });
  return getAllRowsCached_('Friends').filter(function (f) { return !f.trip_id && friendRoleOf_(f) !== 'friend'; }).map(function (f) {
    var slot = byFriend[f.id] || {};
    var total = {};
    var projects = Object.keys(slot).map(function (key) {
      Object.keys(slot[key]).forEach(function (cur) { total[cur] = (total[cur] || 0) + slot[key][cur]; });
      return { project_id: key, balances: netMapToList_(slot[key]) };
    }).filter(function (p) { return p.balances.length; });
    return { id: f.id, name: f.name, role: friendRoleOf_(f), notes: f.notes || '', tax_id: String(f.tax_id || ''), projects: projects, totals: netMapToList_(total) };
  });
}

// More → Friends: the plain friends (clients, suppliers and partners live in Companies & projects → People; a trip's group is edited with
// the trip), each with what is still owed in total per currency (they owe me positive, I owe them negative). Works in every copy.
// What is still owed per friend and currency ({ friendId: { CUR: net } }; positive = they owe me). Forgiven and fully repaid loans count as nothing.
function friendOpenBalances_() {
  var settled = buildSettlementTotalsByLoan_();
  var byFriend = {};
  getAllRows('Loans').forEach(function (l) {
    if (l.status === 'forgiven') return;
    var remaining = Number(l.amount) - (settled[l.id] || 0);
    if (remaining <= 0.004) return;
    var slot = byFriend[l.friend_id] || (byFriend[l.friend_id] = {});
    slot[l.currency] = (slot[l.currency] || 0) + (l.direction === 'they_owe_me' ? remaining : -remaining);
  });
  return byFriend;
}

// More → Friends: every plain friend, hidden ones included (flagged `hidden`), so the screen can offer "Hidden friends" and Unhide.
function listMyFriends() {
  var byFriend = friendOpenBalances_();
  return getAllRowsCached_('Friends').filter(function (f) { return !f.trip_id && friendRoleOf_(f) === 'friend'; }).map(function (f) {
    return { id: f.id, name: f.name, notes: f.notes || '', phone: friendPhoneText_(f.phone), hidden: String(f.hidden) === 'yes', totals: netMapToList_(byFriend[f.id] || {}) };
  });
}

// What each person owes (or is owed) on ONE project, per currency — the project screen's "Owed" block.
function getProjectDebts(payload) {
  requireBusiness_();
  var project = projectById_(payload && payload.project_id);
  if (!project) throw new Error(tr_('business.projectNotFound'));
  return listLoanBalances({ project_id: String(project.id) });
}

function personKey_(name) { return searchNormalize_(String(name || '').trim()); }

// Renames a person and/or changes their notes (and, when `phone` is sent, their WhatsApp number; More → Friends). A plain friend can be edited in ANY copy (More → Friends); a business role (client,
// supplier, partner) needs the Business pack, so asking for one while it is off is refused like every other business action.
function updateFriend(payload) {
  var biz = businessOn_();
  if (!biz && payload && payload.role && payload.role !== 'friend') requireBusiness_();
  if (biz) ensureBusinessSheets_();
  var sheet = getSheet('Friends');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, payload && payload.id);
  if (rowIndex === -1) throw new Error(tr_('err.friendNotFound'));
  var name = String(payload.name || '').trim();
  if (!name) throw new Error(tr_('err.enterName'));
  var role = biz ? (BUSINESS_ROLES_[payload.role] ? payload.role : 'friend') : 'friend';
  getAllRows('Friends').forEach(function (f) {
    if (String(f.id) !== String(payload.id) && personKey_(f.name) === personKey_(name)) throw new Error(tr_(String(f.hidden) === 'yes' ? 'friends.errHiddenName' : 'business.errPersonExists'));
  });
  var existing = getAllRows('Friends').find(function (f) { return String(f.id) === String(payload.id); });
  if (existing && existing.trip_id) throw new Error(tr_('business.errPersonGroup'));
  var phone = payload.phone !== undefined ? normalizeFriendPhone_(payload.phone) : null;   // checked before anything is written
  var taxCol = null;
  if (biz && payload.tax_id !== undefined) {
    var taxValue = personTaxId_(payload.tax_id);   // checked before anything is written
    ensureBusinessColumn_('Friends', 'tax_id', true);
    taxCol = { headers: getHeaders(getSheet('Friends')), value: taxValue };
    sheet = getSheet('Friends');
  }
  withWriteBatch_(function () {
    setCellByRow_(sheet, headers, rowIndex, 'name', name);
    if (biz) setCellByRow_(sheet, headers, rowIndex, 'role', role);   // a personal copy has no role column
    if (payload.notes !== undefined) setCellByRow_(sheet, headers, rowIndex, 'notes', String(payload.notes));
    if (taxCol) setCellByRow_(sheet, taxCol.headers, rowIndex, 'tax_id', taxCol.value);
  });
  if (phone !== null) writeFriendPhone_(payload.id, phone);
  return {
    id: payload.id, name: name, role: role, notes: payload.notes !== undefined ? String(payload.notes) : (existing ? existing.notes : ''),
    phone: phone !== null ? phone : friendPhoneText_(existing && existing.phone),
    tax_id: payload.tax_id !== undefined ? personTaxId_(payload.tax_id) : String((existing && existing.tax_id) || '')
  };
}

// A RUC (11 digits) or DNI (8 digits) as typed, spaces and dashes taken out; anything else is refused (not a number: kept as text).
function personTaxId_(value) {
  var v = String(value || '').replace(/[\s.-]/g, '');
  if (!v) return '';
  if (!/^\d{8}$|^\d{11}$/.test(v)) throw new Error(tr_('people.badTaxId'));
  return v;
}

// A person who has debts, shares or paid entries is kept (nothing is ever deleted behind the owner's back).
// Ids of the friends a Programmed item still splits its amount with (tab Recurring Expense Splits; older copies may not have it yet).
// A friend there is "in use": deleting the row would leave a split pointing at nobody, so the friend is hidden instead (QA round 1, 2026-11-03).
function recurringSplitFriendIds_() {
  var out = {};
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Recurring Expense Splits')) return out;
  getAllRows('Recurring Expense Splits').forEach(function (s) { if (s.friend_id) out[String(s.friend_id)] = true; });
  return out;
}

// Ids of the people that are a project's client or an expected payment's client (Business pack). Such a person is kept: deleting the row would leave
// the project's / payment's client pointing at nobody and its name blank (QA round 1, 2026-11-03).
function businessClientIds_() {
  var out = {};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Projects')) getAllRows('Projects').forEach(function (p) { if (p.client_id) out[String(p.client_id)] = true; });
  if (ss.getSheetByName('Expected Payments')) getAllRows('Expected Payments').forEach(function (x) { if (x.client_id) out[String(x.client_id)] = true; });
  return out;
}

// A deleted project's loans become plain loans: the project link is cleared, never left pointing at a project that no longer exists.
function clearLoanProjects_(goneProjectIds) {
  rewriteColumn_('Loans', 'project_id', function (v) { return goneProjectIds[String(v)] === true ? '' : v; }, false);
}

function deleteFriend(payload) {
  var id = String((payload && payload.id) || '');
  var friend = getAllRows('Friends').find(function (f) { return String(f.id) === id; });
  if (!friend) throw new Error(tr_('err.friendNotFound'));
  if (friend.trip_id) throw new Error(tr_('business.errPersonGroup'));
  var used = getAllRows('Loans').some(function (l) { return String(l.friend_id) === id; }) ||
    getAllRows('Entry Splits').some(function (s) { return String(s.friend_id) === id; }) ||
    recurringSplitFriendIds_()[id] === true ||
    getAllRows('Entries').some(function (e) { return String(e.paid_by) === id; });   // income too: payors and friends are one list
  if (used) throw new Error(tr_('business.errPersonInUse'));
  var record = businessRecordPeople_()[id];   // a partner's money used to stay behind under "(unknown contact)" (testers 2.119.2)
  if (record) throw new Error(tr_(record === 'Units' || record === 'Contracts' ? 'business.errPersonContract' : 'business.errPersonPartner'));
  if (businessClientIds_()[id] === true) throw new Error(tr_('business.errPersonClient'));
  deleteRowsWhere_('Friends', function (row) { return String(row.id) === id; });
  return { done: true };
}

// A friend's WhatsApp number, for the "Remind on WhatsApp" sheet on their loan screen (specs/loans.md § Reminders). Optional: an empty
// number clears it. Stored as text, "+" and digits only, so Sheets never turns it into a number. Also editable in More → Friends
// (updateFriend / addFriend with `phone`).
function setFriendPhone(payload) {
  var phone = normalizeFriendPhone_(payload && payload.phone);
  writeFriendPhone_(payload && payload.id, phone);
  return { id: payload.id, phone: phone };
}

// What "Remind on WhatsApp" remembers about a friend when a reminder is sent: the number (`phone`, as setFriendPhone) and the
// language the message was written in (`lang`, 'en' / 'es', stored in the Friends column `remind_lang`). A field that is not
// sent is kept. Everything is checked before anything is written. specs/loans.md § Reminders.
function setFriendRemind(payload) {
  payload = payload || {};
  var hasPhone = payload.phone !== undefined && payload.phone !== null;
  var phone = hasPhone ? normalizeFriendPhone_(payload.phone) : null;
  var lang = payload.lang === undefined || payload.lang === null ? null : String(payload.lang);
  if (lang !== null && lang !== '' && REMIND_LANGS_.indexOf(lang) === -1) throw new Error(tr_('err.remindLang'));
  if (!getAllRows('Friends').some(function (f) { return String(f.id) === String(payload.id); })) throw new Error(tr_('err.friendNotFound'));
  if (hasPhone) writeFriendPhone_(payload.id, phone);
  if (lang !== null) {
    var headers = ensureFriendsColumn_('remind_lang');
    var sheet = getSheet('Friends');
    setCellByRow_(sheet, headers, findRowIndexById(sheet, headers, payload.id), 'remind_lang', lang);
    if (ROWS_MEMO_) delete ROWS_MEMO_['Friends'];
  }
  bumpStructureVersion_();   // the app's friends list (getMeta, cached by structure version) shows it at once
  var row = getAllRows('Friends').filter(function (f) { return String(f.id) === String(payload.id); })[0] || {};
  return { id: payload.id, phone: friendPhoneText_(row.phone), remind_lang: String(row.remind_lang || '') };
}

// The person's own wording of the reminder, one per language (Settings `remind_template_en` / `remind_template_es`). It holds
// {name}, {list} and {amount} where the app fills in the friend's name, the list of debts and the amount (docs/loan-reminder.js).
// An empty text goes back to the app's wording.
var REMIND_LANGS_ = ['en', 'es'];
var REMIND_TEMPLATE_MAX_ = 2000;
function setReminderTemplate(payload) {
  payload = payload || {};
  var lang = String(payload.lang || '');
  if (REMIND_LANGS_.indexOf(lang) === -1) throw new Error(tr_('err.remindLang'));
  var text = String(payload.text === undefined || payload.text === null ? '' : payload.text).replace(/\r\n?/g, '\n').trim();
  if (text.length > REMIND_TEMPLATE_MAX_) throw new Error(tr_('err.remindTemplateLong', { max: REMIND_TEMPLATE_MAX_ }));
  if (text && text.indexOf('{list}') === -1 && text.indexOf('{amount}') === -1) throw new Error(tr_('err.remindTemplateNoDebt'));
  setSetting_('remind_template_' + lang, text);
  return { lang: lang, text: text };
}

// Header of one optional Friends column, created on first use.
function ensureFriendsColumn_(name) {
  var sheet = headerSheet_('Friends');
  var headers = getHeaders(sheet);
  if (headers.indexOf(name) === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_(name));
    headers.push(name);
    if (ROWS_MEMO_) delete ROWS_MEMO_['Friends'];
  }
  return headers;
}

// "+51 987-654-321" → "+51987654321"; "" stays "" (clears it); anything that is not 7-15 digits is refused.
function normalizeFriendPhone_(raw) {
  raw = String(raw === undefined || raw === null ? '' : raw).trim();
  var digits = raw.replace(/\D/g, '');
  if (raw && (digits.length < 7 || digits.length > 15)) throw new Error(tr_('err.badPhone'));
  return digits ? '+' + digits : '';
}

// What the app shows for a stored number. A number typed by hand in the Sheet may have lost its "+" (Sheets read it as a number).
function friendPhoneText_(stored) {
  var digits = String(stored === undefined || stored === null ? '' : stored).replace(/\D/g, '');
  return digits ? '+' + digits : '';
}

function writeFriendPhone_(id, phone) {
  var headers = ensureFriendsPhoneColumn_();
  var sheet = getSheet('Friends');
  var rowIndex = findRowIndexById(sheet, headers, id);
  if (rowIndex === -1) throw new Error(tr_('err.friendNotFound'));
  sheet.getRange(rowIndex, headers.indexOf('phone') + 1).setNumberFormat('@');
  setCellByRow_(sheet, headers, rowIndex, 'phone', phone);
  if (ROWS_MEMO_) delete ROWS_MEMO_['Friends'];
}

// Header of the Friends sheet's `phone` column. Created on first use (a copy that never saves a number never gets it).
function ensureFriendsPhoneColumn_() {
  var sheet = headerSheet_('Friends');
  var headers = getHeaders(sheet);
  if (headers.indexOf('phone') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('phone'));
    headers.push('phone');
    if (ROWS_MEMO_) delete ROWS_MEMO_['Friends'];
  }
  return headers;
}

// Header of the Friends sheet's `hidden` column ('yes' = hidden from lists and pickers; the history stays). Created on first use, like Categories' one.
function ensureFriendsHiddenColumn_() {
  var sheet = headerSheet_('Friends');
  var headers = getHeaders(sheet);
  if (headers.indexOf('hidden') === -1) {
    sheet.getRange(1, headers.length + 1).setValue(headerAdded_('hidden'));
    headers.push('hidden');
    if (ROWS_MEMO_) delete ROWS_MEMO_['Friends'];
  }
  return headers;
}

function setFriendHidden_(id, hidden) {
  var headers = ensureFriendsHiddenColumn_();
  var sheet = getSheet('Friends');
  var rowIndex = findRowIndexById(sheet, headers, id);
  if (rowIndex === -1) throw new Error(tr_('err.friendNotFound'));
  setCellByRow_(sheet, headers, rowIndex, 'hidden', hidden ? 'yes' : '');
  if (ROWS_MEMO_) delete ROWS_MEMO_['Friends'];
}

// Several friends at once (More → Friends → Edit → Delete), one pass, never throws for a single person (one refusal must not undo the others):
//  - nobody has any record with them → deleted;
//  - they have history (loans, shared expenses, entries they paid) and NOTHING is owed either way → HIDDEN, the history stays and old entries
//    keep showing their name (adding the same name later brings them back, see addFriend);
//  - money is still owed either way, or the person is a trip's group → kept as they are ('balance' / 'group');
//  - an unknown id → 'missing'.
// Returns { deleted: [ids], hidden: [{ id, name }], kept: [{ id, name, reason }] }.
function deleteFriends(payload) {
  var ids = ((payload && payload.ids) || []).map(String);
  var friends = getAllRows('Friends');
  var inUse = {};
  getAllRows('Loans').forEach(function (l) { inUse[String(l.friend_id)] = true; });
  getAllRows('Entry Splits').forEach(function (s) { inUse[String(s.friend_id)] = true; });
  var progSplits = recurringSplitFriendIds_();
  Object.keys(progSplits).forEach(function (id) { inUse[id] = true; });
  Object.keys(businessRecordPeople_()).forEach(function (id) { inUse[id] = true; });
  getAllRows('Entries').forEach(function (e) { if (e.paid_by) inUse[String(e.paid_by)] = true; });
  var open = friendOpenBalances_();
  var deleted = [], hidden = [], kept = [], seen = {};
  ids.forEach(function (id) {
    if (seen[id]) return;
    seen[id] = true;
    var friend = friends.find(function (f) { return String(f.id) === id; });
    if (!friend) { kept.push({ id: id, name: '', reason: 'missing' }); return; }
    var name = String(friend.name);
    if (friend.trip_id) kept.push({ id: id, name: name, reason: 'group' });
    else if (!inUse[id]) deleted.push(id);
    else if (Object.keys(open[id] || {}).some(function (c) { return Math.abs(open[id][c]) > 0.004; })) kept.push({ id: id, name: name, reason: 'balance' });
    else hidden.push({ id: id, name: name });
  });
  var deletedRows = [];
  if (deleted.length) {
    var gone = {};
    deleted.forEach(function (id) { gone[id] = true; });
    deletedRows = friends.filter(function (f) { return gone[String(f.id)] === true; });   // kept for Undo (restoreFriends)
    deleteRowsWhere_('Friends', function (row) { return gone[String(row.id)] === true; });
  }
  hidden.forEach(function (h) { setFriendHidden_(h.id, true); });
  return { deleted: deleted, deletedRows: deletedRows, hidden: hidden, kept: kept };
}

// Undo of a bulk delete AND the bulk "Show again" (More → Friends → Edit): shows the given hidden friends again and puts back the friends that were
// deleted for good (a friend deleted that way had no history at all, so the row is the whole friend). One pass, never throws for one person:
// an id that no longer exists is skipped; a deleted friend whose id or name is back already (added again meanwhile) is skipped, never duplicated.
// Answers { shown: n, restored: n, skipped: [names] }.
function restoreFriends(payload) {
  payload = payload || {};
  var friends = getAllRows('Friends');
  var byId = {}, names = {};
  friends.forEach(function (f) { byId[String(f.id)] = f; names[String(f.name).trim().toLowerCase()] = true; });
  var out = { shown: 0, restored: 0, skipped: [] };
  uniqueIds_(payload.show).forEach(function (id) {
    if (!byId[id]) return;
    setFriendHidden_(id, false);
    out.shown++;
  });
  var add = [];
  (payload.rows || []).forEach(function (r) {
    var id = String((r && r.id) || ''), name = String((r && r.name) || '').trim();
    if (!id || !name) return;
    if (byId[id] || names[name.toLowerCase()]) { out.skipped.push(name); return; }
    byId[id] = true; names[name.toLowerCase()] = true;
    add.push({ id: id, name: name, notes: String(r.notes || ''), phone: String(r.phone || ''), hidden: '' });
  });
  if (add.length) {
    ensureFriendsPhoneColumn_();
    ensureFriendsHiddenColumn_();
    appendObjectsBatch_('Friends', add);
    out.restored = add.length;
  }
  return out;
}

// Brings a hidden friend back to the lists and pickers (More → Friends → Hidden friends → Unhide).
function unhideFriend(payload) {
  var id = String((payload && payload.id) || '');
  if (!getAllRows('Friends').some(function (f) { return String(f.id) === id; })) throw new Error(tr_('err.friendNotFound'));
  setFriendHidden_(id, false);
  return { id: id, hidden: false };
}
