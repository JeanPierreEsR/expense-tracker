/**
 * Telegram → Apps Script relay.
 *
 * Why this exists: Telegram's webhook delivery requires the webhook URL to
 * answer directly with a plain 200 response. Google Apps Script Web Apps
 * can't do that — every /exec call (GET or POST) answers with a 302
 * redirect to a one-time script.googleusercontent.com URL that holds the
 * real response; a normal browser or HTTP client follows that invisibly,
 * but Telegram's webhook client does not, so it always saw the bare 302
 * and silently dropped the update. This Worker sits in between: it takes
 * Telegram's POST, does the two-hop fetch against Apps Script itself
 * (which it can do transparently, the same way a browser does), and hands
 * Telegram back the final response directly — see CLAUDE.md's "Incident —
 * webhook silently dropping edits" note for the full diagnosis.
 *
 * Deploy: paste this file's contents into a Cloudflare Worker (Workers &
 * Pages → Create → paste over the template's default code) and set
 * APPS_SCRIPT_URL below to the same URL docs/app.js's API_URL uses. Then
 * point Telegram's webhook at *this Worker's* URL instead of the Apps
 * Script URL directly (admin_setTelegramWebhook in Api.gs would need its
 * WEB_APP_URL constant changed to the Worker URL — see CLAUDE.md).
 *
 * Friends (owner's plan "Telegram bot for friends", approved 2026-12-21; specs/review-telegram-email.md § Telegram bot for
 * friends): everyone writes to the owner's ONE bot, and each person's messages go to their OWN copy of the app. Nothing of this
 * runs until the owner adds, in Cloudflare (Settings → Variables and Secrets / Bindings):
 *   BOT_TOKEN  (secret) the bot's token, the same one the owner's copy holds. Friends' copies never get it: they send through
 *              POST /send here, and each copy may only write to its own Telegram chat.
 *   TG_ROUTES  (secret) one line per friend, exactly the code their app shows in More → My profile → Telegram bot:
 *              TG1 <link id> <their copy's address> <their key>
 *   TG_LINKS   (KV namespace binding, free) remembers which Telegram chat belongs to which link id, written when the friend
 *              taps Start on the link their app opens (t.me/<bot>?start=<link id>) and their copy accepts it.
 *   RELAY_SECRET (secret) the webhook protection below: friends are served only when it is set.
 *   OWNER_CHAT_ID (optional) the owner's own chat id: his messages then skip the KV look-up.
 * Doors:
 *   POST /        Telegram's webhook (as before). A chat linked to a friend → that friend's copy, with that copy's key as
 *                 relay_secret and a send ticket; "/start <link id>" from a new chat → that copy (it decides); anything else →
 *                 the owner's copy, exactly as before. A copy's answer { reply } is sent back to the chat (a bot turned off).
 *   POST /send    a friend's copy sends: header X-Relay-Secret = its key, body { method, payload, ticket, chat }. The ticket is
 *                 an HMAC (keyed by BOT_TOKEN) of the link id and chat id, given to the copy with every update, so no KV read
 *                 is needed and a copy can never write to another chat. Only the methods the bot uses are allowed.
 *   POST /file    a friend's copy downloads a photo the person sent: same key, body { file_path }; answers { base64 }.
 *   GET  /info    the bot's username (for the t.me link), nothing else.
 * Logs never hold message text.
 */

const APPS_SCRIPT_URL =
  'https://script.google.com/macros/s/AKfycbxqUmzc0xqrgeF3lpy3nSsCnAhlJSrHJxNOWn-WBPGSEa-6qKeTZb8mvF_veh5MdX1H6g/exec';

// The echo redirect Apps Script issues turned out to be intermittently
// flaky when tested directly (occasional 404 or a hang on the follow-up
// fetch, not just the expected 302 → 200) — a couple of retries with a
// short backoff absorbs that without making Telegram wait too long.
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 800;

async function fetchAppsScript(body, url = APPS_SCRIPT_URL) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
        redirect: 'follow' // default, but explicit: this is what actually does the 302 → 200 hop
      });
      const text = await res.text();
      // Apps Script's own doPost always returns valid JSON with an "ok"
      // field, even for an internal error (see Api.gs) — anything else
      // (an HTML error page, an empty body) means the echo hop itself
      // failed, not the app logic, so treat it as a retryable failure.
      JSON.parse(text);
      return text;
    } catch (err) {
      lastError = err;
      if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    }
  }
  throw lastError;
}

// ---- Friends (see the top of the file) ----
const SEND_METHODS = { sendMessage: 1, editMessageReplyMarkup: 1, editMessageText: 1, answerCallbackQuery: 1, getFile: 1, sendChatAction: 1, deleteMessage: 1 };
const PENDING_TTL_S = 600;   // a Start tapped but not yet accepted by the copy

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });

function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// { linkId: { url, key } } from TG_ROUTES ("TG1 <link id> <address> <key>", one per line).
function routes(env) {
  const out = {};
  String((env && env.TG_ROUTES) || '').split(/\r?\n/).forEach((line) => {
    const m = line.trim().match(/^TG1\s+([A-Za-z0-9_-]{8,40})\s+(https:\/\/script\.google\.com\/\S+\/exec)\s+(\S{24,})$/);
    if (m) out[m[1]] = { url: m[2], key: m[3] };
  });
  return out;
}

// RELAY_SECRET is required too: without it nothing proves a message came from Telegram, so anyone could write to a friend's app as them
// (testers 2.119.2). The owner's own path is unchanged.
function friendsReady(env) { return !!(env && env.BOT_TOKEN && env.TG_ROUTES && env.RELAY_SECRET); }

async function ticketFor(env, linkId, chatId) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.BOT_TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('tg-send-v1:' + linkId + ':' + chatId));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function chatOf(update) {
  const m = update.message || update.edited_message || (update.callback_query && update.callback_query.message);
  if (m && m.chat && m.chat.id !== undefined) return String(m.chat.id);
  if (update.callback_query && update.callback_query.from) return String(update.callback_query.from.id);
  return '';
}

async function telegram(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  return res;
}

// Which friend's copy an update is for: { linkId, route, starting } or null (= the owner's, as before).
async function friendFor(env, update, chat) {
  if (!friendsReady(env) || !chat) return null;
  if (env.OWNER_CHAT_ID && String(env.OWNER_CHAT_ID) === chat) return null;
  const all = routes(env);
  const text = update.message && typeof update.message.text === 'string' ? update.message.text.trim() : '';
  const start = text.match(/^\/start\s+([A-Za-z0-9_-]{8,40})$/);
  if (start && all[start[1]]) return { linkId: start[1], route: all[start[1]], starting: true };
  if (!env.TG_LINKS) return null;
  const linkId = await env.TG_LINKS.get('chat:' + chat);
  if (linkId && all[linkId]) return { linkId, route: all[linkId], starting: false };
  return null;
}

// The copy accepted the Start: this chat is now its chat (a chat it had before is forgotten).
async function rememberLink(env, linkId, chat) {
  if (!env.TG_LINKS) return;
  const before = await env.TG_LINKS.get('link:' + linkId);
  if (before && before !== chat) await env.TG_LINKS.delete('chat:' + before);
  await env.TG_LINKS.put('chat:' + chat, linkId);
  await env.TG_LINKS.put('link:' + linkId, chat);
}

async function forwardToFriend(env, update, chat, friend) {
  const payload = Object.assign({}, update, {
    relay_secret: friend.route.key,
    relay_ticket: await ticketFor(env, friend.linkId, chat),
    relay_chat: chat
  });
  let answer = null;
  try { answer = JSON.parse(await fetchAppsScript(JSON.stringify(payload), friend.route.url)); }
  catch (err) { console.error('Friend copy unreachable: ' + (err && err.name)); }   // never the message text
  const data = answer && answer.data;
  if (friend.starting && data && data.linked) await rememberLink(env, friend.linkId, chat);
  if (data && typeof data.reply === 'string' && data.reply) {
    await telegram(env, 'sendMessage', { chat_id: chat, text: data.reply.slice(0, 4096) });
  }
}

async function sendForApp(env, request) {
  if (!friendsReady(env)) return json({ ok: false, description: 'not set up' }, 403);
  const given = request.headers.get('X-Relay-Secret') || '';
  const all = routes(env);
  const linkId = Object.keys(all).find((id) => given && sameText(given, all[id].key));
  if (!linkId) return json({ ok: false, description: 'forbidden' }, 403);
  let body;
  try { body = await request.json(); } catch (err) { return json({ ok: false, description: 'bad body' }, 400); }
  const method = String((body && body.method) || '');
  const payload = (body && body.payload) || {};
  const chat = String((body && body.chat) || '');
  if (!SEND_METHODS[method]) return json({ ok: false, description: 'method not allowed' }, 403);
  if (!chat || !sameText(String((body && body.ticket) || ''), await ticketFor(env, linkId, chat))) {
    return json({ ok: false, description: 'forbidden' }, 403);
  }
  if (payload.chat_id !== undefined && String(payload.chat_id) !== chat) return json({ ok: false, description: 'chat not allowed' }, 403);
  const res = await telegram(env, method, payload);
  return new Response(await res.text(), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function fileForApp(env, request) {
  if (!friendsReady(env)) return json({ ok: false }, 403);
  const given = request.headers.get('X-Relay-Secret') || '';
  const all = routes(env);
  if (!given || !Object.keys(all).some((id) => sameText(given, all[id].key))) return json({ ok: false }, 403);
  let body;
  try { body = await request.json(); } catch (err) { return json({ ok: false }, 400); }
  const filePath = String((body && body.file_path) || '');
  if (!/^[A-Za-z0-9_\-\/.]{1,200}$/.test(filePath) || filePath.indexOf('..') !== -1) return json({ ok: false }, 400);
  const res = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`);
  if (!res.ok) return json({ ok: false }, 404);
  return json({ ok: true, mime: res.headers.get('Content-Type') || '', base64: toBase64(await res.arrayBuffer()) });
}

let botUsername = '';
async function info(env) {
  if (!botUsername && env && env.BOT_TOKEN) {
    try {
      const me = await (await telegram(env, 'getMe', {})).json();
      if (me && me.ok && me.result) botUsername = me.result.username || '';
    } catch (err) { /* no name yet */ }
  }
  return json({ ok: true, username: botUsername, friends: friendsReady(env) });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST') {
      if (path === '/info') return info(env);
      return new Response('Telegram relay is up.', { status: 200 });
    }
    // A friend's copy sending or downloading (it holds no bot token).
    if (path === '/send') return sendForApp(env, request);
    if (path === '/file') return fileForApp(env, request);

    let body = await request.text();

    // Webhook protection (see menuProtectTelegramWebhook in Telegram.gs). When a
    // RELAY_SECRET is configured in Cloudflare (Settings → Variables and
    // Secrets), only requests carrying it in Telegram's own header are
    // forwarded, and the secret is added to what Apps Script receives — Apps
    // Script can't read headers, and its URL is public, so it checks the body.
    // A rejected request still gets a plain 200 (so a stray request can't make
    // Telegram back off) but is dropped here. With no RELAY_SECRET set, nothing
    // changes — safe to paste this version before turning protection on.
    const secret = env && env.RELAY_SECRET;
    if (secret) {
      if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) {
        return json({ ok: false });
      }
    }

    // A friend's chat goes to the friend's own copy (nothing of this runs until BOT_TOKEN, TG_ROUTES and RELAY_SECRET are set).
    if (friendsReady(env)) {
      let update = null;
      try { update = JSON.parse(body); } catch (err) { update = null; }
      if (update) {
        const chat = chatOf(update);
        const friend = await friendFor(env, update, chat);
        if (friend) {
          try { await forwardToFriend(env, update, chat, friend); }
          catch (err) { console.error('Friend update failed: ' + (err && err.name)); }
          return json({ ok: true });
        }
      }
    }

    if (secret) {
      try {
        body = JSON.stringify(Object.assign(JSON.parse(body), { relay_secret: secret }));
      } catch (err) {
        return json({ ok: false });
      }
    }

    try {
      const resultText = await fetchAppsScript(body);
      return new Response(resultText, {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    } catch (err) {
      // Telegram only cares that it got SOME 200 back — returning one
      // here (instead of a 5xx) stops Telegram from marking the webhook
      // itself as broken and backing off future deliveries, even on a
      // request the relay couldn't get through this time. The real
      // owner-facing entry still sits in the review queue / as pending,
      // same as it would if this request had never arrived at all.
      return json({ ok: false, error: String(err) });
    }
  }
};
