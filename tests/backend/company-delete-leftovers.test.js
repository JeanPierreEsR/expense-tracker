// Testers 2.119.2 (company side): a deleted project left its units and contracts behind; a partner with money in could be deleted; the
// package missed the receiving side of a transfer between own accounts. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

function companyCopy() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  rt.run("ROWS_MEMO_ = null; seedCategories();");
  rt.run("setSetting_('company_copy', 'yes')");
  rt.api("saveCompanySetup", { sector: "construction", name: "Constructora Andina", projects: ["Obra Norte", "Obra Sur"] });
  return rt;
}
function furnish(rt, project) {
  rt.api("addProjectUnits", { project_id: project.id, names: ["Depa 101", "Depa 102"] });
  const unit = rt.rows("Units").find((u) => u.project_id === project.id);
  rt.api("saveUnit", { id: unit.id, price: 150000, currency: "PEN", buyer_name: "Compradora Prueba", status: "Vendido" });
  rt.api("saveContract", { project_id: project.id, supplier_name: "Subcontratista Prueba", description: "Muros", amount: 5000, currency: "PEN" });
  const income = rt.api("createEntry", { type: "income", date: today(), amount: 900, currency: "PEN", description: "Separación", paid_by: "me", unit_id: unit.id,
    category_id: rt.rows("Categories").find((c) => c.type === "income").id, payment_method_id: rt.rows("Payment Methods")[0].id, project_id: project.id });
  return { unit, income };
}

for (const how of ["deleteProject", "deleteBusinessItems"]) {
  test(how + ": the project's units and contracts go with it, the money stays in the company, another project is untouched", () => {
    const rt = companyCopy();
    const [north, south] = rt.rows("Projects");
    const { income } = furnish(rt, north);
    furnish(rt, south);
    const side = rt.api("previewBusinessDelete", { company_ids: [], project_ids: [north.id] });
    assert.equal(side.units.count, 2);
    assert.equal(side.contracts.count, 1);
    rt.api(how, how === "deleteProject" ? { id: north.id } : { project_ids: [north.id], company_ids: [] });
    assert.ok(rt.rows("Units").every((u) => u.project_id === south.id) && rt.rows("Units").length === 2);
    assert.ok(rt.rows("Contracts").every((c) => c.project_id === south.id) && rt.rows("Contracts").length === 1);
    const e = rt.rows("Entries").find((x) => x.id === income.id);
    assert.equal(Number(e.amount), 900);
    assert.equal(e.unit_id || "", "");
    assert.equal(e.project_id || "", "");
    assert.ok(e.company_id);
  });
}

test("a partner with money in, a buyer and a subcontractor cannot be deleted; a partner with nothing can", () => {
  const rt = companyCopy();
  furnish(rt, rt.rows("Projects")[0]);
  const partner = rt.api("addFriend", { name: "Socia Prueba", role: "partner" }), empty = rt.api("addFriend", { name: "Socio Vacío", role: "partner" });
  rt.api("addPartnerMoney", { direction: "in", kind: "contribution", partner_id: partner.id, amount: 8000, currency: "PEN", date: today(), payment_method_id: rt.rows("Payment Methods")[0].id,
    company_id: rt.rows("Companies")[0].id });
  const id = (name) => rt.rows("Friends").find((f) => f.name === name).id;
  assert.throws(() => rt.api("deleteFriend", { id: partner.id }), /partner|socio/i);
  assert.throws(() => rt.api("deleteFriend", { id: id("Subcontratista Prueba") }), /contract/i);
  const out = rt.api("deleteBusinessPeople", { ids: [partner.id, id("Compradora Prueba"), id("Subcontratista Prueba"), empty.id] });
  assert.equal(out.kept.length, 3);
  assert.deepEqual(Array.from(out.deleted, (d) => d.name), ["Socio Vacío"]);
});

test("the package: opening + movements = closing for both accounts of a transfer between own accounts", () => {
  const rt = companyCopy();
  rt.sheet("Entries").rows.length = 1;
  rt.run("ROWS_MEMO_ = null;");
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
  const month = d.toISOString().slice(0, 7), first = month + "-01";
  const [a, b] = rt.rows("Payment Methods").filter((p) => p.type !== "credit" && p.type !== "investment");
  [a, b].forEach((p) => rt.api("setPaymentMethodOpeningBalance", { id: p.id, balances: [{ currency: "PEN", amount: 5000, date: first }] }));
  rt.api("createEntry", { type: "transfer", date: month + "-09", amount: 2000, currency: "PEN", description: "A mi otra cuenta", payment_method_id: a.id, to_payment_method_id: b.id, paid_by: "me" });
  const pkg = rt.api("getAccountantPackage", { month });
  const csv = (k) => pkg.files.find((f) => f.kind === k).text.replace(/^﻿/, "").trim().split("\r\n").slice(1).map((l) => l.split(","));
  const moves = csv("movements");
  csv("balances").filter((r) => r[1] === "PEN" && (r[0] === a.nickname || r[0] === b.nickname)).forEach((r) => {
    const sum = moves.filter((m) => m[10] === r[0]).reduce((n, m) => n + Number(m[7]), 0);
    assert.equal(Number(r[2]) + sum, Number(r[3]), r[0]);
  });
  assert.equal(moves.length, 2);
});
