/**
 * Telegram cards whose buttons are out of date (owner, 2026-12-22). Confirm or Discard tapped in Telegram takes the card's buttons
 * off at once; confirming or deleting in the APP does not (a save never waits for Telegram). The 15-minute run does it instead:
 * the buttons go, the text stays, nothing is sent. Telegram only: a WhatsApp message cannot be changed.
 *
 * One Script Property per card with buttons, TG_CARD:<message id> = entry id: two cards sent at the same moment never overwrite each
 * other, and a run with none left reads no sheet.
 */
var TG_CARD_PREFIX_ = 'TG_CARD:';
var TG_CARDS_SEEN_KEY_ = 'TG_CARDS_SEEN_VERSION';   // ENTRIES_VERSION when every listed card was last checked: same = nothing to look at
var TG_CARDS_SEEDED_KEY_ = 'TG_CARDS_SEEDED';
var TG_CARDS_PER_RUN_ = 20;
var TG_CARDS_RUN_MS_ = 20 * 1000;   // and at most 20 s a run: Telegram sometimes takes 3 s a card (seen 2026-12-22)
var TG_CARDS_SEED_DAYS_ = 30;

function noteCardButtons_(messageId, entryId) {
  if (isWamid_(messageId)) return;
  try { PropertiesService.getScriptProperties().setProperty(TG_CARD_PREFIX_ + messageId, String(entryId)); }
  catch (err) { console.error('noteCardButtons_: ' + err); }   // never fails a send
}

function forgetCardButtons_(messageId) {
  try { PropertiesService.getScriptProperties().deleteProperty(TG_CARD_PREFIX_ + messageId); }
  catch (err) { console.error('forgetCardButtons_: ' + err); }
}

// Once per copy: the cards sent in the last 30 days, before this list existed. Only an entry's FIRST message: that one is always its
// card; the later ones are the bot's answers, and a question among them ("Add its tags?") must keep its buttons.
function seedCardButtons_(props) {
  var since = Date.now() - TG_CARDS_SEED_DAYS_ * 24 * 3600 * 1000, seen = {}, found = {};
  getAllRows('Telegram Messages').forEach(function (m) {
    if (!m.entry_id || isWamid_(m.message_id) || seen[m.entry_id]) return;
    seen[m.entry_id] = true;
    if (new Date(m.created_at).getTime() >= since) found[TG_CARD_PREFIX_ + m.message_id] = String(m.entry_id);
  });
  if (Object.keys(found).length) props.setProperties(found);
  props.setProperty(TG_CARDS_SEEDED_KEY_, 'yes');
  props.deleteProperty(TG_CARDS_SEEN_KEY_);
}

function clearStaleCardButtons_() {
  if (reviewBotIsWhatsApp_()) return;
  var chatId = getOwnerTelegramChatId_();
  if (!reviewBotCanSend_(chatId)) return;
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty(TG_CARDS_SEEDED_KEY_)) seedCardButtons_(props);
  var all = props.getProperties();
  var cards = Object.keys(all).filter(function (k) { return k.indexOf(TG_CARD_PREFIX_) === 0; });
  var version = all.ENTRIES_VERSION || '';   // read before the entries: a change during the check is looked at next time
  if (!cards.length || (version && all[TG_CARDS_SEEN_KEY_] === version)) return;

  var entries = getEntriesByIds_(cards.map(function (k) { return all[k]; }));
  var stale = cards.filter(function (k) { var e = entries[all[k]]; return !e || e.status === 'confirmed'; });
  // Newest first: a card just dealt with in the app never waits behind a backlog of old ones.
  stale.sort(function (a, b) { return Number(b.slice(TG_CARD_PREFIX_.length)) - Number(a.slice(TG_CARD_PREFIX_.length)); });
  var left = stale.length, t0 = Date.now();
  for (var i = 0; i < stale.length && i < TG_CARDS_PER_RUN_; i++) {
    if (Date.now() - t0 >= TG_CARDS_RUN_MS_ || runOverBudget_('telegram buttons')) break;
    var id = stale[i].slice(TG_CARD_PREFIX_.length), res;
    try { res = removeCardButtons_(chatId, Number(id)); }
    catch (err) { console.error('clearStaleCardButtons_: ' + err); break; }   // Telegram unreachable: the next run
    if (!res || !res.ok) {
      // Telegram says this message has no buttons any more, or is gone: done with it. Anything else (too many messages, the relay): the next run.
      if (!res || !/not modified|message to edit not found|message can't be edited|MESSAGE_ID_INVALID/i.test(String(res.description || ''))) break;
      forgetCardButtons_(id);
    }
    left--;
  }
  if (!left) props.setProperty(TG_CARDS_SEEN_KEY_, version);
}
