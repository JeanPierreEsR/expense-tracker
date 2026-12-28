// The Telegram bot for friends (owner's plan "Telegram bot for friends", approved 2026-12-21): one shared bot, each person's
// messages go to their own copy through the Cloudflare relay; a friend's copy holds no bot token and sends through the relay,
// only to its own chat. By invitation only. Made-up numbers, keys and addresses.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { freshApp } = require("./helpers");

const FRIEND_URL = "https://script.google.com/macros/s/FRIENDCOPY123/exec";
const TICKET = "a".repeat(64);

function friendCopy({ invited } = {}) {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");   // made by the installer: a friend's copy
  rt.svc.props.set("WEB_APP_URL", FRIEND_URL);
  if (invited) rt.run("setSetting_('telegram_offered', 'yes')");
  const sent = [];
  rt.state.fetchHandler = (url, opts) => {
    const u = String(url);
    if (u.endsWith("/info")) return { ok: true, username: "made_up_bot" };
    if (u.endsWith("/send")) {
      const b = JSON.parse(opts.payload);
      sent.push(Object.assign({ key: opts.headers["X-Relay-Secret"] }, b));
      return { ok: true, result: { message_id: 100 + sent.length } };
    }
    return { ok: true };
  };
  return { rt, sent };
}
const post = (rt, body) => { rt.ctx.__b = JSON.stringify(body); return JSON.parse(rt.run("doPost({ postData: { contents: __b } }).getContent()")); };
let updateId = 1000;
const update = (rt, text, key, chat = 555) =>
  post(rt, { update_id: ++updateId, message: { message_id: updateId, date: Math.floor(Date.now() / 1000), chat: { id: chat }, from: { id: chat }, text },
    relay_secret: key, relay_ticket: TICKET, relay_chat: String(chat) });

test("a friend's copy not invited: nothing offered, nothing can be turned on, the door stays shut", () => {
  const { rt } = friendCopy();
  assert.deepEqual(JSON.parse(JSON.stringify(rt.api("getTelegramBot"))), { offered: false });
  assert.equal(rt.run("getCapabilities_().telegramBot"), false);
  assert.equal(rt.run("getCapabilities_().telegramBotUsed"), false);
  assert.throws(() => rt.api("turnOnTelegramBot"));
  // A copy with no token and no key no longer takes any update (the older door was open until protected).
  assert.equal(post(rt, { update_id: 1, message: { message_id: 1, chat: { id: 1 }, text: "/start x" } }).ok, false);
});

test("invitation: the owner's copy makes a TG code; the friend's right code + number marks the copy; a WhatsApp code does not", () => {
  const owner = freshApp({ small: true }).rt;
  owner.svc.props.set("TELEGRAM_BOT_TOKEN", "123:made-up-token");
  owner.state.fetchHandler = () => ({ ok: true, result: { username: "made_up_bot" } });
  assert.equal(owner.run("getCapabilities_().telegramInviteMake"), true);
  const inv = owner.api("makeTelegramInvite", { number: "+51 922 222 222" });
  assert.match(inv.code, /^TG-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(inv.username, "made_up_bot");
  const wa = owner.api("makeWhatsAppInvite", { number: "51922222222" }).code;
  assert.notEqual(wa.slice(3), inv.code.slice(3), "each bot has its own codes");
  const { rt } = friendCopy();
  assert.equal(rt.run("getCapabilities_().telegramInviteMake"), false);
  assert.throws(() => rt.api("makeTelegramInvite", { number: "51922222222" }));
  assert.throws(() => rt.api("useTelegramInvite", { code: wa.replace("WA", "TG"), number: "51922222222" }), /doesn't match/);
  assert.throws(() => rt.api("useTelegramInvite", { code: inv.code, number: "51933333333" }), /doesn't match/);
  assert.throws(() => rt.api("useTelegramInvite", { code: inv.code, number: "12" }), /country code/);
  assert.equal(rt.run("getCapabilities_().telegramBot"), false, "refused codes change nothing");
  const r = rt.api("useTelegramInvite", { code: inv.code.toLowerCase().replace(/-/g, " "), number: "51922222222" });
  assert.equal(r.already, false);
  assert.equal(r.bot.offered, true);
  assert.equal(r.bot.on, false);
  assert.equal(rt.run("getCapabilities_().telegramBot"), true);
});

test("turn on: its own key and link id, a code the relay reads, a t.me link; the WhatsApp bot is turned off", () => {
  const { rt } = friendCopy({ invited: true });
  rt.run("setSetting_('whatsapp_offered', 'yes')");
  rt.api("turnOnWhatsAppBot", { number: "51911111111" });
  assert.equal(rt.svc.props.get("REVIEW_BOT"), "whatsapp");
  const s = rt.api("turnOnTelegramBot");
  assert.equal(s.on, true);
  assert.equal(s.linked, false);
  const key = rt.svc.props.get("TELEGRAM_RELAY_SECRET"), linkId = rt.svc.props.get("TG_LINK_ID");
  assert.ok(key.length >= 24 && linkId.length >= 8);
  assert.equal(s.code, `TG1 ${linkId} ${FRIEND_URL} ${key}`);
  // The relay's own reading of that line (cloudflare-worker/telegram-relay.js) accepts it.
  assert.match(s.code, /^TG1\s+([A-Za-z0-9_-]{8,40})\s+(https:\/\/script\.google\.com\/\S+\/exec)\s+(\S{24,})$/);
  assert.equal(s.link, `https://t.me/made_up_bot?start=${linkId}`);
  assert.equal(rt.svc.props.get("WHATSAPP_BOT"), "off", "one review bot at a time");
  assert.ok(!rt.svc.props.get("REVIEW_BOT"));
  assert.equal(rt.api("turnOnTelegramBot").code, s.code, "turning on again keeps the same line (JP's route stays valid)");
  assert.ok(!rt.svc.props.get("TELEGRAM_BOT_TOKEN"), "a friend's copy never holds the bot's token");
});

test("Start with the right link id links the chat (the relay is told), the tour starts, and answers go through the relay", () => {
  const { rt, sent } = friendCopy({ invited: true });
  rt.api("turnOnTelegramBot");
  const key = rt.svc.props.get("TELEGRAM_RELAY_SECRET"), linkId = rt.svc.props.get("TG_LINK_ID");
  assert.equal(update(rt, "/start " + linkId, "another-copy-key-0123456789abcdef").ok, false, "another copy's key is refused");
  const wrong = update(rt, "/start WRONGLINK123", key);
  assert.ok(!wrong.data, "a wrong link id links nothing");
  assert.match(sent.pop().payload.text, /any more|ya no es/i);
  const linked = update(rt, "/start " + linkId, key);
  assert.deepEqual(linked.data, { linked: true });
  assert.equal(rt.svc.props.get("TELEGRAM_CHAT_ID"), "555");
  const hello = sent.pop();
  assert.equal(hello.key, key);
  assert.equal(hello.ticket, TICKET);
  assert.equal(hello.chat, "555");
  assert.equal(hello.method, "sendMessage");
  assert.match(hello.payload.text, /Linked|Vinculado/);
  assert.equal(rt.api("getTelegramBot").linked, true);
  assert.equal(rt.run("getCapabilities_().telegramLinked"), true);
  assert.equal(rt.run("getCapabilities_().telegramRelay"), true, "the privacy card says messages go through the relay");
  // Another chat cannot take the copy over with the same link.
  update(rt, "/start " + linkId, key, 777);
  assert.match(sent.pop().payload.text, /another Telegram chat|otro chat de Telegram/);
  assert.equal(rt.svc.props.get("TELEGRAM_CHAT_ID"), "555");
  // A typed expense lands in this copy.
  const before = rt.rows("Entries").length;
  rt.run("botTourEnd_(true)");
  update(rt, "25 almuerzo", key);
  assert.equal(rt.rows("Entries").length, before + 1);
  assert.ok(sent.length > 0 && sent.every((m) => m.chat === "555" && m.key === key));
});

test("off: the copy only says it is off and forgets the chat; nothing deleted; used stays true", () => {
  const { rt, sent } = friendCopy({ invited: true });
  rt.api("turnOnTelegramBot");
  const key = rt.svc.props.get("TELEGRAM_RELAY_SECRET"), linkId = rt.svc.props.get("TG_LINK_ID");
  update(rt, "/start " + linkId, key);
  const off = rt.api("turnOffTelegramBot");
  assert.equal(off.on, false);
  assert.equal(off.code, "");
  assert.ok(!rt.svc.props.get("TELEGRAM_CHAT_ID"));
  const n = sent.length, entries = rt.rows("Entries").length;
  const answer = update(rt, "25 almuerzo", key);
  assert.match(answer.data.reply, /is off|desactivado/);
  assert.equal(sent.length, n, "the relay sends the reply, the copy sends nothing");
  assert.equal(rt.rows("Entries").length, entries);
  assert.equal(rt.run("getCapabilities_().telegramBotUsed"), true);
  assert.equal(rt.run("getCapabilities_().telegramLinked"), false);
  // Turning on again: the same line, and the WhatsApp bot can take over (Telegram goes off).
  assert.equal(rt.api("turnOnTelegramBot").code.split(" ")[1], linkId);
  rt.run("setSetting_('whatsapp_offered', 'yes')");
  rt.api("turnOnWhatsAppBot", { number: "51911111111" });
  assert.equal(rt.svc.props.get("TELEGRAM_FRIEND_BOT"), "off");
});

test("the owner's copy: nothing changes (token, menu linking, direct sends)", () => {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("TELEGRAM_BOT_TOKEN", "123:made-up-token");
  rt.svc.props.set("TELEGRAM_CHAT_ID", "42");
  assert.equal(rt.run("telegramViaRelay_()"), false);
  const s = rt.api("getTelegramBot");
  assert.equal(s.owner, true);
  assert.equal(s.linked, true);
  const urls = [];
  rt.state.fetchHandler = (url) => { urls.push(String(url)); return { ok: true, result: { message_id: 1 } }; };
  rt.run("telegramApi_('sendMessage', { chat_id: 42, text: 'hi' })");
  assert.ok(urls[0].startsWith("https://api.telegram.org/bot123:made-up-token/"));
  assert.equal(rt.run("isTelegramRelayAuthorized_({})"), true, "his older door rule is unchanged");
});

// ---- The relay (cloudflare-worker/telegram-relay.js) ----
async function loadWorker() {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "cloudflare-worker", "telegram-relay.js"), "utf8");
  const file = path.join(os.tmpdir(), "tg-relay-friends-" + process.pid + "-" + Math.random().toString(36).slice(2) + ".mjs");
  fs.writeFileSync(file, src);
  return (await import("file://" + file)).default;
}
function kv() {
  const m = new Map();
  return { m, get: async (k) => (m.has(k) ? m.get(k) : null), put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); } };
}
const KEY = "friend-key-0123456789abcdefghij";
const LINK = "abcdef0123456789";
const env = (extra = {}) => Object.assign({ RELAY_SECRET: "owner-secret", BOT_TOKEN: "123:made-up-token",
  TG_ROUTES: `TG1 ${LINK} ${FRIEND_URL} ${KEY}`, TG_LINKS: kv(), OWNER_CHAT_ID: "42" }, extra);
const hook = (obj) => new Request("https://relay.example/", { method: "POST", body: JSON.stringify(obj), headers: { "X-Telegram-Bot-Api-Secret-Token": "owner-secret" } });
const ticket = (link, chat) => crypto.createHmac("sha256", "123:made-up-token").update(`tg-send-v1:${link}:${chat}`).digest("hex");

test("relay: Start with a friend's link id goes to that copy with its key; linked → the chat is remembered and routed", async () => {
  const worker = await loadWorker();
  const e = env();
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url: String(url), body: opts && opts.body ? JSON.parse(opts.body) : null });
    if (String(url) === FRIEND_URL) return new Response(JSON.stringify({ ok: true, data: calls.length === 1 ? { linked: true } : {} }));
    return new Response('{"ok":true}');
  };
  await worker.fetch(hook({ update_id: 1, message: { message_id: 1, chat: { id: 555 }, text: "/start " + LINK } }), e);
  assert.equal(calls[0].url, FRIEND_URL);
  assert.equal(calls[0].body.relay_secret, KEY);
  assert.equal(calls[0].body.relay_chat, "555");
  assert.equal(calls[0].body.relay_ticket, ticket(LINK, "555"));
  assert.equal(await e.TG_LINKS.get("chat:555"), LINK);
  // The next message from that chat (no Start) goes to the same copy; the owner's still goes to his.
  await worker.fetch(hook({ update_id: 2, message: { message_id: 2, chat: { id: 555 }, text: "25 almuerzo" } }), e);
  assert.equal(calls[1].url, FRIEND_URL);
  await worker.fetch(hook({ update_id: 3, message: { message_id: 3, chat: { id: 42 }, text: "hola" } }), e);
  assert.notEqual(calls[2].url, FRIEND_URL);
  assert.equal(calls[2].body.relay_secret, "owner-secret");
  // A button tap from the friend's chat follows the chat too.
  await worker.fetch(hook({ update_id: 4, callback_query: { id: "c", data: "x", message: { message_id: 9, chat: { id: 555 } } } }), e);
  assert.equal(calls[3].url, FRIEND_URL);
});

test("relay: a Start the copy refuses is not remembered; a copy's {reply} is sent to the chat", async () => {
  const worker = await loadWorker();
  const e = env();
  const tg = [];
  global.fetch = async (url, opts) => {
    if (String(url) === FRIEND_URL) return new Response(JSON.stringify({ ok: true, data: { reply: "The Telegram bot is off." } }));
    tg.push({ url: String(url), body: JSON.parse(opts.body) });
    return new Response('{"ok":true}');
  };
  await worker.fetch(hook({ update_id: 1, message: { message_id: 1, chat: { id: 555 }, text: "/start " + LINK } }), e);
  assert.equal(await e.TG_LINKS.get("chat:555"), null);
  assert.ok(tg[0].url.endsWith("/sendMessage"));
  assert.equal(tg[0].body.chat_id, "555");
});

test("relay: /send only with the copy's key, a valid ticket, its own chat and an allowed method", async () => {
  const worker = await loadWorker();
  const e = env();
  const sent = [];
  global.fetch = async (url, opts) => { sent.push({ url: String(url), body: JSON.parse(opts.body) }); return new Response('{"ok":true,"result":{"message_id":5}}'); };
  const send = (key, body) => worker.fetch(new Request("https://relay.example/send", { method: "POST", body: JSON.stringify(body), headers: { "X-Relay-Secret": key } }), e);
  const good = { method: "sendMessage", payload: { chat_id: 555, text: "hi" }, chat: "555", ticket: ticket(LINK, "555") };
  assert.equal((await send("wrong-key-0123456789abcdefghijkl", good)).status, 403);
  assert.equal((await send(KEY, Object.assign({}, good, { ticket: ticket(LINK, "777") }))).status, 403, "a ticket for another chat");
  assert.equal((await send(KEY, Object.assign({}, good, { payload: { chat_id: 777, text: "x" } }))).status, 403, "another chat");
  assert.equal((await send(KEY, Object.assign({}, good, { method: "setWebhook" }))).status, 403, "only the bot's own methods");
  assert.equal(sent.length, 0);
  const ok = await send(KEY, good);
  assert.equal(ok.status, 200);
  assert.equal(sent[0].url, "https://api.telegram.org/bot123:made-up-token/sendMessage");
  // answerCallbackQuery has no chat_id: allowed with the ticket.
  assert.equal((await send(KEY, { method: "answerCallbackQuery", payload: { callback_query_id: "c" }, chat: "555", ticket: ticket(LINK, "555") })).status, 200);
});

test("relay: without RELAY_SECRET the friends' side stays shut (testers 2.119.2: anyone could have posted as Telegram)", async () => {
  const worker = await loadWorker();
  const e = env({ RELAY_SECRET: "" });
  const urls = [];
  global.fetch = async (url) => { urls.push(String(url)); return new Response('{"ok":true}'); };
  await worker.fetch(new Request("https://relay.example/", { method: "POST", body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: 555 }, text: "/start " + LINK } }) }), e);
  assert.ok(!urls.includes(FRIEND_URL), "a made-up Start never reaches the friend's copy");
  assert.equal(await e.TG_LINKS.get("chat:555"), null);
  const res = await worker.fetch(new Request("https://relay.example/send", { method: "POST", body: JSON.stringify({ method: "sendMessage", payload: { chat_id: 555, text: "hi" }, chat: "555", ticket: ticket(LINK, "555") }), headers: { "X-Relay-Secret": KEY } }), e);
  assert.equal(res.status, 403);
});

test("relay: with no BOT_TOKEN / TG_ROUTES it behaves exactly as before (safe to paste first)", async () => {
  const worker = await loadWorker();
  let sentBody = null;
  global.fetch = async (url, opts) => { sentBody = opts.body; return new Response('{"ok":true}'); };
  await worker.fetch(new Request("https://relay.example/", { method: "POST", body: JSON.stringify({ update_id: 7, message: { chat: { id: 555 }, text: "/start " + LINK } }) }), {});
  assert.equal(JSON.parse(sentBody).update_id, 7);
  assert.equal(JSON.parse(sentBody).relay_secret, undefined);
  const res = await worker.fetch(new Request("https://relay.example/send", { method: "POST", body: "{}", headers: { "X-Relay-Secret": KEY } }), {});
  assert.equal(res.status, 403);
});
