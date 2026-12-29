/**
 * A Telegram card follows its transaction (owner, 2026-12-29; before, since 2026-12-22, only its buttons went away). The bot's message about a
 * transaction shows it as it is now: changed while it waits, confirmed, discarded or deleted, wherever that happened. What was done in Telegram
 * shows at once (tgFollow_ + tgFollowNow_, after the bot has answered); what was done in the app or by an e-mail, at the next 15-minute run, so
 * a save never waits for Telegram. Nothing is sent, only edited. Telegram only: a WhatsApp message cannot be changed (botAmountChanged_, below).
 *
 * One Script Property per card, TG_CARD:<message id>, so two cards sent at the same moment never overwrite each other:
 *   { e: entry id, b: 1 while it has buttons, h: fingerprint of its text, t: when it was sent, g: its language, i: 1 = with the "Reply to edit" line,
 *     a / c: why the category was guessed and which one it was, w: what it was, s: the status it showed, x: 1 = discarded in the bot }.
 * A card from before 2026-12-29 holds only the entry id: its first check notes how it is, without editing a waiting one.
 */
var TG_CARD_PREFIX_ = 'TG_CARD:';
var TG_CARDS_SEEN_KEY_ = 'TG_CARDS_SEEN_VERSION';   // ENTRIES_VERSION when every listed card was last checked: same = nothing to look at
var TG_CARDS_SEEDED_KEY_ = 'TG_CARDS_SEEDED';
var TG_CARDS_PER_RUN_ = 20;
var TG_CARDS_RUN_MS_ = 20 * 1000;   // and at most 20 s a run: Telegram sometimes takes 3 s a card (seen 2026-12-22)
var TG_CARDS_SEED_DAYS_ = 30;       // also how long a card without buttons is followed
var TG_CARDS_MAX_ = 500;            // Script Properties hold 500 KB in all: the oldest cards without buttons go first

function saveCard_(messageId, card) {
  try { PropertiesService.getScriptProperties().setProperty(TG_CARD_PREFIX_ + messageId, JSON.stringify(card)); }
  catch (err) { console.error('saveCard_: ' + err); }   // never fails a send
}
function readCard_(raw) {
  raw = String(raw || '');
  if (raw.charAt(0) !== '{') return raw ? { e: raw, b: 1 } : null;
  try { return JSON.parse(raw); } catch (err) { return null; }
}
function cardOf_(messageId) {
  return readCard_(PropertiesService.getScriptProperties().getProperty(TG_CARD_PREFIX_ + messageId));
}

// The card as just sent. opts: { hint, autoReason }.
function noteCardSent_(messageId, entry, text, hasButtons, opts) {
  if (isWamid_(messageId)) return;
  var card = { e: String(entry.id), h: cardPrint_(text, entry), t: Date.now(), g: currentLang_(), w: botUndoWhat_(entry), s: entry.status };
  if (hasButtons) card.b = 1;
  if (opts.hint) card.i = 1;
  if (opts.autoReason) { card.a = opts.autoReason; card.c = String(entry.category_id || ''); }
  saveCard_(messageId, card);
}

function forgetCardButtons_(messageId) {   // the card is no longer followed
  try { PropertiesService.getScriptProperties().deleteProperty(TG_CARD_PREFIX_ + messageId); }
  catch (err) { console.error('forgetCardButtons_: ' + err); }
}
function cardButtonsGone_(messageId) {
  var card = cardOf_(messageId);
  if (!card) return;
  delete card.b;
  if (!card.t) card.t = Date.now();
  saveCard_(messageId, card);
}

// "Today" turns into yesterday by itself: it counts as its date, so a card is never edited only because a day went by.
function cardPrint_(text, entry) {
  var today = tr_('bot.today'), date = botDate_(entry.date);
  return botHash_(String(text).split('\n').map(function (l) {
    return l === today || l.indexOf(today + ' · ') === 0 ? date + l.slice(today.length) : l;
  }).join('\n')).slice(0, 16);
}

// Once per copy: the cards sent in the last 30 days, before this list existed. Only an entry's FIRST message: that one is always its
// card; the later ones are the bot's answers, and a question among them ("Add its tags?") must keep its buttons.
function seedCardButtons_(props) {
  var since = Date.now() - TG_CARDS_SEED_DAYS_ * 24 * 3600 * 1000, seen = {}, found = {}, have = props.getProperties();   // (a card already noted is known better)
  getAllRows('Telegram Messages').forEach(function (m) {
    if (!m.entry_id || isWamid_(m.message_id) || seen[m.entry_id]) return;
    seen[m.entry_id] = true;
    if (new Date(m.created_at).getTime() >= since && !have[TG_CARD_PREFIX_ + m.message_id]) found[TG_CARD_PREFIX_ + m.message_id] = String(m.entry_id);
  });
  if (Object.keys(found).length) props.setProperties(found);
  props.setProperty(TG_CARDS_SEEDED_KEY_, 'yes');
  props.deleteProperty(TG_CARDS_SEEN_KEY_);
}

// What was touched in the bot just now ({ entry id: '1' or 'discarded' }), so its cards change at once.
var TG_FOLLOW_ = {};
function tgFollow_(entryId, how) { if (entryId) TG_FOLLOW_[String(entryId)] = how || TG_FOLLOW_[String(entryId)] || '1'; }
function tgFollowNow_() {
  var touched = TG_FOLLOW_;
  TG_FOLLOW_ = {};
  if (!Object.keys(touched).length) return;
  try { updateTelegramCards_(touched); } catch (err) { console.error('tgFollowNow_: ' + err); }   // the 15-minute run does it then
}

// After a change made by a reply or the Edit lists (owner, 2026-12-29, part 2): the transaction's own message changes, instead of a new one below. The
// message replied to when it is a card, else the newest card; a waiting one has its buttons. Returns its id, or '' when none could be changed
// (WhatsApp, a card older than 30 days or deleted, Telegram too busy): then a fresh card is sent, as before.
function cardInPlace_(entry, preferId) {
  if (!entry || botIsWa_()) return '';
  var id = '', card = preferId && !isWamid_(preferId) ? cardOf_(preferId) : null;
  if (card && card.e === String(entry.id)) id = String(preferId);
  else {
    var all = PropertiesService.getScriptProperties().getProperties();
    Object.keys(all).forEach(function (k) {
      if (k.indexOf(TG_CARD_PREFIX_) !== 0 || String(all[k]).indexOf(String(entry.id)) === -1) return;
      var c = readCard_(all[k]), mid = k.slice(TG_CARD_PREFIX_.length);
      if (c && c.e === String(entry.id) && Number(mid) > Number(id || 0)) { id = mid; card = c; }
    });
  }
  if (!id) return '';
  var had = !!card.b;
  try {
    if (entry.status === 'pending') card.b = 1;
    if (!card.h || had !== !!card.b) card.h = '-';   // must be written: how it looks now is not known, or its buttons come back
    var next = cardNow_(card, entry);
    if (next.same) { if (next.card) saveCard_(id, next.card); }
    else if (!cardEdit_(getOwnerTelegramChatId_(), id, next) || !cardOf_(id)) return '';
  } catch (err) { console.error('cardInPlace_: ' + err); return ''; }
  noteLastTelegramNotification_(id, entry.id);
  return id;
}

// touched: only these entries' cards (a bot action just now); left out: every card, when an entry changed since the last look.
function updateTelegramCards_(touched) {
  if (reviewBotIsWhatsApp_()) return;
  var chatId = getOwnerTelegramChatId_();
  if (!reviewBotCanSend_(chatId)) return;
  var props = PropertiesService.getScriptProperties();
  if (!touched && !props.getProperty(TG_CARDS_SEEDED_KEY_)) seedCardButtons_(props);
  var all = props.getProperties();
  var version = all.ENTRIES_VERSION || '';   // read before the entries: a change during the check is looked at next time
  if (!touched && version && all[TG_CARDS_SEEN_KEY_] === version) return;
  var cards = [], bare = 0, oldest = Date.now() - TG_CARDS_SEED_DAYS_ * 24 * 3600 * 1000;
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(TG_CARD_PREFIX_) !== 0) return;
    var card = readCard_(all[k]);
    if (card && (!touched || touched[card.e])) cards.push({ id: k.slice(TG_CARD_PREFIX_.length), c: card });
  });
  // Newest first: a card just dealt with in the app never waits behind a backlog of old ones.
  cards.sort(function (a, b) { return Number(b.id) - Number(a.id); });
  if (!touched) cards = cards.filter(function (x) {
    if (x.c.b || (x.c.t >= oldest && ++bare <= TG_CARDS_MAX_)) return true;
    forgetCardButtons_(x.id);
    return false;
  });
  if (!cards.length) return;

  var t0 = Date.now(), done = 0, complete = true;
  withRowsMemo_(function () {
    var entries = getEntriesByIds_(cards.map(function (x) { return x.c.e; }));
    for (var i = 0; i < cards.length; i++) {
      if (!touched && (Date.now() - t0 >= TG_CARDS_RUN_MS_ || runOverBudget_('telegram buttons'))) { complete = false; break; }
      var x = cards[i], next;
      try { next = cardNow_(x.c, entries[x.c.e], touched && touched[x.c.e]); }
      catch (err) { console.error('card ' + x.id + ': ' + err); continue; }   // one odd entry never holds up the others
      if (next.same) { if (next.card) saveCard_(x.id, next.card); continue; }
      if (done >= TG_CARDS_PER_RUN_) { complete = false; break; }
      done++;
      if (!cardEdit_(chatId, x.id, next)) { complete = false; break; }
    }
  });
  if (complete && !touched) props.setProperty(TG_CARDS_SEEN_KEY_, version);
}

// How a card should be now: { same: true, card? } (nothing to edit; card = only to be noted), or { text, markup, card }. No text = only its buttons go.
function cardNow_(card, entry, how) {
  var next = JSON.parse(JSON.stringify(card)), keepLang = REQUEST_LANG_;
  if (!next.t) next.t = Date.now();
  REQUEST_LANG_ = card.g || keepLang;   // in the language it was sent in: changing the app's language edits nothing
  try {
    if (!entry || (entry.status !== 'pending' && entry.status !== 'confirmed')) {
      delete next.b;
      if (!card.w) return { markup: null, card: null };   // an old card: what it was is not known
      if (how === 'discarded') next.x = 1;
      var gone = tr_(next.x ? 'bot.cardDiscarded' : card.s === 'confirmed' ? 'bot.cardDeleted' : 'bot.cardGone', { what: card.w });
      next.h = botHash_(gone).slice(0, 16);
      return next.h === card.h && !card.b ? { same: true } : { text: gone, markup: null, card: next };
    }
    delete next.x;
    var pending = entry.status === 'pending';
    if (!pending) delete next.b;
    if (!pending || String(entry.category_id || '') !== card.c) { delete next.a; delete next.c; }   // the guess it explained is no longer there
    var text = formatEntryForTelegram_(entry, null, next.a, { hint: !!card.i });
    next.h = cardPrint_(text, entry);
    next.w = botUndoWhat_(entry);
    next.s = entry.status;
    next.g = currentLang_();
    if (!card.h && pending) return { same: true, card: next };
    if (next.h === card.h && !!next.b === !!card.b) return { same: true };
    return { text: text, markup: next.b ? botCardMarkup_(entry) : null, card: next };
  } finally { REQUEST_LANG_ = keepLang; }
}

// False = Telegram is out of reach or too busy: the next run tries again.
function cardEdit_(chatId, messageId, next) {
  var res;
  try {
    if (next.text) {
      var payload = { chat_id: chatId, message_id: Number(messageId), text: next.text };
      if (next.markup) payload.reply_markup = next.markup;   // an edit without them takes the buttons off
      res = telegramApi_('editMessageText', payload);
    } else {
      res = telegramApi_('editMessageReplyMarkup', { chat_id: chatId, message_id: Number(messageId), reply_markup: { inline_keyboard: [] } });
    }
  } catch (err) { console.error('cardEdit_: ' + err); return false; }
  var why = res && res.ok ? '' : String((res && res.description) || 'no answer');
  if (/message to edit not found|message can't be edited|MESSAGE_ID_INVALID/i.test(why)) { forgetCardButtons_(messageId); return true; }
  if (why && !/not modified/i.test(why)) return false;
  if (next.card) saveCard_(messageId, next.card); else forgetCardButtons_(messageId);
  return true;
}

// ---- WhatsApp: a waiting transaction whose amount an e-mail changed (owner, 2026-12-29) ----
// Its old message cannot be edited, so one short message quotes it with the new amount and the same buttons. Sent at the end of the e-mail check
// (two changes = one message), only while WhatsApp lets the bot write, and only for a transaction that already has a message.
var BOT_AMOUNTS_ = {};
function botAmountChanged_(entryId) { BOT_AMOUNTS_[String(entryId)] = true; }
function botAmountsNow_() {
  var ids = Object.keys(BOT_AMOUNTS_);
  BOT_AMOUNTS_ = {};
  if (!ids.length || !reviewBotIsWhatsApp_() || !whatsappWindowOpen_()) return;
  ids.forEach(function (id) {
    try {
      var entry = getEntryById_(id), card = entry && entry.status === 'pending' ? whatsappCardFor_(id) : '';
      if (!card) return;
      telegramApi_('sendMessage', { chat_id: WA_CHAT_ID_, reply_to_message_id: card, reply_markup: botCardMarkup_(entry),
        text: tr_('bot.amountNow', { what: entry.description || tr_('bot.noDescription'), amount: formatAmountText_(entry.amount, entry.currency) }) +
          (Number(entry.paid_amount) > 0 && entry.paid_currency ? '\n' + tr_('bot.listedPrice', { cur: entry.paid_currency, amount: moneyFmt_(entry.paid_amount) }) : '') });
    } catch (err) { console.error('botAmountsNow_: ' + err); }
  });
}
