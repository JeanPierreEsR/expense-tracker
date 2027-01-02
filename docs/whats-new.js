// "What's new" window (owner, 2026-11-28): after an update, Home shows at most 3 new features, most important first, once, one at a
// time. The ANIMATION is the most prominent part (owner): every note has its scene "new.<id>" in tour-scenes.js (drawn with the
// app's own pieces, showing the feature's result), and few words: a title of at most 5 words and one sentence of at most 12.
// One note per feature worth announcing (small fixes get none). The chat that builds a feature adds its note here as a DRAFT
// (`ok: false`) with both texts in strings.js (`whatsNew.<id>.title` / `whatsNew.<id>.body`); the owner approves the wording and
// the chat sets `ok: true`. A draft shows only on the owner's copy (marked "Draft"); friends see approved notes only, so approve
// before a promote (promote.sh warns about drafts).
//   id     unique, never reused (the phone remembers which ids it has shown)
//   rank   1 = most important; among unseen notes the 3 with the lowest rank show (newest first on a tie)
//   added  the day the note was written (YYYY-MM-DD)
//   go     optional "Show me": it takes the person straight to the BUTTON the feature is about and points at it (owner,
//          2026-11-28). A name in WHATS_NEW_GO_ (app.js: how to open the screen, and the button) + the bubble's words
//          `whatsNew.<id>.here` in strings.js.
//   needs  the server capability the feature needs (a key of meta.capabilities, backend/Features.gs). A friend's screens can be
//          newer than their server until they tap "Update my app": a note whose capability is missing is neither shown nor
//          marked seen, so it shows after the update. Required for a feature the server must know about.
// Remove notes older than about three months.
(function (root) {
  root.WHATS_NEW = [
    // Apple Pay first, then split purchases and refunds (owner, 2026-11-29). Never announced, drafts removed 2026-12-29: sharing an
    // income (split-income) and paying only the chosen loans (pay-selected). Do not reuse those two ids.
    { id: "applepay", rank: 1, added: "2026-11-29", go: "applepay", needs: "applePay", ok: true },
    { id: "split-categories", rank: 2, added: "2026-11-28", go: "parts", needs: "purchaseParts", ok: true },
    { id: "refunds", rank: 3, added: "2026-11-28", go: "refund", needs: "refunds", ok: true },
    // Balances move at once after a save (2026-11-30): wording approved by the owner the same day.
    { id: "balances-now", rank: 4, added: "2026-11-30", go: "balances", needs: "fastSaves", ok: true },
    // For the promote of 2.95 (owner chose these three and approved the wording, 2026-12-07). The split-by-items note needs a
    // server that keeps the bill with the entry; friends' servers only come from a promote, so the newest capability (saveMany) implies it.
    { id: "bill-tip", rank: 5, added: "2026-12-07", go: "bill", needs: "saveMany", ok: true },
    { id: "repay-rest", rank: 6, added: "2026-12-07", go: "repay", needs: "repayLimit", ok: true },
    { id: "pick-account", rank: 7, added: "2026-12-07", go: "account", needs: "entrySaveOne", ok: true },
    // Split several expenses at once (2026-12-10): words and picture approved by the owner on 2026-12-11.
    { id: "bulk-split", rank: 5, added: "2026-12-10", go: "bulk-split", needs: "entriesBulkSplit", ok: true },
    // An account's interbank code (CCI), 2026-12-19 (release 2.109.0): words and picture approved by the owner on 2026-12-20.
    { id: "account-cci", rank: 5, added: "2026-12-19", go: "cci", needs: "accountCci", ok: true },
    // A trip group's debts in chosen currencies, "like Splitwise" (2026-12-09, release 2.97.0): words and picture approved by the owner on 2026-12-20.
    { id: "trip-debts", rank: 5, added: "2026-12-20", go: "trip-debts", needs: "tripDebtCurrency", ok: true },
    // Connect Outlook (2026-12-28, release 2.120): words approved by the owner on 2026-12-29, after seeing its picture.
    { id: "outlook", rank: 5, added: "2026-12-29", go: "outlook", needs: "outlookMail", ok: true },
    // For the promote after 2.121 (owner chose these three, in this order, and approved the wording, 2026-12-29). Opening without
    // internet is the phone's own work: any server that keeps saves in the queue will do. It and Uber have no button to show.
    { id: "offline", rank: 5, added: "2026-12-29", needs: "clientMoneyId", ok: true },
    { id: "uber", rank: 6, added: "2026-12-29", needs: "uberRides", ok: true },
    { id: "paid-other", rank: 7, added: "2026-12-29", go: "repay-in", needs: "repayOtherCurrency", ok: true },
    // Dividing a category into separate ones (2027-01-01): DRAFT, the owner has not approved the words or the picture yet.
    { id: "divide-category", rank: 5, added: "2027-01-01", needs: "categoryDivide", ok: false }
  ];
})(typeof window !== "undefined" ? window : globalThis);
