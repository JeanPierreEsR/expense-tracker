// Lane H part 9: Business screens (owner copy)
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4373, tag: "biz", sections: {
  companies: async (c) => {
    const { T, TY, PK, vis, p, s } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await p.evaluate(() => { const b = document.querySelector(".screen:not([hidden]) .back-btn, .screen:not([hidden]) .icon-btn.back-btn"); });
    await T("#more-business-btn", "r2 More: open Companies & projects"); await sleep(1200); await c.shot("biz");
    // custom dates
    c.log("period opts", await p.evaluate(() => [...document.querySelectorAll("#business-period option")].map((o) => o.value).join(",")));
    await PK("#business-period", "custom", "r2 Companies: period Custom");
    await sleep(500); await c.shot("custom");
    if (await vis("#business-custom-start")) {
      await c.X("r2 Companies: type the custom start date", async (pg) => { await pg.locator("#business-custom-start").fill("2026-11-01"); await pg.locator("#business-custom-start").dispatchEvent("change"); });
      await c.X("r2 Companies: type the custom end date", async (pg) => { await pg.locator("#business-custom-end").fill("2026-11-30"); await pg.locator("#business-custom-end").dispatchEvent("change"); });
    }
    const done = p.locator("button:has-text('Done'):visible").first();
    if (await done.count()) await T((pg) => done, "r2 Companies: custom dates Done");
    await sleep(700);
    // company -> project
    await T("#business-list .business-company-row, #business-list .recurring-row, #business-list > * >> nth=0", "r2 Companies: open a company").catch(() => {});
    await sleep(900); await c.shot("company");
  },
  project: async (c) => {
    const { T, vis, p, s } = c;
    await c.nav("more", "r2 tab: More"); await sleep(400);
    await T("#business-list .recurring-row:has-text('Demo House 1')", "r2 Companies: open Demo House 1"); await sleep(1200); await c.shot("proj");
    c.log("owed", await vis("#business-detail-body .business-owed-row"), "received", await vis("#business-detail-body [data-act=received]"));
    if (await vis("#business-detail-body [data-act=received]")) { await T("#business-detail-body [data-act=received]", "r2 Project: Received (expected payment row)"); await sleep(900); await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(600); await c.shot("recv"); }
    await T("#business-detail-edit-btn", "r2 Project: edit pencil"); await sleep(800); await c.shot("projedit");
    if (!(await vis("#project-budgets .business-budget-row"))) { const add = p.locator("#project-form-modal button.add-inline:has-text('Add a budget'), .currency-modal-backdrop:not([hidden]) button:has-text('Add a budget')").first(); c.log("add budget btn", await add.count()); if (await add.count()) { await T((pg) => add, "r2 Project form: add a budget row"); await sleep(400); } }
    c.log("budget row", await p.locator("#project-budgets .business-budget-row").count());
    if (await p.locator("#project-budgets .business-budget-row button").count()) await T("#project-budgets .business-budget-row button", "r2 Project form: remove a budget row");
    await sleep(400);
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(500);
    if (await vis("#business-detail-body .business-owed-row")) { await T("#business-detail-body .business-owed-row", "r2 Project: tap who owes"); await sleep(900); await c.nav("more", "r2 tab: More (after loan)"); await sleep(500); }
  },
  demo: async (c) => {
    const { T, vis, p, s } = c;
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(500);
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await c.shot("demo0");
    c.log("demo-open", await p.locator("#business-demo-open").count(), await vis("#business-demo-open"), "first", await vis("#business-first-btn"));
    if (await p.locator("#business-demo-open").count()) { await s.holdReload(); await T("#business-demo-open", "r2 Companies: Try a company copy", { timeout: 15000 }); await s.releaseReload(); }
    await sleep(800);
  },
}});
