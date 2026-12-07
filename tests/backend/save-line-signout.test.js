// Saves waiting on the phone, signing out and the top bars (testers 2.94.2: M1 part 2, M2, M7, S9-S11, S13, S15, O7, O10).
// Clicked through in a real browser with the test app (offline with Playwright); this guards the wiring and runs the pure parts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..", "..", "docs");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const css = fs.readFileSync(path.join(root, "style.css"), "utf8");
const fn = (name) => {
  const m = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(app);
  assert.ok(m, name + " not found");
  return m[0];
};

test("signing out (and Delete everything, which signs out) empties every waiting save and every Not saved row", () => {
  assert.match(fn("clearLocalSignIn_"), /clearWaitingSaves_\(\);/);
  const clear = fn("clearWaitingSaves_");
  for (const k of ["EDIT_QUEUE_KEY", "MONEY_QUEUE_KEY", "REVIEW_ACTIONS_KEY", "REVIEW_NOT_SAVED_KEY", "OTHER_COPY_KEY_"]) assert.ok(clear.includes(k), k);
  assert.match(clear, /screenJobsWaiting_\.length = 0;/);
  assert.match(clear, /screenNotSaved_ = \[\];/);
  // Delete everything goes through the same door
  assert.match(app, /await callApi\("eraseEverything"[\s\S]{0,600}clearLocalSignIn_\(\);/);
});

test("sign-out with saves waiting: one question, wait and send them (stay signed in) or sign out and discard them; Not saved rows count", () => {
  const h = /getElementById\("more-signout-btn"\)\.addEventListener[\s\S]*?\n\}\);/.exec(app)[0];
  assert.match(h, /unsentSaveCount_\(\)/);
  assert.match(h, /tr\("signin\.discardSaves", \{ n: unsaved \}\), \{ cancel: tr\("signin\.waitSaves", \{ n: unsaved \}\) \}/);
  assert.match(h, /retryWaitingSaves_\(\);/);
  const count = fn("unsentSaveCount_");
  assert.ok(count.includes("pendingSaveCount_()") && count.includes("getReviewNotSaved_()") && count.includes("screenNotSaved_") && count.includes("getOtherCopyNotSaved_()"));
});

test("a waiting save made for another copy is never sent: it becomes a Not saved row that can only be discarded", () => {
  const store = new Map();
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const src = ["getQueuedEdits_", "setQueuedEdits_", "getMoneyQueue_", "setMoneyQueue_", "getQueuedReviewActions_", "setQueuedReviewActions_",
    "getReviewNotSaved_", "getOtherCopyNotSaved_", "setOtherCopyNotSaved_", "dropOtherCopySaves_"].map(fn).join("\n");
  let url = "https://copy-a/exec", rendered = 0, noted = 0;
  const run = new Function("localStorage", "getApiUrl", "renderSaveFailedBanner_", "noteNotSaved_",
    `const EDIT_QUEUE_KEY = "entryEditQueue", MONEY_QUEUE_KEY = "moneyActionQueue", REVIEW_ACTIONS_KEY = "reviewQueueActions",
      REVIEW_NOT_SAVED_KEY = "reviewNotSaved", OTHER_COPY_KEY_ = "otherCopyNotSaved"; function saveCopy_() { return getApiUrl(); }
     ${src}; return { dropOtherCopySaves_, getQueuedEdits_, getMoneyQueue_, getQueuedReviewActions_, getOtherCopyNotSaved_ };`);
  const api = run(ls, () => url, () => rendered++, () => noted++);
  ls.setItem("entryEditQueue", JSON.stringify([{ id: "e1", kind: "create", fields: { description: "Lunch" }, copy: "https://copy-a/exec" },
    { id: "e2", kind: "edit", fields: { description: "Taxi" }, copy: "https://copy-b/exec" }, { id: "e3", kind: "create", fields: {} }]));
  ls.setItem("moneyActionQueue", JSON.stringify([{ id: "m1", label: "Loan · Ana", copy: "https://copy-b/exec" }]));
  ls.setItem("reviewQueueActions", JSON.stringify([{ id: "r1", action: "confirm", what: { description: "Shop" }, copy: "https://copy-a/exec" }]));
  api.dropOtherCopySaves_();
  assert.deepEqual(api.getQueuedEdits_().map((e) => e.id), ["e1", "e3"], "an item with no copy (older app) stays for the copy in use");
  assert.deepEqual(api.getMoneyQueue_(), []);
  assert.deepEqual(api.getQueuedReviewActions_().map((a) => a.id), ["r1"]);
  assert.deepEqual(api.getOtherCopyNotSaved_().map((o) => [o.key, o.kind]), [["o:e2", "edit"], ["o:m1", "money"]]);
  assert.equal(noted, 1);
  // At a sign-in (strict): an untagged leftover is not sent either
  url = "https://copy-c/exec";
  api.dropOtherCopySaves_(true);
  assert.deepEqual(api.getQueuedEdits_(), []);
  assert.deepEqual(api.getQueuedReviewActions_(), []);
  assert.equal(api.getOtherCopyNotSaved_().length, 5);
  // its row has no Try again, only Discard
  assert.match(fn("notSavedRows_"), /getOtherCopyNotSaved_\(\)\.forEach[\s\S]*?retry: null, drop: \(\) => dropOtherCopyNotSaved_\(o\.key\)/);
  assert.match(fn("renderNotSavedList_"), /if \(r\.retry\) button\(tr\("common\.tryAgain"\)/);
  // every save kept on the phone carries its copy, and the sign-in drops what an older app left
  assert.match(fn("queueEntryEdit_"), /copy: saveCopy_\(\)/);
  assert.match(fn("queueMoneyAction_"), /copy: saveCopy_\(\)/);
  assert.match(fn("queueReviewAction_"), /copy: saveCopy_\(\)/);
  assert.match(app, /setSessionToken\(res\.sessionToken\);\s*localStorage\.removeItem\("accessCode"\);\s*dropOtherCopySaves_\(true\);/);
});

test("saves waiting for the connection: an amber bar that stays until they are sent, and their rows say so", () => {
  const src = fn("waitingSaves_");
  const make = (edits, money, review, screen, online, reviewNet) => new Function("navigator", "getQueuedEdits_", "getMoneyQueue_", "getQueuedReviewActions_", "screenJobsWaiting_", "reviewWaitingNet_",
    `${src}; return waitingSaves_();`)({ onLine: online }, () => edits, () => money, () => review, screen, reviewNet);
  assert.deepEqual(make([{ status: "saving", waitingNet: true }, { status: "saving" }, { status: "failed", waitingNet: true }], [], [], [], true, false),
    { n: 1, entriesOnly: true, keepOpen: false });
  assert.deepEqual(make([{ status: "saving" }], [{ status: "saving" }], [{ id: 1 }], [], false, false), { n: 3, entriesOnly: false, keepOpen: false }, "offline: everything on its way waits");
  assert.deepEqual(make([], [], [{ id: 1 }, { id: 2 }], [{}], true, true), { n: 3, entriesOnly: false, keepOpen: true });
  assert.match(html, /id="save-waiting-banner"[^>]*role="status"[^>]*hidden/);
  assert.match(fn("renderSaveFailedBanner_"), /renderSaveWaitingBanner_\(\);/);
  assert.ok(!/saveWaitingSaid_/.test(app), "the one-toast flag is gone");
  assert.match(app, /tr\(entry\._queueWaiting \|\| navigator\.onLine === false \? "entry\.waitingNet" : "entry\.saving"\)/);
  assert.match(css, /\.save-waiting-banner \{[\s\S]*?background: var\(--warn-bg\)/);
});

test("the red bar is a real button with a spoken name, announced, its icon white; opening the list closes its note", () => {
  assert.match(html, /<button type="button" id="save-failed-banner" class="update-banner save-failed-banner" hidden><\/button>/);
  assert.match(html, /id="save-banner-live" class="sr-only" role="status" aria-live="polite"/);
  assert.match(fn("renderSaveFailedBanner_"), /banner\.setAttribute\("aria-label", spoken\)/);
  assert.match(css, /\.save-failed-banner \.ico \{ color: inherit; \}/);
  assert.match(fn("openNotSaved_"), /hideToast_\(notSavedNoteShown_\)/);
});

test("pull to refresh asks the balances fresh when Overview is open; remembered balances say Updating…", () => {
  assert.match(app, /await Promise\.all\(\[refreshOverview\(\), refreshBalances\(\{ updating: true \}\)\]\);/);
  assert.match(app, /if \(kept\) \{ balancesCache = kept; renderBalances_\(kept\); updating = true; \}/);
  assert.match(html, /id="balances-updating" class="balances-updating" data-i18n="balances.updating" hidden/);
});

test("a toast sits at the bottom while a window is open", () => {
  assert.match(css, /body:has\(\.currency-modal-backdrop:not\(\[hidden\]\)\) #app-toast,/);
});

test("a shared or split save shows Saving… on its account's balance row without moving the figure", () => {
  const src = ["balanceTouchedPms_"].map(fn).join("\n");
  const pms = new Function("window", "balancesCache", `${src}; return balanceTouchedPms_;`)({}, [{ id: "a" }, { id: "b" }, { id: "s", statement_closed: true }]);
  assert.deepEqual(pms({ type: "expense", paid_by: "me", payment_method_id: "a" }), ["a"]);
  assert.deepEqual(pms({ type: "expense", paid_by: "f1", payment_method_id: "a" }), [], "a friend paid: no account of the person moves");
  assert.deepEqual(pms({ type: "transfer", payment_method_id: "a", to_payment_method_id: "b" }), ["a", "b"]);
  assert.deepEqual(pms({ type: "income", payment_method_id: "s" }), [], "a card known only from its statements has no live row");
  assert.match(fn("estimateBalance_"), /const pms = effects\.length \? \[\] : balanceTouchedPms_\(fields\);/);
});
