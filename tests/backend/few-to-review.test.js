// A few lines with no category go to Needs review, many go to Tidy my history (owner, 2026-12-14). The plan says which lines get a
// category by themselves (`filed`), the phone decides; Tidy marks groups of money paid to a person and lists all their entries so each
// can be opened in the edit form (a loan, a repayment, a split). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

function setup() {
  const { rt, data } = freshApp({ entries: 60 });
  const savings = data.pms.find((p) => p.type === "debit");
  const stmt = {
    key: savings.last_4, kind: "savings", verified: true, period: { start: "2019-03-01", end: "2019-03-31" }, balances: {}, file_name: "s.pdf",
    lines: [
      { date: "2019-03-02", description: "PLIN-ANA LO", amount: -27.31, currency: "PEN" },
      { date: "2019-03-05", description: "COMPRA FERRETERIA ZQX", amount: -23.47, currency: "PEN" },
      { date: "2019-03-06", description: "ABONO SUELDO", amount: 1000.13, currency: "PEN" }
    ]
  };
  return { rt, data, savings, stmt };
}
const plan = (rt, statements, filed) => run(rt, `planStatementHistory(${JSON.stringify({ statements, filed })})`);

test("the plan sends `filed` only when asked", () => {
  const { rt, stmt } = setup();
  assert.equal(plan(rt, [stmt]).filed, undefined);
  assert.ok(Array.isArray(plan(rt, [stmt], true).filed));
});

test("filed: a place the person already filed is listed; a person and an unknown shop are not", () => {
  const { rt, data, stmt } = setup();
  const cat = data.cats.find((c) => c.type === "expense");
  for (let i = 0; i < 2; i++) {
    rt.run(`appendRowObject('Entries', ${JSON.stringify({ id: "known-" + i, type: "expense", date: today(), created_at: today() + "T09:00:00", amount: 10, currency: "PEN",
      status: "confirmed", source: "manual", description: "Ferreteria Zqx", merchant: "", paid_by: "me", category_id: cat.id })})`);
  }
  const p = plan(rt, [stmt], true);
  const kinds = Object.fromEntries(p.actions.filter((a) => a.stmt === 0).map((a) => [a.line, a.type]));
  assert.equal(kinds[0], "add_history_expense");
  assert.equal(kinds[1], "add_history_expense");
  assert.ok(!p.filed.includes("0:0"), "a Plin to a person never gets a category by itself");
  assert.ok(p.filed.includes("0:1"), "the shop the person filed before is guessed");
  assert.ok(!p.filed.includes("0:2"), "a salary has no category");
});

test("a line sent as add_history_pending is a waiting entry with no category (what the phone sends for a few)", () => {
  const { rt, stmt } = setup();
  const res = run(rt, `applyStatementDecisions(${JSON.stringify({ dryRun: false, filename: "h", statements: [stmt], actions: [{ type: "add_history_pending", stmt: 0, line: 0 }] })})`);
  assert.equal(res.created.pending, 1);
  assert.equal(res.uncategorized, 0, "nothing for Tidy");
  const e = rt.rows("Entries").find((x) => String(x.external_id).startsWith("stmt-"));
  assert.equal(e.status, "pending");
  assert.equal(String(e.category_id || ""), "");
});

test("Tidy marks a group of money paid to a person and lists all its entries; a shop group keeps 3 samples", () => {
  const { rt } = setup();
  const add = (id, description) => rt.run(`appendRowObject('Entries', ${JSON.stringify({ id, type: "expense", date: today(), created_at: today() + "T09:00:00", amount: 5,
    currency: "PEN", status: "confirmed", source: "import", description, paid_by: "me", category_id: "" })})`);
  for (let i = 0; i < 5; i++) add("p-" + i, "Plin.Carlot");
  for (let i = 0; i < 5; i++) add("s-" + i, "Bodega Qwz");
  const groups = rt.api("listTidyGroups", {}).groups;
  const person = groups.find((g) => g.label === "Plin.Carlot");
  const shop = groups.find((g) => g.label === "Bodega Qwz");
  assert.equal(person.person, true);
  assert.equal(person.samples.length, 5);
  assert.ok(person.samples.every((e) => e.id));
  assert.ok(!shop.person);
  assert.equal(shop.samples.length, 3);
});
