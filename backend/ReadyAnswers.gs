/**
 * Ready answers (faster start step C, part 2; owner's approved plan "Faster start step C - plan (DRAFT 2026-11-28).md").
 *
 * On the owner's real Sheet the start's bundle read ~18 tabs and took ~11 s on Google, although most starts come when nothing has
 * changed since the last one. The answer is kept, zipped, in Google's script cache under a LABEL made of:
 *   - the change counter (DATA_CHANGE_VERSION, DataVersion.gs): it moves on every change to the Sheet;
 *   - a fingerprint of this code (how many functions and how long they are): a new deploy never serves an older code's answer;
 *   - the person's day (their time zone), the language, and what the phone asked for (how many entries).
 * A start whose label matches gets the stored answer; another works it out as before and stores it. The cache forgets it after
 * 6 hours at the latest (Google's limit); `fresh: true` (pull to refresh) always works it out again. An answer worked out while the
 * counter moved (the start itself changed something) is not stored.
 */

var READY_TTL_SECONDS_ = 6 * 60 * 60;
var READY_CHUNK_ = 90000;   // a cache value holds at most 100 KB
var READY_CODE_STAMP_ = null;   // per instance

// How many top-level functions this code has and how long their text is: changes with any deploy that changes the code.
function readyCodeStamp_() {
  if (READY_CODE_STAMP_) return READY_CODE_STAMP_;
  var g = (function () { return this; })();
  var n = 0, len = 0;
  Object.keys(g).forEach(function (k) {
    var v = g[k];
    if (typeof v === 'function') { n++; len += String(v).length; }
  });
  READY_CODE_STAMP_ = n + '.' + len;
  return READY_CODE_STAMP_;
}

function readyAnswerLabel_(kind, payload) {
  var parts = [kind, dataChangeVersion_(), readyCodeStamp_(), Utilities.formatDate(new Date(), personTz_(), 'yyyy-MM-dd'),
    currentLang_(), JSON.stringify(readyPayloadKey_(payload))];
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, parts.join('|'));
  return 'ready:' + kind + ':' + digest.map(function (b) { return ((b + 256) % 256).toString(16); }).join('');
}

// What the phone asked for, minus what never changes the answer.
function readyPayloadKey_(payload) {
  var p = {};
  Object.keys(payload || {}).sort().forEach(function (k) { if (k !== 'fresh' && k !== 'tz') p[k] = payload[k]; });
  return p;
}

/**
 * The start's answer `kind` for `payload`: the stored one when its label matches (then `live(ready)` refreshes what is worked out
 * from the clock), else `build()` worked out and stored. The request is remembered so the timer can prepare it ahead (below).
 */
function readyAnswer_(kind, payload, build, live) {
  var label = perfTime_('ready label', function () { return readyAnswerLabel_(kind, payload); });
  var seq = DATA_CHANGE_SEQ_;
  if (READY_KINDS_[kind]) readyRememberRequest_(kind, payload);   // (only what the timer prepares; one account's movements is not)
  if (!(payload && payload.fresh)) {
    var ready = perfTime_('ready read', function () { return readyAnswerGet_(label); });
    if (ready) {
      perfPart_('ready hit', 0);
      if (live) live(ready);
      return ready;
    }
  }
  var built = build();
  perfTime_('ready store', function () { readyAnswerPut_(label, built, kind, payload, seq); });
  return built;
}

// What the phone last asked for each kind (with its language and time zone), so the timer can prepare the same answer.
var READY_REQUESTS_PROPERTY_ = 'READY_REQUESTS';
var READY_KINDS_ = {
  bundle: function (p) { return getStartupBundleFresh_(p); },
  glance: function () { return getHomeGlance(); },
  pending: function () { return listPendingEntries(); },
  expected: function (p) { return listExpectedPayments(p); },
  balances: function () { return listPaymentMethodBalances(); }   // Overview's Balances card (speed check, 2026-11-29)
};
function readyRememberRequest_(kind, payload) {
  try {
    var props = PropertiesService.getScriptProperties();
    var all = JSON.parse(props.getProperty(READY_REQUESTS_PROPERTY_) || '{}');
    var p = readyPayloadKey_(payload);
    var want = JSON.stringify({ p: p, lang: currentLang_() });
    if (JSON.stringify(all[kind] || null) === want) return;   // unchanged: no write
    all[kind] = JSON.parse(want);
    props.setProperty(READY_REQUESTS_PROPERTY_, JSON.stringify(all));
  } catch (err) { /* only a speed-up */ }
}

// The timer's part (Triggers.gs, at the end of a run that changed something): the answers the phone will ask for at its next start
// are worked out now and stored, so that start is fast even after new bank e-mails. Each kind is skipped when its answer is already
// stored for the current label.
function prepareReadyAnswers_() {
  var all;
  try { all = JSON.parse(PropertiesService.getScriptProperties().getProperty(READY_REQUESTS_PROPERTY_) || '{}'); } catch (err) { return 0; }
  var made = 0;
  Object.keys(READY_KINDS_).forEach(function (kind) {
    var req = all[kind];
    if (!req) return;
    var keepLang = REQUEST_LANG_;
    REQUEST_LANG_ = req.lang || null;
    try {
      var label = readyAnswerLabel_(kind, req.p);
      if (CacheService.getScriptCache().get(label)) return;
      var seq = DATA_CHANGE_SEQ_;
      var memo = ROWS_MEMO_;
      ROWS_MEMO_ = {};   // each tab read once for all the answers below (getSheet drops a tab's copy when something writes it)
      try {
        readyAnswerPut_(label, READY_KINDS_[kind](req.p), kind, req.p, seq);
        made++;
      } finally { ROWS_MEMO_ = memo; }
    } catch (err) {
      console.error('prepare ready ' + kind + ': ' + err);
    } finally { REQUEST_LANG_ = keepLang; }
  });
  return made;
}

function readyAnswerGet_(label) {
  try {
    var cache = CacheService.getScriptCache();
    var head = cache.get(label);
    if (!head) return null;
    var n = Number(head);
    var text = '';
    for (var i = 0; i < n; i++) {
      var part = cache.get(label + ':' + i);
      if (part === null || part === undefined) return null;
      text += part;
    }
    var blob = Utilities.newBlob(Utilities.base64Decode(text), 'application/x-gzip');
    return JSON.parse(Utilities.ungzip(blob).getDataAsString('UTF-8'));
  } catch (err) {
    return null;   // anything odd: work it out as before
  }
}

// `seq` = DATA_CHANGE_SEQ_ when the label was made: any change since (even one that did not move the counter again in this request)
// means the answer may already be out of date, so it is not stored.
function readyAnswerPut_(label, answer, kind, payload, seq) {
  try {
    if (seq !== undefined && seq !== DATA_CHANGE_SEQ_) return;
    if (readyAnswerLabel_(kind, payload) !== label) return;   // the counter moved while it was worked out: not stored
    var zipped = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(answer), 'application/json')).getBytes());
    var cache = CacheService.getScriptCache();
    var n = Math.ceil(zipped.length / READY_CHUNK_);
    for (var i = 0; i < n; i++) cache.put(label + ':' + i, zipped.slice(i * READY_CHUNK_, (i + 1) * READY_CHUNK_), READY_TTL_SECONDS_);
    cache.put(label, String(n), READY_TTL_SECONDS_);   // last: a reader never sees a head without all its parts
  } catch (err) {
    console.error('ready answer not stored: ' + err);   // too big or the cache is busy: the next start works it out again
  }
}
