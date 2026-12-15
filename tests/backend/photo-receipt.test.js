// Receipt-photo text reading: Tesseract (Mac Mini) output variants. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const parse = (rt, text) => rt.run("parsePhotoReceipt_(" + JSON.stringify(text) + ")");

// Tesseract dropped the big "S/" completely: the amount is a bare "12.50 u".
const PLIN_NO_PREFIX = [
  "Pl interbank", "", "¡Plineaste!", "", "Ana Lo* C", "", "... 0...", "",
  "334 - Yape", "", "12.50 u", "", "05 Oct 2026 | 10:30 AM", "",
  "Código de operación: 01234567", "", "Solo con Interbank paga a Plin"
].join("\n");

test("plin photo: amount line with the S/ lost ('12.50 u') is still read", () => {
  const { rt } = freshApp({ small: true });
  const r = parse(rt, PLIN_NO_PREFIX);
  assert.equal(r.amount, 12.5);
  assert.equal(r.currency, "PEN");
  assert.equal(r.externalId, "01234567");
});

test("plin photo: masked card line, date and code are never taken as the amount", () => {
  const { rt } = freshApp({ small: true });
  const text = PLIN_NO_PREFIX.replace("12.50 u", "");
  assert.equal(parse(rt, text).error, "amount");
});

// Received Yape ("¡Te Yapearon!"): same lost-"S/" reading, plus an ad line below.
const YAPE_NO_PREFIX = [
  "¡Te Yapearon!", "", "18.00 a", "", "Ana Lo*", "05 Oct 2026 | 09:15 a.m.",
  "Código de operación: 00765432", "", "*$150 y gana con tu Yape", "Compartir"
].join("\n");

test("yape received: amount line with the S/ lost is read, ad line ignored", () => {
  const { rt } = freshApp({ small: true });
  const r = parse(rt, YAPE_NO_PREFIX);
  assert.equal(r.kind, "yape_received");
  assert.equal(r.type, "income");
  assert.equal(r.amount, 18);
  assert.equal(r.counterparty, "Ana Lo*");
  assert.equal(r.externalId, "00765432");
});

test("yape received: normal 'S/ 18.00' reading still wins", () => {
  const { rt } = freshApp({ small: true });
  const r = parse(rt, YAPE_NO_PREFIX.replace("18.00 a", "S/ 18.00"));
  assert.equal(r.amount, 18);
});

// ---- "¡Yapeaste!" (sent) image; income when the name on it is the owner's ----
const YAPEASTE = [
  "¡Yapeaste!", "", "S/ 6.50", "", "Eva Ram*", "08 oct. 2026 | 3:10 p.m.", "almuerzo del menu", "",
  "CÓDIGO DE SEGURIDAD", "6 1 2", "DATOS DE LA TRANSACCIÓN", "Nro. de celular *** *** 278", "Destino Yape",
  "Nro. de operación 00987654"
].join("\n");

test("yapeaste image: expense to the named person, with the typed message, on the BCP account", () => {
  const { rt } = freshApp({ small: true });
  const r = parse(rt, YAPEASTE);
  assert.equal(r.kind, "yape_sent");
  assert.equal(r.type, "expense");
  assert.equal(r.amount, 6.5);
  assert.equal(r.currency, "PEN");
  assert.equal(r.counterparty, "Eva Ram*");
  assert.equal(r.description, "Yape a Eva Ram* — almuerzo del menu");
  assert.equal(r.externalId, "00987654");
  assert.equal(r.date, "2026-10-08");
  assert.equal(r.time, "15:10:00");
  assert.equal(r.accountByCurrency.PEN, "BCP soles");
});

test("owner name matching: masked surname prefix, accents, several variants; a lone first name never matches", () => {
  const { rt } = freshApp({ small: true });
  const m = (name, owners) => rt.run(`photoIsOwnerName_(${JSON.stringify(name)}, ${JSON.stringify(owners)})`);
  assert.equal(m("Ana Per*", "Ana Maria Perez"), true);
  assert.equal(m("Ana Per*", "Pedro Lopez, Ana Perez"), true, "any variant may match");
  assert.equal(m("Ana Per*", "Pedro Lopez"), false);
  assert.equal(m("Ana*", "Ana Perez"), false, "a single word is not enough");
  assert.equal(m("Eva Ram*", "Ana Perez"), false);
  assert.equal(m("Ana Per*", ""), false);
  assert.equal(m("Ánä Pér*", "Ana Perez"), true);
});

function processYapeaste(rt, ownerNames, text) {
  rt.svc.props.set("TELEGRAM_BOT_TOKEN", "fake-bot-token");
  rt.svc.props.set("TELEGRAM_CHAT_ID", "555");
  if (ownerNames) rt.run(`appendRowObject('Settings', { key: 'owner_names', value: ${JSON.stringify(ownerNames)} })`);
  const before = rt.rows("Entries").length;
  rt.run(`processPhotoText_(555, 1, ${JSON.stringify(text)})`);
  const added = rt.rows("Entries").slice(before);
  assert.equal(added.length, 1);
  return added[0];
}

test("yapeaste image to someone else becomes a pending expense", () => {
  const { rt } = freshApp({ small: true });
  const e = processYapeaste(rt, "Ana Perez", YAPEASTE);
  assert.equal(e.type, "expense");
  assert.equal(e.status, "pending");
  assert.equal(e.source, "photo");
  assert.equal(e.paid_by, "me");
  assert.equal(Number(e.amount), 6.5);
});

test("yapeaste image whose name is the owner's becomes a pending INCOME, and says so", () => {
  const { rt } = freshApp({ small: true });
  const e = processYapeaste(rt, "Pedro Lopez, Eva Ramos", YAPEASTE);
  assert.equal(e.type, "income");
  assert.equal(e.status, "pending");
  assert.equal(e.paid_by, "");
  assert.equal(e.description, "Yape recibido — almuerzo del menu");
  const sent = rt.svc.fetchLog.map((f) => String(f.options.payload)).join(" ");
  assert.match(sent, /matches yours/);
});

test("with no owner_names setting a yapeaste image is just an expense", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(processYapeaste(rt, "", YAPEASTE).type, "expense");
});

test("the same yapeaste image sent twice is only recorded once", () => {
  const { rt } = freshApp({ small: true });
  processYapeaste(rt, "", YAPEASTE);
  const before = rt.rows("Entries").length;
  rt.run(`processPhotoText_(555, 2, ${JSON.stringify(YAPEASTE)})`);
  assert.equal(rt.rows("Entries").length, before);
});

// What Tesseract really produced for such a screen (several passes joined): the big amount
// read as "S14" or lost, noise lines before the name, a stray icon letter before the message.
const YAPEASTE_NOISY = [
  "INONES", "", "jYapeaste!", "", "Si A", "", "Eva Ram*", "© 08 oct. 2026 | © 3:10 p.m.", "", "B almuerzo del menu", "",
  "CODIGO DE SEGURIDAD", "DATOS DE LA TRANSACCION", "Nro. de operacién 00987654",
  "", "iYapeaste!", "S 6", "Eva Ram*"
].join("\n").replace("S 6", "S/ 6.50".replace("/ ", "1").replace(".50", ".50"));

test("noisy Tesseract text: the masked name beats noise lines, the stray icon letter is dropped, 'S1' + amount is read", () => {
  const { rt } = freshApp({ small: true });
  const r = parse(rt, YAPEASTE_NOISY);
  assert.equal(r.counterparty, "Eva Ram*");
  assert.equal(r.note, "almuerzo del menu");
  assert.equal(r.amount, 6.5);
});

// A photo sent to Telegram goes straight to the Mac Mini queue: Google OCR is never tried.
test("telegram photo: queued for the Mac Mini at once, no Google text-reader message", () => {
  const { linkTelegram } = require("./helpers");
  const { rt } = freshApp({ small: true });
  const chatId = linkTelegram(rt);
  rt.run("handleTelegramPhoto_(" + JSON.stringify({
    chat: { id: chatId }, message_id: 7, photo: [{ file_id: "small" }, { file_id: "big" }]
  }) + ")");
  const jobs = rt.run("getAllRows('Photo Jobs')");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].file_id, "big");
  assert.equal(jobs[0].status, "queued");
  const sent = rt.svc.fetchLog.map((f) => f.options.payload).join(" ");
  assert.match(sent, /queued for your Mac Mini/);
  assert.doesNotMatch(sent, /Google/);
});

// Tesseract sometimes reads the printed decimal point as a comma ("S/12,95").
// A comma followed by one or two digits is a decimal mark, never thousands.
const PLIN_COMMA = [
  "Interbank", "¡Plineaste!", "Ana Lo* C", "334 - Plin", "s/12,95 e",
  "Código de operación: 01234567", "Solo con Interbank paga a Plin"
].join("\n");

test("plin photo: 'S/12,95' (comma decimal) is 12.95, not 1295", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(parse(rt, PLIN_COMMA).amount, 12.95);
});

test("plin photo: thousands comma still works ('S/1,295.50' and 'S/1,295')", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(parse(rt, PLIN_COMMA.replace("s/12,95 e", "S/ 1,295.50")).amount, 1295.5);
  assert.equal(parse(rt, PLIN_COMMA.replace("s/12,95 e", "S/ 1,295")).amount, 1295);
});

test("plin photo: a misread like '512.950' is refused, not guessed as 2.95", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(parse(rt, PLIN_COMMA.replace("s/12,95 e", "512.950")).error, "amount");
});

test("plin photo: all reader passes joined (comma pass first) give 12.95", () => {
  const { rt } = freshApp({ small: true });
  const joined = ["Interbank\n¡Plineaste!\nAna Lo* C\n334 - Plin\ns/12,95 e\nCódigo de operación: 01234567",
                  "Interbank\n¡Plineaste!\nAna Lo* C\n334 - Plin\n512.950\nCódigo de operación: 01234567"].join("\n\n");
  assert.equal(parse(rt, joined).amount, 12.95);
});

// Five Tesseract passes are joined with a form feed; one pass that misreads the
// big amount ("S/30.00" as 350.00) is outvoted by the others.
test("plin photo: a single misread pass is outvoted by the other passes", () => {
  const { rt } = freshApp({ small: true });
  const pass = (amt) => ["¡Plineaste!", "Ana Lo* C", "334 - Yape", amt, "05 Oct 2026 | 10:30 AM", "Código de operación: 01234567"].join("\n");
  const text = [pass("s/350.00 4"), pass("s/30.00 4"), pass("s/30.00 v"), pass("s/ 30.00"), pass("30.00 u")].join("\n\f\n");
  const r = parse(rt, text);
  assert.equal(r.amount, 30);
});

// Plin moves soles only. The small copies the Mac reads often show the stylised "S/" as "$" or "$/", and a full-size
// pass can glue it to the amount ("553.35") or misread the big digits ("5/55.55"). Shapes taken from a real reading
// (owner, 2026-12-15), with made-up data.
const plinPass = (amt) => ["Interbank", "¡Plineaste!", "Ana Lopez Tor", "... ... 334 - Plin", amt,
  "15 Dic 2026 | 2:43 PM", "Código de operación: 01234567"].join("\n");

test("plin photo: a '$' or '$/' in front of the amount is soles, never dollars", () => {
  const { rt } = freshApp({ small: true });
  for (const amt of ["$53.35 4", "$/53.35 4", "8/53.35"]) {
    const r = parse(rt, plinPass(amt));
    assert.equal(r.currency, "PEN", amt);
    assert.equal(r.amount, 53.35, amt);
  }
});

test("plin photo: full-size misreads are outvoted by the small copies", () => {
  const { rt } = freshApp({ small: true });
  const text = ["5/55.55 4", "5/55.55 4", "s/55.33 Y", "553.35 Y", "s/53.35 4", "$53.35 4", "$53.35 4", "s/53.35 4", "$/53.35 4"]
    .map(plinPass).join("\n\f\n");
  const r = parse(rt, text);
  assert.equal(r.currency, "PEN");
  assert.equal(r.amount, 53.35);
});

test("plin photo: the 'S/' glued on as a digit ('553.35') votes for the amount read without it", () => {
  const { rt } = freshApp({ small: true });
  const text = ["553.35 Y", "553.35 Y", "s/53.35 4"].map(plinPass).join("\n\f\n");
  assert.equal(parse(rt, text).amount, 53.35);
});

// Someone else's "¡Plineaste!" sent to the person as proof of paying them (owner, 2026-12-15): their own name is on it.
// Income, arriving in the wallet printed after the phone digits; nothing leaves any of the person's accounts.
function linkWallets(rt) {
  const pms = rt.rows("Payment Methods");
  rt.run(`appendRowObject('Settings', { key: 'plin_pen', value: ${JSON.stringify(String(pms[0].id))} })`);
  rt.run(`appendRowObject('Settings', { key: 'yape_pen', value: ${JSON.stringify(String(pms[1].id))} })`);
  return { plin: String(pms[0].id), yape: String(pms[1].id) };
}

test("plin photo to the person's own (cut) name is a pending INCOME into the Plin account, and says so", () => {
  const { rt } = freshApp({ small: true });
  const ids = linkWallets(rt);
  const e = processYapeaste(rt, "Ana Lopez Torres", plinPass("s/53.35 4"));
  assert.equal(e.type, "income");
  assert.equal(e.status, "pending");
  assert.equal(e.description, "Plin recibido");
  assert.equal(e.paid_by, "");
  assert.equal(String(e.payment_method_id), ids.plin);
  assert.equal(String(e.to_payment_method_id || ""), "");
  const sent = rt.svc.fetchLog.map((f) => String(f.options.payload)).join(" ");
  assert.match(sent, /matches yours/);
});

test("own-name plin photo showing '- Yape' after the number arrives in the Yape account", () => {
  const { rt } = freshApp({ small: true });
  const ids = linkWallets(rt);
  const e = processYapeaste(rt, "Ana Lopez Torres", plinPass("s/53.35 4").replace("334 - Plin", "334 - Yape"));
  assert.equal(e.type, "income");
  assert.equal(String(e.payment_method_id), ids.yape);
});

test("own-name plin photo with no wallet printed: income with no account", () => {
  const { rt } = freshApp({ small: true });
  linkWallets(rt);
  const e = processYapeaste(rt, "Ana Lopez Torres", plinPass("s/53.35 4").replace("... ... 334 - Plin", ""));
  assert.equal(e.type, "income");
  assert.equal(String(e.payment_method_id || ""), "");
});

test("plin photo: a saved name without the second surname still matches the longer name on the image", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(processYapeaste(rt, "Ana Lopez", plinPass("s/53.35 4")).type, "income");
});

test("own-name yapeaste photo ('Destino Yape') arrives in the Yape account", () => {
  const { rt } = freshApp({ small: true });
  const ids = linkWallets(rt);
  const e = processYapeaste(rt, "Eva Ramos", YAPEASTE);
  assert.equal(e.type, "income");
  assert.equal(String(e.payment_method_id), ids.yape);
});

test("plin photo to someone else stays a pending expense", () => {
  const { rt } = freshApp({ small: true });
  const e = processYapeaste(rt, "Eva Ramos", plinPass("s/53.35 4"));
  assert.equal(e.type, "expense");
  assert.equal(e.description, "Plin a Ana Lopez Tor");
});

// The amount lines of all 11 passes the new Mac helper made of the owner's real Plin image (S/ 53.35; the old helper's
// 5 passes gave 53.55). Name and code made up.
test("plin photo: the 11 passes of a real reading give 53.35 soles", () => {
  const { rt } = freshApp({ small: true });
  const text = ["s/53.559 9", "s/53.559 9", "555.39 Y", "$53.35 4", "$53.35 4", "$53.35 4", "53,350", "$53.35 4", "", "s/53.35", "Ss"]
    .map(plinPass).join("\n\f\n");
  const r = parse(rt, text);
  assert.equal(r.currency, "PEN");
  assert.equal(r.amount, 53.35);
});

// Interbank's "Plineo exitoso" layout (owner, 2026-12-15). The grey labels "Enviado a" and "Código de operación" are usually
// lost by the reader: the name is the line above the phone line, the code a bare number below it. The passes mirror a real
// reading (one with a letter of the name wrong, some with no date); made-up name, number and code.
const plineoPass = (amt, date, name) => ["Interbank", "Plineo exitoso", amt, date, name, "900 000 334 - Plin", "01234567"]
  .filter((l) => l !== null).join("\n");

test("plineo exitoso: read as a Plin, name, date, time and code voted across passes", () => {
  const { rt } = freshApp({ small: true });
  const text = [
    plineoPass("s/ B3.30", "15 Dic 2026 4:38 PM", "Ana lopez Torres Vil"),
    plineoPass("s/ 53.35", null, "Ena lopez Torres Vil"),
    plineoPass("s/ 53.35", "1501 4:38 Pm", "Ana lopez Torres Vil"),
    plineoPass("s/ 53.35", "15 Dic 2026 4:38 PM", "Ana lopez Torres Vil"),
    plineoPass("s/ 53.35", "15 Dic 2026 4:38 PM", "Ana lopez Torres Vil")
  ].join("\n\f\n");
  const r = parse(rt, text);
  assert.equal(r.kind, "plin_sent");
  assert.equal(r.amount, 53.35);
  assert.equal(r.currency, "PEN");
  assert.equal(r.counterparty, "Ana lopez Torres Vil");
  assert.equal(r.description, "Plin a Ana lopez Torres Vil");
  assert.equal(r.date, "2026-12-15");
  assert.equal(r.time, "16:38:00");
  assert.equal(r.externalId, "01234567");
  assert.equal(r.destWallet, "plin");
});

test("plineo exitoso: labels kept by the reader are dropped from the name and the code", () => {
  const { rt } = freshApp({ small: true });
  const text = ["Plineo exitoso", "S/ 20.00", "15 Dic 2026 4:38 PM", "Enviado a Ana Lopez Torres",
    "900 000 334 - Plin", "Código de operación 01234567"].join("\n");
  const r = parse(rt, text);
  assert.equal(r.counterparty, "Ana Lopez Torres");
  assert.equal(r.externalId, "01234567");
});

test("plineo exitoso with the person's own name is income into the Plin account", () => {
  const { rt } = freshApp({ small: true });
  const ids = linkWallets(rt);
  const e = processYapeaste(rt, "Ana Lopez Torres", plineoPass("s/ 53.35", "15 Dic 2026 4:38 PM", "Ana lopez Torres Vil"));
  assert.equal(e.type, "income");
  assert.equal(e.description, "Plin recibido");
  assert.equal(String(e.payment_method_id), ids.plin);
  assert.equal(String(e.external_id).replace(/^0+/, ""), "1234567");
});
