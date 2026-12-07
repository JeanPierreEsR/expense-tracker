"use strict";
// "Bank emails I couldn't read" keeps a subject's wording, never a person's name (2026-12-06). Made-up names only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const shape = (rt, subject, body) => rt.run(`unreadSubjectShape_(${JSON.stringify(subject)}, ${JSON.stringify(body)})`);

test("the name the e-mail greets is dropped from the subject", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(shape(rt, "Rosa has realizado una transferencia", "¡Hola, Rosa!\nTransferencia a terceros"), "has realizado una transferencia");
  assert.equal(shape(rt, "Rosa, has realizado una transferencia", "Hola Rosa Lopez:\n..."), "has realizado una transferencia");
  assert.equal(shape(rt, "Rósa has realizado una transferencia", "¡Hola, Rosa!"), "has realizado una transferencia", "accents do not matter");
});

test("the person's own names (My names) are dropped even without a body", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`setSetting_('owner_names', 'Eva Carla Ramos')`);
  assert.equal(shape(rt, "Eva, se ha realizado un pago recurrente a tu tarjeta 1234", ""), "se ha realizado un pago recurrente a tu tarjeta #");
});

test("a greeting with no name, and a subject with no name, are left as they are", () => {
  const { rt } = freshApp({ small: true });
  assert.equal(shape(rt, "Hola, aquí tienes tu comprobante por yapeo dólares", "Hola, aquí tienes tu comprobante"), "hola, aquí tienes tu comprobante por yapeo dólares");
  assert.equal(shape(rt, "Realizaste un consumo 123", ""), "realizaste un consumo #");
});

test("a logged row keeps no name", () => {
  const { rt } = freshApp({ small: true });
  rt.run(`logUnreadEmail_('notificaciones@pe.notificaciones.bancofalabella.com', 'Rosa has realizado una transferencia', 'no_rule', '2026-12-06', { getPlainBody: function () { return '¡Hola, Rosa!'; } })`);
  const row = rt.rows("Unread Emails").pop();
  assert.equal(row.subject, "has realizado una transferencia");
});
