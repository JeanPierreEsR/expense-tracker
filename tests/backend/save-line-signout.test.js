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
    "getReviewNotSaved_", "getOtherCopyNotSaved_", "setOtherCopyNotSaved_", "getKeptScreen_", "setKeptScreen_", "dropOtherCopySaves_"].map(fn).join("\n");
  let url = "https://copy-a/exec", rendered = 0, noted = 0;
  const run = new Function("localStorage", "getApiUrl", "renderSaveFailedBanner_", "noteNotSaved_",
    `const EDIT_QUEUE_KEY = "entryEditQueue", MONEY_QUEUE_KEY = "moneyActionQueue", REVIEW_ACTIONS_KEY = "reviewQueueActions",
      REVIEW_NOT_SAVED_KEY = "reviewNotSaved", OTHER_COPY_KEY_ = "otherCopyNotSaved", SCREEN_QUEUE_KEY_ = "screenSaveQueue"; let keptDeleteIds_ = null; function saveCopy_() { return getApiUrl(); }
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
  const make = (edits, money, review, screen, online, reviewNet, adds) => new Function("noConnection_", "getQueuedEdits_", "getMoneyQueue_", "getQueuedReviewActions_", "screenJobsWaiting_", "reviewWaitingNet_", "addsWaitingNet_", "keptNotLoaded_",
    `${src}; return waitingSaves_();`)(() => !online, () => edits, () => money, () => review, screen, reviewNet, adds || [], () => []);
  assert.deepEqual(make([{ status: "saving", waitingNet: true }, { status: "saving" }, { status: "failed", waitingNet: true }], [], [], [], true, false),
    { n: 1, entriesOnly: true, keepOpen: false });
  assert.deepEqual(make([{ status: "saving" }], [{ status: "saving" }], [{ id: 1 }], [], false, false), { n: 3, entriesOnly: false, keepOpen: false }, "offline: everything on its way waits");
  assert.deepEqual(make([], [], [{ id: 1 }, { id: 2 }], [{}], true, true), { n: 3, entriesOnly: false, keepOpen: true }, "one the phone could not store: keep the app open");
  assert.deepEqual(make([], [], [], [{ retry: { stored: true } }], true, false), { n: 1, entriesOnly: false, keepOpen: false }, "a button's save is kept on the phone (2027-01-02)");
  assert.deepEqual(make([], [], [], [], true, false, [{ name: "Ana" }]), { n: 1, entriesOnly: false, keepOpen: true }, "a friend added offline counts");
  assert.match(html, /id="save-waiting-banner"[^>]*role="status"[^>]*hidden/);
  assert.match(fn("renderSaveFailedBanner_"), /renderSaveWaitingBanner_\(\);/);
  assert.ok(!/saveWaitingSaid_/.test(app), "the one-toast flag is gone");
  assert.match(app, /tr\(entry\._queueWaiting \|\| noConnection_\(\) \? "entry\.waitingNet" : "entry\.saving"\)/);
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

// Testers 2.110 (Nico): a friend added with no connection stayed "Adding…", then vanished and was never made; the amber bar came
// ~5 s after an offline save; the bulk split's Split did nothing while a friend was still being added.
test("an add with no connection waits (amber bar), goes again with the same request id, and is dropped at sign-out", () => {
  const add = fn("addShown_");
  assert.match(add, /saveMayWait_\(err\)/);
  assert.match(add, /addsWaitingNet_\.push\(job\)/);
  assert.match(add, /saveRetryCtx_ = retry;/, "one request id for every try (addFriend is a ONCE action)");
  assert.match(fn("retryWaitingSaves_"), /addsWaitingNet_\.splice\(0\)\.forEach\(\(job\) => \{[^}]*job\.go\(\)/);
  assert.match(fn("clearWaitingSaves_"), /addsWaitingNet_\.slice\(\)\.forEach\(\(job\) => job\.drop\(\)\)/);
  assert.match(fn("pendingSaveCount_"), /addsWaitingNet_\.length/);
  // a form's Save never goes without what is still being added: every caller stops when addsDone_ says no
  assert.ok(!/\n\s*await addsDone_\(\);/.test(app), "a Save that ignores addsDone_'s answer");
  const done = /\nasync function addsDone_\([\s\S]*?\n\}\n/.exec(app)[0];
  assert.match(done, /add\.waitSave/);
  assert.match(done, /return !states\.includes\("failed"\);/);
});

test("the bulk split's Split waits for a friend still being added, and goes with them", () => {
  const h = /getElementById\("entries-bulk-split-apply"\)\.addEventListener\("click", async[\s\S]*?entriesSendSplit_\(payload, expenses\);/.exec(app);
  assert.ok(h, "Split handler");
  assert.match(h[0], /await addsDone_\("entries-bulk-split-chips"/);
  assert.match(h[0], /if \(!go\) \{ drawSummary\(\); return; \}/);
});

test("nothing is sent again while the phone says it is offline: a save waits at once, a check gives up at once", () => {
  assert.match(/\nasync function callApiOnce_\([\s\S]*?\n\}\n/.exec(app)[0], /const offline = noConnection_\(\);\s*if \(!offline && attempt </);
});

test("no connection is found out even when the phone says it is online: only a site that fails at once, twice, counts", async () => {
  const src = /let noLine_ = false[\s\S]*?\n(?=window\.addEventListener\("online", \(\) => \{ noLine_)/.exec(app)[0];
  const run = async (onLine, answers) => {
    const events = [], asked = [];
    const fetch = async (url) => { asked.push(url); const a = answers.shift(); if (a === "ok") return {}; throw new TypeError("Load failed"); };
    const api = new Function("navigator", "fetch", "window", "document", "sleep", "setTimeout", "clearTimeout",
      `${src}; return { checkLine_, noConnection_ };`)({ onLine }, fetch, { dispatchEvent: (e) => events.push(e.type) }, { hidden: false }, async () => {}, () => 0, () => {});
    await api.checkLine_();
    return { none: api.noConnection_(), events, asked: asked.length };
  };
  assert.deepEqual(await run(true, ["fail", "fail"]), { none: true, events: ["offline"], asked: 2 });
  assert.deepEqual(await run(true, ["fail", "ok"]), { none: false, events: [], asked: 2 }, "a blip is not 'no internet'");
  assert.deepEqual(await run(true, ["ok"]), { none: false, events: [], asked: 1 }, "only our server is asleep");
  assert.ok(!/navigator\.onLine === false/.test(app.replace(src, "")), "everything else asks noConnection_()");
});
