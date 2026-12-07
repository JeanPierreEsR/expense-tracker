// A purchase confirmed from Needs review in a currency its card does not charge in waits for the charge, like the "+" form's empty
// "What did the card charge?" (owner's trip, 2026-12-06), and a one-time catch-up marks the last 30 days' on the owner's copy. Made-up data.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function setup() {
  const { rt } = freshApp({ small: true });   // the owner's copy: no installer FEATURES
  const card = rt.api("savePaymentMethod", { nickname: "Tarjeta viaje", type: "credit", currencies: ["PEN", "USD"], last_4: "4321" });
  const cash = rt.rows("Payment Methods").find((p) => p.type === "cash");
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  let n = 0;
  const add = (fields) => {
    const id = "chg-" + (++n);
    rt.run(`appendRowObject('Entries', ${JSON.stringify(Object.assign({ id, type: "expense", date: today(), amount: 12500, currency: "CRC", category_id: cat.id,
      description: "Mercado", payment_method_id: card.id, paid_by: "me", status: "pending", source: "whatsapp", created_at: "2026-11-01T10:00:00" }, fields))}); bumpVersion_('ENTRIES_VERSION');`);
    return id;
  };
  const row = (id) => rt.rows("Entries").find((e) => e.id === id);
  const confirm = (id) => rt.api("saveEntryAll", { kind: "confirm", id });
  return { rt, card, cash, add, row, confirm };
}

test("confirmed in a currency the card does not charge in: it waits for the charge", () => {
  const { rt, add, row, confirm } = setup();
  const id = add({});
  confirm(id);
  assert.equal(row(id).status, "confirmed");
  assert.equal(row(id).charge_pending, "1");
  assert.ok(rt.api("listPendingCharges", {}).some((c) => c.id === id));
});

test("nothing waits when the card charges that currency, there is no card list, a friend paid, or it is not an expense", () => {
  const { add, row, confirm, cash } = setup();
  const ids = [
    add({ currency: "USD", amount: 16 }),
    add({ payment_method_id: cash.id }),
    add({ paid_by: "friend-1" }),
    add({ type: "income" })
  ];
  ids.forEach(confirm);
  ids.forEach((id) => assert.ok(!row(id).charge_pending, id));
});

test("the owner's one-time catch-up marks only the last 30 days' confirmed purchases", () => {
  const { rt, add, row } = setup();
  const old = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
  const recent = add({ status: "confirmed" });
  const older = add({ status: "confirmed", date: old });
  const waiting = add({});   // still in Needs review: it is marked when confirmed
  rt.api("getMeta", {});
  assert.ok(rt.svc.props.get("HEALS_DONE").split(",").includes("charges-waiting-recent"));
  assert.equal(row(recent).charge_pending, "1");
  assert.ok(!row(older).charge_pending);
  assert.ok(!row(waiting).charge_pending);
});
