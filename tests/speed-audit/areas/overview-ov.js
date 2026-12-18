// Overview tab part of the sweep.
module.exports = async function overviewPart(s, h, copy) {
  const { page, tap, vis, tab, closeDrill, swipe, clearSheets } = h;
  const owner = copy.copy === "owner";
  await clearSheets();
  await tab("overview", "Tab: Overview (first time)");
  await tab("entries", "Tab: Home (leave Overview)");
  await tab("overview", "Tab: Overview (back, remembered)");

  // --- balances ---
  await tap("#add-balance-btn", "Overview: Balances + add starting balance");
  if (await page.locator("#balance-account-picker option").count() > 2) await s.pick("#balance-account-picker", { index: 1 }, "Balance window: pick an account");
  await s.type(".balance-row-amount-input", "1500", "Balance window: type the starting amount");
  await s.step("Balance window: fill the other currency rows", async (p) => { const n = await p.locator(".balance-row-amount-input").count(); for (let i = 1; i < n; i++) await p.locator(".balance-row-amount-input").nth(i).fill("10"); });
  await tap("#balance-save-btn", "Balance window: Save starting balances");
  await tap("#balance-notyet-save", "Balance window: Save (after 'already in the balance?')");
  await tap("#add-balance-btn", "Overview: Balances + add (second account)");
  if (await page.locator("#balance-account-picker option").count() > 4) await s.pick("#balance-account-picker", { index: 3 }, "Balance window: pick another account");
  await s.type(".balance-row-amount-input", "800", "Balance window: type the amount (second)");
  await tap("#balance-save-btn", "Balance window: Save (second)");
  await tap("#balance-notyet-save", "Balance window: Save (second, after question)");
  await clearSheets();
  await tap("#balances-toggle", "Overview: Balances show/hide accounts");
  await tap("#balances-list .balance-row", "Overview: Balances, open an account");
  await clearSheets();
  await tap("#balances-toggle", "Overview: Balances toggle again");
  await tap("#balances-missing", "Overview: Balances 'accounts with no starting balance'");
  await closeAny(page, s, h, "Balances missing");
  await tap("#add-balance-btn", "Overview: Balances + add (then close)");
  await closeAny(page, s, h, "Add balance");

  // --- loans card ---
  await tap("#loans-ov-owed", "Overview: Loans card, 'Owed to me today' button");
  await tab("overview", "Tab: Overview (back from Loans)");
  await tap("#loans-ov-card .loans-ov-row:not(.loans-ov-total)", "Overview: Loans card, a person's row");
  await tab("overview", "Tab: Overview (back from a person)");
  await tap("#loans-ov-card", "Overview: Loans card header (opens Loans tab)", { force: true });
  await tab("overview", "Tab: Overview (back from Loans 2)");

  // --- pace ---
  await tap('#pace-ref-switch [data-pace-ref="year"]', "Overview: pace, Against last year");
  await tap('#pace-ref-switch [data-pace-ref="last"]', "Overview: pace, Against earlier months");
  await tap("#pace-card .pace-ref-label, #pace-lines, #pace-svg", "Overview: tap the spending pace card (opens its screen)", { force: true });
  if (await vis("#pace-screen-backdrop:not([hidden])")) {
    await s.pick("#pace-s-blue", { index: 1 }, "Pace screen: blue line, another month");
    await s.pick("#pace-s-grey", { index: 1 }, "Pace screen: grey line, pick");
    if (await vis("#pace-s-other")) await s.pick("#pace-s-other", { index: 1 }, "Pace screen: another month");
    if (await vis("#pace-s-cats")) await s.pick("#pace-s-cats", { index: 1 }, "Pace screen: category filter");
    await tap("#pace-screen-back", "Pace screen: Back (view kept)");
    await tap("#pace-custom-row", "Overview: pace card, tap its 'custom view' row");
    await tap("#pace-custom-reset", "Overview: pace card, Reset custom view");
    await tap("#pace-card .pace-ref-label", "Overview: tap the spending pace card again", { force: true });
    await s.pick("#pace-s-blue", { index: 1 }, "Pace screen: blue line (again)");
    await tap("#pace-s-reset", "Pace screen: reset to the usual view");
    await tap("#pace-screen-back", "Pace screen: Back");
  } else h.skipped.push("Pace screen not opened");
  // custom pace row on the card
  await tap('.period-type-chip[data-period-type="week"]', "Overview: Week chip (pace)");
  await tap('#pace-ref-switch [data-pace-ref="year"]', "Overview (week): pace, other reference");
  await tap("#pace-svg", "Overview (week): tap the pace card (not month: nothing)", { force: true });
  await tap('.period-type-chip[data-period-type="month"]', "Overview: back to Month chip");

  // --- investments row ---
  await tap("#investments-period-list .balance-row", "Overview: Investments card, a platform row");
  await closeDrill("Drill-down (platform): close with ✕");

  // --- months bars ---
  await tap("#months-scroll .home-bar-col", "Overview: Month by month, tap a month", { nth: 34 });
  await tap("#period-next", "Overview: next month › (after a month bar)");
  await s.step("Overview: scroll the months row", (p) => p.evaluate(() => { const e = document.getElementById("months-scroll"); e.scrollLeft = 0; }));

  // --- expense/income tabs, legend ---
  await tap('#overview-type-tabs [data-type="income"]', "Overview: Income tab");
  await tap("#list-category .legend-row", "Overview (income): category legend row");
  await closeDrill("Drill-down (income category): close with ✕");
  await tap('#overview-type-tabs [data-type="expense"]', "Overview: Expenses tab");
  await tap("#list-category .legend-row", "Overview: a category legend row (opens drill-down)");
  await tap("#drilldown-chips [data-tagsplit]:not(.active)", "Drill-down (category): tag chip");
  await tap("#drilldown-list > *", "Drill-down (category): open an entry");
  await s.exitTutorial();
  await closeEdit(page, s, h);
  if (await vis("#drilldown-modal-backdrop:not([hidden])")) await s.step("Drill-down: tap outside (backdrop)", (p) => p.locator("#drilldown-modal-backdrop").click({ position: { x: 3, y: 3 }, timeout: 4000 }));
  await clearSheets();
  await tap("#list-tag .legend-row", "Overview: a tag legend row");
  await closeDrill("Drill-down (tag): close with ✕");
  await tap("#list-paymentMethod .legend-row", "Overview: an account legend row");
  await closeDrill("Drill-down (account): close with ✕");
  await tap("#pie-category", "Overview: category pie chart", { force: true });
  await tap('#ov-annual-views [data-view]:not(.active)', "Overview: annual views chip");
  await tap('#ov-annual-views [data-view]:not(.active)', "Overview: annual views chip 2");

  // --- entries list ---
  await tap("#overview-entries-list > *", "Overview: an entry in 'Entries in this period'");
  await s.exitTutorial();
  await closeEdit(page, s, h);
  await tap("#overview-entries-card .cancel-edit-btn", "Overview: Load more entries");
  await s.step("Overview: scroll to the bottom", (p) => p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)));
  await s.step("Overview: scroll to the top", (p) => p.evaluate(() => window.scrollTo(0, 0)));

  // --- summary tiles -> drill-down ---
  for (const [sel, name] of [[".ov-sum-tile.income", "Income"], [".ov-sum-tile.expense", "Expenses"], [".ov-sum-tile.investment", "Investments"], [".ov-sum-tile.loans", "Loans"], ["#summary-net", "Result (What's left)"]]) {
    if (name.startsWith("Result")) await s.step(`Overview: tap the ${name} block`, (p) => p.locator("#summary-net-eq").tap({ timeout: 8000 }));
    else await tap(sel, `Overview: tap the ${name} block`);
    if (await vis("#drilldown-modal-backdrop:not([hidden])")) {
      if (name === "Result (What's left)") {
        for (const f of ["income", "expense", "investment", "loans", "all"]) await tap(`#drilldown-chips [data-flow="${f}"]`, `Drill-down (blocks): chip ${f}`);
        await tap("#drilldown-list .cancel-edit-btn, #drilldown-list button.load-more", "Drill-down (blocks): Load more");
        await tap("#drilldown-list > *", "Drill-down (blocks): open an entry");
        await s.exitTutorial();
        await closeEdit(page, s, h);
      }
      await closeDrill(`Drill-down (${name}): close with ✕`);
    }
  }
  await tap(".ov-sum-net .info-btn", "Overview: ⓘ on Result (info card opens)", { maxMs: 4000 });
  await s.step("Overview: tap elsewhere (info card closes)", (p) => p.touchscreen.tap(8, 400));

  // --- pending line ---
  await tap("#period-pending-line", "Overview: 'entries wait in Needs review' line");
  await tab("overview", "Tab: Overview (after Needs review line)");

  // --- scope (companies) ---
  if (await vis("#overview-scope-row")) {
    await s.pick("#overview-scope", { index: 1 }, "Overview: Show list, pick Personal only");
    const nOpt = await page.locator("#overview-scope option").count();
    for (let i = 3; i < nOpt; i++) await s.pick("#overview-scope", { index: i }, `Overview: Show list, pick company ${i - 1}`);
    await s.pick("#overview-scope", { index: 2 }, "Overview: Show list, pick a company");
    await tap(".co-funding-row", "Company overview: a funding row");
    await closeAny(page, s, h, "Company funding");
    await tap("#co-share-btn", "Company overview: Share button");
    await closeAny(page, s, h, "Company share");
    await s.pick("#overview-scope", { index: 0 }, "Overview: Show list, back to Everything");
  } else h.skipped.push("Overview: Show list (no companies on this copy)");

  // --- period selector ---
  await tap("#period-prev", "Overview: previous month ‹");
  await tap("#period-next", "Overview: next month ›");
  await tap("#period-label", "Overview: tap the period name (picker opens)");
  await tap("#period-picker-prev", "Period picker: previous year ‹");
  await tap("#period-picker-next", "Period picker: next year ›");
  await tap("#period-picker-grid .period-picker-cell:not(.selected)", "Period picker: pick a month", { nth: 3 });
  await s.step("Overview: keyboard Enter on the period name", async (p) => { await p.locator("#period-label").focus(); await p.keyboard.press("Enter"); });
  await tap("#period-picker-close", "Period picker: close with ✕");
  await tap("#period-label", "Overview: open the period picker again");
  await s.step("Period picker: tap outside (backdrop)", async (p) => { await p.locator("#period-picker-backdrop").click({ position: { x: 5, y: 5 } }); });
  // week
  await tap('.period-type-chip[data-period-type="week"]', "Overview: Week chip");
  await tap("#period-prev", "Overview (week): previous week ‹");
  await tap("#period-next", "Overview (week): next week ›");
  await tap("#period-label", "Overview (week): open the week calendar");
  await tap("#period-picker-prev", "Week calendar: previous month ‹");
  await tap("#period-picker-next", "Week calendar: next month ›");
  await tap("#period-picker-grid .week-cal-row", "Week calendar: pick a week", { nth: 2 });
  await tap('.period-type-chip[data-period-type="year"]', "Overview: Year chip");
  await tap("#period-prev", "Overview (year): previous year ‹");
  await tap("#period-label", "Overview (year): open the year grid");
  await tap("#period-picker-grid .period-picker-cell:not(.selected)", "Year grid: pick a year", { nth: 2 });
  await tap('.period-type-chip[data-period-type="alltime"]', "Overview: All time chip");
  await tap('.period-type-chip[data-period-type="custom"]', "Overview: Custom chip");
  await s.step("Overview: custom start date", (p) => p.evaluate(() => { const e = document.getElementById("custom-start"); e.value = "2026-11-01"; e.dispatchEvent(new Event("change", { bubbles: true })); }));
  await s.step("Overview: custom end date", (p) => p.evaluate(() => { const e = document.getElementById("custom-end"); e.value = "2026-11-30"; e.dispatchEvent(new Event("change", { bubbles: true })); }));
  await tap('.period-type-chip[data-period-type="month"]', "Overview: Month chip");
  // swipes
  await swipe("#screen-overview", -150, "Overview: swipe left (next month)");
  await swipe("#screen-overview", 150, "Overview: swipe right (previous month)");
  await s.step("Overview: swipe on the spending graph (does not change month)", (p) => p.evaluate(() => {
    const el = document.getElementById("pace-svg"); const t = new Touch({ identifier: 1, target: el, clientX: 200, clientY: 300 });
    el.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [t], changedTouches: [t] })); el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [t] }));
  }));

  // --- from Home: the pace and budget cards open Overview / Budgets ---
  await tab("entries", "Tab: Home (for its cards)");
  await tap(".home-card-pace", "Home: tap the pace card (opens Spending pace)", { force: true });
  if (await vis("#pace-screen-backdrop:not([hidden])")) await tap("#pace-screen-back", "Pace screen (from Home): Back");
  await tap(".home-card-budget", "Home: tap the budget card", { force: true });
  await tab("overview", "Tab: Overview (end of part)");
};

async function closeEdit(page, s, h) {
  for (const sel of ["#edit-modal-close", "#edit-entry-close", "#entry-sheet-close", "#new-entry-close", "#edit-entry-modal-close"]) {
    if (await h.vis(sel)) { await h.tap(sel, "Entry window: close with ✕"); return; }
  }
  // any open sheet with a ✕ above the drill-down
  const x = page.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").filter({ visible: true });
  const n = await x.count();
  if (n > 1) await s.tap((p) => p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").filter({ visible: true }).last(), "Entry window: close with ✕ (found by search)");
}
async function closeAny(page, s, h, what) {
  const x = page.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").filter({ visible: true });
  if (await x.count()) await s.tap((p) => p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").filter({ visible: true }).last(), `${what}: close with ✕`);
}
module.exports.closeEdit = closeEdit; module.exports.closeAny = closeAny;
