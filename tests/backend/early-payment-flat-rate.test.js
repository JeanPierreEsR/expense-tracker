// After an early payment: a lender with one flat rate per period keeps it, a bank that counts days keeps counting them, and the phone's
// preview says exactly what the server saves (testers, 2026-12-29). Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { freshApp } = require("./helpers");

const APP = fs.readFileSync(path.join(__dirname, "../../docs/app.js"), "utf8");
const fn = (name) => { const at = APP.indexOf(`function ${name}(`); assert.ok(at > 0, name); return APP.slice(at, APP.indexOf("\n}\n", at) + 2); };
const one = (re) => { const m = APP.match(re); assert.ok(m, String(re)); return m[0]; };
const phone = new Function([one(/^const bankR2_.*$/m), fn("bankDays_"), one(/^const bankGrow_.*$/m),
  fn("bankFlatRate_"), fn("bankRecalcPlan_"), "return bankRecalcPlan_;"].join("\n"))();

const r2 = (n) => Math.round(n * 100) / 100;
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
const START = "2026-01-05", DATES = ["2026-02-05", "2026-03-05", "2026-04-05", "2026-05-05", "2026-06-05", "2026-07-05"];
// A schedule of `n` equal parts of capital whose interest is `interestOf(balance, i)`.
function schedule(total, interestOf) {
  let balance = total;
  return DATES.map((due_date, i) => {
    const principal = i === DATES.length - 1 ? r2(balance) : r2(total / DATES.length);
    const row = { id: "r" + i, due_date, principal, interest: r2(interestOf(balance, i)), fees: 0 };
    balance = r2(balance - principal);
    return row;
  });
}
const flat = schedule(6000, (b) => b * 0.02);
const byDays = schedule(6000, (b, i) => b * (Math.pow(1.3, days(i ? DATES[i - 1] : START, DATES[i]) / 360) - 1));
const { rt } = freshApp({ small: true });
const server = (open, after, mode) => JSON.parse(rt.run(`JSON.stringify(recalculateInstallmentsAfterEarly_(${JSON.stringify(open)}, ${after}, ${JSON.stringify(mode)}, ${JSON.stringify(START)}))`));

test("a flat rate per period stays flat, in both choices", () => {
  for (const mode of ["shorten", "reduce"]) {
    let balance = 4000;
    const plan = server(flat, 4000, mode);
    plan.forEach((x) => { assert.equal(x.interest, r2(balance * 0.02), mode); balance = r2(balance - x.principal); });
    assert.equal(balance, 0, mode);
  }
  const pays = server(flat, 4000, "reduce").map((x) => r2(x.principal + x.interest));
  assert.equal(pays.length, 6);
  assert.ok(Math.max(...pays) - Math.min(...pays) <= 0.05, "equal installments: " + pays);
});

test("a schedule that counts days still does", () => {
  let balance = 4000;
  server(byDays, 4000, "shorten").forEach((x) => {
    const i = DATES.indexOf(byDays.find((r) => r.id === x.id).due_date);
    assert.ok(Math.abs(x.interest - balance * (Math.pow(1.3, days(i ? DATES[i - 1] : START, DATES[i]) / 360) - 1)) < 0.03);
    balance = r2(balance - x.principal);
  });
});

test("the phone's preview is what the server saves", () => {
  for (const open of [flat, byDays]) for (const mode of ["shorten", "reduce"]) for (const after of [4000, 1234.56, 50]) {
    assert.deepEqual(phone(open, after, mode, START).map((x) => ({ id: x.row.id, principal: x.principal, interest: x.interest })), server(open, after, mode), `${mode} ${after}`);
  }
});
