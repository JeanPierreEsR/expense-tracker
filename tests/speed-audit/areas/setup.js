// Speed audit, area "setup": More -> Accounts, cards & platforms (and the balances windows) and More -> Categories & tags.
// COPY=owner|friend|empty (default: all three in turn). BE=1 turns on BUBBLE_EXTRAS demo data (starting balances etc.).
const R = require("../recorder");
const PORT = 4326;
const NAV = (n) => `.nav-btn[data-screen="${n}"]`;
const vis = (sel) => (p) => p.locator(sel + ":visible").first();

async function sweep(copyName, variant) {
  const extra = variant === "x";
  const copy = await R.startCopy({ agent: "setup", copy: copyName, port: PORT, env: variant === "x" ? { BUBBLE_EXTRAS: "1" } : variant === "h" ? { HEALS_DEMO: "1" } : {} });
  const s = await R.open(copy);
  const p = s.page;
  const tag = copyName + (variant || "");
  const has = async (sel) => (await p.locator(sel + ":visible").count()) > 0;
  const note = (m) => console.log(`[${tag}] ${m}`);
  const tapIf = async (sel, label, opts) => { if (await has(sel)) return s.tap(vis(sel), label, opts); note("skipped (not visible): " + label); return null; };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // the app's own yes/no window: press its action button
  const confirmOk = async (label) => { if (await has("#app-confirm-ok")) return s.tap(vis("#app-confirm-ok"), label); note("no confirm window for: " + label); return null; };
  const confirmNo = async (label) => { if (await has("#app-confirm-back")) return s.tap(vis("#app-confirm-back"), label); return null; };
  const backdropTap = async (id, label) => { await sleep(700); return s.step(label, async (pg) => { await pg.touchscreen.tap(195, 100); }); await sleep(800); };
  const rowByName = (scope, name) => (pg) => pg.locator(`${scope} .recurring-row:visible`, { hasText: name }).first();
  const gotIt = async () => { const msg = await p.evaluate(() => { const b = document.getElementById("app-confirm-backdrop"); return !!(b && !b.hidden && document.getElementById("app-confirm-back").hidden); }).catch(() => false); if (msg) { await sleep(500); await s.tap("#app-confirm-ok", "Message window: Got it"); } };
  // a named row if this copy has it, else the first row that is not one of ours (the empty copy has no "Restaurants")
  const named = async (scope, name) => { if (await p.locator(`${scope} .recurring-row:visible .recurring-row-name`, { hasText: name }).count()) return name; const all = await p.locator(`${scope} .recurring-row:visible .recurring-row-name`).allTextContents(); return all.find((x) => !/^Audit/.test(x) && x !== "Cash") || name; };
  const settle = async () => { await sleep(900); await gotIt(); };
  const toast = async () => { await sleep(300); };
  // a toast ("Saving…", an Undo) sits over buttons: wait until it is gone, as a person would, before the next timed tap
  const calm = async () => { for (let i = 0; i < 80; i++) { const t = await p.evaluate(() => { return ["app-toast", "app-undo-toast"].some((id) => { const e = document.getElementById(id); return !!(e && !e.hidden && e.checkVisibility && e.checkVisibility()); }); }).catch(() => false); if (!t) return; await sleep(250); } };
  for (const k of ["tap", "pick", "type", "check", "press", "step"]) { const o = s[k]; s[k] = async (...a) => { await calm(); if (await has('.spot-exit')) await s.exitTutorial(); return o(...a); }; }
  // anything left open that is not the account form (a currency screen, a question): close it so one miss cannot block the rest
  const recover = async (keep) => { for (let k = 0; k < 4; k++) { const open = await p.evaluate((keep) => [...document.querySelectorAll(".currency-modal-backdrop, #currency-screen")].filter((b) => !b.hidden && b.id !== keep).map((b) => b.id), keep || "").catch(() => []); if (!open.length) return; note("recover: closing " + open.join(",")); await p.evaluate((ids) => ids.forEach((id) => { const b = document.getElementById(id); const x = b && (b.querySelector(".currency-modal-close") || b.querySelector("#currency-screen-done")); if (x) x.click(); else if (b) b.hidden = true; }), open); await sleep(500); } };
  const more = async () => { await s.tap(NAV("more"), "Tab bar: More"); await s.exitTutorial(); };
  try {
    await s.start();
    await s.exitTutorial();
    // the one-time heal questions (HEALS_DEMO): the people list merge
    if (await has("#payor-merge-backdrop")) {
      await tapIf("#payor-merge-list .type-tab", "Your people are now one list: pick an answer");
      await s.tap("#payor-merge-save", "Your people are now one list: Done");
      await settle();
    }
    await s.reload();
    await s.exitTutorial();

    // ======================= ACCOUNTS =======================
    await more();
    await s.tap("#more-accounts-btn", "More: open Accounts, cards & platforms");
    await s.exitTutorial();
    if (await has("#accounts-tip-invite button")) { await s.tap(vis("#accounts-tip-invite button:last-child"), "Accounts: dismiss the practice card"); }
    if (await has("#accounts-search")) {
      await s.tap("#accounts-search", "Accounts: tap the search box");
      await s.type("#accounts-search", "deb", "Accounts search: type 3 letters");
      await s.tap("#accounts-search-clear", "Accounts search: clear");
    } else note("no search box on accounts");
    if (await has("#accounts-suggest-card button")) await s.tap(vis("#accounts-suggest-card button"), "Accounts: suggested-accounts card button");

    // --- new account form: every type, bank, digits, currency, wallets, cancel / close / outside tap ---
    await s.tap("#accounts-add-btn", "Accounts: tap + (add account)");
    const types = await p.locator("#pm-type option").evaluateAll((os) => os.map((o) => o.value));
    note("types " + types.join(","));
    for (const t of types) await s.pick("#pm-type", t, `Account form: pick type "${t}"`);
    await s.pick("#pm-type", "debit", "Account form: pick type debit again");
    await s.type("#pm-nickname", "Audit debit", "Account form: type the name");
    if (await has("#pm-cur-checks")) {
      const boxes = p.locator("#pm-cur-checks input[type=checkbox]:visible");
      const n = await boxes.count();
      for (let i = 0; i < Math.min(n, 3); i++) await s.tap((pg) => pg.locator("#pm-cur-checks input[type=checkbox]:visible").nth(i).locator("xpath=.."), `Account form: toggle currency ${i + 1}`);
    }
    await recover("pm-modal-backdrop");
    if (await has("#pm-currency")) { const o = await p.locator("#pm-currency option").evaluateAll((os) => os.map((x) => x.value)); await s.pick("#pm-currency", o[o.length > 1 ? 1 : 0], "Account form: pick currency"); }
    await s.pick("#pm-bank", { index: 1 }, "Account form: pick a bank");
    await s.type("#pm-last4", "4321", "Account form: type last 4 digits");
    if (await has("#pm-more-last4 input")) await s.type(vis("#pm-more-last4 input"), "8765", "Account form: type the other currency's digits");
    if (await has("#pm-wallet-boxes input")) {
      await s.tap((pg) => pg.locator("#pm-wallet-boxes input:visible").first().locator("xpath=.."), "Account form: tick a wallet (Yape/Plin)");
      await s.tap((pg) => pg.locator("#pm-wallet-boxes input:visible").first().locator("xpath=.."), "Account form: untick the wallet");
    } else note("no wallet boxes");
    await s.pick("#pm-bank", "__add__", "Account form: pick 'add a bank'");
    await s.exitTutorial();
    if (await has("#name-ask-input")) {
      await s.type("#name-ask-input", "Audit Bank", "Add a bank: type its name");
      await s.tap("#name-ask-ok", "Add a bank: confirm the name");
    } else note("no name-ask window");
    await settle();
    await s.tap("#pm-cancel-btn", "Account form: Cancel");
    await s.tap("#accounts-add-btn", "Accounts: tap + again");
    await s.tap("#pm-modal-close", "Account form: close with the X");
    // refused save (empty name), then a good one
    await s.tap("#accounts-add-btn", "Accounts: tap + (to save)");
    await s.tap("#pm-save-btn", "Account form: Save with an empty name (refused)");
    await s.type("#pm-nickname", "Audit card", "Account form: type the name");
    await s.pick("#pm-type", "credit", "Account form: pick credit card");
    await s.pick("#pm-bank", { index: 1 }, "Account form: pick a bank (card)");
    await s.type("#pm-last4", "1111", "Account form: type digits (card)");
    await s.tap("#pm-save-btn", "Account form: Save a new card");
    await settle();
    // a second, throwaway debit account to move / delete / hide
    await s.tap("#accounts-add-btn", "Accounts: tap + (second account)");
    await s.type("#pm-nickname", "Audit old", "Account form: type the name (second)");
    await s.pick("#pm-type", "debit", "Account form: pick debit (second)");
    await s.tap("#pm-save-btn", "Account form: Save a new debit account");
    await settle();
    await s.tap("#accounts-add-btn", "Accounts: tap + (platform)");
    await s.pick("#pm-type", "investment", "Account form: pick investment platform");
    await s.type("#pm-nickname", "Audit platform", "Account form: type the platform name");
    await s.tap("#pm-save-btn", "Account form: Save a new platform");
    await settle();
    await s.tap("#accounts-add-btn", "Accounts: tap + (Yape)");
    await s.type("#pm-nickname", "Yape", "Account form: type the name Yape");
    await s.pick("#pm-type", "debit", "Account form: pick debit (Yape)");
    await s.tap("#pm-save-btn", "Account form: Save an account called Yape");
    await settle();
    if (await has("#app-confirm-ok")) await confirmOk("Yape question: yes");
    await settle();

    // --- open an existing account: edit, hide / show, move, split, delete ---
    await s.tap(rowByName("#accounts-list", "Audit card"), "Accounts: open a card");
    await s.type("#pm-nickname", "Audit card 2", "Account form (edit): rename");
    await s.tap("#pm-save-btn", "Account form (edit): Save the rename");
    await settle();
    await s.tap(rowByName("#accounts-list", "Audit platform"), "Accounts: open a platform");
    await s.tap("#pm-modal-close", "Account form (platform): close with the X");
    await s.tap(rowByName("#accounts-list", "Cash"), "Accounts: open Cash");
    await s.tap("#pm-modal-close", "Account form (Cash): close with the X");
    // look for an account whose form offers "Separate into two accounts"
    const names = await p.locator("#accounts-list .recurring-row-name").allTextContents();
    let splitDone = false;
    for (const nm of names) {
      if (/^Audit/.test(nm) || nm === "Cash") continue;
      await s.tap(rowByName("#accounts-list", nm), `Accounts: open ${nm}`);
      if (await has("#pm-split-btn")) {
        await s.tap("#pm-split-btn", `Account form (${nm}): Separate into two accounts`);
        await s.pick("#pmsplit-cur", { index: 0 }, "Split account: pick the currency");
        await s.type("#pmsplit-name", "Audit split " + nm.slice(0, 6), "Split account: type the new name");
        if (await has("#pmsplit-save-btn")) await s.tap("#pmsplit-save-btn", "Split account: Separate");
        else await s.tap("#pmsplit-modal-close", "Split account: close with the X");
        splitDone = true;
        await settle();
        break;
      } else await s.tap("#pm-modal-close", `Account form (${nm}): close with the X`);
    }
    if (!splitDone) note("no account offered the split");
    // a first split window just to close it with X and (if present) save
    // Delete on an account with history hides it instead; Show brings it back
    await s.tap(rowByName("#accounts-list", await named("#accounts-list", "Main debit")), "Accounts: open an account with history");
    await s.tap("#pm-delete-btn", "Account form: Delete an account with history (it is hidden instead)");
    await confirmOk("Delete question: confirm (hides it)");
    await settle();
    await tapIf(".accounts-hidden-toggle", "Accounts: open the Hidden accounts group");
    await s.tap(rowByName("#accounts-list", await named("#accounts-list", "Main debit")), "Accounts: open the hidden account");
    await s.tap("#pm-hide-btn", "Account form: Show again");
    await settle();
    // move history
    await s.tap(rowByName("#accounts-list", "Audit old"), "Accounts: open the throwaway account (move)");
    if (await has("#pm-move-btn")) {
      await s.tap("#pm-move-btn", "Account form: Move or join with another account");
      await s.tap("#move-modal-close", "Move window: close with the X");
      await s.tap("#pm-move-btn", "Account form: Move or join (again)");
      const opts = await p.locator("#move-to option").evaluateAll((os) => os.map((o) => o.value).filter(Boolean));
      if (opts.length) {
        await s.pick("#move-to", opts[0], "Move window: pick the account that takes the history");
        await tapIf("#move-summary .stmt-choice", "Move window: pick a balance choice");
        await tapIf("#move-merge", "Move window: tick/untick join");
        if (await has("#move-save-btn")) { await s.tap("#move-save-btn", "Move window: Move"); await confirmOk("Move: confirm"); }
      }
      await settle();
    } else { note("no move button"); await s.tap("#pm-modal-close", "Account form: close"); }
    // delete one (single)
    if (await has(".recurring-row-name:text('Audit old')")) {
      await s.tap(rowByName("#accounts-list", "Audit old"), "Accounts: open the throwaway account (delete)");
      await s.tap("#pm-delete-btn", "Account form: Delete");
      await confirmNo("Delete question: cancel");
      await s.tap("#pm-delete-btn", "Account form: Delete (again)");
      await confirmOk("Delete question: confirm");
      await settle();
    }
    // Edit mode
    await s.tap("#accounts-edit-btn", "Accounts: pencil (Edit mode on)");
    await s.tap(vis("#accounts-list .recurring-row.friends-check-row"), "Accounts Edit: tick one row");
    await s.tap("#accounts-selectall-btn", "Accounts Edit: Select all");
    await s.tap("#accounts-selectall-btn", "Accounts Edit: Select none");
    await s.tap(rowByName("#accounts-list", "Audit platform"), "Accounts Edit: tick the platform");
    await s.tap("#accounts-delete-selected-btn", "Accounts Edit: Delete selected");
    await confirmNo("Accounts Edit: cancel the delete question");
    await s.tap("#accounts-delete-selected-btn", "Accounts Edit: Delete selected (again)");
    await confirmOk("Accounts Edit: confirm the delete");
    await settle();
    await tapIf("#accounts-edit-btn", "Accounts: pencil (Edit mode on, 2)");
    await tapIf("#accounts-done-btn", "Accounts Edit: Done");
    await s.tap("#accounts-add-btn", "Accounts: tap + (third time)");
    await backdropTap("pm-modal-backdrop", "Account form: tap outside to close");
    await tapIf("#pm-modal-close", "Account form: close with the X (if still open)");
    await s.tap("#accounts-back-btn", "Accounts: Back");

    // ======================= BALANCES (Overview card) =======================
    await s.tap(NAV("overview"), "Tab bar: Overview");
    await s.exitTutorial();
    await settle();
    await tapIf("#balances-toggle", "Balances: Show accounts");
    await tapIf("#balances-missing", "Balances: the 'missing starting balance' line");
    const haveBal = await has("#balances-list .balance-row:not(.balance-stmt-item)");
    if (!haveBal) note("no balances on this copy");
    if (haveBal) await s.tap(vis("#balances-list .balance-row:not(.balance-stmt-item)"), "Balances: open an account's balance window");
    if (haveBal && await has("#balance-current")) {
      await s.pick("#balance-check-currency", { index: 0 }, "Balance window: pick the check currency").catch(() => {});
      await s.type("#balance-check-input", "100", "Balance window: type a figure to check");
    }
    await tapIf("#balance-add-row-btn", "Balance window: + Add another currency");
    await tapIf("#balance-rows .balance-row-negative", "Balance window: tick negative");
    if (haveBal) await s.pick(vis("#balance-rows .balance-form-row:last-child .balance-row-currency-select"), { index: 2 }, "Balance window: pick a currency for a row");
    if (haveBal) await s.step("Balance window: change a row's date", async (pg) => { const d = pg.locator("#balance-rows .balance-row-date").first(); await d.fill("2026-12-01"); await d.dispatchEvent("change"); });
    await tapIf("#balance-rows .balance-row-remove", "Balance window: remove a currency row");
    if (haveBal) { const n = await p.locator("#balance-rows .balance-row-amount-input:visible").count(); for (let i = 0; i < n; i++) await s.type((pg) => pg.locator("#balance-rows .balance-row-amount-input:visible").nth(i), String(1500 + i), `Balance window: type the starting amount ${i + 1}`); }
    await tapIf("#inproc-open-btn", "Balance window: Add up payments in process");
    if (await has("#inproc-modal-backdrop:not([hidden])")) await tapIf("#inproc-modal-close", "Payments in process: close with the X");
    // reopen and save
    if (haveBal && !(await has("#balance-save-btn"))) { await s.tap(vis("#balances-list .balance-row:not(.balance-stmt-item)"), "Balances: open an account's balance window (again)"); }
    if (haveBal) await s.tap("#balance-save-btn", "Balance window: Save starting balances");
    await settle();
    if (await has("#balance-save-btn")) { note("balance save kept the window open: " + await p.locator("#balance-form-error").textContent()); await s.tap("#balance-modal-close", "Balance window: close with the X (after a refused save)"); }
    if (await has("#balance-notyet-save")) {
      await tapIf("#balance-notyet-list .notyet-choice[data-v='not']", "Balance window: mark a payment 'not yet in'");
      await tapIf("#balance-notyet-back", "Balance window: Back to the balances");
      await s.tap("#balance-save-btn", "Balance window: Save starting balances (again)");
      await settle();
      await s.tap("#balance-notyet-save", "Balance window: save with the 'not yet' answers");
      await settle();
    }
    // + Add balance (pick an account)
    await s.tap("#add-balance-btn", "Balances: + Add balance");
    const accOpts = await p.locator("#balance-account-picker option").evaluateAll((os) => os.map((o) => o.value));
    if (accOpts.length > 1) await s.pick("#balance-account-picker", accOpts[1], "Balance window: pick another account");
    await tapIf("#balance-from-stmt-btn", "Balance window: Use the last statement");
    await s.type(vis("#balance-rows .balance-row-amount-input"), "250", "Balance window (add): type the amount");
    await s.tap("#balance-modal-close", "Balance window: close with the X");
    await s.tap("#add-balance-btn", "Balances: + Add balance (again)");
    await backdropTap("balance-modal-backdrop", "Balance window: tap outside to close");
    await tapIf("#balances-list .balance-stmt-item", "Balances: open a card known only from statements");
    await tapIf("#balance-modal-close", "Balance window: close with the X (statement card)");
    // stop tracking one account
    if (await has("#balances-list .balance-row")) {
      await s.tap(vis("#balances-list .balance-row:not(.balance-stmt-item)"), "Balances: open an account (to stop tracking)");
      await s.tap("#balance-clear-btn", "Balance window: Stop tracking this account");
      await confirmNo("Stop tracking: cancel");
      await s.tap("#balance-clear-btn", "Balance window: Stop tracking (again)");
      await confirmOk("Stop tracking: confirm");
      await settle();
    }

    await settle();
    if (haveBal && await has("#balances-list .balance-row:not(.balance-stmt-item)")) {
      await s.tap(vis("#balances-list .balance-row:not(.balance-stmt-item)"), "Balances: open an account (to read a statement)");
      await tapIf("#balance-stmt-tip-btn", "Balance window: Read a statement (closes the window)");
    }

    await recover();
    // ======================= CATEGORIES & TAGS =======================
    await more();
    await s.tap("#more-categories-btn", "More: open Categories & tags");
    await s.exitTutorial();
    await tapIf("#categories-suggest-btn", "Categories: 'Pick what fits you' link (before opening the fold)");
    await s.tap("#cats-fold-toggle", "Categories: open the Categories fold");
    if (await has("#categories-search")) {
      await s.tap("#categories-search", "Categories: tap the search box");
      await s.type("#categories-search", "gro", "Categories search: type 3 letters");
      await s.tap("#categories-search-clear", "Categories search: clear");
    }
    // new category: expense
    await s.tap("#categories-add-btn", "Categories: tap + (new category)");
    await s.tap("#cat-save-btn", "Category form: Save with an empty name (refused)");
    await s.type("#cat-name", "Audit pets", "Category form: type the name");
    await tapIf("#cat-emoji-groups button", "Category form: pick an emoji");
    await s.type("#cat-emoji", "🐶", "Category form: type an emoji");
    await tapIf("#cat-swatches button:nth-child(5)", "Category form: pick a colour");
    await s.tap(vis("#cat-type-tabs .type-tab[data-type='income']"), "Category form: Income tab");
    if (await has("#cat-earning")) { for (const v of ["regular", "none", "varies"]) await s.pick("#cat-earning", v, `Category form: 'Counts as' ${v}`); }
    await s.tap(vis("#cat-type-tabs .type-tab[data-type='expense']"), "Category form: Expense tab");
    await s.tap("#cat-cancel-btn", "Category form: Cancel");
    await s.tap("#categories-add-btn", "Categories: tap + again");
    await s.tap("#cat-modal-close", "Category form: close with the X");
    await s.tap("#categories-add-btn", "Categories: tap + (third time)");
    await backdropTap("cat-modal-backdrop", "Category form: tap outside to close");
    await s.tap("#categories-add-btn", "Categories: tap + (to save an expense one)");
    await s.type("#cat-name", "Audit pets", "Category form: type the name (2)");
    await s.type("#cat-emoji", "🐶", "Category form: type an emoji (2)");
    await s.tap("#cat-save-btn", "Category form: Save a new expense category");
    await settle();
    await s.tap("#categories-add-btn", "Categories: tap + (income one)");
    await s.tap(vis("#cat-type-tabs .type-tab[data-type='income']"), "Category form: Income tab (2)");
    await s.type("#cat-name", "Audit side job", "Category form: type the name (income)");
    await s.tap("#cat-save-btn", "Category form: Save a new income category");
    await settle();
    await s.tap("#categories-add-btn", "Categories: tap + (third one)");
    await s.type("#cat-name", "Audit spare", "Category form: type the name (3)");
    await s.tap("#cat-save-btn", "Category form: Save a new category (3)");
    await settle();
    // edit / hide / show / delete
    await s.tap(rowByName("#categories-list", "Audit pets"), "Categories: open a category");
    await s.type("#cat-name", "Audit pets 2", "Category form (edit): rename");
    await s.tap("#cat-save-btn", "Category form (edit): Save");
    await settle();
    await s.tap(rowByName("#categories-list", "Audit pets 2"), "Categories: open the category (hide)");
    await s.tap("#cat-hide-btn", "Category form: Hide");
    await settle();
    await s.tap(rowByName("#categories-list", "Audit pets 2"), "Categories: open the hidden category");
    await s.tap("#cat-hide-btn", "Category form: Show again");
    await settle();
    await s.tap(rowByName("#categories-list", "Audit spare"), "Categories: open the spare category (delete)");
    await s.tap("#cat-delete-btn", "Category form: Delete (unused)");
    await confirmNo("Category delete: cancel");
    await s.tap("#cat-delete-btn", "Category form: Delete (again)");
    await confirmOk("Category delete: confirm");
    await settle();
    // delete a category that entries use -> reassign
    await s.tap(rowByName("#categories-list", await named("#categories-list", "Restaurants")), "Categories: open a category in use (Restaurants)");
    await s.tap("#cat-delete-btn", "Category form: Delete a category in use");
    if (await has("#cat-reassign-select")) {
      await s.pick("#cat-reassign-select", { index: 0 }, "Category form: pick where its entries go");
      await s.tap("#cat-reassign-btn", "Category form: Move and delete");
      await confirmNo("Category move: cancel");
      await s.tap("#cat-reassign-btn", "Category form: Move and delete (again)");
      await confirmOk("Category move: confirm");
      await settle();
    } else { note("no reassign box"); await tapIf("#cat-modal-close", "Category form: close"); }
    // Edit mode (categories + tags)
    await s.tap("#categories-edit-btn", "Categories: pencil (Edit mode on)");
    await s.tap(vis("#categories-list .recurring-row.friends-check-row"), "Categories Edit: tick one row");
    await s.tap("#categories-selectall-btn", "Categories Edit: Select all");
    await s.tap("#categories-selectall-btn", "Categories Edit: Select none");
    await s.tap(rowByName("#categories-list", "Audit side job"), "Categories Edit: tick the unused category");
    await s.tap("#categories-delete-selected-btn", "Categories Edit: Delete selected (unused)");
    await confirmNo("Categories Edit: cancel the question");
    await settle();
    await s.tap(rowByName("#categories-list", await named("#categories-list", "Groceries")), "Categories Edit: tick a category in use");
    await s.tap("#categories-delete-selected-btn", "Categories Edit: Delete selected (one in use)");
    await settle();
    if (await has("#cat-bulk-body")) {
      await tapIf("#cat-bulk-move-btn", "Category bulk: Move");   // (this one runs the delete behind the screen)
    }
    await settle();
    await tapIf("#categories-edit-btn", "Categories: pencil (Edit mode on, 2)");
    await s.tap(rowByName("#categories-list", "Audit pets 2"), "Categories Edit: tick another");
    await s.tap(rowByName("#categories-list", await named("#categories-list", "Transport")), "Categories Edit: tick Transport");
    await s.tap("#categories-delete-selected-btn", "Categories Edit: Delete selected (2 with entries)");
    await settle();
    if (await has("#cat-bulk-hide-btn")) await tapIf("#cat-bulk-hide-btn", "Category bulk: Hide instead");
    else if (await has("#cat-bulk-close")) await tapIf("#cat-bulk-close", "Category bulk: close with the X");
    await settle();
    await tapIf("#categories-done-btn", "Categories Edit: Done");
    await recover();
    // tags fold
    await s.tap("#tags-fold-toggle", "Categories: open the Tags fold");
    await s.tap("#tags-add-btn", "Tags: + Add tag");
    await s.type("#name-ask-input", "audit tag", "Add a tag: type its name");
    await s.tap("#name-ask-ok", "Add a tag: confirm the name");
    await settle();
    await s.tap("#tags-add-btn", "Tags: + Add tag (2)");
    await s.type("#name-ask-input", "audit tag two", "Add a tag: type its name (2)");
    await s.tap("#name-ask-ok", "Add a tag: confirm the name (2)");
    await settle();
    await tapIf("#units-add-btn", "Tags: Add units");
    await tapIf("#units-close", "Units: close");
    await s.tap(rowByName("#tags-manage-list", "audit tag two"), "Tags: open a tag");
    await settle();
    if (await has("#drilldown-menu-btn")) {
      await s.tap("#drilldown-menu-btn", "Tag list: the ⋯ menu");
      await s.tap("#drilldown-menu-edit", "Tag list menu: Rename");
      await s.type("#tag-modal-name", "audit tag 2b", "Tag window: type the new name");
      await s.tap("#tag-modal-save", "Tag window: Save");
      await settle();
      await s.tap("#drilldown-menu-btn", "Tag list: the ⋯ menu (2)");
      await s.tap("#drilldown-menu-delete", "Tag list menu: Delete tag");
      await confirmNo("Tag delete: cancel");
      await s.tap("#drilldown-modal-close", "Tag list: close with the X");
    } else if (await has("#tag-modal-backdrop")) {
      await s.tap("#tag-modal-close", "Tag window: close with the X");
    }
    await settle();
    // tag window directly (the older route): not reachable where tag lists open by tap; try it through the app's own function
    await s.step("Tags: open the tag window (rename/delete)", async (pg) => { await pg.evaluate(() => { const t = (meta.tags || []).find((x) => x.id !== "system-annual"); if (t) openTagModal_(t); }); });
    await tapIf("#tag-modal-save", "Tag window: Save unchanged");
    await s.step("Tags: open the tag window again", async (pg) => { await pg.evaluate(() => { const t = (meta.tags || []).find((x) => x.id !== "system-annual"); if (t) openTagModal_(t); }); });
    await tapIf("#tag-modal-close", "Tag window: close with the X");
    await s.step("Tags: open the tag window (delete)", async (pg) => { await pg.evaluate(() => { const t = (meta.tags || []).find((x) => x.id !== "system-annual"); if (t) openTagModal_(t); }); });
    await tapIf("#tag-modal-delete", "Tag window: Delete tag");
    await confirmOk("Tag delete: confirm");
    await settle();
    // Edit mode with tags
    await tapIf("#categories-edit-btn", "Categories: pencil (Edit mode, tags open)");
    await tapIf("#tags-manage-list .recurring-row.friends-check-row", "Categories Edit: tick a tag");
    await tapIf("#categories-selectall-btn", "Categories Edit: Select all (tags open)");
    await tapIf("#categories-delete-selected-btn", "Categories Edit: Delete selected (tags)");
    await confirmNo("Categories Edit: cancel (tags)");
    await tapIf("#categories-done-btn", "Categories Edit: Done (2)");
    await s.tap("#categories-back-btn", "Categories: Back");

    // ======================= MY PROFILE -> What fits me =======================
    await more();
    await s.tap("#more-my-profile-btn", "More: open My profile");
    await s.exitTutorial();
    await s.tap("#fits-toggle", "My profile: open What fits me");
    await tapIf("#fits-chips button", "What fits me: pick a chip");
    await tapIf("#fits-occupation button", "What fits me: pick a 'These days' chip");
    await s.tap("#fits-add-btn", "What fits me: Save my choices");
    await settle();
    await s.tap("#fits-toggle", "My profile: close What fits me");
  } catch (e) { note("STOPPED: " + e.message); }
  finally {
    const rows = await s.done("setup-" + tag);
    copy.stop();
    for (const r of rows) if (r.failed) console.log(`[${tag}] FAILED ${r.label}: ${r.failed}`);
    console.log(`[${tag}] ${rows.length} rows`);
  }
}
(async () => {
  // RUNS=owner,ownerx,ownerh,friend,empty  (x = BUBBLE_EXTRAS demo data, h = HEALS_DEMO)
  const which = (process.env.RUNS || process.env.COPY || "owner,friend,empty").split(",");
  for (const w of which) { const m = w.match(/^(owner|friend|empty)([xh]?)$/); await sweep(m[1], m[2]); }
})();
