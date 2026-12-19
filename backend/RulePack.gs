/**
 * Rule pack: simple bank e-mail rules kept as DATA in a public file (docs/setup/rules.json for friends, docs/rules/email-rules.json for the
 * owner's copy) instead of code, so a new bank reaches every copy without an "Update my app".
 *
 * How it travels: the PHONE reads the public file (it already reads setup/pin.json the same way) and hands it to the person's OWN backend
 * through `setRulePack`; the backend checks it and keeps it in the Setting `rule_pack`. No outside-connection permission is needed.
 * `emailRules_()` is then "the rules written in code (EMAIL_RULES, always first) + the pack's rules".
 *
 * A pack can only DESCRIBE what a bank prints, never run anything: words the subject/body must contain, labels printed in front of values,
 * the kind of entry. There are no regular expressions and no code, so a file from the internet can neither hang a scan nor do anything but
 * read an e-mail. Complex rules (Yape, exchange houses) stay in EMAIL_RULES.
 *
 * The pack is public: it must hold nothing private. Validation refuses digit runs, e-mail addresses (except the bank's own `sender`) and links,
 * in EVERY string of the file, known field or not. A mistake in a known field refuses the WHOLE file and the last good pack stays; a rule that
 * uses a field this backend does not know yet (written for a newer backend) is skipped on its own and listed in the status, so a schema growing
 * later never blocks the other rules on a copy that has not updated.
 *
 * Moving a bank from code to the pack (specs/review-telegram-email.md § Rule pack, "Migration"): the pack rule is a TWIN of a code rule
 * (`replaces` = that rule's label). While it is a plain twin it only runs behind the code rules; `first: true` puts it in front, the code rule
 * stays behind it as the fallback. The scan tries the next matching rule when one cannot read an e-mail (readEmailWithRules_), so neither
 * order can lose an e-mail. `rulePackTwinCheck_` (owner's copy only) compares a twin with its code rule on the real mailbox.
 */

var RULE_PACK_SETTING_ = 'rule_pack';
var RULE_PACK_STATUS_SETTING_ = 'rule_pack_status';
var RULE_PACK_MAX_CHARS_ = 40000;       // a Settings cell holds 50,000
var RULE_PACK_MAX_RULES_ = 150;
var RULE_PACK_MAX_TEXT_ = 120;
var RULE_PACK_TYPES_ = ['expense', 'income', 'transfer', 'transferIfOwn'];
var RULE_PACK_RULE_KEYS_ = ['id', 'bank', 'sender', 'label', 'skip', 'cardIsDestination', 'accountByCurrency', 'fromByCurrency', 'first', 'replaces', 'type', 'subjectHas', 'subjectHasAny',
  'subjectEndsWith', 'subjectIs', 'bodyHas', 'bodyHasAny', 'amount', 'merchant', 'recipient', 'description', 'last4', 'to', 'externalId', 'accountName',
  // 2026-11-26 (twins of Plin, Yape, SIP "Enviar a celular", BCP "a otros bancos", Crecer Seguros): new keys ONLY, never a new meaning for an old
  // one, so an older backend skips just the rules that use them (rulePackNewerOnly_) and keeps the rest of the file.
  'rail', 'review', 'category', 'accountsOfBank',
  // 2026-12-13: `cardPayments: true` = this rule reads purchases that may be the payment of a card (`cardPayments` list, CardPayments.gs). An
  // older backend does not know that list, so it must skip the rule (in front it would count a card payment as a purchase).
  'cardPayments',
  // 2026-11-27: `cardName` {subjectAfter} = the card's product name, read from the subject after that word, picks the card when there are no digits.
  'cardName',
  // 2026-11-30: `paidFrom` {label, kind} = the digits of the person's account that paid a card bill (`cardIsDestination`): From.
  'paidFrom',
  // 2026-12-02: `toBank` {label} = the name of the bank the person's own money went to ("Banco destino Sip"), for `transferIfOwn`.
  'toBank',
  // 2026-12-18: `fee` {label, orLabel, totalLabel} = the bank's fee for the operation, saved as its own waiting "Bank fees" entry linked to
  // the main one (BCP transfers abroad). `totalLabel` = the line with what left the account; fee = that total minus the amount.
  'fee'];
var RULE_PACK_RAILS_ = ['yape', 'plin'];
var RULE_PACK_ADDRESS_ = /^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function rulePackEscape_(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Lower case without accents and with every run of spaces/line breaks as one space, so "débito" and "debito" are the same word and a
// phrase that wraps over two lines is still found. Used only for the "must contain" tests.
function rulePackFold_(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' '); }

// ---- validation ----

function rulePackText_(v, what, errors, opts) {
  opts = opts || {};
  if (typeof v !== 'string' || !v.trim()) { errors.push(what + ': needs text'); return false; }
  if (v.length > RULE_PACK_MAX_TEXT_) { errors.push(what + ': too long'); return false; }
  if (/[\u0000-\u001f]/.test(v)) { errors.push(what + ': control characters'); return false; }
  if (/\d{5,}/.test(v)) { errors.push(what + ': a long number (the file is public: words only)'); return false; }
  if (/@|:\/\/|https?:|www\./i.test(v) && !opts.address) { errors.push(what + ': an address or link (the file is public)'); return false; }
  return true;
}

function rulePackWords_(list, what, errors, max) {
  if (!Array.isArray(list) || !list.length || list.length > (max || 6)) { errors.push(what + ': a short list of words is needed'); return; }
  list.forEach(function (w, i) { rulePackText_(w, what + '[' + i + ']', errors); });
}

function rulePackLabel_(spec, what, errors) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) { errors.push(what + ': needs {label}'); return; }
  Object.keys(spec).forEach(function (k) { if (k !== 'label' && k !== 'orLabel') errors.push(what + ': unknown field ' + k); });
  rulePackText_(spec.label, what + '.label', errors);
  if (spec.orLabel !== undefined) rulePackText_(spec.orLabel, what + '.orLabel', errors);
}

function rulePackCheckRule_(r, where, errors, strict) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) { errors.push(where + ': not a rule'); return; }
  if (strict) Object.keys(r).forEach(function (k) { if (RULE_PACK_RULE_KEYS_.indexOf(k) === -1) errors.push(where + ': unknown field ' + k); });
  rulePackText_(r.id, where + '.id', errors);
  rulePackText_(r.bank, where + '.bank', errors);
  rulePackText_(r.label, where + '.label', errors);
  if (rulePackText_(r.sender, where + '.sender', errors, { address: true }) && !RULE_PACK_ADDRESS_.test(String(r.sender))) errors.push(where + '.sender: not an e-mail address in lower case');
  if (r.replaces !== undefined) rulePackText_(r.replaces, where + '.replaces', errors);
  if (r.subjectIs !== undefined) rulePackText_(r.subjectIs, where + '.subjectIs', errors);
  ['skip', 'cardIsDestination', 'first', 'accountByCurrency', 'fromByCurrency', 'review', 'cardPayments'].forEach(function (k) { if (r[k] !== undefined && typeof r[k] !== 'boolean') errors.push(where + '.' + k + ': true or false'); });
  ['subjectHas', 'subjectHasAny', 'bodyHas', 'bodyHasAny'].forEach(function (k) { if (r[k] !== undefined) rulePackWords_(r[k], where + '.' + k, errors); });
  if (r.subjectEndsWith !== undefined) rulePackText_(r.subjectEndsWith, where + '.subjectEndsWith', errors);
  // `rail` (2026-11-26): the money moved by Yape / Plin, so when the e-mail names no account it is the one the person linked to that rail.
  if (r.rail !== undefined && RULE_PACK_RAILS_.indexOf(r.rail) === -1) errors.push(where + '.rail: ' + RULE_PACK_RAILS_.join(' or '));
  // `accountsOfBank` (2026-11-26): like `accountByCurrency`, but the "<Bank> soles" / "<Bank> dolares" accounts of ANOTHER bank (Yape's money is BCP's).
  if (r.accountsOfBank !== undefined) rulePackText_(r.accountsOfBank, where + '.accountsOfBank', errors);
  // `category` (2026-11-26): a fixed category, by its name, else a second name, else the usual guess (Crecer Seguros -> "Credit card").
  if (r.category !== undefined) {
    if (!r.category || typeof r.category !== 'object' || Array.isArray(r.category)) errors.push(where + '.category: needs {name}');
    else {
      Object.keys(r.category).forEach(function (k) { if (k !== 'name' && k !== 'orName') errors.push(where + '.category: unknown field ' + k); });
      rulePackText_(r.category.name, where + '.category.name', errors);
      if (r.category.orName !== undefined) rulePackText_(r.category.orName, where + '.category.orName', errors);
    }
  }
  // A rule in front of the code rules with no words to match would take EVERY e-mail from its sender, including the kinds other rules read.
  if (r.first === true && !(r.subjectHas || r.subjectHasAny || r.subjectEndsWith || r.subjectIs || r.bodyHas || r.bodyHasAny)) errors.push(where + '.first: needs words to match');
  if (r.skip === true) return;   // an ignore rule needs only its match words

  if (RULE_PACK_TYPES_.indexOf(r.type) === -1) errors.push(where + '.type: one of ' + RULE_PACK_TYPES_.join(', '));
  if (r.type === 'transferIfOwn' && !r.recipient) errors.push(where + ': transferIfOwn needs a recipient label');
  if (r.amount !== undefined) {
    if (!r.amount || typeof r.amount !== 'object') errors.push(where + '.amount: needs {label} or {from}');
    else {
      Object.keys(r.amount).forEach(function (k) { if (k !== 'label' && k !== 'from' && k !== 'orLabel' && k !== 'codes') errors.push(where + '.amount: unknown field ' + k); });
      // `codes: true` (2026-12-18): the amount may also be written with the currency's code ("USD 1,000.00", BCP transfers abroad).
      if (r.amount.codes !== undefined && typeof r.amount.codes !== 'boolean') errors.push(where + '.amount.codes: true or false');
      if (r.amount.label !== undefined) rulePackText_(r.amount.label, where + '.amount.label', errors);
      if (r.amount.orLabel !== undefined) rulePackText_(r.amount.orLabel, where + '.amount.orLabel', errors);   // 2026-11-26: a second line to read it from
      if (r.amount.from !== undefined && ['body', 'subject'].indexOf(r.amount.from) === -1) errors.push(where + '.amount.from: body or subject');
    }
  }
  if (r.merchant !== undefined) {
    var m = r.merchant;
    if (!m || typeof m !== 'object') errors.push(where + '.merchant: needs {label} or {between}');
    else {
      Object.keys(m).forEach(function (k) { if (k !== 'label' && k !== 'between' && k !== 'text') errors.push(where + '.merchant: unknown field ' + k); });
      if (m.label !== undefined) rulePackText_(m.label, where + '.merchant.label', errors);
      if (m.text !== undefined) rulePackText_(m.text, where + '.merchant.text', errors);   // 2026-11-26: always the same shop
      if (m.between !== undefined) {
        if (!Array.isArray(m.between) || m.between.length !== 2) errors.push(where + '.merchant.between: [start, end]');
        else m.between.forEach(function (w, i) { rulePackText_(w, where + '.merchant.between[' + i + ']', errors); });
      }
    }
  }
  // The recipient (2026-11-26) may also say `initialOk` (the person's own name is printed with only the initial of the last surname, BCP's
  // "Eva Ramos T.") and `between` + `skipWords` (a name inside a sentence: Yape dollars' "Yapeaste $5.00 a Ana Lo*. Has hecho..."), or
  // `afterWord` instead of `skipWords` (2026-12-06: the name starts after the first word "a", however many words the amount takes). It keeps
  // its `label` even then (between wins), so an older backend sees only fields it does not know and skips just that rule.
  if (r.recipient !== undefined) {
    var rc = r.recipient;
    if (!rc || typeof rc !== 'object' || Array.isArray(rc)) errors.push(where + '.recipient: needs {label}');
    else {
      Object.keys(rc).forEach(function (k) { if (['label', 'orLabel', 'initialOk', 'between', 'skipWords', 'afterWord'].indexOf(k) === -1) errors.push(where + '.recipient: unknown field ' + k); });
      rulePackText_(rc.label, where + '.recipient.label', errors);
      if (rc.orLabel !== undefined) rulePackText_(rc.orLabel, where + '.recipient.orLabel', errors);
      if (rc.initialOk !== undefined && typeof rc.initialOk !== 'boolean') errors.push(where + '.recipient.initialOk: true or false');
      if (rc.between !== undefined) {
        if (!Array.isArray(rc.between) || rc.between.length !== 2) errors.push(where + '.recipient.between: [start, end]');
        else rc.between.forEach(function (w, i) { rulePackText_(w, where + '.recipient.between[' + i + ']', errors); });
      }
      if (rc.skipWords !== undefined && !(rc.skipWords === Math.floor(rc.skipWords) && rc.skipWords >= 0 && rc.skipWords <= 5)) errors.push(where + '.recipient.skipWords: 0 to 5');
      if (rc.afterWord !== undefined && !(typeof rc.afterWord === 'string' && /^\S{1,20}$/.test(rc.afterWord))) errors.push(where + '.recipient.afterWord: one word');
    }
  }
  if (r.fee !== undefined) {
    var fe = r.fee;
    if (!fe || typeof fe !== 'object' || Array.isArray(fe) || (fe.label === undefined && fe.totalLabel === undefined)) errors.push(where + '.fee: needs {label} or {totalLabel}');
    else {
      Object.keys(fe).forEach(function (k) { if (['label', 'orLabel', 'totalLabel'].indexOf(k) === -1) errors.push(where + '.fee: unknown field ' + k); });
      ['label', 'orLabel', 'totalLabel'].forEach(function (k) { if (fe[k] !== undefined) rulePackText_(fe[k], where + '.fee.' + k, errors); });
    }
  }
  if (r.externalId !== undefined) rulePackLabel_(r.externalId, where + '.externalId', errors);
  // `accountName` (2026-11-20): the label of the line that names the account the money left by its product name, no digits (SIP's
  // "Origen"); the scan picks the person's account whose name is in it.
  if (r.accountName !== undefined) rulePackLabel_(r.accountName, where + '.accountName', errors);
  if (r.cardName !== undefined) {
    if (!r.cardName || typeof r.cardName !== 'object' || Array.isArray(r.cardName)) errors.push(where + '.cardName: needs {subjectAfter}');
    else {
      Object.keys(r.cardName).forEach(function (k) { if (k !== 'subjectAfter') errors.push(where + '.cardName: unknown field ' + k); });
      if (rulePackText_(r.cardName.subjectAfter, where + '.cardName.subjectAfter', errors) && !/^[a-z]+$/i.test(r.cardName.subjectAfter)) errors.push(where + '.cardName.subjectAfter: one word');
    }
  }
  if (r.description !== undefined) {
    var d = r.description;
    if (!d || typeof d !== 'object') errors.push(where + '.description: needs {labels}');
    else {
      // 2026-11-26: `ownText` (the description when the money went to the person's own account), `orText` (when nothing could be read),
      // `spaceWords` ("ProteccionDeTarjetas" -> "Proteccion De Tarjetas"); `text` + `labels` = "<text> - <what the labels read>".
      Object.keys(d).forEach(function (k) { if (['labels', 'prefix', 'text', 'ownText', 'orText', 'spaceWords'].indexOf(k) === -1) errors.push(where + '.description: unknown field ' + k); });
      if (d.ownText !== undefined) rulePackText_(d.ownText, where + '.description.ownText', errors);
      if (d.orText !== undefined) rulePackText_(d.orText, where + '.description.orText', errors);
      if (d.spaceWords !== undefined && typeof d.spaceWords !== 'boolean') errors.push(where + '.description.spaceWords: true or false');
      if (d.labels !== undefined) rulePackWords_(d.labels, where + '.description.labels', errors, 3);
      if (d.prefix !== undefined) rulePackText_(d.prefix, where + '.description.prefix', errors);
      if (d.text !== undefined) rulePackText_(d.text, where + '.description.text', errors);
    }
  }
  // `to` (2026-11-17): the digits of the person's OWN account the money went to (a card paid from an account). Read like `last4`; the
  // scan turns it into the transfer's To, or keeps the entry an expense when no account of the person has those digits.
  if (r.to !== undefined) {
    var t = r.to;
    if (!t || typeof t !== 'object') errors.push(where + '.to: needs {label, kind}');
    else {
      Object.keys(t).forEach(function (k) { if (k !== 'label' && k !== 'kind' && k !== 'orLabel') errors.push(where + '.to: unknown field ' + k); });
      rulePackText_(t.label, where + '.to.label', errors);
      if (t.orLabel !== undefined) rulePackText_(t.orLabel, where + '.to.orLabel', errors);
      if (['card', 'masked', 'account', 'cci'].indexOf(t.kind) === -1) errors.push(where + '.to.kind: card, masked, account or cci');
    }
  }
  if (r.toBank !== undefined) {
    if (!r.toBank || typeof r.toBank !== 'object' || Array.isArray(r.toBank)) errors.push(where + '.toBank: needs {label}');
    else {
      Object.keys(r.toBank).forEach(function (k) { if (k !== 'label') errors.push(where + '.toBank: unknown field ' + k); });
      rulePackText_(r.toBank.label, where + '.toBank.label', errors);
    }
  }
  if (r.paidFrom !== undefined) {
    var pf = r.paidFrom;
    if (!pf || typeof pf !== 'object') errors.push(where + '.paidFrom: needs {label, kind}');
    else {
      Object.keys(pf).forEach(function (k) { if (k !== 'label' && k !== 'kind' && k !== 'orLabel') errors.push(where + '.paidFrom: unknown field ' + k); });
      rulePackText_(pf.label, where + '.paidFrom.label', errors);
      if (pf.orLabel !== undefined) rulePackText_(pf.orLabel, where + '.paidFrom.orLabel', errors);
      if (['card', 'masked', 'account'].indexOf(pf.kind) === -1) errors.push(where + '.paidFrom.kind: card, masked or account');
    }
  }
  if (r.last4 !== undefined) {
    var l = r.last4;
    if (!l || typeof l !== 'object') errors.push(where + '.last4: needs {label, kind}');
    else {
      Object.keys(l).forEach(function (k) { if (k !== 'label' && k !== 'kind' && k !== 'orLabel') errors.push(where + '.last4: unknown field ' + k); });
      rulePackText_(l.label, where + '.last4.label', errors);
      if (l.orLabel !== undefined) rulePackText_(l.orLabel, where + '.last4.orLabel', errors);
      if (['card', 'masked', 'account'].indexOf(l.kind) === -1) errors.push(where + '.last4.kind: card, masked or account');
    }
  }
}

// Every string anywhere in the file (known field or not, nested or not) is public: no long numbers, no addresses (only a rule's `sender` is one), no
// links, no control characters. Returns the first problem or ''.
function rulePackScan_(node, key, depth) {
  if (depth > 6) return 'too deep';
  if (typeof node === 'string') {
    if (node.length > RULE_PACK_MAX_TEXT_) return 'a text is too long';
    if (/[\u0000-\u001f]/.test(node)) return 'control characters';
    if (/\d{5,}/.test(node)) return 'a long number (the file is public: words only)';
    if (/:\/\/|https?:|www\./i.test(node)) return 'a link (the file is public)';
    if (/@/.test(node) && key !== 'sender') return 'an address (the file is public)';
    return '';
  }
  if (Array.isArray(node)) { for (var i = 0; i < node.length; i++) { var a = rulePackScan_(node[i], key, depth + 1); if (a) return a; } return ''; }
  if (node && typeof node === 'object') {
    var ks = Object.keys(node);
    for (var j = 0; j < ks.length; j++) { var b = rulePackScan_(node[ks[j]], ks[j], depth + 1); if (b) return b; }
  }
  return '';
}

// Parses and checks pack text. Returns { ok:true, pack, skipped:[ids] } or { ok:false, errors:[...] } (at most 8 messages). Never throws.
// opts.strict (the repo's tests, never a phone): an unknown field is an error too, so a typo in a field name is caught when the rule is written.
// A rule error that only means "written for a newer backend": an unknown field or an unknown choice (kind, type, amount source).
function rulePackNewerOnly_(err) {
  return /: unknown field |\.kind: |\.type: one of |\.amount\.from: /.test(String(err));
}

function rulePackValidate_(text, opts) {
  var strict = !!(opts && opts.strict);
  var errors = [];
  var raw = String(text === undefined || text === null ? '' : text);
  if (!raw.trim()) return { ok: false, errors: ['empty'] };
  if (raw.length > RULE_PACK_MAX_CHARS_) return { ok: false, errors: ['too big'] };
  var pack;
  try { pack = JSON.parse(raw); } catch (err) { return { ok: false, errors: ['not JSON'] }; }
  if (!pack || typeof pack !== 'object' || Array.isArray(pack)) return { ok: false, errors: ['not a pack'] };
  var scan = rulePackScan_(pack, '', 0);
  if (scan) return { ok: false, errors: [scan] };
  if (strict) Object.keys(pack).forEach(function (k) { if (k !== 'version' && k !== 'rules' && k !== 'pairs' && k !== 'cardPayments' && k !== 'repeats') errors.push('unknown field ' + k); });
  var pairs = rulePackCheckPairs_(pack.pairs, errors, strict);
  var cardPayments = rulePackCheckCardPayments_(pack.cardPayments, errors, strict);
  var repeats = rulePackCheckRepeats_(pack.repeats, errors, strict, pack.rules);
  if (typeof pack.version !== 'number' || Math.floor(pack.version) !== pack.version || pack.version < 1 || pack.version > 1000000) errors.push('version: a whole number');
  var kept = [], skipped = [];
  if (!Array.isArray(pack.rules)) errors.push('rules: a list is needed');
  else if (pack.rules.length > RULE_PACK_MAX_RULES_) errors.push('too many rules');
  else {
    var ids = {};
    pack.rules.forEach(function (r, i) {
      var where = 'rule ' + (i + 1);
      if (r && typeof r === 'object' && !Array.isArray(r) && !strict && Object.keys(r).some(function (k) { return RULE_PACK_RULE_KEYS_.indexOf(k) === -1; })) {
        skipped.push(typeof r.id === 'string' ? r.id.slice(0, 40) : where);   // written for a newer backend: this rule waits, the others load
        return;
      }
      // A rule whose only problems are things a NEWER backend knows (a field or kind it has not heard of, at any depth) waits on its own;
      // the others load (2026-11-21: one Interbank rule with a new `orLabel` made older backends refuse the WHOLE list, BCP credit-card rule
      // included). A real mistake or unsafe text still refuses the list, and the owner's strict check refuses both.
      var ruleErrors = [];
      rulePackCheckRule_(r, where, ruleErrors, strict);
      if (!strict && ruleErrors.length && ruleErrors.every(rulePackNewerOnly_)) { skipped.push(r && typeof r.id === 'string' ? r.id.slice(0, 40) : where); return; }
      ruleErrors.forEach(function (e) { errors.push(e); });
      if (r && typeof r.id === 'string') { if (ids[r.id]) errors.push(where + ': id used twice'); ids[r.id] = true; }
      kept.push(r);
    });
  }
  return errors.length ? { ok: false, errors: errors.slice(0, 8) } : { ok: true, pack: { version: pack.version, rules: kept, pairs: pairs, cardPayments: cardPayments, repeats: repeats }, skipped: skipped };
}

// Pairs (2026-11-05, owner's design): a shop that e-mails its own receipt AND a bank that e-mails the same charge. Both e-mails are read, and the
// scan joins them into ONE entry (EmailPairs.gs). A pair names the shop's sender and the words a bank e-mail's merchant contains for that shop:
//   { "id": "didi", "sender": "didi@pe.didiglobal.com", "merchantHas": ["didi"] }
// No pairs = nothing is joined. A pair with an unknown field (written for a newer backend) is left out on its own, like a rule.
var RULE_PACK_MAX_PAIRS_ = 20;
var RULE_PACK_PAIR_KEYS_ = ['id', 'sender', 'merchantHas'];

function rulePackCheckPairs_(list, errors, strict) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > RULE_PACK_MAX_PAIRS_) { errors.push('pairs: a short list is needed'); return []; }
  var kept = [], ids = {};
  list.forEach(function (p, i) {
    var where = 'pair ' + (i + 1);
    if (!p || typeof p !== 'object' || Array.isArray(p)) { errors.push(where + ': not a pair'); return; }
    var unknown = Object.keys(p).filter(function (k) { return RULE_PACK_PAIR_KEYS_.indexOf(k) === -1; });
    if (unknown.length) { if (strict) errors.push(where + ': unknown field ' + unknown[0]); return; }
    rulePackText_(p.id, where + '.id', errors);
    if (rulePackText_(p.sender, where + '.sender', errors, { address: true }) && !RULE_PACK_ADDRESS_.test(String(p.sender))) errors.push(where + '.sender: not an e-mail address in lower case');
    rulePackWords_(p.merchantHas, where + '.merchantHas', errors);
    if (typeof p.id === 'string') { if (ids[p.id]) errors.push(where + ': id used twice'); ids[p.id] = true; }
    kept.push({ id: p.id, sender: p.sender, merchantHas: p.merchantHas });
  });
  return kept;
}

// Card payments (2026-12-13, owner: "generalize the Diners Club rule to other banks"): paying a card bill with another bank's debit card
// makes that bank e-mail a PURCHASE whose shop is the card company. Each line names the card's bank (as the app names it) and the words the
// shop shows; such a purchase, from any bank, is the payment of that card, never an expense (CardPayments.gs):
//   { "id": "diners", "bank": "Diners", "merchantHas": ["diners club"] }
var RULE_PACK_MAX_CARD_PAYMENTS_ = 20;
var RULE_PACK_CARD_PAYMENT_KEYS_ = ['id', 'bank', 'merchantHas'];

function rulePackCheckCardPayments_(list, errors, strict) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > RULE_PACK_MAX_CARD_PAYMENTS_) { errors.push('cardPayments: a short list is needed'); return []; }
  var kept = [], ids = {};
  list.forEach(function (c, i) {
    var where = 'card payment ' + (i + 1);
    if (!c || typeof c !== 'object' || Array.isArray(c)) { errors.push(where + ': not a card payment'); return; }
    var unknown = Object.keys(c).filter(function (k) { return RULE_PACK_CARD_PAYMENT_KEYS_.indexOf(k) === -1; });
    if (unknown.length) { if (strict) errors.push(where + ': unknown field ' + unknown[0]); return; }
    rulePackText_(c.id, where + '.id', errors);
    rulePackText_(c.bank, where + '.bank', errors);
    rulePackWords_(c.merchantHas, where + '.merchantHas', errors);
    if (typeof c.id === 'string') { if (ids[c.id]) errors.push(where + ': id used twice'); ids[c.id] = true; }
    kept.push({ id: c.id, bank: c.bank, merchantHas: c.merchantHas });
  });
  return kept;
}

// Repeats (2026-12-14, owner: Interbank e-mailed one DiDi charge twice, two minutes apart): a rule whose bank may send the same e-mail
// again. A second e-mail of that rule with the same card digits, shop, currency and amount within `minutes` makes no entry (MailRepeats.gs):
//   { "rule": "interbank-pago-recurrente", "minutes": 10 }
// A list of its own (not a field on the rule), so an older backend ignores it and keeps reading the rule as before.
var RULE_PACK_MAX_REPEATS_ = 20;
var RULE_PACK_REPEAT_KEYS_ = ['rule', 'minutes'];

function rulePackCheckRepeats_(list, errors, strict, rules) {
  if (list === undefined) return [];
  if (!Array.isArray(list) || list.length > RULE_PACK_MAX_REPEATS_) { errors.push('repeats: a short list is needed'); return []; }
  var kept = [], seen = {};
  var ruleIds = Array.isArray(rules) ? rules.map(function (r) { return r && r.id; }) : [];
  list.forEach(function (x, i) {
    var where = 'repeat ' + (i + 1);
    if (!x || typeof x !== 'object' || Array.isArray(x)) { errors.push(where + ': not a repeat'); return; }
    var unknown = Object.keys(x).filter(function (k) { return RULE_PACK_REPEAT_KEYS_.indexOf(k) === -1; });
    if (unknown.length) { if (strict) errors.push(where + ': unknown field ' + unknown[0]); return; }
    rulePackText_(x.rule, where + '.rule', errors);
    if (typeof x.minutes !== 'number' || Math.floor(x.minutes) !== x.minutes || x.minutes < 1 || x.minutes > 60) errors.push(where + '.minutes: a whole number from 1 to 60');
    if (strict && typeof x.rule === 'string' && ruleIds.indexOf(x.rule) === -1) errors.push(where + '.rule: no rule with that id');
    if (typeof x.rule === 'string') { if (seen[x.rule]) errors.push(where + ': rule used twice'); seen[x.rule] = true; }
    kept.push({ rule: x.rule, minutes: x.minutes });
  });
  return kept;
}

// ---- compiling a rule into the shape the code rules have: { bank, sender, label, match(subject, body), extract(subject, body), ... } ----

function rulePackAllIn_(words, haystack) { return words.every(function (w) { return haystack.indexOf(rulePackFold_(w)) !== -1; }); }
function rulePackAnyIn_(words, haystack) { return words.some(function (w) { return haystack.indexOf(rulePackFold_(w)) !== -1; }); }

function rulePackCompile_(r) {
  var rule = { bank: r.bank, sender: r.sender, label: r.label, fromPack: true, packId: r.id };
  if (r.first === true) rule.first = true;
  if (r.replaces) rule.replaces = r.replaces;
  // `accountByCurrency: true` = when the e-mail names no account, the money left the account called "<Bank> soles" / "<Bank> dolares" (what the
  // welcome questions name a bank's accounts, and what BCP_ACCOUNTS spells out for BCP). Not a map: a public file never names a person's accounts.
  if (r.accountByCurrency === true) rule.accountByCurrency = { PEN: r.bank + ' soles', USD: r.bank + ' dolares' };
  if (r.accountsOfBank) rule.accountByCurrency = { PEN: r.accountsOfBank + ' soles', USD: r.accountsOfBank + ' dolares' };   // Yape: BCP_ACCOUNTS
  if (r.rail) rule.rail = r.rail;
  // `fromByCurrency: true` = an e-mail that names no account: the person's one account at the bank holding the payment's currency (2026-11-25).
  if (r.fromByCurrency === true) rule.fromByCurrency = true;
  if (r.skip === true) rule.skip = true;
  if (r.cardPayments === true) rule.cardPayments = true;
  if (r.cardIsDestination === true) rule.cardIsDestination = true;
  rule.match = function (subject, body) {
    var s = rulePackFold_(subject), b = rulePackFold_(body);
    if (r.subjectHas && !rulePackAllIn_(r.subjectHas, s)) return false;
    if (r.subjectHasAny && !rulePackAnyIn_(r.subjectHasAny, s)) return false;
    if (r.subjectIs && s.trim() !== rulePackFold_(r.subjectIs).trim()) return false;
    if (r.subjectEndsWith && s.trim().slice(-rulePackFold_(r.subjectEndsWith).length) !== rulePackFold_(r.subjectEndsWith)) return false;
    if (r.bodyHas && !rulePackAllIn_(r.bodyHas, b)) return false;
    if (r.bodyHasAny && !rulePackAnyIn_(r.bodyHasAny, b)) return false;
    return true;
  };
  if (r.skip === true) { rule.extract = function () { return null; }; return rule; }
  rule.extract = function (subject, body) {
    var amountText = r.amount && r.amount.from === 'subject' ? subject
      : (r.amount && r.amount.label ? (afterLabel_(body, rulePackEscape_(r.amount.label))
        || (r.amount.orLabel ? afterLabel_(body, rulePackEscape_(r.amount.orLabel)) : null) || body) : body);
    var readAmount = function (text) { return r.amount && r.amount.codes ? amountWithCode_(text) : extractAmount_(text); };
    var amt = readAmount(amountText);
    if (!amt) return null;
    var merchant = null;
    if (r.merchant && r.merchant.label) merchant = afterLabel_(body, rulePackEscape_(r.merchant.label));
    else if (r.merchant && r.merchant.between) {
      var mm = body.match(new RegExp(rulePackEscape_(r.merchant.between[0]) + '\\s*([^\\n]+?)\\s*' + rulePackEscape_(r.merchant.between[1]), 'i'));
      merchant = mm ? mm[1].trim() : null;
    } else if (r.merchant && r.merchant.text) merchant = r.merchant.text;
    // `orLabel` (2026-11-20): a second wording of the same line, for a bank that sends two layouts (Interbank).
    var labelled = function (spec) {
      return afterLabel_(body, rulePackEscape_(spec.label)) || (spec.orLabel ? afterLabel_(body, rulePackEscape_(spec.orLabel)) : null);
    };
    // `between` (2026-11-26): a name inside a sentence, after `skipWords` words (the amount and "a" in "Yapeaste $5.00 a Ana Lo*. Has hecho").
    // `afterWord` (2026-12-06): line breaks count as spaces and the name starts after the first word equal to it.
    var inSentence = function (spec) {
      var flat = spec.afterWord ? body.replace(/\s+/g, ' ') : body;
      var mm = flat.match(new RegExp(rulePackEscape_(spec.between[0]) + '\\s+([^\\n]+?)\\s*' + rulePackEscape_(spec.between[1]), 'i'));
      if (!mm) return null;
      var all = mm[1].trim().split(/\s+/), from = spec.skipWords || 0;
      if (spec.afterWord) {
        var at = all.map(function (w) { return w.toLowerCase(); }).indexOf(spec.afterWord.toLowerCase(), 1);
        if (at === -1) return null;
        from = at + 1;
      }
      var words = all.slice(from).join(' ').replace(/\.$/, '');
      return words ? cleanText_(words) : null;
    };
    var recipient = r.recipient ? (r.recipient.between ? inSentence(r.recipient) : labelled(r.recipient)) : null;
    var d = r.description || {};
    var description = null;
    if (d.labels) {
      description = d.labels.map(function (l) { return afterLabel_(body, rulePackEscape_(l)); }).filter(Boolean).join(' - ') || null;
      if (description && d.spaceWords) description = description.replace(/([a-z])([A-Z])/g, '$1 $2');
      if (d.text) description = description ? d.text + ' - ' + description : d.text;   // "Crecer Seguros - Proteccion De Tarjetas"
    } else if (d.text) description = d.text;
    else description = merchant || recipient;
    if (description && d.prefix) description = d.prefix + description;
    if (!description && d.orText) description = d.orText;
    var digitsAfter = function (spec) {
      var first = digitsAfterLabel(spec, spec.label);
      return first || (spec.orLabel ? digitsAfterLabel(spec, spec.orLabel) : null);
    };
    var digitsAfterLabel = function (spec, label) {
      spec = { kind: spec.kind, label: label };
      if (spec.kind === 'cci') return cciAccountLast4_(body, rulePackEscape_(spec.label));
      return spec.kind === 'account'
        ? extractAccountLast4_(body, rulePackEscape_(spec.label))
        : (spec.kind === 'masked'
          ? lastFourAfter_(body, rulePackEscape_(spec.label))
          : extractLast4_(afterLabel_(body, rulePackEscape_(spec.label)) || body));
    };
    var last4 = r.last4 ? digitsAfter(r.last4) : null;
    var toLast4 = null;
    // A rule that names the destination cannot read the e-mail without it; for `transferIfOwn` the destination is read only when it is the
    // person's own (below), and an e-mail without it is still read.
    if (r.to && r.type !== 'transferIfOwn') { toLast4 = digitsAfter(r.to); if (!toLast4) return null; }
    var fields = { type: r.type, amount: amt.amount, currency: amt.currency, description: description, last4: last4,
      externalId: r.externalId ? afterLabel_(body, rulePackEscape_(r.externalId.label)) : null };
    if (toLast4) fields.toLast4 = toLast4;
    var cciOf = function (spec) {   // a CCI's own last 4 (AccountCci.gs): the account whose interbank code ends that way comes first
      return spec && spec.kind === 'cci' ? (cciLast4_(body, rulePackEscape_(spec.label)) || (spec.orLabel ? cciLast4_(body, rulePackEscape_(spec.orLabel)) : null)) : null;
    };
    if (toLast4) { var toCci = cciOf(r.to); if (toCci) fields.toCci = toCci; }
    if (r.merchant) fields.merchant = merchant;   // like the code rules: a transfer names no merchant
    if (r.review === true && r.type !== 'transferIfOwn') fields.needsReview = true;   // always waits in Needs review (Yape), like the code rules say it
    if (r.category) { fields.defaultCategory = r.category.name; if (r.category.orName) fields.defaultCategoryAlt = r.category.orName; }
    if (r.type === 'transferIfOwn') {
      // `initialOk`: BCP prints the person's own name with only the last surname's initial ("Eva Ramos T."), as its code rule reads it.
      var own = r.recipient.initialOk ? (!!recipient && isOwnNameWithInitial_(recipient)) : isOwnAccount_(recipient);
      if (own && d.ownText) fields.description = d.ownText;   // "Plin (propio)" 
      fields.type = own ? 'transfer' : 'expense';
      fields.needsReview = !own;   // spelled out for an own-account transfer too (false), exactly like the code rules: the twin check found the difference on the owner's real mail
      var ownTo = own && r.to ? digitsAfter(r.to) : null;
      if (ownTo) { fields.toLast4 = ownTo; fields.toOwnAlways = true; var ownCci = cciOf(r.to); if (ownCci) fields.toCci = ownCci; }   // the person's own account: a transfer even when the app lacks it
      var ownToBank = own && r.toBank ? afterLabel_(body, rulePackEscape_(r.toBank.label)) : null;
      if (ownToBank) { fields.toBankName = ownToBank; fields.toOwnAlways = true; }
      // Interbank only (2026-11-23): no name, only the destination's account number, maybe one of the person's own Interbank accounts.
      // Same as the code rule, so the twins keep reading alike; the scan decides (emailOwnDestination_).
      // Only for a rule that names a destination account (the Plin twin has none, and its code rule never looks).
      var ownMaybe = !own && r.to && r.bank === 'Interbank' ? interbankDestAccountLast4_(body, rulePackEscape_(r.recipient.label)) : null;
      if (ownMaybe) fields.toIfOwnLast4 = ownMaybe;
    }
    if (r.accountName) fields.accountName = afterLabel_(body, rulePackEscape_(r.accountName.label));
    if (r.cardName) fields.cardName = subjectCardName_(subject, r.cardName.subjectAfter);
    if (r.paidFrom) { var paidFrom = digitsAfter(r.paidFrom); if (paidFrom) fields.fromLast4 = paidFrom; }
    if (r.fee) { var fee = rulePackFee_(r.fee, body, amt, readAmount); if (fee) fields.fee = fee; }
    return fields;
  };
  return rule;
}

// An amount written with a sign (S/, $, US$) or with the currency's code before or after the number ("USD 1,000.00", "1000.00 USD").
function amountWithCode_(text) {
  var signed = extractAmount_(text);
  if (signed) return signed;
  var m = String(text || '').match(/\b(USD|PEN)\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*(USD|PEN)\b/i);
  if (!m) return null;
  var amount = parseFloat(String(m[2] || m[3]).replace(/,/g, ''));
  return amount > 0 ? { amount: amount, currency: String(m[1] || m[4]).toUpperCase() } : null;
}

// The fee of a pack rule's operation (`fee`), or 0. From the total that left the account minus the amount when that total is in the same
// currency, else from the fee's own line. Never more than the amount itself (a misread line must not make a fee bigger than the transfer).
function rulePackFee_(spec, body, amt, readAmount) {
  var line = function (label) { return label ? afterLabel_(body, rulePackEscape_(label)) : null; };
  var fee = 0;
  var total = spec.totalLabel ? readAmount(line(spec.totalLabel)) : null;
  if (total && total.currency === amt.currency && total.amount >= amt.amount) fee = Math.round((total.amount - amt.amount) * 100) / 100;
  else {
    var own = readAmount(line(spec.label)) || readAmount(line(spec.orLabel));
    if (own && own.currency === amt.currency) fee = own.amount;
  }
  return fee > 0 && fee < amt.amount ? fee : 0;
}

// ---- storage ----

var rulePackCache_ = { raw: null, rules: [], pairs: [], cardPayments: [], repeats: [] };

function rulePackLoad_() {
  var raw = '';
  try { raw = String(getSettingsMap()[RULE_PACK_SETTING_] || ''); } catch (err) { raw = ''; }
  if (rulePackCache_.raw === raw) return rulePackCache_;
  var rules = [], pairs = [], cardPayments = [], repeats = [];
  if (raw) {
    var v = rulePackValidate_(raw);   // checked again on every read: a hand-edited Settings cell can never reach the reader unchecked
    if (v.ok) { rules = v.pack.rules.map(rulePackCompile_); pairs = v.pack.pairs || []; cardPayments = v.pack.cardPayments || []; repeats = v.pack.repeats || []; }
  }
  rulePackCache_ = { raw: raw, rules: rules, pairs: pairs, cardPayments: cardPayments, repeats: repeats };
  return rulePackCache_;
}

function rulePackRules_() { return rulePackLoad_().rules; }
function rulePackPairs_() { return rulePackLoad_().pairs; }
function rulePackCardPayments_() { return rulePackLoad_().cardPayments || []; }
function rulePackRepeats_() { return rulePackLoad_().repeats || []; }

// Every rule the app can read an e-mail with: the ones written in code first (they keep winning), then the pack's.
// A pack rule marked `first` (a twin whose code rule has been proven identical) goes in front of the code rules, which stay behind it as the fallback.
function emailRules_() {
  var pack = rulePackRules_();
  // A rule that relies on the card-payment list never goes in front without it (it would read a card payment as a purchase).
  var noCardPayments = !rulePackCardPayments_().length;
  var inFront = function (r) { return r.first && !(r.cardPayments && noCardPayments); };
  return pack.filter(inFront).concat(EMAIL_RULES, pack.filter(function (r) { return !inFront(r); }));
}

function rulePackStatus_() {
  var st = {};
  try { st = JSON.parse(String(getSettingsMap()[RULE_PACK_STATUS_SETTING_] || '{}')) || {}; } catch (err) { st = {}; }
  return { version: Number(st.version) || 0, count: Number(st.count) || 0, at: String(st.at || ''), error: String(st.error || ''), skipped: Array.isArray(st.skipped) ? st.skipped : [] };
}

// The door: the phone hands over the public file's text. A refused file leaves the stored pack as it was.
function setRulePack(p) {
  var text = String((p && p.text) || '');
  var v = rulePackValidate_(text);
  var now = Utilities.formatDate(new Date(), 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
  var old = rulePackStatus_();
  if (!v.ok) {
    setSetting_(RULE_PACK_STATUS_SETTING_, JSON.stringify({ version: old.version, count: old.count, at: old.at, error: v.errors.join('; ').slice(0, 300), tried: now }));
    throw codedError_('rule_pack_refused', 'Rule pack refused: ' + v.errors.join('; '));
  }
  setSetting_(RULE_PACK_SETTING_, JSON.stringify(v.pack));
  setSetting_(RULE_PACK_STATUS_SETTING_, JSON.stringify({ version: v.pack.version, count: v.pack.rules.length, at: now, error: '', skipped: v.skipped.slice(0, 8) }));
  return { version: v.pack.version, count: v.pack.rules.length, skipped: v.skipped.length };
}

// ---- twin check: does a pack twin read the REAL mailbox like the code rule it replaces? (owner's copy only, read-only, helper key) ----
// For every pack rule with `replaces` (the label of a code rule of the same sender) it reads the last `days` days of that sender's mail and counts:
// both match and read the same fields / read different fields (which fields), only the code rule matches (the twin would miss it), only the twin
// matches (it would read something the code rule leaves alone, and says which code rule it would take it from). Nothing is changed.
// What it returns holds no amount, name or number: field NAMES, counts, and the subject's wording with its digits hidden.
function rulePackTwinCheck_(p) {
  if (isFriendCopy_()) throw codedError_('twin_not_here', 'This check runs on the owner\'s copy only.');
  var days = Math.max(1, Math.min(90, Math.floor(Number((p || {}).days) || 30)));
  var twins = rulePackRules_().filter(function (r) { return r.replaces; });
  var report = { days: days, twins: [] };
  var bySender = {};
  twins.forEach(function (t) { (bySender[t.sender] = bySender[t.sender] || []).push(t); });
  Object.keys(bySender).forEach(function (sender) {
    var messages = gmailSearchMessages_('from:' + sender + ' newer_than:' + days + 'd', { max: 200 });
    bySender[sender].forEach(function (twin) {
      var code = EMAIL_RULES.filter(function (r) { return r.sender === sender && r.label === twin.replaces; })[0];
      var row = { id: twin.packId, replaces: twin.replaces, codeRuleFound: !!code, emails: 0, both: 0, identical: 0, different: 0, onlyCode: 0, onlyTwin: 0, fieldsDiffering: {}, ruleAttributesDiffering: [], examples: [],
        codeIgnores: 0, cardPayments: 0 };
      if (code) {
        // What the rule says about the entry besides the fields it reads (which bank, which account when the e-mail names none, a card-bill payment...)
        ['bank', 'cardIsDestination', 'skip', 'rail', 'exchange', 'accountByCurrency', 'fromByCurrency'].forEach(function (k) {
          var x = code[k] === undefined ? null : code[k], y = twin[k] === undefined ? null : twin[k];
          if (JSON.stringify(x) !== JSON.stringify(y)) row.ruleAttributesDiffering.push(k);
        });
        messages.forEach(function (m) {
          var subject = m.getSubject(), body = m.getPlainBody();
          var codeMatches = !!code.match(subject, body), twinMatches = !!twin.match(subject, body);
          if (!codeMatches && !twinMatches) return;
          row.emails++;
          // An e-mail ANOTHER code rule ignores in front of this one (Interbank's "Diners Club" purchase): in front, the twin would read it
          // unless the card-payment list (CardPayments.gs) turns it back into a card payment. Counted so a flip to `first` is judged on it.
          if (twinMatches) {
            var codeWinner = EMAIL_RULES.filter(function (r) { return r.sender === sender && r.match(subject, body); })[0];
            if (codeWinner && codeWinner !== code && codeWinner.skip) {
              row.codeIgnores++;
              var read = twin.skip ? null : twin.extract(subject, body);
              if (read && cardPaymentLineFor_(read, twin.bank)) row.cardPayments++;
              else if (row.examples.length < 5) row.examples.push({ kind: 'ignored by another code rule, the twin would read it', subject: unreadSubjectShape_(subject, body), wouldTakeFrom: codeWinner.label });
            }
          }
          var shape = unreadSubjectShape_(subject, body);
          if (codeMatches && twinMatches) {
            row.both++;
            var a = code.skip ? null : code.extract(subject, body), b = twin.skip ? null : twin.extract(subject, body);
            var differing = rulePackDiffFields_(a, b);
            if (!differing.length) row.identical++;
            else {
              row.different++;
              differing.forEach(function (f) { row.fieldsDiffering[f] = (row.fieldsDiffering[f] || 0) + 1; });
              // The shape of each differing text (letters x, digits 0; 2026-12-06), so a difference can be understood without names or amounts.
              var shapes = {};
              differing.forEach(function (f) {
                if (a && b && (typeof a[f] === 'string' || typeof b[f] === 'string')) shapes[f] = [rulePackShape_(a[f]), rulePackShape_(b[f])];
              });
              if (row.examples.length < 5) row.examples.push({ kind: 'different', subject: shape, fields: differing, shapes: shapes });
            }
          } else if (codeMatches) {
            row.onlyCode++;
            if (row.examples.length < 5) row.examples.push({ kind: 'only code rule', subject: shape });
          } else {
            row.onlyTwin++;
            var taken = EMAIL_RULES.filter(function (r) { return r.sender === sender && r.match(subject, body); })[0];
            if (row.examples.length < 5) row.examples.push({ kind: 'only twin', subject: shape, wouldTakeFrom: taken ? taken.label : '(no code rule matches it)' });
          }
        });
      }
      report.twins.push(row);
    });
  });
  return report;
}

// A text with every letter shown as x and every digit as 0 (null stays null): what the twin check reports about a differing value.
function rulePackShape_(v) {
  if (v === null || v === undefined) return null;
  return String(v).replace(/[0-9]/g, '0').replace(/[^\s0-9.,:;!?¡¿*()\/$%&+'"-]/g, 'x');
}

// The names of the fields on which two readings differ (null = could not read). A missing field and null count as the same.
function rulePackDiffFields_(a, b) {
  if (!a && !b) return [];
  if (!a || !b) return ['(one rule could not read it)'];
  var out = [];
  var keys = {};
  Object.keys(a).forEach(function (k) { keys[k] = true; });
  Object.keys(b).forEach(function (k) { keys[k] = true; });
  Object.keys(keys).forEach(function (k) {
    var x = a[k] === undefined ? null : a[k], y = b[k] === undefined ? null : b[k];
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(k);
  });
  return out;
}
