// Lane H part 11: global guard on a closed save button, budget menu outside tap
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4374, tag: "last", sections: {
  guard: async (c) => {
    const { T, TY, vis, p, s } = c;
    await c.nav("budgets", "r2 tab: Budgets"); await sleep(1000);
    await T("#add-budget-btn", "r2 Budgets: tap +"); await sleep(600);
    await T("#budget-category-chips .tag-chip >> nth=0, #budget-modal-backdrop .category-chip >> nth=0", "r2 Budget form: pick a category").catch(() => {});
    await TY("#budget-amount", "500", "r2 Budget form: amount").catch(() => {});
    await s.step("r2 Budget form: Save then a second click on the closed Save", async (pg) => {
      await pg.locator("#budget-save").tap();
      await pg.waitForTimeout(120);
      await pg.evaluate(() => document.getElementById("budget-save").click());
    });
    await sleep(1500);
  },
  menu: async (c) => {
    const { T, p, s } = c;
    await c.nav("budgets", "r2 tab: Budgets"); await sleep(800);
    await T("#budgets-list .budget-row >> nth=0", "r2 Budgets: open a budget"); await sleep(900);
    await T("#drilldown-menu-btn", "r2 Budget detail: ⋯ menu"); await sleep(300);
    await s.step("r2 Budget detail: tap outside the menu (real mouse click)", async (pg) => { await pg.mouse.click(30, 300); });
  },
}});
