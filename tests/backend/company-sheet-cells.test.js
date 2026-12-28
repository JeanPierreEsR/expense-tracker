// Amounts typed by hand in the company tabs of the Sheet (testers 2.119.2, Ingrid): a clear text is read, an unclear one counts 0 AND is
// named on Home. And an installment is never paid in part (Andrés). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function companyCopy() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  rt.run("ROWS_MEMO_ = null; seedCategories();");
  rt.run("setSetting_('company_copy', 'yes')");
  rt.api("saveCompanySetup", { sector: "construction", name: "Constructora Andina", projects: ["Obra Norte"] });
  return rt;
}
function typeCell(rt, tab, id, column, value) {
  const s = rt.sheet(tab), h = s.rows[0];
  const i = s.rows.findIndex((r) => r[h.indexOf("id")] === id);
  s.rows[i][h.indexOf(column)] = value;
  return String.fromCharCode(65 + h.indexOf(column)) + (i + 1);
}

test("a unit's price typed as text: a clear one is read, 'S/ 1,200.00' is named on Home with its cell", () => {
  const rt = companyCopy();
  const p = rt.rows("Projects")[0];
  rt.run(`appendRowObject("Units", { id: "unit-101", project_id: "${p.id}", name: "Dpto 101", price: 1000, currency: "PEN" })`);
  const u = rt.rows("Units")[0];
  typeCell(rt, "Units", u.id, "price", "1,200.50");
  assert.equal(rt.run("getAllRows('Units')[0].price"), 1200.5);
  assert.equal(rt.api("getHomeGlance", { fresh: true }).unreadable, null);
  const cell = typeCell(rt, "Units", u.id, "price", "S/ 1,200.00");
  const un = rt.api("getHomeGlance", { fresh: true }).unreadable;
  assert.equal(un.count, 1);
  assert.deepEqual([un.rows[0].sheet, un.rows[0].cell, un.rows[0].field, un.rows[0].value, un.rows[0].description], ["Units", cell, "price", "S/ 1,200.00", "Dpto 101"]);
  typeCell(rt, "Units", u.id, "price", "");
  assert.equal(rt.api("getHomeGlance", { fresh: true }).unreadable, null, "an empty price is not an error");
});

test("an installment paid with less capital is refused with the way out; the interest can be what was really charged", () => {
  const rt = companyCopy();
  const p = rt.rows("Projects")[0], pm = rt.rows("Payment Methods")[0].id;
  const due = today().slice(0, 4) - 0 + 1 + "-01-15";
  const out = rt.api("saveBankLoan", { friend_name: "Prestamista Prueba", amount: 1000, currency: "PEN", date: today(), payment_method_id: pm, description: "Obra",
    installments: [{ due_date: due, principal: 1000, interest: 30, fees: 0 }], lender: true, company_id: p.company_id, project_id: p.id });
  const before = rt.rows("Entries").length;
  assert.throws(() => rt.api("recordInstallment", { id: out.installments[0].id, date: today(), payment_method_id: pm, principal: 500, interest: 30 }), /PEN 500\.00/);
  assert.equal(rt.rows("Entries").length, before, "nothing written");
  assert.equal(rt.api("getLoanSchedule", { loan_id: out.loan.id }).installments[0].paid, false);
  rt.api("recordInstallment", { id: out.installments[0].id, date: today(), payment_method_id: pm, principal: 1000, interest: 25 });
  assert.equal(rt.api("getLoanSchedule", { loan_id: out.loan.id }).installments[0].paid, true);
});
