// Speed audit Batch 4 (2026-12-17): one call per save. Several looking reads in one call (getMany, and a save's _then) share one
// memory: each sheet is read once for all of them. Made-up data only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, today } = require("./helpers");

const HOME = [["getHomeGlance", {}], ["listEntries", { limit: 51 }], ["listExpectedRecurringItems", {}]];

test("getMany answers each read as its own call would, in order, and reads each sheet once for all", () => {
  const { rt } = freshApp();
  rt.api("getMeta");
  const alone = HOME.map(([a, p]) => rt.api(a, p));
  rt.resetStats();
  const many = rt.api("getMany", { reads: HOME });
  assert.equal(many.length, 3);
  many.forEach((r, i) => assert.deepEqual(r, { ok: true, data: alone[i] }));
  assert.ok(rt.stats.reads <= 16, "reads: " + rt.stats.reads);
  assert.equal(rt.api("getMeta").capabilities.getMany, true);
});

test("getMany refuses what is not a looking read, and more than six, one by one", () => {
  const { rt } = freshApp({ entries: 20 });
  const out = rt.api("getMany", { reads: [["deleteEntries", { ids: ["x"] }], ["getMany", { reads: [] }], ["listTrips", {}], ["nope"]] });
  assert.deepEqual(out.map((r) => r.ok), [false, false, true, false]);
  assert.equal(rt.api("getMany", { reads: Array(9).fill(["listTrips", {}]) }).length, 6);
});

test("a save's _then reads share one memory and still answer after the save", () => {
  const { rt } = freshApp();
  rt.api("getMeta");
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const pm = rt.rows("Payment Methods")[0];
  const res = rt.rawPost(JSON.stringify({ accessCode: rt.ACCESS_CODE, action: "saveEntryAll", payload: { kind: "create", fields: { type: "expense", date: today(), amount: 12, currency: "PEN",
    category_id: cat.id, description: "Then test", payment_method_id: pm.id, paid_by: "me" }, _then: HOME } }));
  assert.equal(res.ok, true);
  assert.equal(res.then.length, 3);
  assert.ok(res.then.every((r) => r.ok));
  assert.ok(res.then[1].data.some((e) => e.description === "Then test"), "the list already has the new entry");
});

test("a Programmed item and its split save in one call: added, changed, cleared", () => {
  const { rt } = freshApp();
  assert.equal(rt.api("getMeta").capabilities.programSplitsEdit, true);
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  const [f1, f2] = rt.rows("Friends");
  const splitsOf = (id) => Array.from(rt.rows("Recurring Expense Splits")).filter((s) => s.recurring_expense_id === id)
    .map((s) => s.friend_id + ":" + Number(s.amount)).sort();
  const item = rt.api("addRecurringExpense", { category_id: cat.id, description: "Demo shared rent", amount: 300, currency: "PEN",
    frequency: "monthly", day: 5, splits: [{ friend_id: f1.id, amount: 100 }] });
  assert.deepEqual(splitsOf(item.id), [f1.id + ":100"]);
  rt.api("updateRecurringExpense", { id: item.id, amount: 320, splits: [{ friend_id: f2.id, amount: 80 }, { friend_id: f1.id, amount: 0 }] });
  assert.deepEqual(splitsOf(item.id), [f2.id + ":80"]);
  assert.equal(Number(rt.rows("Recurring Expenses").find((r) => r.id === item.id).amount), 320);
  rt.api("updateRecurringExpense", { id: item.id, description: "Demo rent", splits: [] });
  assert.deepEqual(splitsOf(item.id), []);
  rt.api("updateRecurringExpense", { id: item.id, amount: 330 });   // no `splits`: the split is left as it is
  rt.api("updateRecurringExpense", { id: item.id, splits: [{ friend_id: f1.id, amount: 30 }] });
  rt.api("updateRecurringExpense", { id: item.id, day: 6 });
  assert.deepEqual(splitsOf(item.id), [f1.id + ":30"]);
});

test("the welcome's answers in one call leave the copy as the separate calls did; a refused part stops it, the packs never do", () => {
  const post = (rt, action, payload) => rt.rawPost(JSON.stringify({ accessCode: rt.ACCESS_CODE, action, payload, lang: "es" }));
  const newCopy = () => {
    const { rt } = freshApp({ small: true });
    rt.svc.props.set("FEATURES", "base,gmail");
    rt.sheet("Payment Methods").rows.length = 1;
    rt.run("ROWS_MEMO_ = null; RATES_MEMO_ = null; bumpStructureVersion_();");
    return rt;
  };
  const parts = {
    accounts: { batch: "b1", lang: "es", links: {}, accounts: [{ cid: "a", bank: "BCP", kind: "debit_pen", alias: "", last4: "", showLast4: false }] },
    platforms: { batch: "p1", names: ["Demo Broker"] },
    ownerNames: { names: ["Demo Person"] },
    profile: { answers: ["pets", "sports"] },
    onboarding: { language: "es", dateOrder: "dmy", homeCurrency: "PEN", currencies: ["USD"] }
  };
  const look = (rt) => ({
    accounts: Array.from(rt.rows("Payment Methods")).map((p) => [p.nickname, p.type, p.currency].join("|")).sort(),
    categories: Array.from(rt.rows("Categories")).map((c) => c.name + "|" + c.type + "|" + (c.hidden || "")).sort(),
    settings: Object.fromEntries(Array.from(rt.rows("Settings")).filter((s) => !/_at$|_id$|time|version|last/i.test(s.key)).map((s) => [s.key, s.value]))
  });
  const one = newCopy(), many = newCopy();
  assert.equal(one.api("getMeta").capabilities.finishOnboarding, true);
  many.api("getMeta");   // (its one-time setup, as on the other copy)
  const res = post(one, "finishOnboarding", parts);
  assert.equal(res.ok, true, res.error);
  ["accounts", "platforms", "ownerNames", "profile", "onboarding"].forEach((k) => assert.ok(res.data[k], k));
  [["saveOnboardingAccounts", "accounts"], ["saveOnboardingPlatforms", "platforms"], ["saveOwnerNames", "ownerNames"], ["applyProfile", "profile"],
    ["saveOnboarding", "onboarding"]].forEach(([a, k]) => assert.equal(post(many, a, parts[k]).ok, true, a));
  assert.deepEqual(look(one), look(many));

  // A part the server refuses stops it before the next parts (nothing marked answered); bad category packs do not.
  const bad = newCopy();
  const r2 = post(bad, "finishOnboarding", { accounts: { accounts: [{ cid: "x", bank: "BCP", kind: "nonsense" }] }, onboarding: parts.onboarding });
  assert.equal(r2.ok, false);
  const r3 = post(newCopy(), "finishOnboarding", { profile: { answers: "not a list" }, onboarding: parts.onboarding });
  assert.equal(r3.ok, true, r3.error);
});
