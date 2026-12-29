// Uber (owner, 2026-12-28): the receipt (the ride's price) and the bank's e-mails (what the card was charged, the hold and the final charge)
// are ONE entry (backend/UberRides.gs). Made-up rides in the layout of the real e-mails; no real amount, name, place or card.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

const DINERS = "avisos@dinersenlinea.pe", INTERBANK = "servicioalcliente@netinterbank.com.pe", UBER = "noreply@uber.com";
const pad = (n) => String(n).padStart(2, "0");
// A ride yesterday, on Lima's clock (UTC-5): `at("19:10")` is that minute.
const base = () => { const d = new Date(Date.now() - 5 * 3600000 - 86400000); return d.toISOString().slice(0, 10); };
const at = (hm, plusDays = 0) => Date.parse(`${base()}T${hm}:00-05:00`) + plusDays * 86400000;
const dmy = (ms) => { const [y, m, d] = new Date(ms - 5 * 3600000).toISOString().slice(0, 10).split("-"); return `${d}/${m}/${y}`; };
const clock = (ms) => new Date(ms - 5 * 3600000).toISOString().slice(11, 16);

function setup(opts = {}) {
  const { rt } = freshApp({ entries: 200 });
  const rate = opts.rate || 3.5;
  rt.svc.props.set("UBER_RECEIPTS_SINCE", String(opts.since || Date.now() - 5 * 86400000));
  const banks = rt.rows("Banks");
  const card = (bank) => {
    const b = banks.find((x) => x.name === bank);
    return rt.rows("Payment Methods").find((p) => p.bank_id === b.id && p.type === "credit");
  };
  const diners = card("Diners"), inter = card("Interbank");
  const d = new Date(at("12:00") - 5 * 3600000);
  for (const back of [0, 1]) {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + back, 1)).toISOString().slice(0, 7);
    rt.api("setExchangeRate", { year_month: m, month: m, currency: "USD", rate, rate_to_pen: rate });
  }
  return { rt, diners, inter };
}
const run = (rt) => JSON.parse(JSON.stringify(rt.run("processEmails()")));
const usd = (rt, ms, amount, name = "UberDirectPE_USD UBER PEN eg", lag = 40000) => rt.svc.gmail.addEmail({
  from: DINERS, subject: "Estimado Socio:", sentAt: ms + lag,
  body: `Estimado Socio: Le informamos que usted realizó un consumo el ${dmy(ms)} a las ${clock(ms)}:11 horas en el comercio ${name} por un importe de $ ${amount}. Si tuviera alguna consulta comuníquese con nosotros.`
});
const pen = (rt, card, ms, amount, name = "Uber") => {
  const [h, m] = clock(ms).split(":").map(Number);
  rt.svc.gmail.addEmail({ from: INTERBANK, subject: "Ana, realizaste un consumo con tu Tarjeta Interbank Visa Prueba", sentAt: ms + 40000,
    body: ["Ana, realizaste un consumo con tu Tarjeta Interbank Visa Prueba", "Conoce el detalle:", "Tarjeta: ****" + card.last_4, "Comercio: " + name, "Monto: S/. " + amount, "Fecha: " + dmy(ms), `Hora: ${pad(h % 12 || 12)}:${pad(m)} ${h < 12 ? "AM" : "PM"}`].join("\n") });
};
const receipt = (rt, start, paid, total, digits, { lang = "fr", km = "12.30", send = 7000 } = {}) => {
  const t12 = (ms) => { const [h, m] = clock(ms).split(":").map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`; };
  const T = {
    fr: ["Votre course de jeudi soir en Uber", `1 janv. 2026 ${clock(start)}`, "ana, merci d'avoir utilisé Uber", total.replace(".", ",") + " PEN", `${dmy(paid)} ${clock(paid)}`, `${km} kilomètres, 30 minutes`],
    en: ["Your Thursday evening trip with Uber", `Jan 1, 2026 ${t12(start)}`, "Thanks for riding, ana", "PEN " + total, `1/1/26 ${t12(paid)}`, `${km} kilometers, 30 minutes`],
    es: ["Tu viaje del jueves por la noche con Uber", `1 de enero de 2026 ${t12(start).replace("PM", "p. m.").replace("AM", "a. m.")}`, "Gracias por viajar, ana", "S/ " + total, `${dmy(paid)} ${clock(paid)}`, `${km} kilómetros, 30 minutos`]
  }[lang];
  rt.svc.gmail.addEmail({ from: UBER, subject: T[0], sentAt: paid + send,
    body: ["", T[1], T[2], "Total " + T[3], "Prix de la course " + T[3], "Paiements", digits ? `Discover ••••${digits} (Prueba) ${T[3]}` : "Efectivo " + T[3], T[4], "", "UberX", T[5], clock(start), "Calle Prueba 1", clock(paid), "Calle Ejemplo 2"].join("\n") });
};
const uber = (rt) => rt.rows("Entries").filter((e) => e.uber_ride);
const live = (rt) => uber(rt).filter((e) => e.status === "pending" || e.status === "confirmed");
const confirm = (rt, id) => rt.run(`updateRowFields_('Entries', ${JSON.stringify(id)}, { status: 'confirmed' })`);
const isOne = (rt, amount, currency, paid) => {
  const rows = live(rt);
  assert.equal(rows.length, 1, JSON.stringify(rows.map((r) => [r.amount, r.currency, r.uber_ride])));
  const e = rows[0];
  assert.equal(Number(e.amount), amount); assert.equal(e.currency, currency);
  if (paid) { assert.equal(Number(e.paid_amount), paid); assert.equal(e.paid_currency, "PEN"); } else assert.equal(String(e.paid_amount || ""), "");
  assert.equal(e.description, "Uber");
  return e;
};
const listed = (rt, id) => rt.api("listPendingEntries", {}).find((e) => e.id === id);

for (const lang of ["fr", "en", "es"]) test("charged in dollars, receipt in soles (" + lang + "): one entry with both prices", () => {
  const { rt, diners } = setup();
  usd(rt, at("17:20"), "6.20");
  run(rt);
  receipt(rt, at("17:20"), at("17:50"), "21.70", diners.last_4, { lang });
  assert.equal(run(rt).joined, 1);
  const e = isOne(rt, 6.2, "USD", 21.7);
  assert.equal(e.payment_method_id, diners.id);
  assert.equal(e.date, base());
  const transport = rt.rows("Categories").find((c) => c.name === "Transport");
  if (transport) assert.equal(e.category_id, transport.id);
});

test("everything read in one check, or the receipt first: the same one entry, and reading it all again adds nothing", () => {
  for (const order of ["bankFirst", "receiptFirst"]) {
    const { rt, diners } = setup();
    if (order === "receiptFirst") { receipt(rt, at("17:20"), at("17:50"), "21.70", diners.last_4); run(rt); usd(rt, at("17:20"), "6.20"); }
    else { usd(rt, at("17:20"), "6.20"); receipt(rt, at("17:20"), at("17:50"), "21.70", diners.last_4); }
    run(rt);
    isOne(rt, 6.2, "USD", 21.7);
    rt.run("deleteRowsWhere_('Processed Emails', function () { return true; })");
    assert.equal(run(rt).created, 0, order);
    isOne(rt, 6.2, "USD", 21.7);
  }
});

test("hold and final charge in dollars: the final one stays, in every order the e-mails can be read", () => {
  const steps = {
    hold: (rt) => usd(rt, at("19:10"), "15.30"),
    final: (rt) => usd(rt, at("20:02"), "15.40", "UberDirectPE_USD UBER TRI am"),
    receipt: (rt, c) => receipt(rt, at("19:10"), at("20:02"), "53.90", c.last_4)
  };
  for (const order of [["hold", "final", "receipt"], ["hold", "receipt", "final"], ["receipt", "hold", "final"]]) {
    const { rt, diners } = setup();
    for (const s of order) { steps[s](rt, diners); run(rt); }
    isOne(rt, 15.40, "USD", 53.9);
    rt.run("deleteRowsWhere_('Processed Emails', function () { return true; })");
    assert.equal(run(rt).created, 0, order.join());
    isOne(rt, 15.40, "USD", 53.9);
  }
});

test("a rate table out of date does not leave the ride twice", () => {
  for (const rate of [3.0, 4.2]) {
    const { rt, diners } = setup({ rate });
    usd(rt, at("19:10"), "15.30"); usd(rt, at("20:02"), "15.40", "UberDirectPE_USD UBER TRI am"); receipt(rt, at("19:10"), at("20:02"), "53.90", diners.last_4);
    run(rt);
    isOne(rt, 15.40, "USD", 53.9);
  }
});

test("hold and final charge in soles: one entry, the receipt's total, no listed price", () => {
  const steps = {
    hold: (rt, c) => pen(rt, c, at("21:15"), "41.50"),
    final: (rt, c) => pen(rt, c, at("22:05"), "43.20", "Rapyd Uber"),
    receipt: (rt, c) => receipt(rt, at("21:15"), at("22:05"), "43.20", c.last_4)
  };
  for (const order of [["hold", "final", "receipt"], ["hold", "receipt", "final"], ["receipt", "hold", "final"]]) {
    const { rt, inter } = setup();
    for (const s of order) { steps[s](rt, inter); run(rt); }
    assert.equal(isOne(rt, 43.2, "PEN").payment_method_id, inter.id, order.join());
  }
});

test("the hold already confirmed: never changed by itself; the final one asks, and Yes updates it", () => {
  for (const order of ["finalFirst", "receiptFirst"]) {
    const { rt, diners } = setup();
    usd(rt, at("19:10"), "15.30"); run(rt);
    const held = live(rt)[0];
    confirm(rt, held.id);
    const parts = [() => usd(rt, at("20:02"), "15.40", "UberDirectPE_USD UBER TRI am"), () => receipt(rt, at("19:10"), at("20:02"), "53.90", diners.last_4)];
    if (order === "receiptFirst") parts.reverse();
    for (const p of parts) { p(); run(rt); }
    assert.equal(Number(live(rt).find((e) => e.id === held.id).amount), 15.30, order);
    const wait = live(rt).filter((e) => e.status === "pending");
    assert.equal(wait.length, 1);
    assert.equal(Number(wait[0].amount), 15.40);
    const match = listed(rt, wait[0].id).ride_match;
    assert.equal(match.kind, "final"); assert.equal(match.entryId, held.id);
    const bulk = rt.api("confirmEntries", { items: [{ id: wait[0].id }] });
    assert.equal(bulk.confirmed.length, 0, "never confirmed in a group");
    rt.api("joinUberRides", { pendingId: wait[0].id, entryId: held.id });
    const left = live(rt);
    assert.equal(left.length, 1); assert.equal(left[0].id, held.id); assert.equal(left[0].status, "confirmed");
    assert.equal(Number(left[0].amount), 15.40); assert.equal(Number(left[0].paid_amount), 53.9);
    rt.run("deleteRowsWhere_('Processed Emails', function () { return true; })");
    assert.equal(run(rt).created, 0, "nothing comes back");
  }
});

test("the hold confirmed, in soles: the receipt alone already asks, and the final notice does not make a third entry", () => {
  const { rt, inter } = setup();
  pen(rt, inter, at("21:15"), "41.50"); run(rt);
  const held = live(rt)[0]; confirm(rt, held.id);
  receipt(rt, at("21:15"), at("22:05"), "43.20", inter.last_4); run(rt);
  pen(rt, inter, at("22:05"), "43.20", "Rapyd Uber"); run(rt);
  const wait = live(rt).filter((e) => e.status === "pending");
  assert.equal(wait.length, 1);
  assert.equal(listed(rt, wait[0].id).ride_match.kind, "final");
  rt.api("joinUberRides", { pendingId: wait[0].id, entryId: held.id });
  assert.equal(live(rt).length, 1); assert.equal(Number(live(rt)[0].amount), 43.2);
});

test("a shared, confirmed ride: Yes keeps each one's proportion", () => {
  const { rt, inter } = setup();
  pen(rt, inter, at("21:15"), "70.00"); run(rt);
  const held = live(rt)[0], friend = rt.rows("Friends")[0];
  confirm(rt, held.id);
  rt.api("saveEntrySplits", { entryId: held.id, entry_id: held.id, splits: [{ friend_id: friend.id, amount: 35 }] });
  receipt(rt, at("21:15"), at("22:05"), "74.00", inter.last_4); run(rt);
  const wait = live(rt).find((e) => e.status === "pending");
  rt.api("joinUberRides", { pendingId: wait.id, entryId: held.id });
  const splits = rt.rows("Entry Splits").filter((s) => s.entry_id === held.id);
  assert.equal(splits.length, 1); assert.equal(Number(splits[0].amount), 37);
});

test("one check reads the banks' e-mails before Uber's receipts", () => {
  const { rt } = setup();
  const list = JSON.parse(JSON.stringify(rt.run("uniqueSenders_()")));
  assert.equal(list[list.length - 1], UBER); assert.equal(list.filter((s) => s === UBER).length, 1);
});

test("no receipt: both notices stay waiting", () => {
  const { rt } = setup();
  usd(rt, at("19:10"), "15.30"); usd(rt, at("20:02"), "15.40", "UberDirectPE_USD UBER TRI am");
  run(rt);
  assert.equal(live(rt).length, 2);
});

test("two real rides, one asked for the minute the other ends, at the same price: two entries", () => {
  for (const kind of ["usd", "pen"]) {
    const { rt, diners, inter } = setup();
    const card = kind === "usd" ? diners : inter;
    const note = (ms) => (kind === "usd" ? usd(rt, ms, "4.60") : pen(rt, inter, ms, "16.10"));
    note(at("18:00")); note(at("18:20"));
    receipt(rt, at("18:00"), at("18:20"), "16.10", card.last_4, { km: "3.10" });
    run(rt);
    receipt(rt, at("18:20"), at("18:41"), "16.10", card.last_4, { km: "3.20" });
    run(rt);
    assert.equal(live(rt).length, 2, kind);
    assert.ok(live(rt).every((e) => JSON.parse(e.uber_ride).r === "joined"));
  }
});

test("a ride paid in cash is its own entry on its own day; a ride that crosses midnight keeps the day it was asked for", () => {
  const { rt, diners } = setup();
  receipt(rt, at("10:00"), at("10:20"), "9.90", null);
  receipt(rt, at("23:50", -1), at("00:10"), "12.60", diners.last_4);
  run(rt);
  const rows = live(rt);
  assert.equal(rows.length, 2);
  const cash = rows.find((e) => Number(e.amount) === 9.9), late = rows.find((e) => Number(e.amount) === 12.6);
  assert.equal(cash.payment_method_id, ""); assert.equal(cash.date, base());
  assert.equal(late.payment_method_id, diners.id);
  assert.equal(late.date, new Date(at("12:00", -1)).toISOString().slice(0, 10));
});

test("times that prove nothing (a ride booked ahead): Needs review asks, and Yes makes one entry", () => {
  const { rt, diners } = setup();
  usd(rt, at("13:05"), "6.20");
  receipt(rt, at("17:20"), at("17:50"), "21.70", diners.last_4);
  run(rt);
  const rows = live(rt);
  assert.equal(rows.length, 2);
  const asks = rows.map((e) => listed(rt, e.id)).filter((e) => e.ride_match);
  assert.equal(asks.length, 1, "asked once"); assert.equal(asks[0].ride_match.kind, "same");
  rt.api("joinUberRides", { pendingId: asks[0].id, entryId: asks[0].ride_match.entryId });
  isOne(rt, 6.2, "USD", 21.7);
});

test("receipts from before the update, Uber's other e-mails and Uber Eats are left alone", () => {
  const { rt, diners } = setup({ since: Date.now() });
  usd(rt, at("17:20"), "6.20");
  receipt(rt, at("17:20"), at("17:50"), "21.70", diners.last_4);
  rt.svc.gmail.addEmail({ from: UBER, subject: "Comment s'est passé votre récent trajet ?", body: "Nous aimerions savoir" });
  usd(rt, at("13:00"), "8.00", "UBER EATS");
  run(rt);
  assert.equal(live(rt).length, 1);
  assert.equal(String(live(rt)[0].paid_amount || ""), "");
  let unread = []; try { unread = rt.rows("Unread Emails").filter((r) => r.sender === UBER); } catch (e) { /* no tab */ }
  assert.equal(unread.length, 0);
});

test("money and clocks in the ways Uber writes them", () => {
  const { rt } = setup();
  const money = (s) => JSON.parse(JSON.stringify(rt.run(`uberMoney_(${JSON.stringify(s)})`)));
  assert.deepEqual(money("53,90 PEN"), { amount: 53.9, currency: "PEN" });
  assert.deepEqual(money("PEN 16.10"), { amount: 16.1, currency: "PEN" });
  assert.deepEqual(money("S/ 10.00"), { amount: 10, currency: "PEN" });
  const c = (s) => rt.run(`uberClock_(${JSON.stringify(s)})`);
  assert.equal(c("1 janv. 2026 19:10"), 1150);
  assert.equal(c("Jan 1, 2026 5:15 PM"), 1035);
  assert.equal(c("1 ene 2026 7:10 p. m."), 1150);
  assert.equal(c("Jan 1, 2026 12:05 AM"), 5);
});

test("the waiting card, in the app and in Telegram, shows the ride's price beside the charge", () => {
  const { rt, diners } = setup();
  usd(rt, at("17:20"), "6.20"); receipt(rt, at("17:20"), at("17:50"), "21.70", diners.last_4);
  run(rt);
  const e = isOne(rt, 6.2, "USD", 21.7);
  assert.equal(Number(listed(rt, e.id).paid_amount), 21.7);
  const card = rt.run(`formatEntryForTelegram_(getAllRows('Entries').filter(function (x) { return x.id === ${JSON.stringify(e.id)}; })[0], 'Transport')`);
  assert.match(String(card.text || card), /(Listed price|Precio de lista): PEN 21\.70/);
});

// ---- Abroad (2026-12-29): a summary before the receipt, a tip, and a place whose clock is not the bank's ----
// `sent` is when Uber's e-mail left, on Lima's clock; `start` / `paid` are the clocks printed on it, one hour ahead.
const abroad = (rt, sent, { start, paid, total, card, tip, summary, lang = "fr", miles = "12.30" }) => {
  const W = lang === "fr" ? { none: "Ceci n'est pas un reçu de paiement.", pay: "Paiements", subj: "Votre course de samedi matin en Uber", sum: "Voici le récapitulatif des frais" }
    : { none: "This is not a payment receipt.", pay: "Payments", subj: "Your Saturday morning trip with Uber", sum: "Here is your trip summary" };
  rt.svc.gmail.addEmail({ from: UBER, subject: W.subj, sentAt: sent, body: ["1 janv. 2026 " + start, summary ? W.sum : "Merci", `Total ${total.replace(".", ",")} $US`]
    .concat(summary ? [W.none, "Prix de la course 10,00 $US"] : [tip ? "Pourboire 20,00 $US" : "", W.pay, `Visa ••••${card.last_4} (Prueba) ${total.replace(".", ",")} $US`, `01/01/2026 ${paid}`, "UberX", `${miles} miles, 36 minutes`]).join("\n") });
};
const penUsd = (rt, card, ms, amount, name = "UBR* PENDING.UBER.COM") => {
  const [h, m] = clock(ms).split(":").map(Number);
  rt.svc.gmail.addEmail({ from: INTERBANK, subject: "Ana, realizaste un consumo con tu Tarjeta Interbank Visa Prueba", sentAt: ms + 20000,
    body: ["Conoce el detalle:", "Tarjeta: ****" + card.last_4, "Comercio: " + name, "Monto: $ " + amount, "Fecha: " + dmy(ms), `Hora: ${pad(h % 12 || 12)}:${pad(m)} ${h < 12 ? "AM" : "PM"}`].join("\n") });
};

for (const lang of ["fr", "en"]) test("abroad: the trip summary is not a receipt (" + lang + "); hold and tipped receipt are one entry, in any order", () => {
  const steps = {
    hold: (rt, c) => penUsd(rt, c, at("02:04"), "50.10"),
    summary: (rt, c) => abroad(rt, at("02:46"), { start: "3:04", total: "52.00", card: c, summary: true, lang }),
    receipt: (rt, c) => abroad(rt, at("03:01"), { start: "3:04", paid: "4:01", total: "62.00", card: c, tip: true, lang })
  };
  for (const order of [["hold", "summary", "receipt"], ["receipt", "summary", "hold"]]) {
    const { rt, inter } = setup();
    for (const s of order) { steps[s](rt, inter); run(rt); }
    assert.equal(isOne(rt, 62, "USD").payment_method_id, inter.id);
    let unread = []; try { unread = rt.rows("Unread Emails").filter((r) => r.sender === UBER); } catch (e) { /* no tab */ }
    assert.equal(unread.length, 0);
    rt.run("deleteRowsWhere_('Processed Emails', function () { return true; })");
    assert.equal(run(rt).created, 0, order.join());
    isOne(rt, 62, "USD");
  }
});

test("a receipt sent again with a tip: the same ride takes the newest total, whichever is read first", () => {
  for (const reverse of [false, true]) {
    const { rt, inter } = setup();
    const both = [() => receipt(rt, at("21:15"), at("22:05"), "43.20", inter.last_4), () => receipt(rt, at("21:15"), at("22:05"), "48.20", inter.last_4, { send: 600000 })];
    if (reverse) both.reverse();
    for (const b of both) { b(); run(rt); }
    isOne(rt, 48.2, "PEN");
  }
});

test("a tip after the ride was confirmed: the entry is not changed, the new receipt asks, and Yes updates it", () => {
  const { rt, inter } = setup();
  receipt(rt, at("21:15"), at("22:05"), "43.20", inter.last_4); run(rt);
  const held = live(rt)[0]; confirm(rt, held.id);
  receipt(rt, at("21:15"), at("22:05"), "48.20", inter.last_4, { send: 600000 }); run(rt);
  assert.equal(Number(live(rt).find((e) => e.id === held.id).amount), 43.2);
  const wait = live(rt).filter((e) => e.status === "pending");
  assert.equal(wait.length, 1); assert.equal(listed(rt, wait[0].id).ride_match.kind, "final");
  rt.api("joinUberRides", { pendingId: wait[0].id, entryId: held.id });
  assert.equal(live(rt).length, 1); assert.equal(Number(live(rt)[0].amount), 48.2);
});

test("a tip on a ride charged in dollars at home: only the listed price changes", () => {
  const { rt, diners } = setup();
  usd(rt, at("17:20"), "6.20"); receipt(rt, at("17:20"), at("17:50"), "21.70", diners.last_4); run(rt);
  receipt(rt, at("17:20"), at("17:50"), "24.70", diners.last_4, { send: 600000 }); run(rt);
  isOne(rt, 6.2, "USD", 24.7);
});

test("abroad: two rides an hour apart keep their own holds", () => {
  const { rt, inter } = setup();
  penUsd(rt, inter, at("01:04"), "20.00"); penUsd(rt, inter, at("02:04"), "20.00");
  abroad(rt, at("01:31"), { start: "2:04", paid: "2:31", total: "21.00", card: inter, miles: "3.10" });
  abroad(rt, at("02:41"), { start: "3:04", paid: "3:41", total: "22.00", card: inter, miles: "4.10" });
  run(rt);
  assert.deepEqual(live(rt).map((e) => Number(e.amount)).sort(), [21, 22]);
  assert.ok(live(rt).every((e) => JSON.parse(e.uber_ride).r === "joined"));
});

// ---- On the bots (2026-12-29): the ride's question has its two answers, and a message follows its ride ----
function tg(rt) {
  const chat = linkTelegram(rt); let mid = 7000, upd = 9000;
  rt.state.fetchHandler = (url) => (/sendMessage/.test(String(url)) ? { ok: true, result: { message_id: ++mid } } : { ok: true, result: true });
  const calls = (m) => rt.svc.fetchLog.filter((f) => String(f.url).endsWith("/" + m)).map((f) => JSON.parse(f.options.payload));
  return {
    calls, last: () => calls("sendMessage").pop(),
    shown: (id) => calls("editMessageText").filter((c) => c.message_id === id).pop(),
    card: (id) => Number(rt.rows("Telegram Messages").find((m) => m.entry_id === id).message_id),
    tap: (data, id) => rt.rawPost(JSON.stringify({ update_id: ++upd, callback_query: { id: "c", data, message: { chat: { id: chat }, message_id: id } } })),
    say: (text, id) => rt.rawPost(JSON.stringify({ update_id: ++upd, message: { chat: { id: chat }, message_id: ++mid, date: Math.floor(Date.now() / 1000), text, reply_to_message: { message_id: id } } }))
  };
}
function wa(rt) {
  const sent = []; let n = 0;
  for (const [k, v] of Object.entries({ WHATSAPP_RELAY_SECRET: "test-relay-secret-0123456789abcdef", REVIEW_BOT: "whatsapp", WA_OWNER_NUMBER: "51900000000", WA_SWITCH_AT: "2999-01-01T00:00:00", WA_LAST_IN: String(Date.now()) })) rt.svc.props.set(k, v);
  rt.state.fetchHandler = (url, o) => { if (!String(url).endsWith("/send")) return { ok: true }; sent.push(JSON.parse(o.payload).message); return { messages: [{ id: "wamid.out" + sent.length }] }; };
  const post = (m) => rt.rawPost(JSON.stringify({ whatsapp: Object.assign({ id: "wamid.in" + ++n, from: "51900000000" }, m), relay_secret: "test-relay-secret-0123456789abcdef" }));
  return { sent, body: (m) => (m.text ? m.text.body : m.interactive.body.text), ids: (m) => m.interactive.action.buttons.map((b) => b.reply.id), titles: (m) => m.interactive.action.buttons.map((b) => b.reply.title),
    tap: (id, ctx) => post({ type: "interactive", reply_id: id, context_id: ctx }) };
}
const tipped = (rt, inter) => {   // a confirmed ride, then its receipt with a tip
  receipt(rt, at("21:15"), at("22:05"), "43.20", inter.last_4); run(rt);
  const held = live(rt)[0]; confirm(rt, held.id);
  receipt(rt, at("21:15"), at("22:05"), "48.20", inter.last_4, { send: 600000 }); run(rt);
  return { held, wait: live(rt).find((e) => e.status === "pending") };
};
const buttons = (m) => m.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);

test("Telegram: the new price's message offers the two answers, no Confirm; same ride updates both messages, undo brings both back", () => {
  const { rt, inter } = setup(), b = tg(rt), { held, wait } = tipped(rt, inter);
  const ask = b.last();
  assert.match(ask.text, /PEN 43\.20\. Is it the same ride\?/);
  assert.ok(buttons(ask).every((d) => Buffer.byteLength(d) <= 64));
  assert.deepEqual(buttons(ask).map((d) => d.split(":")[0]), ["ubersame", "uberother", "waedit", "discard"]);
  const waitCard = b.card(wait.id);
  b.tap("confirm:" + wait.id, waitCard);
  assert.equal(live(rt).filter((e) => e.status === "confirmed").length, 1, "an old Confirm asks, never a second ride");
  b.say("description Taxi", waitCard);
  assert.equal(live(rt).filter((e) => e.status === "confirmed").length, 1, "nor does an edit in words");
  b.tap(buttons(ask)[0], waitCard);
  assert.equal(live(rt).length, 1); assert.equal(Number(live(rt)[0].amount), 48.2);
  assert.match(b.shown(b.card(held.id)).text, /48\.20/); assert.match(b.shown(b.card(held.id)).text, /Confirmed/);
  assert.match(b.shown(waitCard).text, /same ride as another Uber entry/);
  b.say("undo", waitCard);
  assert.equal(live(rt).length, 2, b.last().text); assert.equal(Number(live(rt).find((e) => e.id === held.id).amount), 43.2);
  assert.match(b.shown(b.card(held.id)).text, /43\.20/);
});

test("Telegram: another ride: not asked again, Confirm comes back and works; a stale answer joins nothing", () => {
  const { rt, inter } = setup(), b = tg(rt), { wait } = tipped(rt, inter), card = b.card(wait.id), ask = buttons(b.last());
  b.tap(ask[0].slice(0, -8) + "00000000", card);
  assert.equal(live(rt).length, 2);
  b.tap(ask[1], card);
  assert.match(b.shown(card).text, /48\.20/); assert.ok(buttons(b.shown(card)).includes("confirm:" + wait.id));
  assert.equal(listed(rt, wait.id).ride_match, undefined, "the app does not ask either");
  b.tap("confirm:" + wait.id, card);
  assert.equal(live(rt).filter((e) => e.status === "confirmed").length, 2);
});

test("WhatsApp: the same two answers", () => {
  for (const pick of [0, 1]) {
    const { rt, inter } = setup(), b = wa(rt), { held, wait } = tipped(rt, inter), ask = b.sent.at(-1), id = "wamid.out" + b.sent.length;
    assert.deepEqual(b.ids(ask).map((d) => d.split(":")[0]), ["ubersame", "uberother", "discard"]);
    for (const l of ["en", "es"]) for (const k of ["bot.uberSameButton", "bot.uberOtherButton"]) assert.ok(rt.run(`tr_('${k}', null, '${l}')`).length <= 20);
    b.tap(b.ids(ask)[pick], id);
    if (!pick) { assert.equal(live(rt).length, 1); assert.equal(Number(live(rt)[0].amount), 48.2); assert.match(b.body(b.sent.at(-1)), /updated: Uber · PEN 48\.20/); assert.equal(live(rt)[0].id, held.id); }
    else assert.deepEqual(b.ids(b.sent.at(-1)).map((d) => d.split(":")[0]), ["confirm", "waedit", "discard"]);
    assert.ok(wait);
  }
});

test("WhatsApp: a waiting ride whose amount changes gets one message quoting the old one; none when closed, on Telegram the message itself changes", () => {
  const go = (rt, inter) => { receipt(rt, at("21:15"), at("22:05"), "43.20", inter.last_4); run(rt); };
  const more = (rt, inter) => { for (const [t, s] of [["46.20", 600000], ["1048.20", 1200000]]) receipt(rt, at("21:15"), at("22:05"), t, inter.last_4, { send: s }); run(rt); };
  let { rt, inter } = setup(), b = wa(rt);
  go(rt, inter); const n = b.sent.length; more(rt, inter);
  assert.equal(b.sent.length, n + 1, "two changes, one message");
  assert.match(b.body(b.sent[n]), /the amount is now PEN 1,048\.20/); assert.equal(b.sent[n].context.message_id, "wamid.out" + n);
  assert.match(b.ids(b.sent[n])[0], /^confirm:/);
  ({ rt, inter } = setup()); b = wa(rt); go(rt, inter); rt.svc.props.set("WA_LAST_IN", "1"); const m = b.sent.length; more(rt, inter);
  assert.equal(b.sent.length, m);
  ({ rt, inter } = setup()); const t = tg(rt); go(rt, inter); const s = t.calls("sendMessage").length; more(rt, inter); rt.run("updateTelegramCards_()");
  assert.equal(t.calls("sendMessage").length, s); assert.match(t.shown(t.card(live(rt)[0].id)).text, /1,048\.20/);
});

test("the same answer tapped twice joins once, and the second says nothing changed; in both languages", () => {
  for (const [lang, words] of [["en", /Nothing changed/], ["es", /No cambió nada/]]) {
    const { rt, inter } = setup(); rt.run(`setSetting_('language', '${lang}')`);
    const b = tg(rt), { held, wait } = tipped(rt, inter);
    const card = b.card(wait.id), data = "ubersame:" + wait.id + ":" + held.id.slice(0, 8);
    b.tap(data, card); const after = JSON.stringify(live(rt)); b.tap(data, card);
    assert.equal(live(rt).length, 1);
    assert.equal(JSON.stringify(live(rt)), after);
    assert.match(b.last().text, words);
  }
});

// A tip added days later: the e-mail's day is another one, the ride's printed date is not.
const dated = (rt, sent, total, { day = "Jan 1, 2026", start = "9:15 PM", km = "12.30" } = {}) => rt.svc.gmail.addEmail({ from: UBER, subject: "Your trip with Uber", sentAt: sent,
  body: [`${day} ${start}`, "Total PEN " + total, "Payments", "Cash PEN " + total, "UberX", `${km} kilometers, 30 minutes`].join("\n") });
const HOUR = 3600000, ago60 = () => Date.now() - 60 * HOUR;

test("a tip that comes a day later: asked about when the ride is confirmed, taken when it waits, and the ride keeps its day", () => {
  for (const confirmed of [true, false]) {
    const { rt } = setup(), t = ago60();
    dated(rt, t, "43.20"); run(rt);
    const held = live(rt)[0], day = String(held.date);
    if (confirmed) confirm(rt, held.id);
    dated(rt, t + 26 * HOUR, "48.20"); run(rt);
    if (confirmed) {
      const wait = live(rt).find((e) => e.status === "pending");
      assert.equal(listed(rt, wait.id).ride_match.entryId, held.id);
      rt.api("joinUberRides", { pendingId: wait.id, entryId: held.id });
    }
    assert.equal(live(rt).length, 1);
    assert.equal(Number(live(rt)[0].amount), 48.2);
    assert.equal(String(live(rt)[0].date), day);
    dated(rt, t + 50 * HOUR, "50.20"); run(rt);   // and once more
    assert.equal(live(rt).length, confirmed ? 2 : 1);
    if (confirmed) assert.ok(listed(rt, live(rt).find((e) => e.status === "pending").id).ride_match);
    rt.run("deleteRowsWhere_('Processed Emails', function () { return true; })");
    assert.equal(run(rt).created, 0, "nothing comes back");
  }
});

test("the same commute on another day is another ride: other printed date, or other length", () => {
  for (const other of [{ day: "Jan 2, 2026" }, { km: "12.40" }]) {
    const { rt } = setup(), t = ago60();
    dated(rt, t, "43.20"); run(rt);
    dated(rt, t + 24 * HOUR, "48.20", other); run(rt);
    assert.equal(live(rt).length, 2);
  }
});

test("the printed date is read in each shape and language", () => {
  const { rt } = setup();
  for (const [text, day] of [["1 janv. 2026 21:15\nTotal PEN 10.00\n", "1 janv. 2026"], ["Jan 1, 2026 9:15 PM\nTotal PEN 10.00\n", "jan 1, 2026"],
    ["1 de enero de 2026 9:15 p. m.\nTotal PEN 10.00\n", "1 de enero de 2026"], ["Thanks\nTotal PEN 10.00 January 1, 2026\n", "january 1, 2026"], ["Thanks\nTotal PEN 10.00\n", ""]]) {
    assert.equal(rt.run(`uberReceiptFields_(${JSON.stringify(text)}).uber.day`), day);
  }
});
