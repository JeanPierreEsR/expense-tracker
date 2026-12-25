/**
 * Business 2, dental practice, piece 2 (owner's plan, approved 2026-12-24): PERSONAL MONEY APART. See specs/business.md § Personal
 * money apart.
 *
 * Only on a company copy with exactly ONE company (defaultCompanyId_). There, an expense or income marked Personal (no company, no
 * project) is not the company's: it leaves the result, the statement to share, Projections and Budgets, and shows as one line, "Taken
 * for personal use" (or "Personal money put in"); the accountant's package carries only its totals per account. Money sent to an account
 * outside the app with the transfer type "For personal use" (Entries.personal_use = '1') adds to the same line; a transfer between two
 * accounts of the app never does. With two or more companies, on the owner's copy and on friends' copies nothing changes.
 *
 * Nothing is written to old rows: what is personal is worked out when a figure is read, so a month already closed or sent keeps its
 * fingerprint (MonthClose.gs).
 */

// Is the rule on in this copy? Asked once per figure, never inside a loop.
function personalApartOn_() { return !!defaultCompanyId_(); }

// An expense or income marked Personal. An income not received yet can never carry a company (checkWaitingIncome_), so its blank says
// nothing: it stays the company's (owner, 2026-12-24). So does a practice's own entry.
function isPersonalEntry_(e) {
  if (!e || (e.type !== 'expense' && e.type !== 'income')) return false;
  if (e.company_id || e.project_id) return false;
  return !incomeIsWaiting_(e) && !isPracticeEntry_(e);
}

// Money sent to an account outside the app for personal use. The mark counts only while the transfer has no account of the app as its "To".
function isPersonalUseTransfer_(e) {
  return !!e && e.type === 'transfer' && String(e.personal_use || '') === '1' && !!e.payment_method_id && !e.to_payment_method_id;
}

// Which line the money adds to: 'out' (Taken for personal use), 'in' (Personal money put in) or '' (the company's). Only where the rule is on.
function personalSide_(e) {
  if (isPersonalUseTransfer_(e)) return 'out';
  if (!isPersonalEntry_(e)) return '';
  return e.type === 'income' ? 'in' : 'out';
}

// The entries without the personal ones. The same list, untouched, where the rule is off.
function withoutPersonal_(entries) {
  if (!personalApartOn_()) return entries;
  return entries.filter(function (e) { return !personalSide_(e); });
}

// The mark as it may be saved: '1' only for a transfer that leaves an account of the app for one outside it, on a copy with the rule.
function cleanPersonalUse_(type, fromId, toId, raw) {
  return String(raw || '') === '1' && type === 'transfer' && !!fromId && !toId && personalApartOn_() ? '1' : '';
}

// updateEntryFields: the mark follows the entry. Set when asked for and allowed; dropped when the transfer gets a "To" account, loses its
// "From", or stops being a transfer. Copies that never used it have no column and nothing is added.
function personalUseForUpdate_(entryId, fields) {
  if (!fields) return fields;
  var asked = fields.personal_use !== undefined;
  if (!asked && fields.type === undefined && fields.to_payment_method_id === undefined && fields.payment_method_id === undefined) return fields;
  if (!personalApartOn_()) {   // no such mark here: what the phone sent is ignored
    if (!asked) return fields;
    var rest = Object.assign({}, fields);
    delete rest.personal_use;
    return rest;
  }
  var before = getEntryById_(entryId) || {};
  if (!asked && String(before.personal_use || '') !== '1') return fields;
  var now = function (k) { return fields[k] !== undefined ? fields[k] : before[k]; };
  var mark = cleanPersonalUse_(now('type'), now('payment_method_id'), now('to_payment_method_id'), now('personal_use'));
  var out = Object.assign({}, fields);
  delete out.personal_use;
  if (mark) { ensureColumn_('Entries', 'personal_use'); out.personal_use = mark; }
  else if (String(before.personal_use || '') === '1') out.personal_use = '';
  return out;
}

// The accountant's package: one line per account and currency with the month's personal money, signed as the accounts saw it, so opening +
// movements still gives the closing. `rows` = [{ e, signed }]. Money that touched no account of the app needs no line.
function personalTotalsByAccount_(rows) {
  var byKey = {};
  rows.forEach(function (r) {
    var pmId = r.e.payment_method_id || r.e.to_payment_method_id || '';
    if (!pmId) return;
    var cur = String(r.e.currency || homeCurrency_());
    var k = pmId + '|' + cur;
    var t = byKey[k] || (byKey[k] = { payment_method_id: pmId, currency: cur, amount: 0 });
    t.amount = round2_(t.amount + r.signed);
  });
  return Object.keys(byKey).sort().map(function (k) { return byKey[k]; }).filter(function (t) { return Math.abs(t.amount) > 0.004; });
}

// The change log's lines that touch personal money, for the corrected package's e-mail: they are replaced by one line with no detail. A line
// counts when its entry is personal now, was personal in what the log kept of it, or was moved to or from Personal; and with it every row
// hanging on that entry (its split, its loan). `lines` = listChangeLog's. Returns { lines: the company's, personal: how many were left out }.
function splitPersonalChanges_(lines) {
  if (!personalApartOn_()) return { lines: lines, personal: 0 };
  var entries = {}, owner = {};
  getAllRows('Entries').forEach(function (e) { entries[e.id] = e; });
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ['Contributions', 'Distributions', 'Project Splits', 'Contract Payments', 'Loans'].forEach(function (t) {
    if (ss.getSheetByName(t)) getAllRows(t).forEach(function (r) { if (r.entry_id) owner[r.id] = String(r.entry_id); });
  });
  getAllRows('Settlements').forEach(function (s) { if (owner[s.loan_id]) owner[s.id] = owner[s.loan_id]; });
  var personal = {};
  Object.keys(entries).forEach(function (id) { if (personalSide_(entries[id])) personal[id] = true; });
  // What the log kept of a row made or deleted: JSON, cut when very long (then its first fields are still readable).
  var kept = function (l) {
    var s = String(l.before || l.after || '');
    try { return JSON.parse(s); } catch (e) { /* cut: read field by field */ }
    var out = {}, re = /"(\w+)":"((?:[^"\\]|\\.)*)"/g, m;
    while ((m = re.exec(s))) out[m[1]] = m[2];
    return out;
  };
  lines.forEach(function (l) {
    if (l.table === 'Entries') {
      // Moved to or from Personal: its company went blank or was filled in, or the "For personal use" mark changed.
      if (l.field === 'personal_use' || (l.field === 'company_id' && (!String(l.before || '') || !String(l.after || '')))) personal[l.row_id] = true;
      else if (!entries[l.row_id] && (l.action === 'create' || l.action === 'delete') && personalSide_(kept(l))) personal[l.row_id] = true;
    } else if (l.table === 'Loans' && (l.action === 'create' || l.action === 'delete') && !owner[l.row_id]) {
      var ref = kept(l).entry_id;
      if (ref) owner[l.row_id] = String(ref);
    }
  });
  var out = lines.filter(function (l) {
    if (personal[l.row_id] || personal[owner[l.row_id]]) return false;
    if ((l.action === 'create' || l.action === 'delete') && l.table !== 'Entries' && personal[String(kept(l).entry_id || '')]) return false;
    return true;
  });
  return { lines: out, personal: lines.length - out.length };
}
