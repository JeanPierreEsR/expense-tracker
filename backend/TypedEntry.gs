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
  }
  var token = num[0].replace(/[.,]+$/, '');
  var amount = parseTypedAmount_(token);
  if (!(amount > 0)) return null;
  var before = s.slice(0, num.index), after = s.slice(num.index + num[0].length);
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
  var description = (before + ' ' + after).replace(/\s+/g, ' ').replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '');
  if (description) description = description.charAt(0).toUpperCase() + description.slice(1);
  return { type: type, amount: Math.round(amount * 100) / 100, currency: currency || home, description: description.slice(0, 120) };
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
  var co = !read && isCompanyCopy_() ? companyReadLine_(text, companyBotContext_()) : null;
  if (co && co.ask) return { saved: false, reply: tr_('coBot.whichAmount', { list: co.ask.join(tr_('coBot.or')) }) };
  if (co && co.askUnit) return { saved: false, reply: tr_('coBot.whichProject', { unit: co.askUnit.unit, list: co.askUnit.projects.join(tr_('coBot.or')) }) };
  var fields = read ? read.fields : (co || typedReadLine_(text, home));
  if (!fields) return { saved: false, reply: tr_('whatsapp.unreadable') };
  if (fields.odd) return { saved: false, reply: tr_('typed.oddAmount') };

  var lock = LockService.getScriptLock();
  // Busy the whole time (another save): the bot says so in plain words, never Google's own error (owner, 2026-12-03).
  if (!lock.tryLock(30000)) return { saved: false, busy: true, reply: tr_('notice.busy') };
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
    lock.releaseLock();
  }
}
