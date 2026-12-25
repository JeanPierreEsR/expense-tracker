/**
 * Typed transactions: ONE building block for WhatsApp and Telegram (owner, 2026-11-16: "both should work as similarly as
 * possible"). specs/review-telegram-email.md § Typed transactions.
 *
 * A message that starts with an amount is a new transaction ("25 almuerzo", "S/ 12.50 taxi", "USD 10 Netflix",
 * "ingreso 1500 sueldo"): amount and description need no comma; every other field goes after a comma with the reply keywords
 * of the Telegram engine ("25 almuerzo, account Interbank, category restaurants, date 2026-11-14"), applied by the same engine
 * (applyEditCommand_), so the same rules decide: everything applied and nothing missing -> confirmed; otherwise it waits and the
 * answer says why. A pasted bank or Yape notice is read with the e-mail rules instead (its commas are not keywords).
 *
 * Reading a message, in order:
 *   1. the bank e-mail rules (EmailParser.gs + the rule pack): a pasted notice is read exactly like the e-mail. A rule that
 *      matches on its sender alone (it matches an empty text) is never used: a message has no sender address.
 *   2. a typed line (typedReadLine_).
 * The entry lands as a WAITING entry (principle 6), source "whatsapp" or "telegram", until the keywords confirm it. A bank notice
 * keeps the bank's operation number as its id, so the bank's own e-mail for the same payment is not saved a second time.
 */

// True when this text is a new transaction (an amount first, or a bank notice), not an edit or a word for the last message.
function typedIsNewEntry_(text) {
  return !!typedReadLine_(text, homeCurrency_()) || !!typedReadByRules_(text);
}

// The building block: save the transaction, then apply the comma keywords through the engine. Returns saveTypedEntry_'s answer
// plus `editMessage` (the engine's note: what could not be applied, why it is not confirmed; '' when all is well). The caller
// clears telegramTagAskAfter_ before and reads it after (a confirmed entry may ask about its tags).
function newTypedEntry_(payload, source) {
  var text = String(payload.text || '');
  var parts = !text.trim() || typedReadByRules_(text) ? [text] : splitEditCommands_(text);
  var first = payload;
  if (parts.length > 1) {
    first = {};
    Object.keys(payload).forEach(function (k) { first[k] = payload[k]; });
    first.text = parts[0];
  }
  // "loan Ana 36.60" / "préstamo a Ana 50" / "loan from Ana 100": a loan, not a purchase (owner, 2026-12-02). Saved like any typed
  // line, then turned into the loan with the same conversion as the reply words.
  var loan = parts[0] === text && typedReadByRules_(text) ? null : typedLoanWords_(parts[0]);
  if (loan) {
    first = {};
    Object.keys(payload).forEach(function (k) { first[k] = payload[k]; });
    first.text = (loan.incoming ? 'ingreso ' : '') + parts[0];
  }
  var r = saveTypedEntry_(first, source);
  // A question about the amount (CompanyBot.gs) stays open: the whole message is kept, its comma words included. Busy: kept too, to answer again.
  if (r.askAmount || (r.busy && payload.answer)) {
    botAmountAskKeep_(payload, source, parts[0], (r.askAmount && r.askAmount.list) || null);
    r.askingAmount = true;
  }
  r.editMessage = r.coNote || '';   // a company copy's notes under the card (CompanyBot.gs)
  if (loan && r.saved && r.entry) return typedLoanFinish_(r, loan, parts.slice(1));
  if (!r.saved || !r.entry || parts.length < 2) return r;
  var res = applyEditCommand_(r.entry.id, parts.slice(1).join(', '));
  r.entry = getEntryById_(r.entry.id) || r.entry;
  if (res.categoryName) r.categoryName = res.categoryName;
  r.editMessage = [r.coNote || '', res.message || ''].filter(function (m) { return m; }).join('\n\n');
  if (r.entry.status === 'confirmed') r.reply = tr_('whatsapp.savedConfirmed', { amount: formatAmountText_(r.entry.amount, r.entry.currency), what: r.entry.description });
  if (r.editMessage) r.reply += '\n\n' + r.editMessage;
  return r;
}

// "loan …" / "préstamo …" at the start of a typed line: { incoming } (money that came in: "loan from Ana", "préstamo de Ana"), or null.
var TYPED_LOAN_RE_ = /^(?:(?:convert\s+to|convertir\s+en)\s+)?(?:loan|pr[eé]stamo)\s+(?:(from|de|desde|to|a|para|hacia)\s+)?/i;
function typedLoanWords_(line) {
  var m = TYPED_LOAN_RE_.exec(String(line || '').trim());
  if (!m || !typedReadLine_(line, homeCurrency_())) return null;
  return { incoming: !!m[1] && /^(?:from|de|desde)$/i.test(m[1]) };
}

// The friend named in a typed loan's description ("Loan Ana Lopez", "Préstamo a Ana por la cena"): the longest run of words
// right after the loan word that is one friend. null when none is.
function typedLoanFriend_(description) {
  var words = String(description || '').replace(/^ingreso\s+/i, '').replace(TYPED_LOAN_RE_, '').trim().split(/\s+/);
  for (var n = words.length; n > 0; n--) {
    var f = fuzzyFindFriend_(words.slice(0, n).join(' '));
    if (f) return { friend: f, text: words.slice(0, n).join(' ') };
  }
  return { friend: null, text: words.join(' ') };
}

// After a typed loan was saved as a waiting entry: the comma keywords (kept waiting), then the conversion. Converted: no card is
// sent (entry null), the reply says who owes whom. Not converted (unknown friend, a refusal): the waiting card, with the reason.
function typedLoanFinish_(r, loan, edits) {
  if (edits.length) {
    var er = applyEditCommand_(r.entry.id, edits.join(', '), { keepWaiting: true });
    if (er.failed) {
      r.entry = getEntryById_(r.entry.id) || r.entry;
      r.editMessage = er.message + '\n\n' + tr_('bot.debtNotDone');
      r.reply += '\n\n' + r.editMessage;
      return r;
    }
  }
  var who = typedLoanFriend_(r.entry.description);
  var res = who.text || who.friend ? applyTerminalReviewAction_(r.entry.id, 'loan', who.text, who.friend) : { message: tr_('bot.needFriend') };
  // A name no friend has ("loan o 10"): a bot that can show buttons asks "Which one?" with the friend list under the card
  // (askFriend; testers 2.94.2). r.reply keeps the plain words for a door with no buttons (WhatsApp capture only).
  if (!who.friend && who.text && !res.removed && res.message === tr_('bot.unknownFriend', { name: String(who.text).trim() })) r.askFriend = { name: String(who.text).trim() };
  if (res.removed) {
    r.entry = null;
    r.converted = true;
    r.reply = res.message;
    return r;
  }
  r.entry = getEntryById_(r.entry.id) || r.entry;
  if (r.askFriend) {   // the friend list's own heading says it; the plain words stay in the one-line reply
    r.reply += '\n\n' + [r.editMessage, res.message || ''].filter(function (m) { return m; }).join('\n\n');
    return r;
  }
  r.editMessage = [r.editMessage, res.message || ''].filter(function (m) { return m; }).join('\n\n');
  if (r.editMessage) r.reply += '\n\n' + r.editMessage;
  return r;
}

// ---- reading ----

// Pure-ish: { rule, fields } from the bank rules, or null.
function typedReadByRules_(text) {
  var rules = emailRules_();
  for (var i = 0; i < rules.length; i++) {
    var r = rules[i];
    if (r.skip || r.exchange || r.amazonShipment) continue;
    var senderOnly = false;
    try { senderOnly = !!r.match('', ''); } catch (err) { senderOnly = false; }
    if (senderOnly) continue;
    try {
      if (!r.match(text, text)) continue;
      var fields = r.extract(text, text);
      if (fields && Number(fields.amount) > 0) return { rule: r, fields: fields };
    } catch (err) { /* a rule that cannot read this text: try the next */ }
  }
  return null;
}

var TYPED_INCOME_WORDS_ = /^(?:ingreso|income|cobr[eé]|cobro|recib[ií]|\+)\s*/i;
var TYPED_PAID_ME_ = /(?:^|\s)(?:paid me|sent me|gave me back|paid me back|me pag[oó]|me yape[oó]|me pline[oó]|me devolvi[oó]|me transfiri[oó]|me deposit[oó]|me envi[oó])(?=\s|$|[,.])/i;
// The friend a "paid me" line is about, when they owe you in its currency (testers 2.69.2: the card should offer the repayment at
// once, not leave it for a second step). The words before "paid me" are the name ("Elmer paid me 37", "Elmer Quispe me yapeó 20");
// else a friend named in full anywhere in the line. null when nobody matches or they owe you nothing.
function paidMeFriend_(entry) {
  if (!entry || entry.status !== 'pending' || entry.type !== 'income') return null;
  var text = String(entry.description || '');
  var m = TYPED_PAID_ME_.exec(text);
  if (!m) return null;
  var before = text.slice(0, m.index).replace(/[\d.,]+/g, ' ').replace(/\s+/g, ' ').trim();
  var friend = before ? fuzzyFindFriend_(before) : null;
  if (!friend) {
    var named = twinFriendsNamed_(text);
    if (named.length === 1) friend = getAllRows('Friends').find(function (f) { return searchNormalize_(f.name) === named[0]; }) || null;
  }
  if (!friend || friend.trip_id) return null;
  return repayChoiceInfo_(entry, friend.id, 'they_owe_me').owed ? friend : null;
}

var TYPED_CURRENCY_WORDS_ = { soles: 'PEN', sol: 'PEN', 'dólares': 'USD', dolares: 'USD', 'dólar': 'USD', dolar: 'USD', euros: 'EUR', euro: 'EUR' };

// Pure: a typed line → { type, amount, currency, description } or null. home = the main currency.
function typedReadLine_(text, home) {
  var s = String(text || '').replace(/\s+/g, ' ').trim();
  // A date on its own ("31/02/2026", "15-11", "2026-11-15") is not a purchase of 31 (found 2026-11-16). "15.50" stays an amount.
  if (/^\d{1,4}[\/-]\d{1,2}(?:[\/.-]\d{2,4})?$|^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(s)) return null;
  var type = 'expense';
  var inc = TYPED_INCOME_WORDS_.exec(s);
  if (inc) { type = 'income'; s = s.slice(inc[0].length); }
  // Someone paying YOU, said anywhere in the line ("Elmer paid me 37", "Ana me yapeó 20"): money received (testers 2.68.2: it
  // was saved as an expense, and "repayment Elmer" then went the wrong way). The words stay in the description.
  else if (TYPED_PAID_ME_.test(s)) type = 'income';
  var num = /\d[\d.,]*/.exec(s);
  if (!num) return null;
  var glued = false;
  // Description first ("almuerzo con Lucia, Mia 40", "taxi a Miraflores 2 personas 15", "menu 2x1 pizza S/ 35"; owner,
  // 2026-11-16): the amount is the LAST number standing on its own (a sign before it is fine; "2x1" is not one). When the
  // message starts with the amount (or a sign / code and the amount: "S/ 12.50 taxi", "USD 10 Netflix"), that first number is it.
  if (!/^(?:(?:S\/\.?|US\$|\$|€|£|[A-Za-z]{3})\s*)?\d/.test(s)) {
    var re = /(^|\s)((?:S\/\.?|US\$|\$|€|£)\s?)?(\d[\d.,]*)(?=\s|$)/g, m, last = null;
    while ((m = re.exec(s))) {
      var at = m.index + m[1].length + (m[2] ? m[2].length : 0);
      last = { index: at, 0: m[3] };
    }
    if (last) num = last;
    else glued = true;   // no number stands on its own: the first one, glued to other signs ("(~85)"), is only a guess
  }
  var token = num[0].replace(/[.,]+$/, '');
  var amount = parseTypedAmount_(token);
  if (!(amount > 0)) return null;
  var before = s.slice(0, num.index), after = s.slice(num.index + num[0].length);
  if (typedNegative_(before, after)) return { odd: true, negative: true };   // "-5 taxi": refused in plain words, nothing saved
  // No number on its own and the only one is part of a word ("x2 rifas Alondra, category donations"; owner, 2026-12-19): words,
  // not a purchase, so they go to the last transaction like any other text. A currency code glued before it ("USD10") still counts.
  if (glued) {
    var word = /([A-Za-zÀ-ÿ]+)$/.exec(before);
    if (word && !(word[1].length === 3 && KNOWN_CURRENCY_CODES_.indexOf(word[1].toUpperCase()) >= 0)) return null;
  }
  // A number with an odd shape ("12.3.4", "1,5,5") was only partly readable: plain digits with decimals, or groups of three.
  if (!/^\d+(?:[.,]\d+)?$/.test(token) && !/^\d{1,3}(?:([.,])\d{3})+(?:[.,]\d{1,2})?$/.test(token)) return { odd: true };
  if (typedOddAmount_(amount, before, after)) return { odd: true };
  var currency = '';
  // A sign or code right before the number ("S/ 25", "US$10", "USD 10")…
  var pre = /(S\/\.?|US\$|\$|€|£|\b[A-Za-z]{3})\s*$/.exec(before);
  if (pre) {
    var c = applePayCurrency_(pre[1] + ' 1', [], home);
    if (c.sure) { currency = c.currency; before = before.slice(0, pre.index); }
  }
  // …or a code or word right after it ("25 soles", "10 usd").
  if (!currency) {
    var post = /^\s*([A-Za-zÀ-ÿ]{3,7})\b/.exec(after);
    if (post) {
      var w = post[1].toLowerCase();
      var code = post[1].toUpperCase();
      if (TYPED_CURRENCY_WORDS_[w]) currency = TYPED_CURRENCY_WORDS_[w];
      else if (code.length === 3 && KNOWN_CURRENCY_CODES_.indexOf(code) >= 0) currency = code;
      if (currency) after = after.slice(post[0].length);
    }
  }
  // The signs that only belonged to the number go with it (owner, 2026-12-11: "(~85)" left "(~ )"): "~", "aprox." just before
  // it, then brackets left empty; a bracket that still holds words keeps them ("(~85 en efectivo)" -> "(en efectivo)").
  before = before.replace(TYPED_ABOUT_RE_, '');
  var description = (before + ' ' + after).replace(/\s+/g, ' ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\(\)/g, '')
    .replace(/\s+/g, ' ').replace(/^[\s,.:;-]+|[\s,.:;+~-]+$/g, '');
  if (description) description = description.charAt(0).toUpperCase() + description.slice(1);
  var out = { type: type, amount: Math.round(amount * 100) / 100, currency: currency || home, description: description.slice(0, 120) };
  if (glued) out.glued = true;
  return out;
}

// "About" right before an amount: "~85", "≈ 45", "aprox. 120", "approx 30", "about 20", "unos 50".
var TYPED_ABOUT_RE_ = /(?:~|≈|(?<=^|[\s(])(?:aprox(?:\.|imadamente)?|approx(?:\.|imately)?|about|around|unos|unas))\s*$/i;

// A minus sign on the amount (owner, 2026-12-25: "-5 taxi" was saved as 5.00 without a word): right before the number ("-5", "S/ -5") or
// before its currency ("-S/ 5", "-USD 5"), at the start or after a space. A dash with a space after it ("taxi - 5") only separates, a long
// dash ("—") too, and one inside a word or between numbers ("covid-19", "2-5") is no sign. A percentage ("-20%") is not an amount.
var TYPED_MINUS_ = '[-\\u2010-\\u2013\\u2212\\uFE63\\uFF0D]';
var TYPED_MINUS_BEFORE_RE_ = new RegExp('(?:^|[\\s(])(?:(?:S\\/\\.?|US\\$|\\$|€|£)\\s?)?' + TYPED_MINUS_ + '(?:(S\\/\\.?|US\\$|\\$|€|£|[A-Za-z]{3})\\s?)?$', 'i');
function typedNegative_(before, after) {
  var m = TYPED_MINUS_BEFORE_RE_.exec(before);
  if (!m || /^\s*%/.test(after)) return false;
  return !m[1] || !/^[A-Za-z]{3}$/.test(m[1]) || KNOWN_CURRENCY_CODES_.indexOf(m[1].toUpperCase()) >= 0;
}

// A message that is only a negative number ("-7", "- 7", "S/ -7"): the answer to an open "send the new amount" question.
function typedOnlyNegative_(text) {
  return new RegExp('^(?:S\\/\\.?|US\\$|\\$|€|£)?' + TYPED_MINUS_ + '(?:S\\/\\.?|US\\$|\\$|€|£)?\\d[\\d.,]*$', 'i').test(String(text || '').replace(/\s/g, ''));
}

// The amount is not a plain number (testers 2.94.2: "loan Zed 1e12" saved PEN 1.00, "1e12" read as 1): letters glued to it
// ("1e12", "12abc") that are not a currency ("10usd", "25soles"), or more than the app's largest amount (MAX_AMOUNT_, Api.gs).
// The caller answers typed.oddAmount and saves nothing. A code glued before it ("USD10") is fine; any other letter is not.
function typedOddAmount_(amount, before, after) {
  if (!isFinite(amount) || amount > MAX_AMOUNT_) return true;
  // More digits glued on after a dot, comma or underscore ("12.3.4", "1_000"): only part of the number was read.
  if (/^[.,_]\d/.test(after)) return true;
  var glued = /^[A-Za-zÀ-ÿ]+/.exec(after);
  if (glued) {
    var w = glued[0].toLowerCase(), code = glued[0].toUpperCase();
    if (!TYPED_CURRENCY_WORDS_[w] && !(code.length === 3 && KNOWN_CURRENCY_CODES_.indexOf(code) >= 0)) return true;
  }
  var pre = /([A-Za-zÀ-ÿ]+)$/.exec(before);
  if (pre && !(pre[1].length === 3 && KNOWN_CURRENCY_CODES_.indexOf(pre[1].toUpperCase()) >= 0)) return true;
  return false;
}

// ---- saving ----

// payload: { id (the message's own id: a repeat of it is saved once), text, timestamp (seconds) }; source: 'whatsapp' | 'telegram'.
// Returns { saved, repeat, reply, entry, categoryName }: `reply` is a short answer for a channel that sends one line back.
function saveTypedEntry_(payload, source) {
  payload = payload || {};
  var text = String(payload.text || '').slice(0, 4000);
  var msgId = String(payload.id || '').slice(0, 200);
  if (!text.trim()) return { saved: false, reply: tr_('whatsapp.onlyText') };

  var tz = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  var whenMs = Number(payload.timestamp) * 1000;
  if (!(whenMs > 0) || Math.abs(whenMs - Date.now()) > 2 * 86400000) whenMs = Date.now();
  var when = new Date(whenMs);
  var dateStr = Utilities.formatDate(when, tz, 'yyyy-MM-dd');
  var createdAt = Utilities.formatDate(when, tz, "yyyy-MM-dd'T'HH:mm:ss");

  var home = homeCurrency_();
  var read = typedReadByRules_(text);
  // A company copy reads a line in parts, in any order: unit, amount, concept, client (CompanyBot.gs, Business 2 piece 5).
  var coCtx = !read && isCompanyCopy_() ? companyBotContext_() : null;
  if (coCtx) coCtx.answer = payload.answer;   // the amount, asked for and answered in a later message
  var co = coCtx ? companyReadLine_(text, coCtx) : null;
  if (co && co.ask) return { saved: false, askAmount: { list: co.ask }, reply: botAmountAskText_('', co.ask) };
  if (co && co.askAmount) return { saved: false, askAmount: {}, reply: botAmountAskText_(text.replace(/\s+/g, ' ').trim().slice(0, 120), null) };
  if (co && co.askUnit) return { saved: false, reply: tr_('coBot.whichProject', { unit: co.askUnit.unit, list: co.askUnit.projects.join(tr_('coBot.or')) }) };
  var fields = read ? read.fields : (co || typedReadLine_(text, home));
  if (!fields) return { saved: false, reply: tr_('whatsapp.unreadable') };
  if (fields.negative) return { saved: false, reply: tr_('typed.negative') };
  if (fields.odd) return { saved: false, reply: tr_('typed.oddAmount') };

  var lock = LockService.getScriptLock();
  // Held already when the bot records this as an action for "deshacer" (BotUndo.gs): kept, never released here.
  var ownsLock = !lock.hasLock();
  // Busy the whole time (another save): the bot says so in plain words, never Google's own error (owner, 2026-12-03).
  if (ownsLock && !lock.tryLock(30000)) return { saved: false, busy: true, reply: tr_('notice.busy') };
  try {
    var entries = getAllRows('Entries');
    var msgExternalId = source + '-' + sha256Hex_(msgId || text + '|' + createdAt.slice(0, 16)).slice(0, 20);
    var externalId = (read && fields.externalId) ? String(fields.externalId) : msgExternalId;
    var already = entries.find(function (e) { return e.external_id === externalId || e.external_id === msgExternalId; });
    if (already) return { saved: false, repeat: true, reply: tr_('whatsapp.repeat') };

    var paymentMethods = withoutPracticeAccounts_(getAllRows('Payment Methods'));
    var paymentMethod = read ? emailAccountFor_(read.rule, fields, getAllRows('Banks'), paymentMethods) : null;
    var guessCtx = buildGuessContext_();
    var type = fields.type || 'expense';
    var description = fields.description || tr_(source === 'telegram' ? 'typed.noDesc.telegram' : 'whatsapp.noDesc');
    // The same guess a bank e-mail gets. A category the person names goes after a comma with its keyword ("25 almuerzo, category
    // restaurants", WhatsAppBot.gs; owner 2026-11-16): a word inside the description is never read as one.
    var guess = co && co.category ? { categoryId: co.category.id } : guessCategoryForEmail_({ type: type, amount: fields.amount, currency: fields.currency, merchant: fields.merchant || fields.description,
        defaultCategory: fields.defaultCategory, defaultCategoryAlt: fields.defaultCategoryAlt }, dateStr, guessCtx);

    var entry = {
      id: Utilities.getUuid(),
      type: type,
      date: dateStr,
      amount: fields.amount,
      currency: fields.currency,
      category_id: guess.categoryId || '',
      description: description,
      payment_method_id: paymentMethod ? paymentMethod.id : '',
      paid_by: 'me',
      status: 'pending',
      source: source,
      external_id: externalId,
      import_batch_id: '',
      created_at: createdAt,
      merchant: normalizeMerchant_(fields.merchant) || normalizeMerchant_(fields.description)
    };
    ensureEntriesMerchantColumn_();
    if (read && read.rule.cardIsDestination && paymentMethod) {
      ensureEntriesToPaymentMethodColumn_();
      entry.to_payment_method_id = paymentMethod.id;
      entry.payment_method_id = '';
    }
    if (!fields.defaultCategory) {
      var payeeGuess = applyPayeeGuessToNewEntry_(entry, buildPayeeHistory_(), payeeLookups_());
      if (payeeGuess) ensureEntriesToPaymentMethodColumn_();
    }
    // The client of a company's income (a new one is made, with the client role): the payer of the income.
    var clientName = co && co.type === 'income' ? (co.client ? co.client.name : co.clientNew) : '';
    if (clientName) {
      if (co.clientNew) addFriend({ name: clientName, role: 'client' });
      entry.paid_by = findOrCreatePayorByName_(clientName).id;
    }
    // A unit names its project too (Units.gs): the entry belongs to that project and its company.
    if (co && co.unit) { ensureUnitsModel_(); entry.unit_id = co.unit.id; entry.project_id = co.unit.project_id; entry.company_id = co.unit.company_id; }
    appendRowObject('Entries', entry);
    autoTagTravelEntry_(entry);

    var cat = entry.category_id ? guessCtx.categoriesById[entry.category_id] : null;
    if (!cat && entry.category_id) cat = getAllRows('Categories').find(function (c) { return c.id === entry.category_id; }) || null;
    return {
      saved: true,
      entryId: entry.id,
      entry: entry,
      coNote: co ? companyNotes_(co, false) : '',
      categoryName: cat ? categoryLabel_(cat) : null,
      reply: co ? companyUnderstood_(co) + '\n' + tr_('coBot.waits') : tr_('whatsapp.saved', {
        amount: formatAmountText_(entry.amount, entry.currency),
        what: entry.description + (cat ? ' · ' + categoryLabel_(cat) : '')
      })
    };
  } finally {
    if (ownsLock) lock.releaseLock();
  }
}

// ---- An amount glued to other signs: ask before guessing (owner, 2026-12-11; plan "Bot: undo for typed purchases, ask before
// guessing, clean descriptions") ----
// "resto del regalo + flores (~85), category shopping", sent without replying right after a waiting card, was saved as a new
// PEN 85 purchase while it was meant as that card's description. When no number in a typed line stands on its own and the bot's
// last message is about a transaction (waiting or confirmed), the bot asks with two buttons: "New purchase" or "Description" (the
// message then goes to that transaction as reply words). A clear amount ("almuerzo con Ana 40") never asks (owner: the wider
// option is not built). Nothing is saved while it waits; it lasts 15 minutes. An open "send the new amount / date" question is
// folded into the same message (owner: one message, never two questions): its line is added and a bare number replying to this
// message answers it too.
var BOT_GLUED_MS_ = 15 * 60000;

// The line read, when this message's amount is only a guess; null otherwise (a bank notice, a loan, a company copy: as before).
function typedGluedLine_(text) {
  if (isCompanyCopy_() || typedReadByRules_(text)) return null;
  var first = splitEditCommands_(text)[0] || '';
  if (typedLoanWords_(first)) return null;
  var r = typedReadLine_(first, homeCurrency_());
  return r && r.glued && !r.odd ? r : null;
}

// Asks when the amount is a guess and targetId is a message about a transaction. q: { id (the person's message), ts (seconds),
// chatId (Telegram) }. True when it asked (the caller stops there).
function botGluedAskIfUnclear_(text, targetId, q) {
  // Right after "send the new amount / date", the bot's last message is that question: it is about its transaction.
  var w0 = whatsappAwaitingRaw_();
  if (!targetId && w0 && Date.now() - Number(w0.at) < WA_AWAIT_MS_) targetId = whatsappCardFor_(w0.entryId);
  var read = targetId ? typedGluedLine_(text) : null;
  var entry = read ? getEntryById_(whatsappCardEntry_(targetId)) : null;
  if (!entry) return false;
  var key = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  var lines = [tr_('botGlued.ask', { amount: formatAmountText_(read.amount, read.currency), what: botUndoWhat_(entry) })];
  var w = whatsappAwaitingRaw_();
  var open = w && Date.now() - Number(w.at) < WA_AWAIT_MS_ && (w.word === 'amount' || w.word === 'date') ? w : null;
  var waiting = open ? getEntryById_(open.entryId) : null;
  if (waiting) lines.push(tr_('botGlued.stillNeeds.' + open.word, { what: botUndoWhat_(waiting) }));
  var res = botChoices_(lines.join('\n\n'), [
    { id: 'glnew:' + key, title: tr_('botGlued.new') },
    { id: 'gldesc:' + key, title: tr_('botGlued.desc') }
  ], q.id, true);
  var askId = res && res.ok && res.result ? String(res.result.message_id || '') : '';
  waSetProp_('BOT_GLUED_ASK', JSON.stringify({ key: key, wa: botIsWa_(), text: text, msgId: String(q.id || ''), ts: q.ts || '',
    chatId: String(q.chatId || ''), target: String(targetId), at: Date.now() }));
  // The open question now lives in this message: the same 15 minutes for both, and a bare number replying to it answers it.
  if (waiting) waSetProp_('WA_AWAIT', JSON.stringify({ entryId: open.entryId, word: open.word, at: Date.now(), via: askId }));
  return true;
}

// A tap on "New purchase" / "Description". An open "send the new …" question is left as it is (it may still be answered).
function botGluedTap_(action, key, p) {
  var q = null;
  try { q = JSON.parse(waProp_('BOT_GLUED_ASK') || 'null'); } catch (err) { q = null; }
  if (!q || q.key !== key || Date.now() - Number(q.at) > BOT_GLUED_MS_) return botText_(tr_('botGlued.expired'), p.id);
  PropertiesService.getScriptProperties().deleteProperty('BOT_GLUED_ASK');
  if (action === 'glnew') {
    if (q.wa) return whatsappNewPurchase_(q.text, { id: q.msgId, text: q.text, timestamp: q.ts });
    return telegramNewTypedEntry_({ chat: { id: q.chatId || getOwnerTelegramChatId_() }, message_id: q.msgId, date: q.ts }, q.text);
  }
  if (!getEntryById_(whatsappCardEntry_(q.target))) return botText_(tr_('bot.entryGone'), p.id);
  whatsappEngineMessage_({ id: q.msgId }, q.text, q.target);   // reply words to that transaction: its description, and any ", category …"
}
