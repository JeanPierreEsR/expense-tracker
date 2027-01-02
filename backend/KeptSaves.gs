// Saves the phone kept while it had no connection, or while the app was closed (owner, 2027-01-02: "everything should be saved so it can be
// uploaded when the connection is restored or the app is reopened"). Such a save can come back days after the server received it, when only
// its answer was lost: Google's cache remembers a request for 6 hours at most, so these are also written down here for 30 days.
// Script Properties: one list per day ('KEPT_SAVES_20270102', then '…_1', '…_2' when a list is full: Google allows 9 KB in each), each save a
// short code of its request and the id of what it made. Called only from routeActionOnce_, which holds the turn.
var KEPT_SAVES_PREFIX_ = 'KEPT_SAVES_';
var KEPT_SAVES_DAYS_ = 30;
var KEPT_SAVES_FULL_ = 8000;

function keptSaveCode_(action, id) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, action + ':' + id);
  return Utilities.base64EncodeWebSafe(bytes).slice(0, 16);
}

function keptSavesDay_(ms) { return Utilities.formatDate(new Date(ms), 'Etc/UTC', 'yyyyMMdd'); }

// A save that went through. Never fails the save: it already happened.
function keptSaveNote_(action, id, result) {
  try {
    var props = PropertiesService.getScriptProperties();
    var made = result && typeof result === 'object' && result.id ? String(result.id) : '';
    var line = keptSaveCode_(action, id) + (/^[\w.-]{1,60}$/.test(made) ? '=' + made : '') + ' ';
    var base = KEPT_SAVES_PREFIX_ + keptSavesDay_(Date.now());
    for (var n = 0; n < 50; n++) {
      var key = base + (n ? '_' + n : '');
      var now = props.getProperty(key);
      if (now === null && n === 0) keptSavesTidy_(props);   // the first one of a day drops the lists older than 30 days
      if (now !== null && now.length + line.length > KEPT_SAVES_FULL_) continue;
      props.setProperty(key, (now || '') + line);
      return;
    }
  } catch (e) { /* (the 6-hour memory still answers a quick repeat) */ }
}

function keptSavesTidy_(props) {
  var oldest = KEPT_SAVES_PREFIX_ + keptSavesDay_(Date.now() - KEPT_SAVES_DAYS_ * 86400000);
  props.getKeys().forEach(function (k) {
    if (k.indexOf(KEPT_SAVES_PREFIX_) === 0 && k.slice(0, oldest.length) < oldest) props.deleteProperty(k);
  });
}

// The answer for a save received before: { repeated: true, id }, or null when it never arrived.
function keptSaveSeen_(action, id) {
  var all = PropertiesService.getScriptProperties().getProperties();
  var code = keptSaveCode_(action, id);
  var found = null;
  Object.keys(all).some(function (k) {
    if (k.indexOf(KEPT_SAVES_PREFIX_) !== 0) return false;
    var at = (' ' + all[k]).indexOf(' ' + code);
    if (at === -1) return false;
    var item = all[k].slice(at).split(' ')[0];
    found = { repeated: true, id: item.slice(code.length + 1) };
    return true;
  });
  return found;
}
