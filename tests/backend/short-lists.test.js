// The short lists (five used most recently, then "More…"): sorting one again never loses the choices behind More… (owner, 2026-12-22).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const app = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "app.js"), "utf8");
const fn = (name) => { const at = app.indexOf(`\nfunction ${name}(`); assert.ok(at >= 0, name); return app.slice(at, app.indexOf("\n}\n", at) + 2); };

// Just enough of the phone's own dropdown: its lines, in order, and the one chosen.
class Select {
  constructor() { this.options = []; this.chosen = null; }
  get value() { return this.chosen ? this.chosen.value : ""; }
  set value(v) { this.chosen = this.options.find((o) => o.value === v) || null; }
  set innerHTML(_) { this.options = []; this.chosen = null; }
  drop(o) { this.options = this.options.filter((x) => x !== o); if (this.chosen === o) this.chosen = null; }
  appendChild(o) { this.insertBefore(o, null); }
  insertBefore(o, before) {
    if (o.box) o.box.drop(o);
    o.box = this;
    this.options.splice(before ? this.options.indexOf(before) : this.options.length, 0, o);
  }
}
const line = (value, textContent) => ({ value, textContent, disabled: false, remove() { this.box.drop(this); this.box = null; } });

function setup(accounts) {
  const ctx = vm.createContext({
    HTMLSelectElement: Select, document: { createElement: () => line("", "") }, tr: (k) => k,
    personLastUsed_: () => "", byName_: (a, b) => a.label.localeCompare(b.label), FRIEND_QUICK_: 5,
  });
  vm.runInContext(`const PERSON_MORE_ = "__more__";
    const selectValue_ = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
    ${["friendQuickIds_", "personShortList_", "installPersonShort_"].map(fn).join("\n")}`, ctx);
  const sel = new Select();
  const fill = (ids) => {
    sel.innerHTML = "";
    sel.appendChild(line("", "Pick"));
    ids.forEach((id) => sel.appendChild(line(id, id)));
    sel.appendChild(line("__add__", "Add"));
  };
  fill(accounts);
  return { sel, fill, shorten: (used) => ctx.personShortList_(sel, { lastUsed: (id) => (used || {})[id] || " " }), lines: () => sel.options.map((o) => o.value) };
}
const NINE = ["a", "b", "c", "d", "e", "f", "g", "h", "i"];

test("a list sorted again keeps More… and brings up an account that was behind it", () => {
  const { sel, shorten, lines } = setup(NINE);
  shorten();
  assert.deepEqual(lines(), ["", "a", "b", "c", "d", "e", "__more__", "__add__"]);
  shorten({ i: "2026-12-22", g: "2026-12-21" });   // the entries arrived
  assert.deepEqual(lines(), ["", "i", "g", "a", "b", "c", "__more__", "__add__"]);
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
