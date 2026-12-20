// Budgets tab part of the sweep.
const { closeAny } = require("./overview-ov");
module.exports = async function budPart(s, h, copy) {
  const { page, tap, vis, tab, swipe, clearSheets } = h;
  const sel = (id) => `#${id}`;
  await h.clearSheets();
  await h.resetPeriod();
  await tab("budgets", "Tab: Budgets (first time)");
  await s.exitTutorial();
  await tap("#period-pending-line", "Budgets: pending line");
  await tab("budgets", "Tab: Budgets (back from pending)");

  // ---- new budget form ----
  await tap("#add-budget-btn", "Budgets: + add a budget");
  await s.exitTutorial();
  await tap("#budget-all-categories-checkbox", "Budget form: All expense categories ✓");
  await tap("#budget-all-categories-checkbox", "Budget form: All expense categories ✗");
  await tap("#budget-category-chips .tag-chip:not(.selected)", "Budget form: pick a category", { nth: 2 });
  await tap("#budget-category-chips .tag-chip:not(.selected)", "Budget form: pick another category", { nth: 3 });
  await tap("#budget-category-chips .tag-chip.selected", "Budget form: un-pick a category", { nth: 1 });
  await tap('#budget-period-tabs [data-period="yearly"]', "Budget form: Yearly tab");
  await tap("#budget-annual-kind-checkbox", "Budget form: Everything marked Annual ✓");
  await tap("#budget-annual-kind-checkbox", "Budget form: Everything marked Annual ✗");
  await tap('#budget-period-tabs [data-period="weekly"]', "Budget form: Weekly tab");
  await tap("#budget-start", "Budget form: start week");
  await tap("#period-picker-grid .week-cal-row", "Budget form: pick a start week", { nth: 1 });
  await tap('#budget-period-tabs [data-period="monthly"]', "Budget form: Monthly tab");
  await tap("#budget-start", "Budget form: start month");
  await tap("#period-picker-close", "Budget form: start picker close");
  await s.type("#budget-name", "Audit budget", "Budget form: type a name");
  await s.type("#budget-amount", "450", "Budget form: type the amount");
  await s.step("(note) currency chips", async (p) => { h.skipped.push("currency chips: " + (await p.locator("#budget-currency-chips").innerText().catch(() => "?")).replace(/\s+/g, " ")); });
  await tap("#budget-currency-chips > *:not(.selected)", "Budget form: pick another currency");
  await tap("#budget-currency-chips > *:last-child", "Budget form: currency 'More…' (full list)");
  await tap(".currency-option", "Budget form: pick a rarely used currency", { nth: 30 });
  await tap("#budget-rate-warning-link", "Budget form: 'No rate: Set one'");
  await closeAny(page, s, h, "Rate window");
  if (!(await vis("#budget-save-btn"))) h.skipped.push("Budget form was closed by an earlier step");
  await tap("#budget-all-categories-checkbox", "Budget form: All expense categories ✓ (final)");
  await tap("#budget-save-btn", "Budget form: Save (new)");
  // a second budget with the same categories -> duplicate message + 'open it'
  await tap("#add-budget-btn", "Budgets: + add (duplicate)");
  await s.exitTutorial();
  await tap("#budget-all-categories-checkbox", "Budget form (dup): All expense categories ✓");
  await s.type("#budget-amount", "100", "Budget form (dup): amount");
  await tap("#budget-save-btn", "Budget form (dup): Save (same categories as before)");
  await tap(".budget-dup-open", "Budget form: 'open the existing one'");
  await tap("#budget-modal-close", "Budget form: close ✕");
  // a budget that starts later
  await tap("#add-budget-btn", "Budgets: + add (starts later)");
  await s.exitTutorial();
  await tap("#budget-category-chips .tag-chip:not(.selected)", "Budget form (later): pick a category", { nth: 0 });
  await s.type("#budget-amount", "300", "Budget form (later): amount");
  await tap("#budget-start", "Budget form (later): start month");
  await tap("#period-picker-next", "Budget form (later): next year ›");
  await tap("#period-picker-grid .period-picker-cell", "Budget form (later): pick January", { nth: 0 });
  await tap("#budget-save-btn", "Budget form (later): Save");
  await tap(".budget-dup-open", "Budget form (later): 'Open that budget'");
  await clearSheets();
  await tap("#add-budget-btn", "Budgets: + add (starts later, other category)");
  await s.exitTutorial();
  await tap("#budget-category-chips .tag-chip:not(.selected)", "Budget form (later 2): pick a category", { nth: 8 });
  await s.type("#budget-amount", "300", "Budget form (later 2): amount");
  await tap("#budget-start", "Budget form (later 2): start month");
  await tap("#period-picker-next", "Budget form (later 2): next year ›");
  await tap("#period-picker-grid .period-picker-cell", "Budget form (later 2): pick January", { nth: 0 });
  await tap("#budget-save-btn", "Budget form (later 2): Save");
  await s.step("(note) form error after Save (later)", async (p) => { const t = await p.locator("#budget-form-error").innerText().catch(() => ""); if (t.trim()) h.skipped.push("form error (later budget): " + t.trim().slice(0, 150)); });
  await clearSheets();
  await tap("#budgets-later .budgets-later-head", "Budgets: 'Starts later' header");
  await tap("#budgets-later .budgets-later-row", "Budgets: a 'starts later' row (opens form)");
  await tap("#budget-modal-close", "Budget form (starts later): close ✕");
  await tap("#budgets-later .budgets-later-head", "Budgets: 'Starts later' header (close)");
  await tap("#add-budget-btn", "Budgets: + add (tap outside to close)");
  await s.exitTutorial();
  await tap("#budget-modal-backdrop", "Budget form: tap outside", { force: true });
  await clearSheets();

  await tab("entries", "Tab: Home (for its budget card)");
  await tap(".home-card-budget", "Home: tap the budget card (opens Budgets)", { force: true });
  await tab("budgets", "Tab: Budgets (back)");
  // ---- open a budget, its menu, edit ----
  await tap("#budgets-list .budget-row", "Budgets: open a budget");
  await tap("#drilldown-menu-btn", "Budget detail: ⋯ menu");
  await tap("#drilldown-menu-edit", "Budget detail: Modify budget");
  await tap("#budget-modal-close", "Budget form: close ✕");
  await tap("#drilldown-modal-close", "Budget detail: close ✕");
  for (const [i, pick] of [[0, "forward"], [1, "all"], [2, "back"], [3, "close"]]) {
    await clearSheets();
    await tap("#budgets-list .budget-row", `Budgets: open budget ${i + 1}`, { nth: i });
    await tap("#drilldown-menu-btn", "Budget detail: ⋯ menu");
    await tap("#drilldown-menu-edit", "Budget detail: Modify budget");
    if (!(await vis("#budget-amount"))) continue;
    if (i === 0) { await tap("#budget-start", "Budget form (edit): tap the start month"); await tap("#period-picker-grid .period-picker-cell", "Budget form (edit): pick a start month", { nth: 0 }); }
    await s.type("#budget-amount", String(2000 + i * 111), "Budget form: type the amount (edit)");
    await s.type("#budget-thresholds", "50, 90", "Budget form: type alert percentages");
    await tap("#budget-save-btn", "Budget form: Save (edit)");
    if (await vis("#budget-scope-backdrop:not([hidden])")) {
      await tap(`#budget-scope-${pick}`, `Scope sheet: ${pick}`);
      if (pick === "back" || pick === "close") await tap("#budget-modal-close", "Budget form: close ✕ after scope");
    }
  }
  await clearSheets();
  // ---- ending / deleting ----
  await tap("#budgets-list .budget-row", "Budgets: open a budget (to end it)");
  await tap("#drilldown-menu-btn", "Budget detail: ⋯ menu (end)");
  await tap("#drilldown-menu-delete", "Budget detail: End budget");
  await tap("#app-confirm-back", "Confirm: Cancel");
  await tap("#drilldown-menu-btn", "Budget detail: ⋯ menu (end 2)");
  await tap("#drilldown-menu-delete", "Budget detail: End budget (2)");
  await tap("#app-confirm-ok", "Confirm: end the budget");
  await clearSheets();
  await tap("#budgets-list .budget-row", "Budgets: open a budget (form end)");
  await tap("#drilldown-menu-btn", "Budget detail: ⋯ menu (form end)");
  await tap("#drilldown-menu-edit", "Budget detail: Modify budget (form end)");
  await tap("#budget-delete-btn", "Budget form: End this budget");
  await tap("#app-confirm-ok", "Confirm: end (from form)");
  await clearSheets();
  await tap("#budgets-list .budget-row", "Budgets: open a budget (delete completely)");
  await tap("#drilldown-menu-btn", "Budget detail: ⋯ menu (delete full)");
  await tap("#drilldown-menu-edit", "Budget detail: Modify budget (delete full)");
  await tap("#budget-delete-full-btn", "Budget form: Delete completely");
  await tap("#app-confirm-ok", "Confirm: delete completely");
  await clearSheets();

  // ---- edit mode ----
  await tap("#budgets-edit-btn", "Budgets: pencil (Edit mode)");
  await tap("#budgets-list .budget-row", "Budgets (edit): tick a budget", { nth: 0 });
  await tap("#budgets-list .budget-row", "Budgets (edit): tick another", { nth: 1 });
  await tap("#budgets-selectall-btn", "Budgets (edit): Select all");
  await tap("#budgets-selectall-btn", "Budgets (edit): Select none");
  await tap("#budgets-done-btn", "Budgets (edit): Done");
  await tap("#budgets-edit-btn", "Budgets: pencil again");
  await tap("#budgets-list .budget-row", "Budgets (edit): tick one", { nth: 0 });
  await tap("#budgets-delete-selected-btn", "Budgets (edit): End/Delete selected");
  await tap("#app-confirm-back", "Confirm: Cancel (bulk)");
  await tap("#budgets-delete-selected-btn", "Budgets (edit): End/Delete selected (2)");
  await tap("#app-confirm-ok", "Confirm: end selected");
  await tap("#budgets-done-btn", "Budgets (edit): Done (2)");
  await tap("#budgets-edit-btn", "Budgets: pencil (3)");
  await tap("#budgets-selectall-btn", "Budgets (edit): Select all (3)");
  await tap("#budgets-delete-selected-btn", "Budgets (edit): End/Delete all");
  await tap("#app-confirm-ok", "Confirm: end all");
  await tap("#budgets-done-btn", "Budgets (edit): Done (3)");
  await tab("budgets", "Tab: Budgets (end of part)");
  await tap("#period-prev", "Budgets: previous month ‹");
  await tap("#period-next", "Budgets: next month ›");
  await tap("#period-label", "Budgets: tap the period name");
  await tap("#period-picker-grid .period-picker-cell:not(.selected)", "Budgets: picker, pick a month", { nth: 5 });
  await tap('.period-type-chip[data-period-type="year"]', "Budgets: Year chip");
  await tap('.period-type-chip[data-period-type="week"]', "Budgets: Week chip");
  await tap('.period-type-chip[data-period-type="alltime"]', "Budgets: All time chip");
  await tap('.period-type-chip[data-period-type="month"]', "Budgets: Month chip");
  await swipe("#screen-budgets", 150, "Budgets: swipe right");
  await swipe("#screen-budgets", -150, "Budgets: swipe left");

};
// a window opened above the budget form (currency list) is closed, the form stays
async function clearSheetsKeepForm(page) {
  const open = await page.locator(".currency-modal-backdrop:not([hidden])").filter({ visible: true }).count();
  if (open > 1) { await page.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").filter({ visible: true }).last().click({ timeout: 3000 }).catch(() => {}); await new Promise((r) => setTimeout(r, 400)); }
}
