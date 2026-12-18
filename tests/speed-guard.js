// Speed guard (2026-12-17, speed audit Batch 1): how many sheet reads each backend action makes on the made-up data, compared with
// the numbers in tests/backend/speed-guard.json. On the real Sheet every read is a trip to Google (about 0.2 s on a phone), so a change
// that makes an action read MORE stops the ship (tests/backend/speed-guard.test.js). Fewer reads is always fine.
//   node tests/speed-guard.js            print today's numbers next to the saved ones
//   node tests/speed-guard.js --write    save today's numbers (after a change that reads less, or one that must read more on purpose)
const fs = require("fs");
const path = require("path");
const { freshApp } = require("./backend/helpers");

const BASELINE = path.join(__dirname, "backend/speed-guard.json");

function measure() {
  const { rt } = freshApp();
  const api = (a, p) => rt.api(a, p || {});
  // A brand-new copy's first requests do one-time setup that never comes back: measure what a person meets every day.
  api("getMeta"); api("getStartupBundle");
  const count = (fn) => {
    rt.resetStats();
    try { fn(); } catch (e) { return null; }   // an action that needs data this copy lacks: not measured
    return rt.stats.reads;
  };
  const out = {};
  const first = (a, p, f) => { try { const r = api(a, p); return Array.isArray(r) ? r : f(r); } catch (e) { return []; } };
  const entries = first("listEntries", { limit: 50 }, (r) => r.entries || r);
  const anEntry = entries.find((e) => e.id && e.type === "expense") || entries[0] || {};
  const loans = first("listLoanBalances", {}, (r) => r.balances || r.friends || r);
  const aFriend = loans[0] || {};
  const trips = first("listTrips", {}, (r) => r.trips || r);
  const rec = first("listRecurringExpenses", {}, (r) => r.items || r.recurring || r);
  const pms = first("listPaymentMethodBalances", {}, (r) => r.balances || r.accounts || r);
  const ym = "2026-11";
  const payloads = {
    listEntries: { limit: 20 }, getEntry: { id: anEntry.id }, getEntrySplits: { entryId: anEntry.id }, getEntryBill: { entryId: anEntry.id },
    getEntryTags: { entryId: anEntry.id }, getEntryRepaymentLinks: { id: anEntry.id }, getEntriesNear: { id: anEntry.id, date: anEntry.date, amount: anEntry.amount },
    getFriendLoanDetail: { friend_id: aFriend.friend_id }, getFriendRepaymentHistory: { friend_id: aFriend.friend_id, currency: "PEN" },
    listSettlementsForFriendCurrency: { friend_id: aFriend.friend_id, currency: "PEN" },
    getTripDetail: { id: (trips[0] || {}).id, trip_id: (trips[0] || {}).id }, getRecurringExpenseSplits: { id: (rec[0] || {}).id },
    listEntriesForRecurringMonth: { id: (rec[0] || {}).id, month: ym },
    getPaymentMethodMovements: { id: (pms[0] || {}).id, payment_method_id: (pms[0] || {}).id },
    getPeriodSummary: { period: "month", month: ym }, getExchangeRate: { currency: "USD", month: ym },
    getLatestRateOnOrBefore: { currency: "USD", month: ym },
    getMany: { reads: [["getHomeGlance", {}], ["listEntries", { limit: 51 }], ["listExpectedRecurringItems", {}]] }   // Home after a save
  };
  // Every LOOKING action of the API (they change nothing, so the order does not matter).
  const src = fs.readFileSync(path.join(__dirname, "../backend/Api.gs"), "utf8");
  const looking = [...new Set([...src.matchAll(/case '((?:get|list)[A-Za-z]+)'/g)].map((m) => m[1]))].sort();
  looking.forEach((a) => { const n = count(() => api(a, payloads[a])); if (n !== null) out[a] = n; });
  out["getEntry (details)"] = count(() => api("getEntry", { id: anEntry.id, details: true }));

  // The everyday saves, each on data made for it here.
  const props = rt.ctx.PropertiesService.getScriptProperties();
  api("checkEmailsNow", {});
  props.deleteProperty("EMAIL_SCAN_LAST_AT");
  out["checkEmailsNow (no new mail)"] = count(() => api("checkEmailsNow", {}));
  const accounts = rt.rows("Payment Methods");
  const category = rt.rows("Categories").find((c) => c.type === "expense");
  const friend = rt.rows("Friends")[0];
  out["saveEntryAll (new expense)"] = count(() => api("saveEntryAll", { kind: "create", fields: {
    type: "expense", date: "2026-11-20", amount: 12.5, currency: "PEN", category_id: category.id, description: "Guard coffee",
    payment_method_id: accounts[0].id, paid_by: "me" } }));
  out["saveEntryAll (shared expense)"] = count(() => api("saveEntryAll", { kind: "create", fields: {
    type: "expense", date: "2026-11-20", amount: 40, currency: "PEN", category_id: category.id, description: "Guard dinner",
    payment_method_id: accounts[0].id, paid_by: "me" }, splits: [{ friend_id: friend.id, amount: 20 }] }));
  const x = api("recordCurrencyExchange", { date: "2026-11-20",
    out: { payment_method_id: accounts[0].id, amount: 370, currency: "PEN" }, in: { payment_method_id: accounts[1].id, amount: 100, currency: "USD" } });
  out["discardEntry (exchange, both halves)"] = count(() => api("discardEntry", { id: x.out.id, pair_id: x.in.id }));
  const loan = api("addLoan", { friend_id: friend.id, direction: "they_owe_me", amount: 50, currency: "PEN", date: "2026-11-20" });
  out.getLoanDeleteInfo = count(() => api("getLoanDeleteInfo", { id: loan.id }));
  const plain = api("saveEntryAll", { kind: "create", fields: { type: "expense", date: "2026-11-20", amount: 7, currency: "PEN",
    category_id: category.id, description: "Guard snack", payment_method_id: accounts[0].id, paid_by: "me" } });
  const plainId = (plain && (plain.id || (plain.entry && plain.entry.id))) || "";
  if (plainId) out["discardEntry (plain)"] = count(() => api("discardEntry", { id: plainId }));
  // Needs review's "Confirm the N that are ready": 12 waiting entries in one call (speed audit Batch 3).
  const waiting = [];
  for (let i = 0; i < 12; i++) {
    const id = "guard-wait-" + i;
    rt.run(`appendRowObject('Entries', ${JSON.stringify({ id, type: "expense", date: "2026-11-20", amount: 10 + i, currency: "PEN",
      category_id: category.id, description: "Guard waiting " + i, paid_by: "me", payment_method_id: accounts[0].id, status: "pending", source: "email" })});`);
    waiting.push({ id });
  }
  out["confirmEntries (12 waiting)"] = count(() => api("confirmEntries", { items: waiting }));
  Object.keys(out).forEach((k) => { if (out[k] === null) delete out[k]; });
  return out;
}

function baseline() {
  try { return JSON.parse(fs.readFileSync(BASELINE, "utf8")); } catch (e) { return {}; }
}

if (require.main === module) {
  const now = measure(), was = baseline();
  if (process.argv.includes("--write")) {
    const sorted = {};
    Object.keys(now).sort().forEach((k) => { sorted[k] = now[k]; });
    fs.writeFileSync(BASELINE, JSON.stringify(sorted, null, 1) + "\n");
    console.log("saved " + Object.keys(sorted).length + " actions to " + path.relative(process.cwd(), BASELINE));
  } else {
    Object.keys(now).sort().forEach((k) => {
      const mark = was[k] === undefined ? "new" : now[k] > was[k] ? "MORE" : now[k] < was[k] ? "less" : "";
      console.log(k.padEnd(40), String(now[k]).padStart(4), String(was[k] === undefined ? "-" : was[k]).padStart(4), mark);
    });
  }
}

module.exports = { measure, baseline };
