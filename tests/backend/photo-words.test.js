// Words sent with a receipt photo (owner, 2026-12-17): a caption, or a message replying to the photo, applies to the entry the photo
// becomes, exactly as a reply to its card. A photo that gives no entry: words naming an amount are saved as a typed transaction;
// anything else is said not to be used. Made-up values.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const PLIN = [
  "Interbank", "¡Plineaste!", "Ana Lo* C", "334 - Plin", "S/ 12.50",
  "05 Oct 2026 | 10:30 AM", "Código de operación: 01234567"
].join("\n");

function tgApp() {
  const { rt } = freshApp({ small: true });
  const chat = linkTelegram(rt);
  let mid = 100;
  rt.state.fetchHandler = () => ({ ok: true, result: { message_id: ++mid } });
  let n = 0;
  const post = (message) => rt.rawPost(JSON.stringify({ update_id: 7000 + (++n), message: Object.assign({ chat: { id: chat } }, message) }));
  const photo = (messageId, caption) => post(Object.assign({ message_id: messageId, photo: [{ file_id: "f" + messageId }] }, caption ? { caption } : {}));
  const say = (messageId, text, replyTo) => post(Object.assign({ message_id: messageId, text }, replyTo ? { reply_to_message: { message_id: replyTo } } : {}));
  const job = (messageId) => rt.rows("Photo Jobs").find((j) => String(j.message_id) === String(messageId));
  const read = (messageId, text) => rt.api("submitPhotoJobText", { id: job(messageId).id, text });
  const sent = () => rt.svc.fetchLog.map((f) => String(f.options.payload)).join("\n");
  const photoEntry = () => rt.rows("Entries").find((e) => e.source === "photo");
  return { rt, photo, say, job, read, sent, photoEntry };
}

test("a caption is kept with the photo and applied to its entry once read", () => {
  const a = tgApp();
  a.photo(10, "description Lunch with Ana");
  assert.match(a.sent(), /with your words/);
  assert.equal(a.photoEntry(), undefined, "nothing yet: the Mac has not read it");
  a.read(10, PLIN);
  const e = a.photoEntry();
  assert.equal(Number(e.amount), 12.5);
  assert.equal(e.description, "Lunch with Ana");
  assert.equal(e.status, "pending", "still waits for Confirm");
  assert.equal(a.job(10).note, "", "applied once, then cleared");
});

test("a photo with no caption works as before", () => {
  const a = tgApp();
  a.photo(10);
  assert.match(a.sent(), /queued for your Mac Mini/);
  assert.doesNotMatch(a.sent(), /with your words/);
  a.read(10, PLIN);
  assert.ok(a.photoEntry());
});

test("a reply to the photo while it is being read is kept, then applied", () => {
  const a = tgApp();
  a.photo(10);
  a.say(11, "description Taxi home", 10);
  assert.match(a.sent(), /still being read/);
  assert.doesNotMatch(a.sent(), /Reply directly|too old/i);
  a.read(10, PLIN);
  assert.equal(a.photoEntry().description, "Taxi home");
});

test("caption and a later reply are both applied, in order", () => {
  const a = tgApp();
  a.photo(10, "description First");
  a.say(11, "description Second", 10);
  a.read(10, PLIN);
  assert.equal(a.photoEntry().description, "Second");
});

test("once the entry exists, a reply to the photo is a reply to its card", () => {
  const a = tgApp();
  a.photo(10);
  a.read(10, PLIN);
  a.say(11, "description Changed later", 10);
  assert.equal(a.photoEntry().description, "Changed later");
});

test("not a receipt, words with an amount: saved as a typed transaction instead", () => {
  const a = tgApp();
  const before = a.rt.rows("Entries").length;
  a.photo(10, "63 almuerzo");
  a.read(10, "a picture of a cat");
  const added = a.rt.rows("Entries").slice(before);
  assert.equal(added.length, 1);
  assert.equal(Number(added[0].amount), 63);
  assert.match(a.sent(), /saved the transaction from them/);
});

test("not a receipt, words without an amount: nothing saved, and it says the words were not used", () => {
  const a = tgApp();
  const before = a.rt.rows("Entries").length;
  a.photo(10, "description Something");
  a.read(10, "a picture of a cat");
  assert.equal(a.rt.rows("Entries").length, before);
  assert.match(a.sent(), /didn't use the words/);
});

test("a duplicate photo never makes a second entry from its words", () => {
  const a = tgApp();
  a.photo(10);
  a.read(10, PLIN);
  const before = a.rt.rows("Entries").length;
  a.photo(20, "12.50 lunch");
  a.read(20, PLIN);
  assert.equal(a.rt.rows("Entries").length, before);
  assert.match(a.sent(), /reply to its message/);
});

test("a reply to a photo that gave nothing: an amount makes a transaction, other words are refused", () => {
  const a = tgApp();
  a.photo(10);
  a.read(10, "a picture of a cat");
  const before = a.rt.rows("Entries").length;
  a.say(11, "description Nope", 10);
  assert.equal(a.rt.rows("Entries").length, before);
  assert.match(a.sent(), /didn't become a transaction/);
  a.say(12, "40 taxi", 10);
  assert.equal(a.rt.rows("Entries").length, before + 1);
});

test("a reply to a message that is not a photo is handled as before", () => {
  const a = tgApp();
  a.say(11, "description Nothing", 9999);
  assert.equal(a.rt.run("!!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Photo Jobs')"), false, "no photo tab made by a reply");
  assert.match(a.sent(), /too old|Reply directly/i);
});

// WhatsApp: the relay sends the photo's caption as its text.
test("WhatsApp: a photo's caption applies to its entry", () => {
  const SECRET = "test-relay-secret-0123456789abcdef";
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("WHATSAPP_RELAY_SECRET", SECRET);
  rt.svc.props.set("REVIEW_BOT", "whatsapp");
  rt.svc.props.set("WA_SWITCH_AT", "2999-01-01T00:00:00");
  const sent = [];
  rt.state.fetchHandler = (url, opts) => {
    url = String(url);
    if (url.endsWith("/send")) { sent.push(JSON.parse(opts.payload).message); return { messages: [{ id: "wamid.out" + sent.length }] }; }
    return { ok: true };
  };
  let n = 0;
  const post = (msg) => {
    rt.ctx.__b = JSON.stringify({ whatsapp: Object.assign({ id: "wamid.in" + (++n), from: "51900000000" }, msg), relay_secret: SECRET });
    return rt.run("doPost({ postData: { contents: __b } }).getContent()");
  };
  post({ type: "image", media_id: "123", mime: "image/jpeg", text: "description Dinner" });
  assert.equal(sent[sent.length - 1].text.body, rt.run("tr_('photo.queuedWithWords')"));
  const job = rt.rows("Photo Jobs").pop();
  rt.api("submitPhotoJobText", { id: job.id, text: PLIN });
  assert.equal(rt.rows("Entries").find((e) => e.source === "photo").description, "Dinner");
  // A reply to the photo afterwards is about its entry too.
  post({ type: "text", text: "description Dinner with Ana", context_id: "wamid.in1" });
  assert.equal(rt.rows("Entries").find((e) => e.source === "photo").description, "Dinner with Ana");
});
