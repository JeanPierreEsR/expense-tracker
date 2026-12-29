// A card statement in English: its payment lines are the card being paid, not a refund (testers, 2026-12-29). Made-up lines only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");

test("English card payments read as money between accounts; purchases with 'payment' in their name do not", () => {
  const { rt } = freshApp({ small: true });
  const is = (d) => rt.run(`stmtLooksLikeTransfer_(${JSON.stringify(d)})`);
  for (const d of ["PAYMENT RECEIVED", "PAYMENT - THANK YOU", "Payment Thank You-Mobile", "ONLINE PAYMENT, THANK YOU", "THANK YOU FOR YOUR PAYMENT", "AUTOPAY PAYMENT", "CREDIT CRD AUTOPAY", "CREDIT CARD PAYMENT"]) assert.equal(is(d), true, d);
  for (const d of ["PAYMENT SOLUTIONS STORE", "CITY PARKING PAYMENT", "PHONE CO AUTOPAY", "ONLINE PAYMENT GYM", "THANK YOU BAKERY"]) assert.equal(is(d), false, d);
});
