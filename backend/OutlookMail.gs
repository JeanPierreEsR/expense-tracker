/**
 * Bank e-mails read straight from an Outlook / Hotmail mailbox (owner, 2026-12-23; specs/review-telegram-email.md § Outlook connection).
 *
 * Forwarding a whole mailbox to Gmail is too invasive to ask of anyone, so a person can connect Outlook instead: they sign in on
 * Microsoft's own page with a short code (OAuth "device code": the app never sees the password), and THIS copy, theirs, keeps the key.
 * Microsoft has no permission narrower than "read your mail", so the narrowing is done here: every request names the bank senders the rules
 * know, and nothing else is ever asked for. Read-only: Mail.Read cannot send, change or delete.
 *
 * Personal accounts only (/consumers). The app's Microsoft id is public by nature (no secret exists); empty = the feature is hidden.
 *
 * Script Properties (never the Sheet, never sent to the app): OUTLOOK_PENDING (a sign-in under way), OUTLOOK_KEY {refresh, access, until},
 * OUTLOOK_STATE {address, since, lastOk, problem}. Erased by "Delete everything", "Take back all permissions" and Disconnect.
 */
var OUTLOOK_CLIENT_ID_ = '226b6584-1d3a-4f3a-ba40-db54ded28a77';
var OUTLOOK_LOGIN_ = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
var OUTLOOK_GRAPH_ = 'https://graph.microsoft.com/v1.0/me';
var OUTLOOK_SCOPES_ = 'offline_access User.Read Mail.Read';
var OUTLOOK_ID_PREFIX_ = 'ol:';        // an Outlook message's id everywhere in the app, so it is never taken for a Gmail one
var OUTLOOK_SENDERS_PER_CALL_ = 10;    // a longer filter risks being refused as too complex
var OUTLOOK_MAX_ = 200;

function outlookClientId_() {
  return String(PropertiesService.getScriptProperties().getProperty('OUTLOOK_CLIENT_ID') || OUTLOOK_CLIENT_ID_);
}

// Can this copy connect an Outlook mailbox? (capability `outlookMail`)
function outlookOffered_() { return !!outlookClientId_() && featureOn_('gmail'); }

function outlookProp_(name) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(name) || 'null'); } catch (err) { return null; }
}
function outlookSave_(name, value) {
  var props = PropertiesService.getScriptProperties();
  if (value) props.setProperty(name, JSON.stringify(value)); else props.deleteProperty(name);
}

// What the app shows: null = not connected. `problem`: '' | 'reconnect' (Microsoft no longer accepts the key) | 'failed' (the last check failed).
function outlookForApp_() {
  var s = outlookProp_('OUTLOOK_STATE');
  return s ? { address: s.address || '', lastOk: Number(s.lastOk) || 0, problem: s.problem || '' } : null;
}

// A sign-in under way whose code still works: the app asks for it again after a reload. Never the code here, only that there is one.
function outlookPending_() {
  var p = outlookProp_('OUTLOOK_PENDING');
  return !!(p && p.code && Number(p.until) > Date.now());
}

function outlookForget_() {
  ['OUTLOOK_PENDING', 'OUTLOOK_KEY', 'OUTLOOK_STATE'].forEach(function (k) { outlookSave_(k, null); });
}

// ---- Talking to Microsoft ----

// { code, data }. Never throws for an answer Microsoft gave; a request Google does not let this copy make does throw.
function outlookFetch_(url, options) {
  var res = UrlFetchApp.fetch(url, Object.assign({ muteHttpExceptions: true }, options || {}));
  var data = {};
  try { data = JSON.parse(res.getContentText()) || {}; } catch (err) { /* not JSON: the code says enough */ }
  return { code: res.getResponseCode(), data: data };
}

function outlookKeyFrom_(data, before) {
  return { refresh: data.refresh_token || (before && before.refresh) || '', access: data.access_token,
    until: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 120000 };
}

// A key that works now. Microsoft replaces the long-lived one at every renewal, so the new one is always saved.
function outlookAccess_() {
  var key = outlookProp_('OUTLOOK_KEY');
  if (!key || !key.refresh) throw outlookError_('reconnect');
  if (key.access && Number(key.until) > Date.now()) return key.access;
  var r = outlookFetch_(OUTLOOK_LOGIN_ + 'token', { method: 'post', payload: {
    client_id: outlookClientId_(), grant_type: 'refresh_token', refresh_token: key.refresh, scope: OUTLOOK_SCOPES_ } });
  if (r.code === 200 && r.data.access_token) {
    key = outlookKeyFrom_(r.data, key);
    outlookSave_('OUTLOOK_KEY', key);
    return key.access;
  }
  throw outlookError_(/^(invalid_grant|interaction_required|consent_required)$/.test(String(r.data.error || '')) ? 'reconnect' : 'failed', r.code);
}

// The person's sentence; the log gets a kind and a number only (`outlook`, `status`): Microsoft's own words can carry an address.
function outlookError_(kind, code) {
  var err = new Error(tr_('outlook.unreachable'));
  err.outlook = kind;
  err.status = code || '';
  return err;
}

function outlookGet_(url) {
  var r = outlookFetch_(url, { headers: { Authorization: 'Bearer ' + outlookAccess_(), Prefer: 'IdType="ImmutableId"' } });
  if (r.code === 200) return r.data;
  if (r.code === 401) {   // the short-lived key was refused before its time: the next check renews it, or finds out it must reconnect
    var key = outlookProp_('OUTLOOK_KEY');
    if (key) { key.access = ''; key.until = 0; outlookSave_('OUTLOOK_KEY', key); }
  }
  throw outlookError_('failed', r.code);
}

// ---- Connecting (three doors the app calls) ----

// Returns { code, url, seconds, wait } to show, or { needsApproval: true } when Google has not let this copy contact other services.
function outlookConnectStart() {
  if (!outlookClientId_()) throw new Error(tr_('outlook.notOffered'));
  requireFeature_('gmail', 'outlook.notOffered');   // the bank e-mail check is what reads the mailbox
  var r;
  try { r = outlookFetch_(OUTLOOK_LOGIN_ + 'devicecode', { method: 'post', payload: { client_id: outlookClientId_(), scope: OUTLOOK_SCOPES_ } }); }
  catch (err) {
    if (emailErrorKind_(err) === 'auth') return { needsApproval: true };
    throw new Error(tr_('outlook.unreachable'));
  }
  if (r.code !== 200 || !r.data.device_code) throw new Error(tr_('outlook.unreachable'));
  var seconds = Number(r.data.expires_in) || 900;
  // The code to type is kept too, so an app that was reloaded meanwhile shows the same one again (testers 2.119.2).
  outlookSave_('OUTLOOK_PENDING', { device: r.data.device_code, until: Date.now() + seconds * 1000, code: r.data.user_code, url: r.data.verification_uri, wait: Number(r.data.interval) || 5 });
  return { code: r.data.user_code, url: r.data.verification_uri, seconds: seconds, wait: Number(r.data.interval) || 5 };
}

// Has the person finished on Microsoft's page? { state: 'waiting' | 'connected' | 'declined' | 'expired', outlook }.
function outlookConnectCheck() {
  var pending = outlookProp_('OUTLOOK_PENDING');
  if (!pending) return { state: outlookProp_('OUTLOOK_KEY') ? 'connected' : 'expired', outlook: outlookForApp_() };
  var r = outlookFetch_(OUTLOOK_LOGIN_ + 'token', { method: 'post', payload: {
    client_id: outlookClientId_(), grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: pending.device } });
  if (r.code === 200 && r.data.access_token && r.data.refresh_token) {
    outlookSave_('OUTLOOK_KEY', outlookKeyFrom_(r.data));
    outlookSave_('OUTLOOK_PENDING', null);
    var me = {};
    try { me = outlookGet_(OUTLOOK_GRAPH_ + '?$select=mail,userPrincipalName'); } catch (err) { /* connected all the same; the address is only shown */ }
    outlookSave_('OUTLOOK_STATE', { address: String(me.mail || me.userPrincipalName || '').toLowerCase(), since: Date.now(), lastOk: 0, problem: '' });
    // The app asks for a mail check right after this: a Gmail check of a moment ago must not hold back the first look here.
    PropertiesService.getScriptProperties().deleteProperty(EMAIL_SCAN_LAST_KEY_);
    return { state: 'connected', outlook: outlookForApp_() };
  }
  var error = String(r.data.error || '');
  if (error === 'authorization_declined' || error === 'access_denied') { outlookSave_('OUTLOOK_PENDING', null); return { state: 'declined', outlook: outlookForApp_() }; }
  if (error === 'expired_token' || error === 'bad_verification_code' || error === 'invalid_grant' || Date.now() > Number(pending.until)) {
    outlookSave_('OUTLOOK_PENDING', null);
    return { state: 'expired', outlook: outlookForApp_() };
  }
  // authorization_pending, slow_down, a hiccup: ask again
  return { state: 'waiting', outlook: outlookForApp_(), pending: pending.code ? { code: pending.code, url: pending.url,
    seconds: Math.max(0, Math.round((Number(pending.until) - Date.now()) / 1000)), wait: pending.wait || 5 } : null };
}

// Forgets the key. Entries already made stay; Microsoft's own list of apps is where the person withdraws the permission itself.
function outlookDisconnect() {
  outlookForget_();
  return { outlook: null };
}

// ---- Reading ----

// An Outlook message with the methods the bank rules use (GmailReader.gs). Its text is made from the HTML the way an HTML-only Gmail one is.
function outlookMessage_(row) {
  var full = row.body ? row : null;
  function body() {
    if (!full) full = outlookGet_(OUTLOOK_GRAPH_ + '/messages/' + encodeURIComponent(row.id) + '?$select=id,body');
    return full.body || {};
  }
  function isHtml() { return String(body().contentType || '').toLowerCase() === 'html'; }
  function person(p) { var e = (p && p.emailAddress) || {}; return (e.name ? '"' + String(e.name).replace(/"/g, '') + '" ' : '') + '<' + (e.address || '') + '>'; }
  return {
    getId: function () { return OUTLOOK_ID_PREFIX_ + row.id; },
    getSubject: function () { return gmailFixMojibake_(String(row.subject || '')); },
    getFrom: function () { return gmailFixMojibake_(person(row.from)); },
    getTo: function () { return (row.toRecipients || []).map(person).join(', '); },
    getDate: function () { return new Date(row.receivedDateTime); },
    getPlainBody: function () { var b = body(); return gmailFixMojibake_(isHtml() ? gmailHtmlToText_(b.content || '') : String(b.content || '')); },
    getBody: function () { return gmailFixMojibake_(String(body().content || '')); },
    getAttachments: function () { return []; }   // statement PDFs are not read from Outlook yet
  };
}

// One message by its app id ("ol:…"); gmailGetMessage_ sends those here.
function outlookGetMessage_(id) {
  return outlookMessage_(outlookGet_(OUTLOOK_GRAPH_ + '/messages/' + encodeURIComponent(String(id).slice(OUTLOOK_ID_PREFIX_.length)) +
    '?$select=id,subject,from,toRecipients,receivedDateTime,body'));
}

// The bank senders' messages of the last `days`, newest first. Only their headers are fetched: a text is downloaded when it must be read.
function outlookSearch_(senders, days) {
  var since = new Date(Date.now() - days * 86400000).toISOString().replace(/\.\d+Z$/, 'Z');
  var rows = [];
  for (var i = 0; i < senders.length; i += OUTLOOK_SENDERS_PER_CALL_) {
    var who = senders.slice(i, i + OUTLOOK_SENDERS_PER_CALL_).map(function (s) { return "from/emailAddress/address eq '" + String(s).replace(/'/g, "''") + "'"; });
    var url = OUTLOOK_GRAPH_ + '/messages?$select=id,subject,from,toRecipients,receivedDateTime&$top=50&$filter=' +
      encodeURIComponent('receivedDateTime ge ' + since + ' and (' + who.join(' or ') + ')');
    while (url && rows.length < OUTLOOK_MAX_) {
      var page = outlookGet_(url);
      rows = rows.concat(page.value || []);
      url = page['@odata.nextLink'] || '';
      if (url.indexOf('https://graph.microsoft.com/') !== 0) url = '';
    }
  }
  return rows.sort(function (a, b) { return String(b.receivedDateTime).localeCompare(String(a.receivedDateTime)); });
}

// Part of the normal scan (EmailParser.gs processEmails). A problem here is remembered on its own and never marks the Gmail check as broken.
function processOutlook_(handled, results, mc) {
  var state = outlookProp_('OUTLOOK_STATE');
  if (!state || state.problem === 'reconnect' || !outlookProp_('OUTLOOK_KEY')) return;
  // Since the last good check, like Gmail's window; the first one looks back the same few days a new copy does.
  var days = state.lastOk ? Math.min(EMAIL_LOOKBACK_MAX_DAYS_, Math.max(EMAIL_LOOKBACK_MIN_DAYS_, Math.ceil((Date.now() - state.lastOk) / 86400000) + 1)) : EMAIL_LOOKBACK_MIN_DAYS_;
  var problem = '';
  try {
    var senders = uniqueSenders_().map(function (s) { return String(s).toLowerCase(); }).filter(function (s) { return s.indexOf('@') !== -1; });
    outlookSearch_(senders, days).forEach(function (row) {
      var message = outlookMessage_(row);
      var id = message.getId();
      if (handled[id]) return;
      var sender = forwardAddressOf_(message.getFrom());
      if (senders.indexOf(sender) === -1) return;
      try {
        var c = mc.get();
        processOneMessage_(message, outlookRuleSender_(sender), results, c.ids, c.banks, c.paymentMethods, c.guessCtx);
        recordProcessedEmail_(id);
        handled[id] = true;
      } catch (err) {
        problem = 'failed';
        console.error('processOutlook_: ' + (err.outlook ? err.outlook + ' ' + err.status : err));
      }
    });
  } catch (err) {
    problem = err.outlook || 'failed';
    console.error('processOutlook_: ' + (err.outlook ? err.outlook + ' ' + err.status : err));
  }
  var now = outlookProp_('OUTLOOK_STATE');
  if (!now || now.since !== state.since) return;   // disconnected (or connected again) meanwhile
  now.problem = problem;
  if (!problem) now.lastOk = Date.now();
  outlookSave_('OUTLOOK_STATE', now);
}

// The address as the rules write it (they compare it exactly).
function outlookRuleSender_(address) {
  return uniqueSenders_().filter(function (s) { return String(s).toLowerCase() === address; })[0] || address;
}

// The same e-mail in both mailboxes (Outlook connected AND forwarding to Gmail). With an operation number the usual check finds it; without
// one, the reference is made from the message's id, which differs between mailboxes, so the two are matched here: same sender, amount and
// place, one from each mailbox, at most an hour apart. Remembered 6 hours, like MailRepeats.gs.
var OTHER_MAILBOX_RUN_ = {};
function isOtherMailboxCopy_(sender, fields, messageId, createdAt) {
  if (fields.externalId || !outlookProp_('OUTLOOK_STATE')) return false;
  var key = 'mailbox2:' + sha256Hex_([String(sender).toLowerCase(), fields.currency || '', fields.amount, fields.description || ''].join('|')).slice(0, 32);
  var at = new Date(String(createdAt)).getTime(), from = String(messageId).indexOf(OUTLOOK_ID_PREFIX_) === 0 ? 'o' : 'g';
  var seen = OTHER_MAILBOX_RUN_[key], cache = null;
  try { cache = CacheService.getScriptCache(); if (!seen) seen = JSON.parse(cache.get(key) || '[]'); } catch (err) { cache = null; }
  seen = seen || [];
  // Each copy answers for one e-mail only: two equal purchases, each in both mailboxes, stay two entries.
  var twin = seen.filter(function (s) { return s.f !== from && !s.used && Math.abs(s.t - at) <= 3600000; })[0];
  if (twin) twin.used = 1; else seen.push({ f: from, t: at });
  seen = seen.slice(-10);
  OTHER_MAILBOX_RUN_[key] = seen;
  if (cache) { try { cache.put(key, JSON.stringify(seen), 21600); } catch (err) { /* only the run's memory */ } }
  return !!twin;
}
