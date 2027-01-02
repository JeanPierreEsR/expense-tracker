// Home's numbers after a change, saves with no connection, double taps (docs/app.js). Clicked through in a real browser with the test app, a lost
// connection included; this guards the wiring.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const app = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "app.js"), "utf8");
const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));

test("deleting one entry, a plain Confirm and a new rate each ask for fresh numbers", () => {
  assert.match(between("async function confirmAndDiscardEntry_", 'document.getElementById("delete-entry-btn")'), /refreshHomeGlance_\(true\);[^\n]*\n\s*await allRefreshed_\(refreshLoans\(\), glance\);[^\n]*\n\s*return true;/);   // (waited for since the loading sweep, 2026-12-18)
  assert.match(between('confirmBtn.addEventListener("click"', 'discardBtn.addEventListener("click"'), /applyReviewAction_[\s\S]*refreshHomeGlance_\(true\)/);
  assert.match(between('sendKept_("setExchangeRate", usd ? { currency, month, per_usd: rate } : { currency, month, rate })', "catch (err)"), /refreshHomeGlance_\(true\)/);
});

test("a forced refresh during one on its way runs again when that one lands", () => {
  const fn = between("function refreshHomeGlance_(force)", 'document.addEventListener("visibilitychange"');
  assert.match(fn, /if \(homeGlanceBusy_\) \{ if \(force && apiWriteGen_ !== homeGlanceGen_\) homeGlanceAgain_ = true; return homeGlanceBusy_; \}/);
  assert.match(fn, /if \(homeGlanceAgain_\) \{ homeGlanceAgain_ = false; refreshHomeGlance_\(true\); \}/);
});

test("a lost connection keeps a save waiting; a refusal still fails; a practice still stops", () => {
  assert.match(between("async function flushEntryEdit_", "function flushAllQueuedEdits_"), /if \(saveMayWait_\(err\)\) \{\s*markQueuedEditStatus_\(id, "saving", null, true\);[\s\S]*?else \{\s*markQueuedEditStatus_\(id, "failed", err\.message\);/);
  assert.match(between("async function flushMoneyQueue_", "Tapping the banner"), /if \(saveMayWait_\(err\)\) \{ setMoneyItemStatus_\(item\.id, "saving", null, true\); noteSaveWaiting_\(\); break; \}[^\n]*\s*setMoneyItemStatus_\(item\.id, "failed"/);
  assert.match(app, /function saveMayWait_\(err\) \{ return isUnreachable_\(err\) && !Spotlight\.isRunning\(\); \}/);
});

test("a save waiting for a connection can still be opened, changed or deleted", () => {
  assert.match(between("function blockedWhileSavingEdit_", "Overlays any queued"), /q\.status === "saving" && !q\.waitingNet/);
  assert.match(between("async function confirmAndDiscardEntry_", "A repayment's transfer entry"), /e\.status === "failed" \|\| e\.waitingNet/);
});

test("a tap that removes a row or closes a sheet holds real taps for a moment, not the app's own clicks", () => {
  assert.match(app, /if \(e\.isTrusted && Date\.now\(\) < tapHoldUntil_\)/);
  assert.match(between("function saveBehindScreen_", "(async () =>"), /holdTaps_\(\)/);
  assert.match(app, /holdTaps_\(\); dismissNotices_/);
});

// Testers 2.89 (#9): Needs review holds a SECOND tap on the same card only; other cards stay tappable, and nothing moves under the finger.
test("Needs review: a confirmed card stays in place, deaf to taps, until the list has had no tap for a moment", () => {
  const card = between('confirmBtn.addEventListener("click"', 'discardBtn.addEventListener("click"');
  assert.match(card, /confirmBtn\.addEventListener\("click", reviewCardOnce_\(item, async/);
  assert.match(card, /reviewItemLeaves_\(item, list\);/);
  assert.doesNotMatch(card, /holdTaps_\(\)/, "no screen-wide hold after a Confirm");
  const leaves = between("function reviewItemLeaves_", "function exchangeReviewItem_");
  assert.match(leaves, /if \(Spotlight\.isRunning\(\)\) \{\s*holdTaps_\(\);\s*item\.remove\(\);/, "a walkthrough keeps the old way");
  assert.match(leaves, /item\.classList\.add\("review-leaving"\)/);
  assert.match(leaves, /addEventListener\("pointerdown", \(\) => \{ if \(reviewLeaveTimer_\) reviewLeaveLater_\(list\); \}, true\)/);
  assert.match(between("function reviewCardOnce_", "function reviewCountShown_"), /if \(busy \|\| item\.classList\.contains\("review-leaving"\)\) return;/);
  // A list fetched while a confirm was on its way never draws that item again.
  assert.match(between("async function refreshReviewQueue", "const card = "), /!queuedIds\.has\(e\.id\) && !reviewRecentlyGone_\(e\.id\)/);
  assert.match(between("function queueReviewAction_", "function syncReviewTwins_"), /reviewGoneAt_\.set\(id, Date\.now\(\)\)/);
});
