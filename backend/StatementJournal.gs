/**
 * A statement save happens completely or not at all (owner, 2026-12-11: "Add to my history" looked refused on the phone, but entries
 * it was told to remove were gone). How (StatementApply.gs, the write phase):
 *  - the batch's row in Import Batches says `state` = "writing" from its first write, "done" after its last; a Script property lists
 *    the batches still writing, so the check below costs no sheet read when there is none;
 *  - the Undo record (Statement Changes) is written as the save goes, so a batch stopped halfway can be undone;
 *  - a save that fails while writing undoes its own batch before the refusal goes out (stmtJournalRollback_);
 *  - a save Google stops halfway (every run ends at 6 minutes) is undone the next time the app reaches the server, and the phone is
 *    told once (stmtRecoverUnfinished_, from the start-up call and from checkStatementSave);
 *  - the phone that lost the answer asks checkStatementSave with the save's request id instead of guessing "Nothing was saved".
 */
var STMT_JOURNAL_PROP_ = 'STMT_WRITING';             // { batchId: started ms } of the saves still writing
var STMT_JOURNAL_NOTICE_PROP_ = 'STMT_UNDONE_NOTICE';  // how many unfinished saves were undone and not yet told to the phone
var STMT_JOURNAL_STALE_MS_ = 7 * 60 * 1000;          // past Google's 6-minute limit: a save still "writing" then was stopped

function stmtJournalRead_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(STMT_JOURNAL_PROP_) || '{}') || {}; } catch (e) { return {}; }
}
function stmtJournalWrite_(map) {
  var props = PropertiesService.getScriptProperties();
  if (Object.keys(map).length) props.setProperty(STMT_JOURNAL_PROP_, JSON.stringify(map));
  else props.deleteProperty(STMT_JOURNAL_PROP_);
}

function stmtJournalStart_(batchId, requestId, filename, count) {
  var map = stmtJournalRead_();
  map[batchId] = Date.now();
  stmtJournalWrite_(map);   // first, so even a save stopped while writing its batch row is found
  ensureColumn_('Import Batches', 'state');
  ensureColumn_('Import Batches', 'request_id');
  appendRowObject('Import Batches', {
    id: batchId, filename: filename, date: Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd'), row_count: count,
    state: 'writing', request_id: typeof requestId === 'string' ? requestId.slice(0, 100) : ''
  });
}

function stmtJournalDone_(batchId) {
  updateRowFields_('Import Batches', batchId, { state: 'done' });
  stmtJournalForget_(batchId);
}

function stmtJournalForget_(batchId) {
  var map = stmtJournalRead_();
  if (map[batchId] === undefined) return;
  delete map[batchId];
  stmtJournalWrite_(map);
}

// A save that failed while writing: what it wrote is undone, then the refusal goes out. `flush` writes the last of its Undo record.
// If the Undo itself fails the batch stays listed as writing, so the next start-up tries again.
function stmtJournalRollback_(batchId, flush) {
  try { if (flush) flush(); } catch (e) { /* the record so far is what Undo can use */ }
  try {
    undoStatementBatch({ batchId: batchId });
    stmtJournalForget_(batchId);
  } catch (e) { /* left for stmtRecoverUnfinished_ */ }
}

// Saves still "writing" long after Google would have stopped them: undone. Takes the script lock briefly (a save holds it while it
// runs); returns how many were undone.
function stmtRecoverUnfinished_() {
  var map = stmtJournalRead_();
  var stale = Object.keys(map).filter(function (id) { return Date.now() - Number(map[id] || 0) > STMT_JOURNAL_STALE_MS_; });
  if (!stale.length) return 0;
  var lock = LockService.getScriptLock(), owns = !lock.hasLock();
  if (owns && !lock.tryLock(5000)) return 0;   // a save is running: next time
  var undone = 0;
  try {
    stale.forEach(function (id) {
      try { undoStatementBatch({ batchId: id }); undone++; } catch (e) { return; }
      stmtJournalForget_(id);
    });
  } finally { if (owns) lock.releaseLock(); }
  if (undone) {
    var props = PropertiesService.getScriptProperties();
    props.setProperty(STMT_JOURNAL_NOTICE_PROP_, String(Number(props.getProperty(STMT_JOURNAL_NOTICE_PROP_) || 0) + undone));
  }
  return undone;
}

// The start-up call: undo what was left halfway, and hand the phone the notice once.
function stmtUnfinishedNoticeForApp_() {
  try { stmtRecoverUnfinished_(); } catch (e) { /* never blocks the start */ }
  var props = PropertiesService.getScriptProperties();
  var n = Number(props.getProperty(STMT_JOURNAL_NOTICE_PROP_) || 0);
  if (n) props.deleteProperty(STMT_JOURNAL_NOTICE_PROP_);
  return n;
}

/**
 * What became of a save whose answer the phone did not get. payload: { requestId } (the `_requestId` the save was sent with).
 * Answers { state: 'done', batchId } | { state: 'writing' } | { state: 'none', undone } ('none': nothing of it is in the history,
 * either it never arrived or it was undone; `undone` = it had started and was undone).
 */
function checkStatementSave(payload) {
  var requestId = String((payload && payload.requestId) || '');
  if (!requestId || requestId.length > 100) throw new Error(tr_('err.badRequest'));
  var undone = stmtRecoverUnfinished_();
  var row = getAllRows('Import Batches').filter(function (r) { return String(r.request_id || '') === requestId; })[0];
  if (row && String(row.state || '') === 'done') return { state: 'done', batchId: String(row.id) };
  if (row) return { state: 'writing' };
  if (undone) {   // told here, so the start-up does not tell it again
    var props = PropertiesService.getScriptProperties();
    var left = Math.max(0, Number(props.getProperty(STMT_JOURNAL_NOTICE_PROP_) || 0) - undone);
    if (left) props.setProperty(STMT_JOURNAL_NOTICE_PROP_, String(left)); else props.deleteProperty(STMT_JOURNAL_NOTICE_PROP_);
  }
  return { state: 'none', undone: undone > 0 };
}
