/**
 * A bank that e-mails the SAME charge twice (owner, 2026-12-14): Interbank sent its "pago recurrente" notice for one DiDi ride twice,
 * two minutes apart, and the app made two entries. The card was charged once.
 *
 * Which rules do this is data in the rule pack (`repeats`, RulePack.gs): a new bank needs no new code once a copy has this file:
 *   { "rule": "interbank-pago-recurrente", "minutes": 10 }
 * An e-mail read by that rule is a repeat when another e-mail of the same rule, with the same card digits, shop, currency and amount,
 * was already read less than `minutes` apart (by the e-mails' own times). A repeat makes no entry; the first one read stays as it was
 * (its own entry, or joined to a shop's receipt). Two real purchases of exactly the same amount at the same shop with the same card
 * within those minutes would become one: the owner accepted that (rare; the second is added by hand).
 *
 * Memory: this run's e-mails (a back-check reads them all again) plus the script cache for 6 hours (the normal scan reads each e-mail
 * once, every 15 minutes, so the first copy may have been read in an earlier run).
 */
var MAIL_REPEAT_CACHE_SECONDS_ = 21600;
var MAIL_REPEATS_RUN_ = {};   // emptied at the start of every scan (processEmails)

function mailRepeatMinutes_(rule) {
  if (!rule || !rule.packId) return 0;
  var list = rulePackRepeats_();
  for (var i = 0; i < list.length; i++) if (list[i].rule === rule.packId) return list[i].minutes;
  return 0;
}

function mailRepeatKey_(rule, fields) {
  var shop = rulePackFold_(fields.merchant || fields.description || '').replace(/[^a-z0-9]+/g, ' ').trim();
  var amount = Math.abs(Number(fields.amount)).toFixed(2);
  return 'mailrepeat:' + sha256Hex_([rule.packId, String(fields.last4 || ''), shop, fields.currency || '', amount].join('|')).slice(0, 32);
}

// True when this e-mail repeats one already read (see above). Records this e-mail either way, so the order they are read in never matters.
function isMailRepeat_(rule, fields, messageId, createdAt) {
  var minutes = mailRepeatMinutes_(rule);
  if (!minutes || !fields || !(Number(fields.amount) > 0)) return false;
  var at = new Date(String(createdAt).replace(' ', 'T')).getTime();
  if (isNaN(at)) return false;
  var key = mailRepeatKey_(rule, fields);
  var cache = null, seen = (MAIL_REPEATS_RUN_[key] || []).slice();
  try {
    cache = CacheService.getScriptCache();
    var kept = JSON.parse(cache.get(key) || '[]');
    if (Array.isArray(kept)) kept.forEach(function (s) { if (s && !seen.some(function (x) { return x.m === s.m; })) seen.push(s); });
  } catch (err) { cache = null; }
  var id = String(messageId || '');
  var repeat = seen.some(function (s) { return s.m !== id && Math.abs(Number(s.t) - at) <= minutes * 60000; });
  if (!seen.some(function (s) { return s.m === id; })) seen.push({ m: id, t: at });
  seen = seen.slice(-10);
  MAIL_REPEATS_RUN_[key] = seen;
  if (cache) { try { cache.put(key, JSON.stringify(seen), MAIL_REPEAT_CACHE_SECONDS_); } catch (err) { /* only the run's memory */ } }
  return repeat;
}
