"use strict";
// "Bank emails I couldn't read" clean-up (2026-12-15): the owner's list had five rows. Made-up names, amounts and numbers only.
// - Apple's "Cambios a tus suscripciones de Apple" is a plan-change notice, no money: no entry, not listed.
// - A subject that opens with the person's name before "has realizado" loses it, even when the greeting is in capitals.
// - A row logged before that still shows without the name.
// - Gmail handing over an EMPTY subject: the app asks Gmail once more, so the bank's rule can still read the e-mail.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, BCP_SENDER } = require("./helpers");

const APPLE = "no_reply@email.apple.com";
const FALABELLA = "notificaciones@pe.notificaciones.bancofalabella.com";
const run = (rt) => JSON.parse(JSON.stringify(rt.run("processEmails()")));
const unread = (rt) => { try { return rt.rows("Unread Emails"); } catch (e) { return []; } };
const listed = (rt) => JSON.parse(JSON.stringify(rt.run("listUnreadEmails_('2000-01-01')")));
const shape = (rt, subject, body) => rt.run(`unreadSubjectShape_(${JSON.stringify(subject)}, ${JSON.stringify(body)})`);

test("Apple's subscription-change notice makes no entry and is not listed", () => {
  const { rt } = freshApp({ small: true });
  const before = rt.rows("Entries").length;
  rt.svc.gmail.addEmail({ from: "Apple <" + APPLE + ">", subject: "Cambios a tus suscripciones de Apple",
    body: "Tu suscripción a Servicio Uno ahora te ofrece más\nTus servicios anteriores\nServicio Dos (mensual)\nS/ 10.00\nSe renovará el 1 de enero\nS/ 9.00" });
  run(rt);
  assert.equal(rt.rows("Entries").length, before);
  assert.equal(unread(rt).filter((r) => r.sender === APPLE).length, 0);
});

test("a name opening the subject before 'has realizado' is dropped, also with a greeting in capitals", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(shape(rt, "ROSA has realizado una transferencia", "Transferencia a terceros\nHola, ROSA Lopez\n..."), "has realizado una transferencia");
  assert.equal(shape(rt, "Rosa has realizado una transferencia", ""), "has realizado una transferencia", "no greeting, not one of My names");
  assert.equal(shape(rt, "Rosa Lopez, has realizado un pago", ""), "has realizado un pago");
  // Left alone: a subject that starts with the verb, and words before something that is not "has <done>".
  assert.equal(shape(rt, "Has realizado una transferencia", ""), "has realizado una transferencia");
  assert.equal(shape(rt, "Constancia de transferencia", ""), "constancia de transferencia");
  assert.equal(shape(rt, "Ya has realizado tu pago", ""), "ya has realizado tu pago", "an everyday word is not a name");
  assert.equal(shape(rt, "Hoy has recibido un abono", ""), "hoy has recibido un abono");
});

test("a row logged with the name before this fix is listed without it", () => {
  const { rt } = freshApp({ small: true });
  rt.run("ensureUnreadEmailsSheet_()");
  rt.run(`appendRowObject('Unread Emails', { id: '${FALABELLA}|rosa has realizado una transferencia|no_rule', sender: '${FALABELLA}',
    subject: 'rosa has realizado una transferencia', kind: 'no_rule', count: 1, first_seen: '2026-11-23', last_seen: '2026-11-23' })`);
  const row = listed(rt).find((r) => r.sender === FALABELLA);
  assert.ok(row);
  assert.equal(row.subject, "has realizado una transferencia");
});

test("a bank e-mail whose subject Gmail hands over empty is read through a second ask", () => {
  const { rt } = freshApp({ small: true });
  const subject = "Realizaste un consumo con tu Tarjeta de Débito BCP - Servicio de Notificaciones BCP";
  const thread = rt.svc.gmail.addEmail({ from: "BCP Notificaciones <" + BCP_SENDER + ">", subject,
    body: ["Hola Eva,", "Realizaste un consumo de S/ 7.50 con tu Tarjeta de Débito BCP en TIENDA INVENTADA.", "Total del consumo", "S/ 7.50",
      "Número de Tarjeta de Débito", "************1234", "Empresa", "TIENDA INVENTADA", "Número de operación", "000111"].join("\n") });
  const msg = thread.messages[0];
  const real = msg.getSubject;
  let asked = 0;
  msg.getSubject = () => (asked++ === 0 ? "" : real());   // the scan's first look is empty; Gmail's second answer is the real subject
  run(rt);
  const e = rt.rows("Entries").find((x) => x.source === "email" && Number(x.amount) === 7.5);
  assert.ok(e, "the purchase became an entry");
  assert.equal(unread(rt).filter((r) => r.sender === BCP_SENDER).length, 0, "nothing listed as unread");
});
