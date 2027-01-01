// The review copy "Just set up" (owner, 2027-01-01; docs/company-demo/review.js): a made-up person who has answered the welcome and has
// no entries yet. Recorded with the welcome's own save, as the app sends it. Made-up data only.
(function (root) {
  "use strict";
  function seed(engine) {
    engine.api("finishOnboarding", {
      accounts: { batch: "review-accounts", lang: "es", links: { yape_pen: "a1" }, accounts: [
        { cid: "a1", bank: "BCP", kind: "debit_pen", alias: "", last4: "1234", showLast4: false },
        { cid: "a2", bank: "BCP", kind: "debit_usd", alias: "", last4: "4321", showLast4: false }
      ] },
      platforms: null,
      ownerNames: { names: ["Ana Torres Demo"] },
      profile: { answers: ["pets", "goingout", "subscriptions"], occupation: { list: ["full_time"], kinds: [] } },
      onboarding: { language: "es", dateOrder: "dmy", homeCurrency: "PEN", currencies: ["USD", "EUR"] }
    });
  }
  const api = { seed };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DemoSeedReview = api;
})(typeof self !== "undefined" ? self : globalThis);
