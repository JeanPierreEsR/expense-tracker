// More → Privacy (docs/index.html, docs/app.js, docs/strings.js) and the rule for when "Help me improve the app" is shown.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const PerfShare = require("../../docs/perf-share.js");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "docs", f), "utf8");
const html = read("index.html"), strings = read("strings.js"), app = read("app.js");

test("the 'Help me improve the app' row is shown only to a friend who has not agreed to what is shared today", () => {
  const S = PerfShare.SCOPE;
  assert.equal(PerfShare.showImproveRow({}, false), true, "never asked");
  assert.equal(PerfShare.showImproveRow({ asked: true, on: false, scope: S }, false), true, "said no: can change their mind");
  assert.equal(PerfShare.showImproveRow({ asked: true, on: true, scope: S - 1 }, false), true, "agreed to an older version");
  assert.equal(PerfShare.showImproveRow({ asked: true, on: true }, false), true, "agreed before versions existed");
  assert.equal(PerfShare.showImproveRow({ asked: true, on: true, scope: S }, false), false, "agreed: changes it from Privacy instead");
  assert.equal(PerfShare.showImproveRow({ asked: true, on: true, scope: S }, true), false);
  assert.equal(PerfShare.showImproveRow({}, true), false, "never on the owner's phone");
  assert.equal(PerfShare.showImproveRow(null, false), true);
});

test("Feedback & privacy: one row (friends' copies only) opens one screen whose cards open the old pop-ups; the removed rows are gone", () => {
  for (const id of ["more-feedback-privacy-btn", "screen-feedback-privacy", "fp-back-btn", "fp-feedback-btn", "privacy-change-btn", "privacy-share-status", "fp-extras-btn", "fp-erase-btn"]) assert.ok(html.includes(`id="${id}"`), id);
  for (const id of ["more-privacy-btn", "more-perf-share-btn", "more-feedback-btn", "more-extras-btn", "more-devices-btn", "more-erase-btn", "privacy-modal-backdrop"]) assert.ok(!html.includes(`id="${id}"`), id + " is gone");
  assert.match(app, /more-feedback-privacy-btn"\)\.hidden = perfIsOwnerCopy_\(\)/);
  assert.match(app, /fp-feedback-btn"\)\.addEventListener\("click", openFeedbackModal_\)/);
  assert.match(app, /privacy-change-btn"\)\.addEventListener\("click", \(\) => openPerfShareModal_\(null\)\)/);
  assert.match(app, /fp-extras-btn"\)\.addEventListener\("click"/);
  assert.match(app, /document\.getElementById\("fp-back-btn"\)\.addEventListener\("click", \(\) => showScreen\("more"\)\)/);
  // the status line is refreshed right after the person saves their choice, and each time the screen opens
  assert.match(app, /function perfShareAnswer_\(on\) \{[\s\S]*?refreshPrivacyStatus_\(\);/);
  assert.match(app, /function showFeedbackPrivacyScreen\(\) \{[\s\S]*?refreshPrivacyStatus_\(\);/);
  assert.ok(app.match(/const MORE_SUBSCREENS = \[([^\]]*)\]/)[1].includes('"feedback-privacy"'));
});

test("the one row replaces the old ones inside the friends-only part of More", () => {
  assert.ok(html.indexOf('id="more-perf-btn"') < html.indexOf('id="more-feedback-privacy-btn"'));
  assert.ok(html.indexOf('id="more-feedback-privacy-btn"') < html.indexOf('id="more-signout-btn"'));
});

test("every text of the Privacy pop-up exists in both languages, and the page uses only keys that exist", () => {
  const keys = [...html.slice(html.indexOf('id="screen-feedback-privacy"'), html.indexOf('id="screen-statements"')).matchAll(/data-i18n="(privacy\.[A-Za-z]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 17, "the page has all its sections");
  for (const k of [...keys, "more.feedbackPrivacy", "fp.title", "fp.feedbackHead", "fp.feedbackHint", "fp.feedbackBtn", "fp.shareHead", "fp.extrasHead", "fp.extrasHint", "fp.extrasBtn", "fp.dataHead", "fp.eraseHead", "privacy.statusOn", "privacy.statusOff", "privacy.statusOld"]) {
    assert.ok(new RegExp(`"${k.replace(/\./g, "\\.")}": \\{ en: ".+", es: ".+" \\}`).test(strings), k);
  }
});

test("what the card promises is what the app does: it names every kind of count, and says the files stay on the phone", () => {
  const en = /"privacy\.agree": \{ en: "([^"]*)"/.exec(strings)[1];
  for (const part of ["how fast", "failed", "confirmed", "changed or discarded", "screen"]) assert.ok(en.includes(part), part);
  const never = /"privacy\.never": \{ en: "([^"]*)"/.exec(strings)[1];
  for (const part of ["expenses", "photos", "PDF", "access code"]) assert.ok(never.includes(part), part);
  assert.match(/"privacy\.readsFiles": \{ en: "([^"]*)"/.exec(strings)[1], /not uploaded/);
  // the statement and receipt readers really are on-device (the promise would be false otherwise)
  assert.match(app, /Nothing is uploaded and the photo is not\s+\/\/ kept/);
  assert.match(read("statements.js"), /the file\s+\/\/ never leaves the device/);
});

test("the consent pop-up and the Privacy card describe the same things (the card is not allowed to promise less or more)", () => {
  const body = /"perfShare\.body": \{ en: "([^"]*)"/.exec(strings)[1];
  const agree = /"privacy\.agree": \{ en: "([^"]*)"/.exec(strings)[1];
  for (const part of ["how fast each action ran", "which action failed", "short code", "never what is in it", "how many times you open each screen"]) {
    assert.ok(body.includes(part), "pop-up: " + part);
    assert.ok(agree.includes(part), "card: " + part);
  }
});

// Uber's receipts are read since 2026-12-28 while every text spoke only of bank e-mails (testers 2.121.1).
test("every text that says which e-mails the app reads names Uber's receipts too, in both languages, while the app reads them", () => {
  const backend = (f) => fs.readFileSync(path.join(__dirname, "..", "..", "backend", f), "utf8");
  assert.match(backend("UberRides.gs"), /var UBER_SENDER_ = 'noreply@uber\.com'/, "Uber is no longer read: take it out of these texts");
  for (const k of ["privacy.readsMail", "privacy.readsMailOutlook", "outlook.lead", "outlook.honest", "outlook.disconnectAsk", "bankMail.intro", "extras.bankBody"]) {
    const m = new RegExp(`"${k.replace(/\./g, "\\.")}": \\{ en: "([^"]*)", es: "([^"]*)" \\}`).exec(strings);
    assert.ok(m, k);
    assert.match(m[1], /Uber/, k + " en"); assert.match(m[2], /Uber/, k + " es");
  }
  const setup = read("setup/index.html");
  for (const k of ["optGmailMore", "approveExtraGmail"]) {
    const lines = setup.split("\n").filter((l) => l.trim().startsWith(k + ":"));
    assert.equal(lines.length, 2, k);
    for (const l of lines) assert.match(l, /Uber/, k);
  }
});

test("the public privacy page covers e-mails, Outlook and both bots, and says what the relays keep, in both languages", () => {
  const page = read("privacy.html").replace(/\s+/g, " ");
  const en = page.slice(page.indexOf('<section id="en"'), page.indexOf('<section id="es"')), es = page.slice(page.indexOf('<section id="es"'));
  for (const w of ["Uber's receipts", "Outlook", "Microsoft", "Telegram messages", "WhatsApp messages", "It does keep the person's WhatsApp number", "which Telegram chat is theirs"]) assert.ok(en.includes(w), w);
  for (const w of ["recibos de Uber", "Outlook", "Microsoft", "Mensajes de Telegram", "Mensajes de WhatsApp", "Sí guarda el número de WhatsApp", "cuál es su chat de Telegram"]) assert.ok(es.includes(w), w);
  assert.ok(!/keeps nothing|no guarda nada/.test(page), "the relays do keep an address and a key");
});

// The statement search reads more than bank senders (testers 2.121.2): said while it does.
test("the privacy texts say the app also looks for statement PDFs: self-sent ones, and others when asked", () => {
  const inbox = fs.readFileSync(path.join(__dirname, "..", "..", "backend", "StatementInbox.gs"), "utf8");
  assert.match(inbox, /from:me to:me/, "no longer read: take it out of these texts");
  for (const k of ["privacy.readsMail", "privacy.readsMailOutlook"]) {
    const m = new RegExp(`"${k.replace(".", "\\.")}": \\{ en: "([^"]*)", es: "([^"]*)"`).exec(strings);
    assert.match(m[1], /PDF that you sent to yourself/, k); assert.match(m[2], /PDF que te enviaste/, k);
  }
  const page = read("privacy.html").replace(/\s+/g, " ");
  assert.match(page, /PDF that the person sent to themselves/); assert.match(page, /PDF que la persona se envió/);
});
