// Speed audit: where does one server action read a sheet again and again?
//   node tests/speed-audit/trace.js <scenario> [n]
// Scenarios build a realistic request on fresh made-up data (no ids to copy from a log). For each sheet read more than once,
// prints the distinct call paths (backend functions, innermost first) and how many reads each made. Full reads only (a read of
// one row is not counted; a read of one column of every row is).
const { freshApp } = require("../backend/helpers");
const [scenario = "confirmEntries", nArg] = process.argv.slice(2);
const n = Number(nArg || 10);
const { rt } = freshApp();
const api = (a, p) => rt.api(a, p || {});
api("getMeta"); api("getStartupBundle");
const rows = (s) => rt.rows(s);
const expenseCat = () => rows("Categories").find((c) => c.type === "expense" || !c.type);
const pm = () => rows("Payment Methods").find((p) => p.type !== "investment") || rows("Payment Methods")[0];
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
function pending(k) {
  const ids = [];
  for (let i = 0; i < k; i++) {
    const id = "pending-trace-" + i;
    ids.push(id);
    rt.run(`appendRowObject('Entries', ${JSON.stringify({ id, type: "expense", date: today, amount: 10 + i, currency: "PEN", category_id: expenseCat().id, description: "Trace " + i, paid_by: "me", payment_method_id: pm().id, status: "pending", source: "email" })});`);
  }
  return ids;
}
function owingFriend() {
  const bal = api("listLoanBalances", {});
  const list = bal.balances || bal.friends || bal;
  return (Array.isArray(list) ? list : []).find((b) => (b.direction === "owed_to_me" || b.they_owe || Number(b.net || b.balance || 0) > 0) && (b.currency || "PEN") === "PEN") || list[0];
}
const SCEN = {
  confirmEntries: () => ["confirmEntries", { items: pending(n).map((id) => ({ id })) }],
  discardEntries: () => { const ids = pending(n); return ["discardEntries", { ids, items: ids.map((id) => ({ id })) }]; },
  discardEntry: () => ["discardEntry", { id: pending(1)[0] }],
  saveEntryCreate: () => ["saveEntryAll", { kind: "create", fields: { type: "expense", date: today, amount: 12.5, currency: "PEN", category_id: expenseCat().id, description: "Trace lunch", paid_by: "me", payment_method_id: pm().id, client_id: "trace-new-1" } }],
  saveEntryShared: () => {
    const f = rows("Friends").find((x) => x.name && !x.hidden) || rows("Friends")[1];
    return ["saveEntryAll", { kind: "create", fields: { type: "expense", date: today, amount: 40, currency: "PEN", category_id: expenseCat().id, description: "Trace shared", paid_by: "me", payment_method_id: pm().id, client_id: "trace-new-2" }, splits: [{ friend_id: f.id, amount: 20 }] }];
  },
  saveEntryConfirm: () => ["saveEntryAll", { kind: "confirm", id: pending(1)[0], fields: { category_id: expenseCat().id } }],
  recordRepayment: () => { const b = owingFriend(); return ["recordRepayment", { friend_id: b.friend_id, amount: 5, currency: b.currency || "PEN", date: today, payment_method_id: pm().id, direction: b.direction, client_id: "trace-rep-1" }]; },
  endBudgets: () => { const ids = rows("Budgets").map((b) => b.id); return ["endBudgets", { ids }]; },
  checkAlertsNow: () => ["checkAlertsNow", {}],
  checkEmailsNow: () => ["checkEmailsNow", {}],
  setRulePack: () => ["setRulePack", {}],
  getHomeGlance: () => ["getHomeGlance", {}],
  getStartupBundle: () => ["getStartupBundle", {}]
};
if (!SCEN[scenario]) { console.log("scenarios:", Object.keys(SCEN).join(" ")); process.exit(1); }
const [action, payload] = SCEN[scenario]();
rt.resetStats(); rt.stats.bySheet = {}; rt.stats.traceAll = true; rt.stats.traces = [];
// trace every sheet: wrap the trace check by setting trace to each repeated sheet in a second run is costly; instead record all
const sheetsSeen = {};
const origTrace = Object.getOwnPropertyDescriptor(rt.stats, "trace");
let res;
try { res = api(action, payload); } catch (e) { res = "ERROR " + e.message; }
const reads = rt.stats.reads;
const repeated = Object.entries(rt.stats.bySheet).filter(([k, c]) => c > 1 && !/\(1 row\)$/.test(k)).sort((a, b) => b[1] - a[1]);
console.log(`${scenario} → ${action}: ${reads} reads, ${rt.stats.cellsRead} cells, ${rt.stats.writes} writes`);
console.log("result:", JSON.stringify(res).slice(0, 160));
// second pass per repeated sheet, on a fresh copy, with the trace on that sheet
for (const [sheet, count] of repeated.slice(0, 5)) {
  const again = freshApp();
  again.rt.api("getMeta"); again.rt.api("getStartupBundle");
  Object.assign(rt, again.rt);   // scenarios use rt
  const [a2, p2] = SCEN[scenario]();
  again.rt.resetStats(); again.rt.stats.bySheet = {}; again.rt.stats.trace = sheet; again.rt.stats.traces = [];
  try { again.rt.api(a2, p2); } catch (e) { /* shown above */ }
  const by = {};
  for (const t of again.rt.stats.traces) by[t] = (by[t] || 0) + 1;
  console.log(`\n  ${sheet} read ${count}× — by call path:`);
  Object.entries(by).sort((x, y) => y[1] - x[1]).slice(0, 6).forEach(([t, c]) => console.log(String(c).padStart(6), " ", t));
}
