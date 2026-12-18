// Projections tab part of the sweep.
const { closeAny } = require("./overview-ov");
module.exports = async function projPart(s, h, copy) {
  const { page, tap, vis, tab, swipe } = h;
  await h.clearSheets();
  await h.resetPeriod();
  await tab("projections", "Tab: Projections (first time)");
  if (!(await vis("#projections-categories-list > *"))) h.skipped.push("Projections: no category rows on this copy (needs 6 complete months of data?)");
  await tap("#projections-explain summary", "Projections: 'How is this calculated?' open");
  await tap("#projections-explain summary", "Projections: 'How is this calculated?' close");
  await tap("#projections-plan-income", "Projections: 'plan income' button");
  await tab("projections", "Tab: Projections (back from Programmed items)");
  await tap("#period-pending-line", "Projections: pending line");
  await tab("projections", "Tab: Projections (back from pending)");
  // method modal
  await tap("#projections-method-btn", "Projections: Method button");
  if (await vis("#pmm-options")) {
    await tap("#pmm-options .pmm-option:not(.selected)", "Method: pick another method");
    await tap("#pmm-more", "Method: show more methods");
    await tap("#pmm-options .pmm-option:last-child", "Method: pick Custom (last)");
    if (await vis("#pmm-window")) { await s.pick("#pmm-window", { index: 1 }, "Method: custom window"); await s.pick("#pmm-years", { index: 1 }, "Method: custom years"); }
    await tap("#pmm-compare-btn", "Method: 'Which would have worked best for me?'");
    await tap("#pmm-apply-best", "Method: use the best for each category");
    await tap("#app-confirm-back", "Confirm (best for each): Cancel");
    await tap("#pmm-apply-best", "Method: use the best for each category (again)");
    await tap("#app-confirm-ok", "Confirm (best for each): Yes");
    await tap("#pmm-save", "Method: Save");
  }
  await tap("#pmm-close", "Method: close with ✕");
  await tap("#projections-method-btn", "Projections: Method button (apply to all)");
  await tap("#pmm-options .pmm-option:not(.selected)", "Method: pick another method (apply to all)");
  await tap("#pmm-apply-all", "Method: use this for every category");
  await tap("#app-confirm-ok", "Confirm (every category): Yes");
  await tap("#projections-method-btn", "Projections: Method button (2)");
  await tap("#pmm-close", "Method: close with ✕ (2)");
  // category drilldown
  for (let i = 0; i < 2; i++) {
    await tap("#projections-categories-list .projection-row-expanded", `Projections: open a category (${i + 1})`, { nth: i + 3 });
    await tap("#drilldown-projection-programmed-row", "Projection detail: Programmed row");
    await tap("#drilldown-projection-expected-row", "Projection detail: Expected row");
    if (i === 0) {
      await tap("#drilldown-subtitle", "Projection detail: tap the month (picker)");
      await tap("#period-picker-grid .period-picker-cell:not(.selected)", "Projection detail: pick another month", { nth: 2 });
      await tap("#drilldown-period-prev", "Projection detail: previous month ‹");
      await tap("#drilldown-period-next", "Projection detail: next month ›");
      await tap("#drilldown-projection-method-btn", "Projection detail: Change method");
      await tap("#pmm-options .pmm-option:not(.selected)", "Projection detail method: pick one");
      await tap("#pmm-save", "Projection detail method: Save");
      await tap("#pmm-close", "Projection detail method: close");
    }
    // override
    await tap("#drilldown-projection-row", "Projection detail: tap the projected total (override)");
    if (await vis("#projection-override-modal-backdrop:not([hidden])")) {
      await tap('#projection-override-mode-tabs [data-mode="remaining"]', "Override: Remaining tab");
      await tap('#projection-override-mode-tabs [data-mode="total"]', "Override: Total tab");
      await s.type("#projection-override-value-input", i === 0 ? "1234.50" : "999", "Override: type an amount");
      if (i === 0) {
        await tap("#projection-override-save-btn", "Override: Save");
        await tap("#drilldown-projection-row", "Projection detail: override again");
        await tap("#projection-override-reset-btn", "Override: Reset to calculated");
        await tap("#drilldown-projection-total-row", "Projection detail: total row (override)");
        await tap("#projection-override-cancel-btn", "Override: Cancel");
      } else {
        await tap("#projection-override-modal-close", "Override: close with ✕");
      }
    }
    await h.closeDrill("Projection detail: close with ✕");
  }
  await tap('.period-type-chip[data-period-type="year"]', "Projections: Year chip (2)");
  await tap("#projections-categories-list .projection-row-expanded", "Projections (year): open a category");
  await h.closeDrill("Projection detail (year): close with ✕");
  await tap('.period-type-chip[data-period-type="month"]', "Projections: Month chip (2)");
  await tap("#projections-plan-income", "Projections: 'plan income' button (end)");
  await h.clearSheets();
  await tap("#period-prev", "Projections: previous month ‹");
  await tap("#period-next", "Projections: next month ›");
  await tap("#period-label", "Projections: tap the period name");
  await tap("#period-picker-grid .period-picker-cell:not(.selected)", "Projections: picker, pick a month", { nth: 4 });
  await tap('.period-type-chip[data-period-type="year"]', "Projections: Year chip");
  await tap('.period-type-chip[data-period-type="month"]', "Projections: Month chip");
  await swipe("#screen-projections", -150, "Projections: swipe left");
};
