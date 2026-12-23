// The short lists (five used most recently, then "More…"): sorting one again never loses the choices behind More… (owner, 2026-12-22).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const app = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "app.js"), "utf8");
const fn = (name) => {
  const at = app.indexOf(`\nfunction ${name}(`);
  assert.ok(at >= 0, name);
  const oneLine = app.slice(at + 1, app.indexOf("\n", at + 1));
  return oneLine.endsWith("}") ? oneLine : app.slice(at, app.indexOf("\n}\n", at) + 2);
};

// Just enough of the phone's own dropdown: its lines, in order, and the one chosen.
class Select {
  constructor() { this.options = []; this.chosen = null; }
  get value() { return this.chosen ? this.chosen.value : ""; }
  set value(v) { this.chosen = this.options.find((o) => o.value === v) || null; }
  set innerHTML(_) { this.options.forEach((o) => { o.box = null; }); this.options = []; this.chosen = null; }
  drop(o) { this.options = this.options.filter((x) => x !== o); if (this.chosen === o) this.chosen = null; }
  appendChild(o) { this.insertBefore(o, null); }
  insertBefore(o, before) {
    if (o.box) o.box.drop(o);
    o.box = this;
    this.options.splice(before ? this.options.indexOf(before) : this.options.length, 0, o);
  }
}
const line = (value, textContent) => ({ value, textContent, disabled: false, dataset: {}, get parentNode() { return this.box; }, remove() { this.box.drop(this); this.box = null; } });

function setup(accounts) {
  const ctx = vm.createContext({
    HTMLSelectElement: Select, document: { createElement: () => line("", "") }, tr: (k) => k,
    personLastUsed_: () => "", byName_: (a, b) => a.label.localeCompare(b.label), FRIEND_QUICK_: 5,
  });
  vm.runInContext(`const PERSON_MORE_ = "__more__", ADDING_ = "__adding__";
    const selectValue_ = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
    ${["isAddLine_", "friendQuickIds_", "personShortList_", "installPersonShort_"].map(fn).join("\n")}`, ctx);
  const sel = new Select();
  const fill = (ids) => {
    sel.innerHTML = "";
    sel.appendChild(line("", "Pick"));
    ids.forEach((id) => sel.appendChild(line(id, id)));
    sel.appendChild(line("__add__", "Add"));
  };
  fill(accounts);
  return { sel, fill, ctx, shorten: (used) => ctx.personShortList_(sel, { lastUsed: (id) => (used || {})[id] || " " }), lines: () => sel.options.map((o) => o.value) };
}
const NINE = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];

test("a list sorted again keeps More… and brings up an account that was behind it", () => {
  const { sel, shorten, lines } = setup(NINE);
  shorten();
  assert.deepEqual(lines(), ["", "a", "b", "c", "d", "e", "__more__"]);
  shorten({ i: "2026-12-22", g: "2026-12-21" });   // the entries arrived
  assert.deepEqual(lines(), ["", "i", "g", "a", "b", "c", "__more__"]);
  shorten({ i: "2026-12-22", g: "2026-12-21" });
  assert.equal(sel._personShort.people.length, 9);
  assert.equal(lines().includes("__more__"), true);
});

test("an account behind More… can still be set, and stays chosen when the list is sorted again", () => {
  const { sel, shorten } = setup(NINE);
  shorten(); shorten();
  sel.value = "h";
  assert.equal(sel.value, "h");
  shorten();
  assert.equal(sel.value, "h");
});

test("a list filled again shows only what it was filled with", () => {
  const { shorten, fill, lines } = setup(NINE);
  shorten();
  fill(["a", "b", "c"]);
  shorten();
  assert.deepEqual(lines(), ["", "a", "b", "c", "__add__"]);
});

test("+ Add… lives inside More… when the list has it, and in the list when it has not (owner, 2026-12-22)", () => {
  const { sel, shorten, fill, lines } = setup(NINE);
  shorten(); shorten();
  assert.equal(lines().includes("__add__"), false);
  assert.equal(sel._personShort.addOption.value, "__add__", "More…'s own button still has it");
  // Asked for inside More…: the line is back only until the box holds something else.
  sel.appendChild(sel._personShort.addOption);
  sel.value = "__add__";
  assert.equal(sel.value, "__add__");
  sel.value = "b";
  assert.equal(lines().includes("__add__"), false);
  assert.equal(sel.value, "b");
  fill(["a", "b", "c", "d", "e"]);
  shorten();
  assert.deepEqual(lines(), ["", "a", "b", "c", "d", "e", "__add__"]);
});

test("every row of quick buttons with More… names its + Add button, so the two never show together", () => {
  for (const name of ["renderFriendQuickChips_", "renderTagChips_"]) {
    const calls = app.split(new RegExp(`(?<!function )${name}\\(`)).slice(1).map((c) => c.slice(0, 1600));
    calls.filter((c) => /onAdd:/.test(c.slice(0, c.search(/\n {0,4}\}\);/)))).forEach((c) => assert.match(c, /addBtn: "/, name + ": " + c.slice(0, 80)));
  }
});

test("cancelling + Add… never picks the first friend of the list (owner, 2026-12-22)", () => {
  assert.doesNotMatch(app, /\.value = meta\.friends\.length \? meta\.friends\[0\]/);
});

test("a friend added in a repayment redraws the form, so the debt shown is theirs", () => {
  const at = app.indexOf('getElementById("repayment-friend").addEventListener("change", async');
  const code = app.slice(at, app.indexOf("\n});", at));
  assert.match(code.slice(code.indexOf("populateRepaymentFriendOptions_()")), /updateRepaymentUi_\(\)/);
});

test("never more than five choices, whoever is chosen from behind More… (owner, 2026-12-23)", () => {
  const { sel, shorten, lines } = setup(NINE);
  shorten();
  sel.value = "h";
  assert.deepEqual(lines(), ["", "a", "b", "c", "d", "h", "__more__"]);
  sel.value = "i";
  assert.deepEqual(lines(), ["", "a", "b", "c", "d", "i", "__more__"]);
  shorten();
  assert.deepEqual(lines(), ["", "a", "b", "c", "d", "i", "__more__"]);
  assert.equal(sel._personShort.people.length, 9, "nobody is lost");
  sel.value = "e";
  assert.equal(sel.value, "e");
});

test("a list's own order (a repayment's debts, trips by date) also stops at five", () => {
  const { sel, ctx, lines } = setup(NINE);
  ctx.personShortList_(sel, { top: (people) => people.map((p) => p.id).reverse() });
  assert.deepEqual(lines(), ["", "i", "h", "g", "f", "e", "__more__"]);
});

test("the repayment list, trips and the bulk Tag box follow the rule", () => {
  assert.match(fn("populateRepaymentFriendOptions_"), /personShortList_\(/);
  assert.match(fn("fillTripOptions_"), /tripShortList_\(/);
  assert.match(app, /data-tag="1"/);
  assert.doesNotMatch(app, /\n\s+always: \(id\)/, "nothing is listed on top of the five");
});
