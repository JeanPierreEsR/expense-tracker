// AhorraMás statements are saved by currency (AHORRA-PEN / AHORRA-USD). Once the AhorraMás account has a number per currency, the coverage
// list, the month table and the inbox count put them under that number: one row per number, not a "soles" row AND a "…1111" row
// (owner, 2026-12-11). Made-up bank, accounts, digits and dates only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

function setup(opts = {}) {
  const { rt } = freshApp({ small: true });
  const bank = rt.api("addBank", { name: "SIP" });
  const ahorra = rt.api("savePaymentMethod", { nickname: "AhorraMás", type: "debit", bank_id: bank.id, last_4: "1111", currencies: ["PEN", "USD"],
    last_4_more: opts.noUsd ? [] : [{ currency: "USD", digits: "2222" }] });
  rt.api("savePaymentMethod", { nickname: "Made-up CTS", type: "debit", bank_id: bank.id, last_4: "3333", currencies: ["PEN"] });
  const row = (key, label, end) => ({ account_key: key, account_label: label, kind: "ahorramas", period_start: end.slice(0, 8) + "01", period_end: end,
    file_name: "f.pdf", processed_at: "2026-11-12", lines_total: 3, verified: false });
  rt.api("admin_seedStatementUploads", { rows: [row("AHORRA-PEN", "AhorraMás soles", "2026-11-09"), row("AHORRA-USD", "AhorraMás dólares", "2026-11-09")] });
  rt.run("ensureStatementInboxSheet_(); 1");
  const inbox = (id, label) => rt.run(`appendRowObject('Statement Inbox', ${JSON.stringify({ id, message_id: "m-" + id, attachment_name: "(link)",
    sender_key: "no-reply@operaciones.agora.pe", bank_label: label, bank_keyword: "sip", received: "2026-12-11", status: "new", size_kb: "",
    notified: "", created_at: "2026-12-11" })}); 1`);
  return { rt, ahorra, inbox };
}

test("AhorraMás statements count under the account's number of their currency: one row per number", () => {
  const { rt, ahorra } = setup();
  const cov = rt.api("listStatementCoverage", {}).accounts.filter((a) => /Ahorra/i.test(a.label));
  assert.deepEqual(cov.map((a) => a.key).sort(), ["1111", "2222"], "no AHORRA-PEN / AHORRA-USD rows next to the numbers");
  for (const a of cov) {
    assert.ok(a.last, a.label + " shows its last statement");
    assert.equal(a.last.period_end, "2026-11-09");
    assert.match(a.label, /…(1111|2222)$/);
  }
  const m = rt.api("getStatementMonthMatrix", {});
  assert.deepEqual(m.accounts.map((a) => a.key).sort(), ["1111", "2222"]);
  // Nothing in the Sheet changed: the statements stay saved by currency.
  assert.deepEqual(rt.rows("Statement Uploads").map((u) => String(u.account_key)).sort(), ["AHORRA-PEN", "AHORRA-USD"]);
  assert.ok(ahorra.id);
});

test("an AhorraMás e-mail waits on the number of the currency its subject names, and not on the bank's other accounts", () => {
  const { rt, inbox } = setup();
  inbox("s", "AhorraMás soles");
  let cov = rt.api("listStatementCoverage", {}).accounts;
  const n = (k) => cov.find((a) => a.key === k).inbox_waiting;
  assert.equal(n("1111"), 1);
  assert.equal(n("2222"), 0);
  assert.equal(n("3333"), 0, "the CTS account of the same bank is not waiting for it");
  inbox("x", "AhorraMás");   // no currency named: both numbers
  cov = rt.api("listStatementCoverage", {}).accounts;
  assert.equal(n("1111"), 2);
  assert.equal(n("2222"), 1);
});

test("with no dollars number, the dollars statements keep their own row as before", () => {
  const { rt } = setup({ noUsd: true });
  const keys = rt.api("listStatementCoverage", {}).accounts.filter((a) => /Ahorra/i.test(a.label)).map((a) => a.key).sort();
  assert.deepEqual(keys, ["1111", "AHORRA-USD"]);
  assert.equal(run(rt, "covAhorraDigits_(getAllRows('Payment Methods'), 'AHORRA-PEN')"), "1111");
});
