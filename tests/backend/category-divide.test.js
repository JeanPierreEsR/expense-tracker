// Dividing a broad category into separate ones (owner, 2027-01-01; CategoryDivide.gs): on the review copy's made-up first week, which
// starts with the broad list (Food, Transport…).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const demo = (f) => require(path.join(ROOT, "docs", "company-demo", f));
const core = demo("engine-core.js"), { week, nextMail } = demo("seed-review.js"), { shift } = demo("clock.js");
const sources = {
  fakeGoogle: fs.readFileSync(path.join(ROOT, "tests", "harness", "fake-google.js"), "utf8"),
  files: fs.readdirSync(path.join(ROOT, "backend")).filter((f) => f.endsWith(".gs")).map((f) => ({ name: f, source: fs.readFileSync(path.join(ROOT, "backend", f), "utf8") }))
};
const fresh = () => week(() => core.create(sources, null, true), shift);
const cats = (e) => e.rows("Categories");
const cat = (e, key) => cats(e).find((c) => c.type === "expense" && c.key === key);
const inCat = (e, id) => e.rows("Entries").filter((x) => x.category_id === id);
const plain = (x) => JSON.parse(JSON.stringify(x));
const state = (e) => plain({ c: cats(e), e: e.rows("Entries").map((x) => [x.id, x.category_id]), b: e.rows("Budgets"), h: e.rows("Budget History"), r: e.rows("Recurring Expenses").map((x) => [x.id, x.category_id]),
  s: e.rows("Settings").filter((x) => x.key === "category_divided" && x.value) });
// What the window sends when the person accepts every suggestion and picks these parts.
function accept(e, id, keys, extra) {
  const d = e.api("getCategoryDivision", { id });
  const moves = keys.map((k) => ({ to: k, ids: d.groups.filter((g) => g.hint === k).flatMap((g) => g.entries.map((x) => x.id)) })).filter((m) => m.ids.length);
  return e.api("divideCategory", Object.assign({ id, parts: keys.map((k) => ({ ref: k, key: k })), moves }, extra));
}

test("the window's data: parts, groups with a suggested part, and how each group was made", () => {
  const e = fresh(), food = cat(e, "food");
  const d = e.api("getCategoryDivision", { id: food.id });
  assert.deepEqual(d.parts.map((p) => p.key), ["groceries", "restaurants", "delivery", "snacks"]);
  assert.ok(d.parts.every((p) => !p.existing && !p.similar));
  const by = (label) => d.groups.find((g) => g.label === label);
  assert.equal(by("Almuerzo").hint, "restaurants");
  assert.equal(by("Almuerzo").entries.length, 4);
  assert.equal(by("Compras de la semana").hint, "groceries");
  assert.equal(by("Mercado").hint, "groceries");
  assert.equal(by("Postre").hint, "snacks");
  assert.ok(d.groups.every((g) => g.by === "description"), "nothing typed by hand has a shop, so none says it was grouped by shop");
  assert.equal(d.groups.flatMap((g) => g.entries).length, inCat(e, food.id).filter((x) => x.status === "confirmed").length);
});

test("a shop groups what its e-mails brought; an expense with nothing to go by comes on its own", () => {
  const e = fresh(), transport = cat(e, "transport");
  for (let i = 0; i < 3; i++) nextMail(e);   // the third is an Uber purchase
  const uber = e.rows("Entries").find((x) => x.status === "pending" && /uber/i.test(x.description));
  e.api("updateEntry", { id: uber.id, fields: { category_id: transport.id } });
  e.api("confirmEntry", { id: uber.id, edits: {} });
  const pm = uber.payment_method_id;
  for (const amount of [5, 6]) e.api("createEntry", { type: "expense", date: uber.date, amount, currency: "PEN", category_id: transport.id, description: "", payment_method_id: pm, paid_by: "me", status: "confirmed" });
  const d = e.api("getCategoryDivision", { id: transport.id });
  const shop = d.groups.find((g) => /uber/i.test(g.label));
  assert.equal(shop.by, "shop");
  assert.equal(shop.hint, "taxi_apps");
  assert.equal(d.groups.filter((g) => g.by === "one").length, 2, "each on its own row");
  assert.ok(d.groups.filter((g) => g.by === "one").every((g) => g.hint === "" && g.entries.length === 1));
});

test("dividing makes the parts once, files the expenses, and Undo puts everything back", () => {
  const e = fresh(), food = cat(e, "food");
  e.api("addBudget", { category_id: food.id, amount: 500, currency: "PEN", period_type: "monthly" });
  const before = state(e);
  const res = accept(e, food.id, ["groceries", "restaurants"]);
  const g = cat(e, "groceries"), r = cat(e, "restaurants");
  assert.ok(g && r);
  assert.equal(cat(e, "delivery"), undefined, "a part not picked is not made");
  assert.equal(inCat(e, g.id).length + inCat(e, r.id).length, res.moved);
  assert.ok(inCat(e, food.id).length > 0, "what has no part stays");
  assert.equal(res.hidden, false);
  // The budget still says Food and now counts the parts.
  const b = e.api("listBudgets", {}).budgets[0];
  assert.deepEqual([...b.category_ids].sort(), [food.id, g.id, r.id].sort());
  assert.equal(e.rows("Budgets")[0].name, "Comida");
  assert.ok(e.rows("Budget History").filter((h) => h.category_id).every((h) => h.category_id.includes(g.id)), "earlier periods too");
  e.api("undoDivideCategory", res.undo);
  assert.deepEqual(state(e), before);
});

test("the same save sent twice, or one cut in half, never makes a second part", () => {
  const e = fresh(), food = cat(e, "food");
  accept(e, food.id, ["groceries", "restaurants"]);
  const n = cats(e).length;
  accept(e, food.id, ["groceries", "restaurants"]);
  assert.equal(cats(e).length, n);
});

test("a part the person already has is used: same name (either language), hidden, or one that means the same", () => {
  const e = fresh(), food = cat(e, "food");
  const mine = e.api("saveCategory", { type: "expense", name: "Restaurantes", icon: "🍕" });
  const market = e.api("saveCategory", { type: "expense", name: "Mercado", icon: "🥦" });
  e.api("setCategoryHidden", { id: mine.id, hidden: true });
  const d = e.api("getCategoryDivision", { id: food.id });
  assert.deepEqual(plain(d.parts.find((p) => p.key === "restaurants").existing), { id: mine.id, hidden: true });
  assert.equal(d.parts.find((p) => p.key === "groceries").similar.id, market.id);
  const before = state(e), n = cats(e).length;
  const ids = (k) => d.groups.filter((g) => g.hint === k).flatMap((g) => g.entries.map((x) => x.id));
  const res = e.api("divideCategory", { id: food.id, parts: [{ ref: "restaurants", key: "restaurants" }, { ref: "m", use: market.id }],
    moves: [{ to: "restaurants", ids: ids("restaurants") }, { to: "m", ids: ids("groceries") }] });
  assert.equal(cats(e).length, n, "nothing new was made");
  assert.equal(cats(e).find((c) => c.id === mine.id).hidden, "", "the hidden one shows again");
  assert.ok(inCat(e, market.id).length > 0);
  e.api("undoDivideCategory", res.undo);
  assert.deepEqual(state(e), before, "Undo hides it again and keeps both");
});

test("nothing left: hidden only if asked and only when nothing points at it; Undo never takes back a later choice", () => {
  const e = fresh(), pets = cat(e, "pets"), food = cat(e, "food");
  const all = (id) => inCat(e, id).map((x) => x.id);
  const item = e.api("addRecurringExpense", { category_id: pets.id, description: "Seguro de Toby", amount: 30, currency: "PEN", frequency: "monthly", day: 5 });
  const kept = e.api("divideCategory", { id: pets.id, parts: [{ ref: "a", name: "Aseo" }], moves: [{ to: "a", ids: all(pets.id) }], hide: true });
  assert.equal(kept.hidden, false, "a programmed item still uses it");
  e.api("undoDivideCategory", kept.undo);
  const res = e.api("divideCategory", { id: pets.id, parts: [{ ref: "a", name: "Aseo" }], moves: [{ to: "a", ids: all(pets.id) }], items: [{ id: item.id, to: "a" }], hide: true });
  assert.equal(res.hidden, true);
  const part = cats(e).find((c) => c.name === "Aseo"), entry = inCat(e, part.id)[0];
  e.api("updateEntry", { id: entry.id, fields: { category_id: food.id } });
  e.api("createEntry", { type: "expense", date: entry.date, amount: 9, currency: "PEN", category_id: part.id, description: "Cepillo", payment_method_id: entry.payment_method_id, paid_by: "me", status: "confirmed" });
  e.api("undoDivideCategory", res.undo);
  assert.equal(e.rows("Entries").find((x) => x.id === entry.id).category_id, food.id);
  assert.ok(cats(e).some((c) => c.name === "Aseo"), "a part something uses by now is kept");
  assert.equal(cat(e, "pets").hidden, "");
  assert.equal(e.rows("Recurring Expenses").find((x) => x.id === item.id).category_id, pets.id);
});

test("refused before anything is written: no part, its own name, an income category, a part nobody offered", () => {
  const e = fresh(), food = cat(e, "food"), before = state(e);
  const no = (p) => assert.throws(() => e.api("divideCategory", p));
  no({ id: food.id, parts: [] });
  no({ id: food.id, parts: [{ ref: "x", key: "groceries" }, { ref: "a", name: "comida" }] });
  no({ id: cats(e).find((c) => c.key === "salary").id, parts: [{ ref: "a", name: "Bono" }] });
  no({ id: food.id, parts: [{ ref: "a", key: "fuel" }] });
  no({ id: food.id, parts: [{ ref: "a", name: "Mercado" }], moves: [{ to: "zzz", ids: [] }] });
  assert.deepEqual(state(e), before);
});

test("from then on: a shop with two expenses in a part goes there, also when its rule pins the divided category", () => {
  const e = fresh(), transport = cat(e, "transport");
  const guess = () => e.run("guessCategoryForEmail_({ type: 'expense', merchant: 'DiDi', defaultCategory: 'Transport', amount: 10, currency: 'PEN' }, '2027-01-01', buildGuessContext_()).categoryId");
  const pm = e.rows("Payment Methods")[0].id;
  const ids = [11, 12].map((amount) => e.api("createEntry", { type: "expense", date: "2026-12-30", amount, currency: "PEN", category_id: transport.id, description: "DiDi", merchant: "DiDi", payment_method_id: pm, paid_by: "me", status: "confirmed" }).id);
  ids.forEach((id) => e.run("updateRowFields_('Entries', '" + id + "', { merchant: 'DiDi' })"));
  assert.equal(guess(), transport.id);
  e.api("divideCategory", { id: transport.id, parts: [{ ref: "t", key: "taxi_apps" }], moves: [{ to: "t", ids }] });
  assert.equal(guess(), cat(e, "taxi_apps").id);
});

test("Home's answer counts each category's confirmed expenses, for the suggestion", () => {
  const e = fresh(), food = cat(e, "food");
  const n = inCat(e, food.id).filter((x) => x.status === "confirmed" && x.type === "expense").length;
  assert.equal(e.api("getHomeGlance", {}).expenseCounts[food.id], n);
});

// Without the window's name, saving again from "Show me" left the old "Not saved" row behind, and its Try again would have divided once more (2027-01-02).
test("the window names itself to the save, so a second try replaces its Not saved row", () => {
  const js = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "..", "docs", "category-divide.js"), "utf8");
  assert.match(js, /refreshAll, \{[^}]*form: "divide-backdrop"/);
});
