/**
 * The Telegram bot for friends (owner's plan "Telegram bot for friends", approved 2026-12-21; specs/review-telegram-email.md
 * § Telegram bot for friends).
 *
 * Everyone writes to the owner's ONE bot. The Cloudflare relay (cloudflare-worker/telegram-relay.js) sends each person's
 * messages to their OWN copy, with that copy's key. A friend's copy never holds the bot's token: it sends through the relay's
 * /send door, with a ticket the relay gives it for its own chat only, and downloads photos through /file.
 *
 * Off and invisible by default (optional-packs rule): the owner's copy always has it (linked from the Sheet menu, as before);
 * a friend's copy only by invitation (Settings `telegram_offered` = yes, written by a right invitation code, like WhatsApp's).
 * The person turns it on in More → My profile → Telegram bot: the copy makes its key and a link id and shows a code
 * ("TG1 <link id> <address> <key>") they send JP; JP adds it as a line of TG_ROUTES in Cloudflare. Then "Open Telegram" opens
 * the bot with "/start <link id>"; the relay passes it to this copy, which links that chat and starts the bot's tour.
 * Off: the copy answers only "the bot is off" and forgets the chat; nothing else is deleted. One review bot at a time: turning
 * Telegram on turns the WhatsApp bot off, and the other way round (the app asks first).
 */
var TG_OPEN_TO_FRIENDS_ = false;
var TG_RELAY_URL_DEFAULT_ = 'https://telegram-relay.jper75.workers.dev';
var TG_KEY_PROP_ = 'TELEGRAM_RELAY_SECRET';   // the same property the owner's copy uses for its webhook secret
var TG_LINKED_NOW_ = false;                   // this request linked a chat: doPost tells the relay, which remembers the chat
var TG_REQUEST_TICKET_ = null;                // { chat, ticket } from the update being handled

function tgProp_(name) { return String(PropertiesService.getScriptProperties().getProperty(name) || ''); }

function telegramOffered_() {
  if (!isFriendCopy_() || isOwnerCopyByAddress_() || TG_OPEN_TO_FRIENDS_) return true;
  return String(getSettingsMap().telegram_offered || '').toLowerCase() === 'yes';
}

// A copy without the bot's token that the person set up for the shared bot: everything goes through the relay.
function telegramViaRelay_() {
  return !getTelegramToken_() && tgProp_('TG_LINK_ID').length >= 8 && tgProp_(TG_KEY_PROP_).length >= 24;
}

function telegramFriendBotOn_() {
  return telegramViaRelay_() && tgProp_('TELEGRAM_FRIEND_BOT') === 'on' && telegramOffered_();
}

// Something can be sent on Telegram at all (the owner's token, or a friend's bot through the relay).
function telegramCanSend_() { return !!getTelegramToken_() || telegramFriendBotOn_(); }

// Ever turned on (its key exists; kept when turned off): the privacy texts mention it only for people who used it.
function telegramBotUsed_() { return !getTelegramToken_() && tgProp_('TG_LINK_ID').length >= 8 && tgProp_(TG_KEY_PROP_).length >= 24; }

function telegramRelayUrl_() { return (tgProp_('TELEGRAM_RELAY_URL') || TG_RELAY_URL_DEFAULT_).replace(/\/+$/, ''); }

// The relay's key check for a friend's copy (the owner's copy keeps its older webhook secret rule, in Telegram.gs).
function telegramFriendKeyOk_(body) {
  var stored = tgProp_(TG_KEY_PROP_);
  return stored.length >= 24 && String((body && body.relay_secret) || '') === stored;
}

// The ticket the relay gave with this update (for its chat): used for this request's answers, and kept for the linked chat.
function telegramNoteTicket_(body) {
  var chat = String((body && body.relay_chat) || ''), ticket = String((body && body.relay_ticket) || '');
  if (!chat || !/^[0-9a-f]{64}$/.test(ticket)) return;
  TG_REQUEST_TICKET_ = { chat: chat, ticket: ticket };
  if (chat === tgProp_('TELEGRAM_CHAT_ID') && tgProp_('TG_SEND_TICKET') !== chat + '|' + ticket) {
    PropertiesService.getScriptProperties().setProperty('TG_SEND_TICKET', chat + '|' + ticket);
  }
}

function telegramTicketFor_(chat) {
  chat = String(chat || '');
  if (TG_REQUEST_TICKET_ && TG_REQUEST_TICKET_.chat === chat) return TG_REQUEST_TICKET_.ticket;
  var kept = tgProp_('TG_SEND_TICKET').split('|');
  return kept.length === 2 && kept[0] === chat ? kept[1] : '';
}

// telegramApi_ on a friend's copy: the relay sends it with the bot's token, only to this copy's own chat.
function telegramRelayApi_(method, payload) {
  var chat = payload && payload.chat_id !== undefined ? String(payload.chat_id) : tgProp_('TELEGRAM_CHAT_ID');
  var ticket = telegramTicketFor_(chat);
  if (!ticket) return { ok: false, description: 'not linked' };
  var res = UrlFetchApp.fetch(telegramRelayUrl_() + '/send', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'X-Relay-Secret': tgProp_(TG_KEY_PROP_) },
    payload: JSON.stringify({ method: method, payload: payload, ticket: ticket, chat: chat })
  });
  try { return JSON.parse(res.getContentText()); } catch (err) { return { ok: false, description: 'relay' }; }
}

// A photo the person sent (receipt reading, PhotoCapture.gs), downloaded through the relay.
function telegramRelayFile_(filePath) {
  var res = UrlFetchApp.fetch(telegramRelayUrl_() + '/file', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { 'X-Relay-Secret': tgProp_(TG_KEY_PROP_) },
    payload: JSON.stringify({ file_path: filePath })
  });
  if (res.getResponseCode() !== 200) return null;
  var out;
  try { out = JSON.parse(res.getContentText()); } catch (err) { return null; }
  if (!out || !out.ok || !out.base64) return null;
  return Utilities.newBlob(Utilities.base64Decode(out.base64), out.mime || 'image/jpeg', 'telegram-photo');
}

// "/start <link id>" on a friend's copy (handleTelegramMessage_): the relay sent it here because the link id is this copy's.
function handleTelegramFriendStart_(msg, code) {
  var chat = String(msg.chat.id);
  var linked = tgProp_('TELEGRAM_CHAT_ID');
  var say = function (key) {
    telegramApi_('sendMessage', { chat_id: chat, text: tr_(key), reply_to_message_id: msg.message_id, allow_sending_without_reply: true });
  };
  if (!telegramFriendBotOn_() || code !== tgProp_('TG_LINK_ID')) { say('telegramBot.linkWrong'); return; }
  if (linked && linked !== chat) { say('telegramBot.otherChat'); return; }
  PropertiesService.getScriptProperties().setProperty('TELEGRAM_CHAT_ID', chat);
  if (TG_REQUEST_TICKET_ && TG_REQUEST_TICKET_.chat === chat) {
    PropertiesService.getScriptProperties().setProperty('TG_SEND_TICKET', chat + '|' + TG_REQUEST_TICKET_.ticket);
  }
  TG_LINKED_NOW_ = true;
  // The bot's tour starts at once for someone new to it (BotTour.gs); otherwise only the "linked" line.
  if (linked !== chat && !botTourDone_() && !botTourState_()) botTourSay_(botTourStart_(), tr_('telegramBot.linked'));
  else say('telegramBot.linked');
}

// The bot's username, for the t.me link: asked once (the owner's copy from Telegram, a friend's from the relay) and kept.
function telegramBotUsername_() {
  var kept = tgProp_('TG_BOT_USERNAME');
  if (kept) return kept;
  var name = '';
  try {
    if (getTelegramToken_()) {
      var me = telegramApi_('getMe', {});
      name = me && me.ok && me.result ? String(me.result.username || '') : '';
    } else {
      var res = UrlFetchApp.fetch(telegramRelayUrl_() + '/info', { muteHttpExceptions: true });
      var info = res.getResponseCode() === 200 ? JSON.parse(res.getContentText()) : null;
      name = info && info.username ? String(info.username) : '';
    }
  } catch (err) { name = ''; }
  name = name.replace(/[^A-Za-z0-9_]/g, '');
  if (name) PropertiesService.getScriptProperties().setProperty('TG_BOT_USERNAME', name);
  return name;
}

function getTelegramBot() {
  if (!telegramOffered_()) return { offered: false };
  if (getTelegramToken_() || canMakeWhatsAppInvites_()) {
    // The owner's copy: linked from the Sheet menu as before; the card shows whether it is linked, and the invitations.
    return { offered: true, owner: true, on: telegramLinked_(), linked: telegramLinked_() };
  }
  var on = telegramFriendBotOn_();
  var key = tgProp_(TG_KEY_PROP_), linkId = tgProp_('TG_LINK_ID');
  var url = getWebAppUrl_();
  if (!url) { try { url = String(ScriptApp.getService().getUrl() || ''); } catch (err) { url = ''; } }
  var user = on ? telegramBotUsername_() : '';
  return {
    offered: true, owner: false, on: on, linked: on && !!tgProp_('TELEGRAM_CHAT_ID'),
    code: on && key && linkId && url ? ['TG1', linkId, url, key].join(' ') : '',
    link: on && user && linkId ? 'https://t.me/' + user + '?start=' + linkId : '',
    tourDone: botTourDone_()
  };
}

function turnOnTelegramBot() {
  if (!telegramOffered_()) throw codedError_('feature_off', tr_('telegramBot.off'));
  if (getTelegramToken_() || canMakeWhatsAppInvites_()) return getTelegramBot();   // the owner's copy is linked from the Sheet menu
  var props = PropertiesService.getScriptProperties();
  if (tgProp_(TG_KEY_PROP_).length < 24) props.setProperty(TG_KEY_PROP_, generateAccessCode_());
  if (tgProp_('TG_LINK_ID').length < 8) props.setProperty('TG_LINK_ID', Utilities.getUuid().replace(/-/g, '').substring(0, 16));
  props.setProperty('TELEGRAM_FRIEND_BOT', 'on');
  // One review bot at a time: Telegram from now on (the WhatsApp bot, if it was on, is turned off; nothing deleted).
  if (tgProp_('WHATSAPP_BOT') === 'on') props.setProperty('WHATSAPP_BOT', 'off');
  props.deleteProperty('REVIEW_BOT');
  return getTelegramBot();
}

function turnOffTelegramBot() {
  var props = PropertiesService.getScriptProperties();
  if (getTelegramToken_()) return getTelegramBot();
  props.setProperty('TELEGRAM_FRIEND_BOT', 'off');
  props.deleteProperty('TELEGRAM_CHAT_ID');   // turning on again links afresh with the Start button
  props.deleteProperty('TG_SEND_TICKET');
  return getTelegramBot();
}

// ---- Invitation codes, the same recipe as WhatsApp's (WhatsApp.gs) with its own prefix: a code works only for its bot ----
function telegramInviteCode_(number) { return botInviteCode_('expense-tracker-telegram-invite-v1:', 'TG-', number); }

function telegramInviteNumber_(payload) {
  var number = String((payload && payload.number) || '').replace(/\D/g, '');
  if (number.length < 8 || number.length > 15) throw codedError_('bad_number', tr_('telegramBot.badNumber'));
  return number;
}

function makeTelegramInvite(payload) {
  if (!canMakeWhatsAppInvites_()) throw codedError_('feature_off', tr_('telegramBot.off'));
  var number = telegramInviteNumber_(payload);
  return { number: number, code: telegramInviteCode_(number), username: telegramBotUsername_() };
}

function useTelegramInvite(payload) {
  var number = telegramInviteNumber_(payload);
  var typed = String((payload && payload.code) || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (typed !== telegramInviteCode_(number).replace(/-/g, '')) throw codedError_('bad_invite', tr_('telegramBot.inviteWrong'));
  var already = telegramOffered_();
  if (String(getSettingsMap().telegram_offered || '').toLowerCase() !== 'yes') setSetting_('telegram_offered', 'yes');
  return { already: already, bot: getTelegramBot() };
}
