// Lane H part 7: Overview, Budgets, Projections leftovers
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4371, tag: "ovproj", env: { ANNUAL_DEMO: "1" }, sections: {
  overview: async (c) => {
    const { T, vis, p } = c;
    await c.nav("overview", "r2 tab: Overview"); await sleep(1500);
    c.log("annual views", await vis("#ov-annual-views"));
    await c.shot("ov");
    if (await p.locator("#ov-annual-views [data-view]").count()) {
      for (let i = 0; i < 2; i++) await T("#ov-annual-views [data-view]:not(.active) >> nth=" + i, "r2 Overview: By category view chip " + i);
    }
    // load more at the end of a flows list
    await T('.period-type-chip[data-period-type="year"]', "r2 Overview: Year chip"); await sleep(1500);
    await T(".ov-sum-tile.expense", "r2 Overview: open the Expenses tile");
    await sleep(900);
    for (let i = 0; i < 6; i++) {
      if (await vis("#drilldown-list .flow-more")) { await T("#drilldown-list .flow-more", "r2 Overview flows: Load more"); await sleep(600); break; }
      await p.evaluate(() => { const l = document.getElementById("drilldown-list"); if (l) { l.scrollIntoView(false); let e = l; while (e) { e.scrollTop = e.scrollHeight; e = e.parentElement; } } });
      await sleep(300);
    }
    c.log("flow-more seen", await vis("#drilldown-list .flow-more"));
  },
  budgets: async (c) => {
    const { T, vis, p } = c;
    await c.nav("budgets", "r2 tab: Budgets"); await sleep(1200);
    const n = await p.locator("#budgets-list .budget-row, #budgets-list .budget-card, #budgets-list > *").count();
    c.log("budget rows", n);
    // find the Annual one: open each until the annual note link shows
    const rows = p.locator("#budgets-list .budget-row"); c.log("k rows", await rows.count());
    const k = await rows.count();
    for (let i = 0; i < Math.min(k, 20); i++) {
      await T((pg) => rows.nth(i), `r2 Budgets: open budget ${i}`);
      await sleep(800);
      if (await vis("#drilldown-projection-annual-note button.drilldown-annual-link")) {
        await T("#drilldown-projection-annual-note button.drilldown-annual-link", "r2 Budget detail: kept out by the Annual tag link");
        await sleep(800); break;
      }
      await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close, #drilldown-close").forEach((b) => b.click()));
      await sleep(500);
    }
    await sleep(500);
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click()));
    await c.nav("budgets", "r2 tab: Budgets"); await sleep(600);
    if (k) {
      await T((pg) => rows.nth(0), "r2 Budgets: open a budget");
      await sleep(700);
      await T("#drilldown-menu-btn", "r2 Budget detail: ⋯ menu");
      await c.X("r2 Budget detail: tap outside the menu", (pg) => pg.touchscreen.tap(195, 200));
    }
  },
  projections: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("projections", "r2 tab: Projections"); await sleep(1500);
    await c.shot("proj");
    c.log("plan income", await vis("#projections-plan-income"), "rows", await p.locator("#projections-categories-list .projection-row-expanded").count());
    if (await vis("#projections-plan-income")) { await T("#projections-plan-income", "r2 Projections: plan income line"); await sleep(800); await c.nav("projections", "r2 tab: Projections (back)"); await sleep(800); }
    await T("#projections-method-btn", "r2 Projections: Method button");
    await sleep(600);
    if (await vis("#pmm-compare-btn")) { await T("#pmm-compare-btn", "r2 Method: run compare"); await sleep(1200); }
    const use = p.locator("#pm-modal-backdrop-method button.add-inline:visible, .currency-modal-backdrop:not([hidden]) button.add-inline:has-text('Use this method')").first();
    c.log("use this method", await use.count());
    if (await use.count()) { await T((pg) => use, "r2 Method: Use this method"); await sleep(1000); }
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(600);
    // category
    const rows = p.locator("#projections-categories-list .projection-row-expanded");
    const n = await rows.count();
    await T((pg) => rows.nth(Math.min(3, n - 1)), "r2 Projections: open a category"); await sleep(1200); await c.shot("projcat");
    for (const sel of ["#drilldown-projection-total-row", "#drilldown-projection-row"]) {
      if (!(await vis(sel))) continue;
      await T(sel, "r2 Projection detail: tap " + sel); await sleep(700);
      if (await vis("#projection-override-modal-backdrop:not([hidden])")) {
        await T('#projection-override-mode-tabs .type-tab >> nth=1', "r2 Override: mode tab");
        await TY("#projection-override-value-input", "777", "r2 Override: type a value");
        await T("#projection-override-save-btn", "r2 Override: Save"); await sleep(1200);
        await T(sel, "r2 Projection detail: tap again"); await sleep(700);
        if (await vis("#projection-override-reset-btn")) { await T("#projection-override-reset-btn", "r2 Override: Reset"); await sleep(1200); }
        await T(sel, "r2 Projection detail: tap again (3)"); await sleep(700);
        await T("#projection-override-modal-close", "r2 Override: close with ✕"); await sleep(500);
      }
    }
    if (await vis("#drilldown-projection-method-btn")) { await T("#drilldown-projection-method-btn", "r2 Projection detail: Change method"); await sleep(600); if (await vis("#pmm-compare-btn")) { await T("#pmm-compare-btn", "r2 Method: compare"); await sleep(1200); } await c.shot("method"); 
      const use2 = p.locator(".currency-modal-backdrop:not([hidden]) button.add-inline:has-text('Use'), #pm-modal-backdrop-method button.add-inline").first();
      if (await use2.count()) { await T((pg) => use2, "r2 Method: Use this method (category)"); await sleep(1000); }
      // tap the dim area
      await s_tapDim(c);
    }
  },
}});
async function s_tapDim(c) {
  if (await c.vis("#pm-modal-backdrop-method:not([hidden])")) await c.X("r2 Method: tap the dim area", (pg) => pg.touchscreen.tap(195, 8));
}
