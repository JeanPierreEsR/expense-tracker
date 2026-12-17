// Speed audit Batch 1 (2026-12-17): fewer trips to Google for the same result.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

function exchange(rt) {
  const accounts = rt.rows("Payment Methods");
  return rt.api("recordCurrencyExchange", {
    date: "2026-10-20",
    out: { payment_method_id: accounts[0].id, amount: 370, currency: "PEN" },
    in: { payment_method_id: accounts[1].id, amount: 100, currency: "USD" }
  });
}

test("discardEntry with pair_id deletes both halves of an exchange in one call", () => {
  const { rt } = freshApp({ entries: 20 });
  const x = exchange(rt);
  const before = rt.rows("Entries").length;
  const res = rt.api("discardEntry", { id: x.out.id, pair_id: x.in.id });
  assert.equal(res.done, true);
  assert.equal(res.pair_failed, undefined);
  assert.equal(rt.rows("Entries").length, before - 2);
  assert.ok(!rt.rows("Entries").some((e) => e.id === x.out.id || e.id === x.in.id));
});

test("discardEntry with a pair_id already gone deletes the first and says nothing more", () => {
  const { rt } = freshApp({ entries: 20 });
  const x = exchange(rt);
  rt.api("discardEntry", { id: x.in.id });
  const res = rt.api("discardEntry", { id: x.out.id, pair_id: x.in.id });
  assert.equal(res.done, true);
  assert.equal(res.pair_failed, undefined);
  assert.ok(!rt.rows("Entries").some((e) => e.id === x.out.id));
});

test("the backend says it takes pair_id", () => {
  const { rt } = freshApp({ entries: 20 });
  assert.equal(rt.api("getMeta").capabilities.discardPair, true);
});

test("a bank e-mail check with no new e-mail does not read the entries sheet", () => {
  const { rt } = freshApp({ entries: 200 });
  rt.api("getMeta");
  const props = rt.ctx.PropertiesService.getScriptProperties();
  rt.api("checkEmailsNow", {});   // the first one reads what the made-up inbox holds
  props.deleteProperty("EMAIL_SCAN_LAST_AT");
  rt.resetStats(); rt.stats.bySheet = {};
  const out = rt.api("checkEmailsNow", {});
  assert.equal(out.ran, true);
  assert.equal(rt.stats.bySheet.Entries || 0, 0, JSON.stringify(rt.stats.bySheet));
  assert.ok(rt.stats.reads <= 6, "reads " + rt.stats.reads);
  delete rt.stats.bySheet;
});
