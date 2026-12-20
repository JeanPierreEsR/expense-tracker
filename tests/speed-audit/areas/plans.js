// Speed audit, area "plans": More -> Programmed income/expenses and More -> Trips & events (+ the expected-payments card on Home).
//   COPY=owner|friend|empty node tests/speed-audit/areas/plans.js      (default: the three in turn)
const R = require("../recorder");
const PORT = 4325;
const sleep = R.sleep;

async function run(which) {
  const withPause = which === "owner";   // the "Pause has been replaced" sheet only shows with PAUSE_DEMO
  const copy = await R.startCopy({ agent: "plans", copy: which, port: PORT, env: withPause ? { PAUSE_DEMO: "1" } : {} });
  const s = await R.open(copy);
  const p = s.page;
  const vis = async (sel) => (await p.locator(sel).first().count()) > 0 && (await p.locator(sel).first().isVisible().catch(() => false));
  // not-timed housekeeping (never a tap the audit is about)
  const quiet = async (fn) => { try { await fn(); } catch (e) { /* ignore */ } await sleep(300); };
  const closeAllSheets = () => quiet(() => p.evaluate(() => {
    for (let i = 0; i < 6; i++) { const x = [...document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close")].pop(); if (x) x.click(); }
  }));
  const T = (sel, label, o) => s.tap(sel, label, o);
  const TR = async (sel, label, o) => { if (await vis(sel)) return T(sel, label, o); s.rows.push({ label, area: "plans", copy: which, skipped: "not on screen on this copy" }); return null; };
  const closeAllSheetsAbove = () => quiet(() => p.evaluate(() => { const x = [...document.querySelectorAll('.currency-modal-backdrop:not([hidden]) .currency-modal-close')]; const top = x.pop(); if (top && document.querySelectorAll('.currency-modal-backdrop:not([hidden])').length > 1) top.click(); }));
  const goMore = async () => { await quiet(() => p.evaluate(() => { document.querySelector('.nav-btn[data-screen="more"]').click(); })); };
  const confirmOk = (label) => T("#app-confirm-ok", label);
  const confirmNo = (label) => T("#app-confirm-back", label);

  const caps = () => p.evaluate(() => ({ stop: !!(meta.capabilities || {}).programmedStop, tags: !!(meta.capabilities || {}).programmedTags }));
  try {
    await s.start();
    const L = "Programmed";
    // ---------- the "Pause has been replaced" sheet (owner copy only, PAUSE_DEMO) ----------
    if (withPause) {
      await sleep(3500);
      if (await vis("#paused-decision-backdrop:not([hidden]) [data-act]")) {
        const PD = "#paused-decision-list";
        await T(`${PD} [data-act="delete"]`, `${L} paused sheet: tap Delete on an item`);
        await confirmNo(`${L} paused sheet: Delete question, say no`);
        if (await vis(`${PD} [data-act="stop"]`)) {
          await T(`${PD} [data-act="stop"]`, `${L} paused sheet: tap Stop (pick its last day)`);
          await T(".range-day >> nth=2", `${L} paused sheet: pick a last day`);
          await T("#range-done", `${L} paused sheet: confirm the last day`);
        }
        await T(`${PD} [data-act="reactivate"]`, `${L} paused sheet: Reactivate an item`);
        if (await vis(`${PD} [data-act="stop"]`)) {
          await T(`${PD} [data-act="stop"]`, `${L} paused sheet: tap Stop on another item`);
          await T("#range-close", `${L} paused sheet: close the calendar without a date`);
        }
        if (await vis(`${PD} [data-act="delete"]`)) {
          await T(`${PD} [data-act="delete"]`, `${L} paused sheet: tap Delete on an item (to confirm)`);
          await confirmOk(`${L} paused sheet: Delete question, confirm`);
        }
        for (let i = 0; i < 6 && (await vis(`${PD} [data-act]`)); i++) await T(`${PD} [data-act="reactivate"] >> nth=0`, `${L} paused sheet: Reactivate the next item`);
        await sleep(800);
      }
    }
    await closeAllSheets();

    // ---------- Home: the expected payments card ----------
    const H = "Home expected payments";
    await sleep(1500);
    for (let i = 0; i < 20 && !(await vis("#expected-head")); i++) await sleep(500);
    await TR("#expected-head", `${H}: open the Programmed this month card`);
    await sleep(300);
    if (await vis("#expected-recurring-groups .expected-recurring-summary")) {
      await TR("#expected-income-toggle", `${H}: show income amounts`);
      await TR("#expected-income-toggle", `${H}: hide income amounts`);
      await T("#expected-recurring-groups .expected-recurring-summary >> nth=0", `${H}: open a group`);
      const E = "#expected-recurring-groups .expected-recurring-editable[data-id]";
      await TR(`${E} .expected-recurring-item-label >> nth=0`, `${H}: tap an item's box (opens the item)`);
      await sleep(400);
      if (await vis("#recurring-modal-backdrop:not([hidden])")) await T("#recurring-modal-close", `${H}: close the item's form`);
      await TR(`${E} [data-act="skip"] >> nth=0`, `${H}: Skip this month`);
      await confirmNo(`${H}: Skip question, say no`).catch(() => {});
      await TR(`${E} [data-act="skip"] >> nth=0`, `${H}: Skip this month (again)`);
      if (await vis("#app-confirm-ok")) await confirmOk(`${H}: Skip question, confirm`);
      await sleep(900);
      if (!(await vis(`${E} [data-act="paid"]`))) await TR("#expected-recurring-groups .expected-recurring-summary >> nth=0", `${H}: open a group (again)`);
      await TR(`${E} [data-act="paid"] >> nth=0`, `${H}: Mark as paid…`);
      await sleep(900);
      await TR("#paid-picker-list .link-candidate-row >> nth=0", `${H}: pick the entry that paid it`);
      await sleep(900);
      await TR(`${E} [data-act="paid"] >> nth=0`, `${H}: Mark as paid… (second item)`);
      await sleep(900);
      await TR("#paid-new-save", `${H}: Record the payment…`);
      await sleep(900);
      await closeAllSheets();
      await quiet(() => p.evaluate(() => { const c = document.getElementById("entry-cancel-btn") || document.querySelector("#new-entry-close, #entry-close"); if (c) c.click(); }));
      await closeAllSheets();
      await TR("#expected-recurring-groups [data-act=refund] >> nth=0", `${H}: Mark a refund as received`);
      await closeAllSheets();
      await TR("#expected-recurring-groups .expected-recurring-entry:not([data-id]) [data-act=paid] >> nth=0", `${H}: Mark waiting income as paid`);
      await closeAllSheets();
    }
    // ---------- Programmed items: the list ----------
    await T('.nav-btn[data-screen="more"]', "Tab: More");
    await T("#more-recurring-btn", `${L}: open the screen from More`);
    await T("#recurring-search", `${L}: tap the search box`);
    await s.type("#recurring-search", "Programmed 1", `${L}: type in the search box`);
    await TR("#recurring-search-clear", `${L}: clear the search`);
    await TR("#recurring-past-toggle", `${L}: show past items`);
    await TR("#recurring-past-toggle", `${L}: hide past items`);
    await TR("#recurring-income-toggle", `${L}: show income amounts`);
    await TR("#recurring-income-toggle", `${L}: hide income amounts`);
    await TR("#recurring-suggest-btn", `${L}: look for variable payments`);
    await sleep(500);
    const sugg = await p.evaluate(() => [...document.querySelectorAll("#recurring-suggest-list [data-act]")].map((b) => b.dataset.act));
    if (sugg.includes("dismiss")) await T('#recurring-suggest-list [data-act="dismiss"]', `${L}: dismiss a suggestion`);
    const useAct = sugg.find((a) => a !== "dismiss");
    if (useAct) await T(`#recurring-suggest-list [data-act="${useAct}"]`, `${L}: use a suggestion (opens the form filled in)`);
    await closeAllSheets();

    const rowNamed = (txt, scope = "#screen-recurring") => (pg) => pg.locator(`${scope} .recurring-row`, { hasText: txt }).first();
    const fillNew = async (desc, amount) => {
      await s.type("#recurring-description", desc, `${L} form: type a description`);
    };

    // ---------- the form: an existing shared item ----------
    if (await vis("#screen-recurring .recurring-row")) {
      const sharedName = await p.evaluate(() => { const r = recurringItems_.find((x) => x.split_total > 0.005 && x.frequency === "monthly" && x.active); return r ? (r.description || r.category_name) : ""; });
      if (sharedName) {
        await T(rowNamed(sharedName), `${L}: open a shared monthly item to edit`);
        await sleep(300);
        await TR("#recurring-split-toggle", `${L} form: switch Split off`);
        await TR("#recurring-split-toggle", `${L} form: switch Split on`);
        await TR('#recurring-split-mode-tabs [data-mode="percent"]', `${L} form: split mode %`);
        await TR('#recurring-split-mode-tabs [data-mode="custom"]', `${L} form: split mode Custom`);
        await TR('#recurring-split-mode-tabs [data-mode="equal"]', `${L} form: split mode Equal`);
        await TR("#recurring-split-friend-chips button >> nth=0", `${L} form: tap a friend chip`);
        await TR("#recurring-split-friend-chips button >> nth=0", `${L} form: tap the friend chip again`);
        await TR("#recurring-split-friend-chips .more, #recurring-split-friend-chips button:has-text('More')", `${L} form: friend chips More…`);
        await sleep(300);
        if (await vis("#friend-screen-backdrop:not([hidden])")) {
          await TR("#friend-option-list input[type=checkbox] >> nth=1", `${L} form: friend screen, tick a friend`);
          await TR("#friend-screen-add", `${L} form: friend screen, + Add friend…`);
          if (await vis("#name-ask-input")) {
            await s.type("#name-ask-input", "Audit Friend 2", `${L} form: type a new friend's name (from the friend screen)`);
            await T("#name-ask-ok", `${L} form: confirm the new friend's name (from the friend screen)`);
            await sleep(500);
          }
          await TR("#friend-screen-done", `${L} form: friend screen, Done`);
          await sleep(300);
        }
        await TR("#recurring-split-add-friend-btn", `${L} form: + Add friend…`);
        if (await vis("#name-ask-input")) {
          await s.type("#name-ask-input", "Audit Friend", `${L} form: type the new friend's name`);
          await T("#name-ask-ok", `${L} form: confirm the new friend's name`);
          await sleep(500);
        }
        await TR("#recurring-split-friend-chips button >> nth=0", `${L} form: tap a friend chip (after adding)`);
        // amount, description
        await s.type("#recurring-amount", "1250.50", `${L} form: type the amount`);
        await s.type("#recurring-description", "Audit rent", `${L} form: type the description`);
        // frequency tabs
        await T('#recurring-frequency-tabs [data-frequency="yearly"]', `${L} form: frequency Yearly`);
        await T('#recurring-frequency-tabs [data-frequency="once"]', `${L} form: frequency One-time`);
        await TR("#recurring-trip", `${L} form: tap the trip box`);
        if (await vis("#recurring-trip")) await p.evaluate(() => { const o = document.querySelectorAll("#recurring-trip option"); }).catch(() => {});
        await T('#recurring-frequency-tabs [data-frequency="custom"]', `${L} form: frequency Other`);
        await s.pick("#recurring-interval-unit", "months", `${L} form: pick the interval unit`);
        await s.type("#recurring-interval", "4", `${L} form: type the interval`);
        await s.pick("#recurring-interval-unit", "weeks", `${L} form: pick the interval unit again`);
        await TR("#recurring-variable-toggle", `${L} form: tick 'the amount changes each time'`);
        await s.type("#recurring-match-words", "audit rent words", `${L} form: type the match words`);
        await TR("#recurring-variable-toggle", `${L} form: untick 'the amount changes each time'`);
        await T('#recurring-frequency-tabs [data-frequency="monthly"]', `${L} form: frequency Monthly`);
        // tags
        await TR("#recurring-tags-list button >> nth=0", `${L} form: tap a tag`);
        await TR("#recurring-add-tag-btn", `${L} form: + Add tag…`);
        if (await vis("#name-ask-input")) {
          await s.type("#name-ask-input", "audit tag", `${L} form: type the new tag's name`);
          await T("#name-ask-ok", `${L} form: confirm the new tag's name`);
          await sleep(500);
        }
        // past payments + find
        await TR("#recurring-pay-toggle", `${L} form: open Past payments`);
        await TR("#recurring-find-matches-btn", `${L} form: Find past entries for this`);
        await sleep(400);
        await TR("#recurring-link-list input[type=checkbox] >> nth=0", `${L} form: tick/untick a found entry`, { });
        await TR("#recurring-link-selected-btn", `${L} form: Link selected`);
        await sleep(300);
        await TR("#recurring-pay-toggle", `${L} form: close Past payments`);
        // change category
        await TR("#recurring-change-category-btn", `${L} form: Change category`);
        await TR("#recurring-type-tabs [data-type=income]", `${L} form: category tab Income`);
        await TR("#recurring-type-tabs [data-type=expense]", `${L} form: category tab Expense`);
        await TR("#recurring-category-chips .category-tile >> nth=1", `${L} form: pick a category`);
        await T("#recurring-save-btn", `${L} form: Save the edited item`);
        await sleep(500);
      }
    }

    // ---------- the "+" form: a new item ----------
    const names = () => p.evaluate(() => recurringItems_.map((r) => ({ id: r.id, name: r.description || r.category_name, freq: r.frequency, income: r.category_type === "income", skipped: (r.skipped_months || []).length, active: r.active, past: recurringIsPast_(r, localTodayISO_()), split: r.split_total > 0.005, variable: !!r.variable, trip: !!r.trip_id })));
    await T("#add-recurring-btn", `${L}: tap + (new item)`);
    await T("#recurring-save-btn", `${L} form: Save with nothing filled in (error shows)`);
    await s.type("#recurring-description", "Audit gym", `${L} form: type a description (new)`);
    await TR("#recurring-category-chips .category-tile >> nth=2", `${L} form: pick a category (new)`);
    await s.type("#recurring-amount", "80", `${L} form: type the amount (new)`);
    await TR("#recurring-currency-chips .currency-chip >> nth=1", `${L} form: pick another currency chip`);
    await TR("#recurring-currency-chips .currency-chip >> nth=0", `${L} form: pick the first currency chip`);
    await TR("#recurring-currency-chips .more", `${L} form: currency More…`);
    await sleep(300);
    if (await vis("#currency-modal-backdrop:not([hidden])")) {
      await T("#currency-option-list > * >> nth=3", `${L} form: pick a currency on the currency screen`);
      await sleep(300);
      if (await vis("#currency-modal-backdrop:not([hidden])")) await quiet(() => p.evaluate(() => document.getElementById("currency-modal-close").click()));
    }
    await TR("#recurring-split-toggle", `${L} form: tick Split (new)`);
    await TR("#recurring-split-toggle", `${L} form: untick Split (new)`);
    await TR('#recurring-frequency-tabs [data-frequency="yearly"]', `${L} form: Yearly (new)`);
    await TR("#recurring-tags-list button >> nth=0", `${L} form: tap a tag (new)`);
    await T("#recurring-save-btn", `${L} form: Save the new item`);
    await sleep(500);

    // a new income item with a payer
    await T("#add-recurring-btn", `${L}: tap + (new income item)`);
    await T("#recurring-type-tabs [data-type=income]", `${L} form: category tab Income (new)`);
    await TR("#recurring-category-chips .category-tile >> nth=0", `${L} form: pick an income category`);
    await s.type("#recurring-description", "Audit consulting", `${L} form: type a description (income)`);
    await s.type("#recurring-amount", "300", `${L} form: type the amount (income)`);
    if (await vis("#recurring-payor-field")) {
      await s.pick("#recurring-payor", { index: 1 }, `${L} form: pick who pays (income)`).catch(() => {});
      await s.pick("#recurring-payor", "__add_payor__", `${L} form: pick + Add payer (income)`);
      if (await vis("#name-ask-input")) {
        await s.type("#name-ask-input", "Audit Payer", `${L} form: type the new payer's name`);
        await T("#name-ask-ok", `${L} form: confirm the new payer's name`);
        await sleep(500);
      }
    }
    await T("#recurring-save-btn", `${L} form: Save the new income item`);
    await sleep(500);

    // a one-time item linked to a trip
    await T("#add-recurring-btn", `${L}: tap + (new one-time item)`);
    await TR("#recurring-category-chips .category-tile >> nth=1", `${L} form: pick a category (one-time)`);
    await T('#recurring-frequency-tabs [data-frequency="once"]', `${L} form: One-time (new)`);
    await s.type("#recurring-description", "Audit hotel", `${L} form: type a description (one-time)`);
    await s.type("#recurring-amount", "250", `${L} form: type the amount (one-time)`);
    if (await vis("#recurring-trip-field")) await s.pick("#recurring-trip", { index: 1 }, `${L} form: pick a trip (one-time)`);
    await T("#recurring-save-btn", `${L} form: Save the new one-time item`);
    await sleep(500);
    // the form closed with the ✕ and with a tap outside
    await T("#add-recurring-btn", `${L}: tap + (to close it again)`);
    await T("#recurring-modal-close", `${L} form: close with ✕`);
    await T("#add-recurring-btn", `${L}: tap + (to close it by tapping outside)`);
    await s.step(`${L} form: close by tapping outside`, (pg) => pg.locator("#recurring-modal-backdrop").click({ position: { x: 5, y: 5 } }));

    // ---------- other states of an existing item ----------
    let list = await names();
    const withSkips = list.find((x) => x.skipped);
    if (withSkips) {
      await T(rowNamed(withSkips.name), `${L}: open an item that has skipped months`);
      await TR("#recurring-skips-list button >> nth=0", `${L} form: Undo a skipped month`);
      await T("#recurring-modal-close", `${L} form: close an item's form with ✕`);
    }
    const variable = list.find((x) => x.variable);
    if (variable) {
      await T(rowNamed(variable.name), `${L}: open a variable-amount item`);
      await TR("#recurring-pay-toggle", `${L} form: open Past payments (variable item)`);
      await T("#recurring-modal-close", `${L} form: close (variable item)`);
    }
    const income = list.find((x) => x.income && x.active);
    if (income) {
      await T(rowNamed(income.name), `${L}: open an income item`);
      await TR("#recurring-find-matches-btn", `${L} form: Find past entries (income item)`);
      await sleep(300);
      await TR("#recurring-link-list input[type=checkbox] >> nth=0", `${L} form: tick/untick a found entry (income item)`);
      await TR("#recurring-link-selected-btn", `${L} form: Link selected (income item)`);
      await sleep(400);
      await T("#recurring-modal-close", `${L} form: close (income item)`);
    }
    const withTrip = list.find((x) => x.trip);
    if (withTrip) {
      await T(rowNamed(withTrip.name), `${L}: open an item linked to a trip`);
      await TR("#recurring-trip", `${L} form: tap the trip box`);
      await T("#recurring-modal-close", `${L} form: close (trip item)`);
    }
    // ended / past items: Start again
    await TR("#recurring-past-toggle", `${L}: show past items (again)`);
    list = await names();
    const past = list.find((x) => x.past && x.freq !== "once") || list.find((x) => x.past);
    if (past) {
      await T(rowNamed(past.name), `${L}: open a past item`);
      await TR("#recurring-restart-btn", `${L} form: Start again`);
      await sleep(400);
      await TR("#recurring-modal-close", `${L} form: close the Start-again form`);
      await closeAllSheets();
    }
    await TR("#recurring-past-toggle", `${L}: hide past items (again)`);

    // ---------- deleting one item (every kind of question) ----------
    const seen = new Set();
    list = await names();
    for (const it of list.filter((x) => x.active && !x.past).slice(0, 10)) {
      if (seen.size >= 4) break;
      if (!(await vis(`#screen-recurring .recurring-row:has-text("${it.name}")`))) continue;
      await T(rowNamed(it.name), `${L}: open an item to delete it`);
      await T("#recurring-delete-btn", `${L} form: Delete this item`);
      await sleep(500);
      let kind = "";
      if (await vis("#recurring-stop-btn")) kind = "sheet";
      else if (await vis("#app-confirm-backdrop:not([hidden]) #app-confirm-ok")) kind = "question";
      if (!kind) { await closeAllSheets(); continue; }
      if (seen.has(kind)) { if (kind === "sheet") await T("#recurring-delete-close", `${L} delete sheet: close with ✕`); else await confirmNo(`${L} delete question: say no`); await closeAllSheets(); continue; }
      seen.add(kind);
      if (kind === "sheet") {
        await T("#recurring-stop-btn", `${L} delete sheet: Stop it (pick the last day)`);
        await T(".range-day >> nth=4", `${L} delete sheet: pick the last day`);
        await T("#range-done", `${L} delete sheet: confirm the last day`);
        await sleep(600);
      } else {
        await confirmNo(`${L} delete question: say no`);
        await T("#recurring-delete-btn", `${L} form: Delete this item (again)`);
        await sleep(500);
        if (await vis("#recurring-delete-confirm-btn")) await T("#recurring-delete-confirm-btn", `${L} delete sheet: Delete it`);
        else if (await vis("#app-confirm-ok")) await confirmOk(`${L} delete question: confirm`);
        await sleep(600);
      }
      await closeAllSheets();
    }
    // another item: the sheet's Delete button
    list = await names();
    for (const it of list.filter((x) => x.active && !x.past).slice(0, 12)) {
      if (!(await vis(`#screen-recurring .recurring-row:has-text("${it.name}")`))) continue;
      await T(rowNamed(it.name), `${L}: open an item to delete it (second kind)`);
      await T("#recurring-delete-btn", `${L} form: Delete this item (second kind)`);
      await sleep(500);
      if (await vis("#recurring-delete-confirm-btn")) { await T("#recurring-delete-confirm-btn", `${L} delete sheet: Delete it`); await sleep(600); break; }
      await closeAllSheets();
    }

    // ---------- Edit mode ----------
    await closeAllSheets();
    await T("#recurring-edit-btn", `${L}: Edit mode on (pencil)`);
    await T("#recurring-selectall-btn", `${L} edit bar: Select all`);
    await T("#recurring-selectall-btn", `${L} edit bar: Select none`);
    await T("#screen-recurring .recurring-row >> nth=0", `${L} edit mode: tick one row`);
    await T("#recurring-delete-selected-btn", `${L} edit bar: Delete (one ticked)`);
    await sleep(500);
    if (await vis("#recurring-stop-btn")) { await T("#recurring-delete-close", `${L} delete sheet: close with ✕ (edit mode)`); }
    else if (await vis("#app-confirm-back")) await confirmNo(`${L} delete question: say no (edit mode)`);
    await T("#screen-recurring .recurring-row >> nth=1", `${L} edit mode: tick a second row`);
    await T("#screen-recurring .recurring-row >> nth=2", `${L} edit mode: tick a third row`);
    await T("#recurring-delete-selected-btn", `${L} edit bar: Delete (several ticked)`);
    await sleep(500);
    if (await vis("#recurring-bulk-stop")) { await T("#recurring-bulk-stop", `${L} bulk sheet: Stop them`); await sleep(800); await quiet(() => p.evaluate(() => document.getElementById("app-confirm-close") && document.querySelector("#app-message-ok") && document.querySelector("#app-message-ok").click())); }
    else if (await vis("#app-confirm-ok")) { await confirmOk(`${L} bulk question: confirm`); await sleep(800); }
    await closeAllSheets();
    if (await vis("#recurring-done-btn")) {
      await T("#screen-recurring .recurring-row >> nth=3", `${L} edit mode: tick a row (for the bulk Delete them all)`);
      await T("#screen-recurring .recurring-row >> nth=4", `${L} edit mode: tick another row`);
      await T("#recurring-delete-selected-btn", `${L} edit bar: Delete (two ticked)`);
      await sleep(500);
      if (await vis("#recurring-bulk-delete")) { await T("#recurring-bulk-delete", `${L} bulk sheet: Delete them all`); await sleep(800); }
      else if (await vis("#app-confirm-ok")) { await confirmOk(`${L} bulk question: confirm (two)`); await sleep(800); }
      await closeAllSheets();
    }
    if (await vis("#recurring-done-btn")) await T("#recurring-done-btn", `${L} edit bar: Done`);
    await TR("#recurring-edit-btn", `${L}: Edit mode on (to press Done)`);
    await TR("#recurring-done-btn", `${L} edit bar: Done (nothing ticked)`);
    await T("#recurring-back-btn", `${L}: Back to More`);

    // the trip card on Home
    await T('.nav-btn[data-screen="entries"]', "Tab: Home");
    await sleep(1200);
    await TR(".home-card-trip", "Home: tap the trip card");
    await sleep(800);

    // ---------- Trips & events ----------
    const TP = "Trips";
    await T('.nav-btn[data-screen="more"]', "Tab: More (to Trips)");
    await T("#more-trips-btn", `${TP}: open the screen from More`);
    await T("#trips-search", `${TP}: tap the search box`);
    await s.type("#trips-search", "Demo", `${TP}: type in the search box`);
    await TR("#trips-search-clear", `${TP}: clear the search`);
    // Edit mode
    await T("#trips-edit-btn", `${TP}: Edit mode on (pencil)`);
    await T("#trips-selectall-btn", `${TP}: Select all`);
    await T("#trips-selectall-btn", `${TP}: Select none`);
    await T("#trips-list .recurring-row >> nth=0", `${TP} edit mode: tick a trip`);
    await T("#trips-delete-selected-btn", `${TP} edit bar: Delete (one ticked)`);
    await sleep(300);
    await confirmNo(`${TP} delete question: say no`);
    await T("#trips-done-btn", `${TP} edit bar: Done`);
    await T("#trips-edit-btn", `${TP}: Edit mode on again`);
    await T("#trips-back-btn", `${TP}: Back (while in Edit mode)`);
    await T("#more-trips-btn", `${TP}: open the screen from More (again)`);
    // a new trip: every field
    await T("#trips-add-btn", `${TP}: tap + (new trip)`);
    await T("#trip-save-btn", `${TP} form: Save with no name (error shows)`);
    await T('#trip-kind-tabs [data-kind="event"]', `${TP} form: kind Event`);
    await T('#trip-kind-tabs [data-kind="trip"]', `${TP} form: kind Trip`);
    await s.type("#trip-name", "Audit trip", `${TP} form: type the name`);
    await s.type("#trip-emoji", "🏔️", `${TP} form: type an emoji`);
    await TR("#trip-modal-backdrop .range-field", `${TP} form: tap the dates`);
    await sleep(300);
    if (await vis("#range-done")) {
      await T(".range-day >> nth=19", `${TP} form: pick the first day`);
      await T(".range-day >> nth=21", `${TP} form: pick the last day`);
      await T("#range-done", `${TP} form: confirm the dates`);
    }
    await TR("#trip-currency-chips .currency-chip >> nth=1", `${TP} form: pick another currency`);
    await sleep(900);
    await closeAllSheetsAbove();
    await TR("#trip-currency-chips .currency-chip >> nth=0", `${TP} form: pick the first currency`);
    await TR("#trip-currency-chips .more", `${TP} form: currency More…`);
    await sleep(300);
    if (await vis("#currency-modal-backdrop:not([hidden])")) {
      await T("#currency-option-list > * >> nth=5", `${TP} form: pick a currency on the currency screen`);
      await sleep(900);
      await closeAllSheetsAbove();
    }
    await TR("#trip-rate-warning-link", `${TP} form: 'Set one' (rate warning link)`);
    await sleep(400);
    await closeAllSheetsAbove();
    await TR("#trip-currency-chips .currency-chip >> nth=0", `${TP} form: back to the main currency`);
    await s.type("#trip-budget", "1500", `${TP} form: type the budget`);
    await s.type("#trip-alerts", "50, 90", `${TP} form: type the alert levels`);
    await TR('input[name="trip-debtcur"][value="some"]', `${TP} form: debts in 'only these currencies'`);
    await TR("#trip-debtcur-chips .currency-chip >> nth=1", `${TP} form: pick a debt currency`);
    await TR("#trip-debtcur-chips .currency-chip >> nth=2", `${TP} form: pick another debt currency`);
    await TR("#trip-debtcur-into .currency-chip >> nth=1", `${TP} form: pick what others convert into`);
    await TR("#trip-debtcur-chips .more", `${TP} form: debt currency More…`);
    await sleep(300);
    if (await vis("#currency-modal-backdrop:not([hidden])")) {
      await T("#currency-option-list > * >> nth=6", `${TP} form: pick a debt currency on the currency screen`);
      await TR("#currency-screen-done", `${TP} form: currency screen Done`);
      await sleep(300);
      await closeAllSheetsAbove();
    }
    await TR('input[name="trip-debtcur"][value="own"]', `${TP} form: debts in each expense's own currency`);
    await TR('input[name="trip-inbudgets"][value="only"]', `${TP} form: count only in the budgets picked`);
    await sleep(800);
    await TR("#trip-inbudgets-chips .tag-chip >> nth=0", `${TP} form: pick a budget`);
    await TR('input[name="trip-inbudgets"][value="none"]', `${TP} form: left out of every budget`);
    await TR('input[name="trip-inbudgets"][value="usual"]', `${TP} form: counted as usual`);
    await TR("#trip-modal-backdrop .info-btn", `${TP} form: the ⓘ button`);
    await sleep(300);
    await T("#trip-save-btn", `${TP} form: Save the new trip`);
    await sleep(1500);
    // its screen opens with the finder
    await TR("#trip-find-box .add-inline", `${TP} new trip: look further back (finder)`);
    await sleep(500);
    await TR("#trip-find-box input[type=checkbox] >> nth=0", `${TP} finder: tick/untick an expense`);
    await TR("#trip-find-box .primary", `${TP} finder: Add the ticked expenses`);
    await sleep(900);
    await TR("#trip-detail-back-btn", `${TP} trip screen: Back to the list`);
    await sleep(500);
    await TR('#trips-list .recurring-row:has-text("Empty trip")', `${TP}: open a trip with nothing in it`);
    await sleep(500);
    await TR("#trip-group-open", `${TP} empty trip: 'settle with the group' link`);
    await TR("#trip-detail-back-btn", `${TP} empty trip: Back to the list`);
    await sleep(500);
    // an existing trip with data
    await T("#trips-list .recurring-row >> nth=0", `${TP}: open a trip`);
    await sleep(500);
    await TR("#trip-group-open", `${TP} trip screen: 'settle with the group' link`);
    await TR("#trip-group-settle-btn", `${TP} trip screen: Group settlement`);
    await s.pick("#trip-group-dir", "paid", `${TP} settlement: direction Paid`);
    await s.pick("#trip-group-dir", "lent", `${TP} settlement: direction Lent`);
    await s.pick("#trip-group-dir", "received", `${TP} settlement: direction Received`);
    if (await vis("#trip-group-cur-block")) await s.pick("#trip-group-cur", { index: 1 }, `${TP} settlement: pick another currency`);
    await s.type("#trip-group-amount", "10", `${TP} settlement: type the amount`);
    await TR("#trip-group-save", `${TP} settlement: Save`);
    await sleep(900);
    await TR("#trip-group-settle-btn", `${TP} trip screen: Group settlement (close)`);
    await TR("#trip-detail-body .add-inline:has-text('rate')", `${TP} trip screen: Set the rate button`);
    await closeAllSheetsAbove();
    await TR("#trip-detail-unlinked button", `${TP} trip screen: Add an unlinked payment to the trip`);
    await sleep(600);
    await TR("#trip-detail-estimates .trip-covered-btn", `${TP} trip screen: Covered`);
    if (await vis("#app-confirm-back")) { await confirmNo(`${TP} Covered question: say no`); }
    await TR("#trip-detail-estimates .trip-covered-btn", `${TP} trip screen: Covered (again)`);
    if (await vis("#app-confirm-ok")) await confirmOk(`${TP} Covered question: confirm`);
    await sleep(900);
    await TR("#trip-detail-estimates .recurring-row >> nth=0", `${TP} trip screen: tap an estimate (opens the item)`);
    await sleep(600);
    if (await vis("#recurring-modal-backdrop:not([hidden])")) await T("#recurring-modal-close", `${TP} trip screen: close the estimate's form`);
    await T("#trip-find-btn", `${TP} trip screen: Find expenses in these dates`);
    await sleep(500);
    await TR("#trip-find-box input[type=checkbox] >> nth=0", `${TP} finder: tick/untick an expense (existing trip)`);
    await TR("#trip-find-box .add-inline", `${TP} finder: look further back`);
    await sleep(500);
    await TR("#trip-find-box .primary", `${TP} finder: Add the ticked expenses (existing trip)`);
    await sleep(900);
    await TR("#trip-find-btn", `${TP} trip screen: Find expenses (close)`);
    // entries of the trip: Edit mode
    await TR("#trip-entries-edit-btn", `${TP} trip screen: Edit the trip's entries (pencil)`);
    await TR("#entries-selectall-btn", `${TP} trip entries: Select all`);
    await TR("#entries-change-selected-btn", `${TP} trip entries: Change… (menu)`);
    await sleep(300);
    if (await vis("#entries-bulk-backdrop:not([hidden]) .entries-change-choice")) {
      await TR('#entries-bulk-body .entries-change-choice >> nth=1', `${TP} trip entries: menu, move to a trip`);
      await sleep(300);
      if (await vis("#entries-bulk-trip")) {
        await TR("#entries-bulk-trip-go", `${TP} trip entries: Move (nothing picked, error shows)`);
        await s.pick("#entries-bulk-trip", { index: 2 }, `${TP} trip entries: pick the trip`);
        await T("#entries-bulk-trip-go", `${TP} trip entries: Move them`);
        await sleep(1200);
      }
      await closeAllSheets();
    }
    await TR("#entries-done-btn", `${TP} trip entries: Done`);
    // the trip's form: edit it
    await T("#trip-detail-edit-btn", `${TP} trip screen: Edit (opens the form)`);
    await s.type("#trip-budget", "900", `${TP} form: change the budget`);
    await TR("#trip-modal-backdrop .range-field", `${TP} form: tap the dates (edit)`);
    await sleep(300);
    if (await vis("#range-done")) { await T(".range-day >> nth=3", `${TP} form: pick a day (edit)`); await T("#range-done", `${TP} form: confirm the dates (edit)`); }
    await T("#trip-save-btn", `${TP} form: Save the edited trip`);
    await sleep(1200);
    await T("#trip-detail-edit-btn", `${TP} trip screen: Edit (to close with ✕)`);
    await T("#trip-modal-close", `${TP} form: close with ✕`);
    await T("#trip-detail-edit-btn", `${TP} trip screen: Edit (to close by tapping outside)`);
    await s.step(`${TP} form: close by tapping outside`, (pg) => pg.locator("#trip-modal-backdrop").click({ position: { x: 5, y: 5 } }));
    await T("#trip-detail-edit-btn", `${TP} trip screen: Edit (to delete)`);
    await T("#trip-delete-btn", `${TP} form: Delete this trip`);
    await sleep(300);
    await confirmNo(`${TP} delete question: say no (form)`);
    await T("#trip-delete-btn", `${TP} form: Delete this trip (again)`);
    await confirmOk(`${TP} delete question: confirm (form)`);
    await sleep(1500);
    // multiple deletion in the list
    await T("#trips-edit-btn", `${TP}: Edit mode (to delete several)`);
    await T("#trips-selectall-btn", `${TP}: Select all (to delete)`);
    await T("#trips-delete-selected-btn", `${TP} edit bar: Delete (several ticked)`);
    await sleep(300);
    await confirmOk(`${TP} delete question: confirm (several)`);
    await sleep(1500);
    await TR("#trips-back-btn", `${TP}: Back to More`);
  } finally {
    const rows = await s.done(`plans-${which}`);
    copy.stop();
    for (const r of rows) console.log(which.padEnd(6), r.label.padEnd(55), "react", r.reactionMs, "ready", r.readyMs, "phone~", r.phoneEstMs, "calls", (r.calls || []).map((c) => `${c.action}${c.bg ? "(bg)" : ""}:${c.reads}r${c.repeated ? "!" + c.repeated : ""}`).join(" "), "long", r.longestTaskMs, r.failed || r.skipped || "", r.errors || "", r.timedOut ? "TIMEOUT" : "");
  }
}
(async () => {
  const which = process.env.COPY ? [process.env.COPY] : ["owner", "friend", "empty"];
  for (const w of which) await run(w);
})();
