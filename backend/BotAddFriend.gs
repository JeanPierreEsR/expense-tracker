// "I don't know Zoe" in a reply to a card, with a button that adds them (both bots; owner's plan, 2026-12-31).
// A reply that names someone who is not a friend (split, paid by, repayment, loan) is answered with one short line and the button
// "Add Zoe". Nothing is created until the tap. The reply is kept small, one per entry, for a day; a tap adds the friend through the
// same function the app uses (addFriend: never a second friend for a name that exists) and then the reply is applied as if it had
// been sent again, with the usual answer (which offers the next unknown name, one at a time).

var BOT_FRIEND_WAIT_MS_ = 24 * 60 * 60 * 1000;

// Not a name: numbers, edit words, a long sentence.
function botNameLooksReal_(name) {
  name = String(name || '').trim();
  if (!name || name.length > 40) return false;
  var words = name.split(/\s+/);
  if (words.length > 4) return false;
  if (/\d/.test(name)) return false;
  if (/^(?:none|clear|off|ninguno|ninguna|borrar|equal|igual|group|grupo|me|yo|jp|help|ayuda|nada|nothing)$/i.test(name)) return false;
  if (startsWithEditKeyword_(name) || /^(?:repayment|repago|loan|pr[eé]stamo)\b/i.test(name)) return false;
  return true;
}

function botClip_(text, max) {
  text = String(text == null ? '' : text);
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function botFriendWaitKey_(entryId) { return 'FADD_' + String(entryId); }
function botFriendWaitSave_(entryId, text, name) {
  waSetProp_(botFriendWaitKey_(entryId), JSON.stringify({ text: String(text).slice(0, 500), name: String(name).slice(0, 60), at: Date.now() }));
}
function botFriendWaitTake_(entryId) {
  var raw = waProp_(botFriendWaitKey_(entryId));
  if (!raw) return null;
  PropertiesService.getScriptProperties().deleteProperty(botFriendWaitKey_(entryId));
  var w = null;
  try { w = JSON.parse(raw); } catch (err) { return null; }
  return w && Date.now() - Number(w.at) < BOT_FRIEND_WAIT_MS_ ? w : null;
}

// The button under an answer that carries `addFriend`. WhatsApp's button titles hold 20 characters: the name is cut to fit.
function botFriendOfferMarkup_(addFriend) {
  var base = tr_('bot.addFriendButton', { name: '' });
  var title = tr_('bot.addFriendButton', { name: botClip_(addFriend.name, Math.max(1, 20 - base.length)) });
  return { inline_keyboard: [[{ text: title, callback_data: 'wafadd:' + addFriend.entryId }]] };
}

// The tap (from botListTap_): p = { id, context_id }.
function botFriendAddTap_(entryId, p) {
  var taken = null, entry = null, friend = null, existed = false, failure = '';
  try {
    withScriptLockOnce_(function () {
      taken = botFriendWaitTake_(entryId);   // taken first: a second tap finds nothing and creates nothing
      if (!taken) return;
      entry = getEntryById_(entryId);
      if (!entry) return;
      var wanted = normalizeName_(taken.name);
      friend = getAllRows('Friends').filter(function (f) { return normalizeName_(f.name) === wanted; })[0] || null;
      if (friend) {
        existed = true;
        if (String(friend.hidden) === 'yes') setFriendHidden_(friend.id, false);
      } else {
        friend = addFriend({ name: taken.name });
        existed = !!friend.existed;
      }
    });
  } catch (err) { failure = String(err && err.message || err); }
  if (failure) return botText_(failure, p.id);
  if (!taken) return botText_(tr_('bot.addFriendDone'), p.id);
  if (!entry) return botText_(tr_('bot.addFriendEntryGone', { name: botClip_(taken.name, 40) }), p.id);
  botText_(tr_(existed ? 'bot.friendAlready' : 'bot.friendAdded', { name: friend.name }), p.id);
  var card = botIsWa_() ? whatsappCardFor_(entryId) : telegramCardIdsFor_(entryId).pop();
  whatsappEngineMessage_(p, taken.text, card || null);   // the reply again, exactly as if it had just been sent
}
