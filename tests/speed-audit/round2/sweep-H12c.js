// Lane H follow-up B: owner copy, one honest attempt each
const { run, sleep } = require("./sweep-H-lib");
const closeSheets = (p) => p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]):not(#app-confirm-backdrop) .currency-modal-close").forEach((b) => b.click())).catch(() => {});
run({ port: 4372, tag: "H12-owner4", sections: {
  saveLoading: async (c) => {
    const { T, p, s } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(800);
    await s.step("r2 Home: open an entry and submit at once (requestSubmit)", async (pg) => {
      await pg.locator("#entry-list .entry").nth(5).tap();
      await pg.evaluate(() => { const f = document.getElementById("entry-form"); f.requestSubmit(); });
    });
    await sleep(1500);
    c.log("loading class seen?");
  },
  leaving: async (c) => {
    const { T, vis, p, s } = c;
    await closeSheets(p);
    const pending = (o) => fetch(c.copy.base + "/__pending", { method: "POST", body: JSON.stringify(o) });
    for (const d of ["R2 lv one", "R2 lv two", "R2 lv three"]) await pending({ description: d, amount: 11, category: "Restaurants" });
    await c.nav("overview", "r2 tab: Overview"); await sleep(400);
    await c.nav("entries", "r2 tab: Home"); await sleep(1500);
    await p.evaluate(() => refreshHomeGlance_ && refreshHomeGlance_(true)).catch(() => {});
    await sleep(1500);
    if (await p.locator("#review-toggle[aria-expanded=true]").count() === 0) await T("#review-toggle", "r2 Home: open Needs review");
    await p.evaluate(() => { reviewShown_ = 1e6; applyReviewLimit_(); }); await sleep(600); await c.shot("lv");
    c.log("cards", await p.locator("#review-list .review-item").count(), await p.locator("#review-list .review-quick-confirm").count());
    const card = p.locator("#review-list .review-item:has(.review-quick-confirm)").first();
    c.log("lv card", await card.count(), await card.evaluate((e) => e.className + "|" + e.dataset.quick + "|" + e.querySelectorAll(".review-quick-confirm").length).catch(() => "none"));
    await card.scrollIntoViewIfNeeded().catch(() => {});
    await s.step("r2 Needs review: quick confirm, then a real tap on the leaving card", async (pg) => {
      await card.locator(".review-quick-confirm").click({ timeout: 4000 });
      await pg.waitForTimeout(100);
      const box = await pg.locator("#review-list .review-leaving").first().boundingBox();
      if (box) await pg.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    });
    await sleep(1500);
    for (let i = 0; i < 3 && await vis("#app-confirm-backdrop:not([hidden])"); i++) { await T("#app-confirm-ok", "r2 Needs review: answer"); await sleep(600); }
  },
  guard: async (c) => {
    const { T, TY, vis, p, s } = c;
    await closeSheets(p);
    await c.nav("budgets", "r2 tab: Budgets"); await sleep(1000);
    await T("#add-budget-btn", "r2 Budgets: tap +"); await sleep(700); await c.shot("bud");
    c.log("chips", await p.evaluate(() => [...document.querySelectorAll("#budget-modal-backdrop button, #budget-modal-backdrop .tag-chip")].filter((b) => b.checkVisibility()).slice(0, 12).map((b) => (b.id || b.className) + ":" + b.textContent.trim().slice(0, 12)).join(" | ")));
    const chip = p.locator("#budget-modal-backdrop .tag-chip").first();
    if (await chip.count()) await T((pg) => chip, "r2 Budget form: pick a category");
    await TY("#budget-amount", "500", "r2 Budget form: amount");
    await s.step("r2 Budget form: Save then a second click on the closed Save", async (pg) => {
      await pg.locator("#budget-save-btn").tap({ timeout: 4000 });
      await pg.waitForTimeout(150);
      await pg.evaluate(() => document.getElementById("budget-save-btn").click());
    });
    await sleep(1500);
  },
  menu: async (c) => {
    const { T, p, s } = c;
    await closeSheets(p);
    await c.nav("budgets", "r2 tab: Budgets"); await sleep(800);
    await T("#budgets-list .budget-row >> nth=1", "r2 Budgets: open a budget"); await sleep(900);
    await T("#drilldown-menu-btn", "r2 Budget detail: ⋯ menu"); await sleep(300);
    c.log("menu open", await p.evaluate(() => !document.getElementById("drilldown-menu").hidden));
    await s.step("r2 Budget detail: tap outside the menu (touch on the title)", async (pg) => { await pg.locator("#drilldown-title").first().tap({ timeout: 4000, force: true }); });
    c.log("menu open after", await p.evaluate(() => !document.getElementById("drilldown-menu").hidden));
  },
  tagRow: async (c) => {
    const { T, vis, p } = c;
    await closeSheets(p);
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await p.evaluate(() => document.querySelectorAll('[id$="back-btn"]').forEach((b) => { if (b.checkVisibility()) b.click(); })); await sleep(500);
    await T("#more-categories-btn", "r2 More: open Categories & tags"); await sleep(900);
    c.log("caps", await p.evaluate(() => JSON.stringify({ bulk: !!meta.capabilities.tagsBulkDelete, manage: !!meta.capabilities.tagsManage, entries: !!meta.capabilities.tagEntries })));
    await T("#tags-fold-toggle", "r2 Categories: open Tags"); await sleep(700);
    await T("#categories-edit-btn", "r2 Categories: pencil"); await sleep(600);
    c.log("rows", await p.locator("#tags-manage-list .recurring-row").count(), await p.locator("#tags-manage-list .friends-check").count());
    const n = await p.locator("#tags-manage-list .recurring-row").count();
    for (let i = 0; i < n; i++) { const r = p.locator("#tags-manage-list .recurring-row").nth(i); if (await r.locator(".friends-check").count()) { await T((pg) => r, "r2 Categories Edit: tap a tag row (ticks it)"); break; } }
  },
  method: async (c) => {
    const { T, vis, p, s } = c;
    await closeSheets(p);
    await c.nav("projections", "r2 tab: Projections"); await sleep(1500);
    await T("#projections-method-btn", "r2 Projections: Method button"); await sleep(700);
    c.log("btns", await p.evaluate(() => [...document.querySelectorAll("#pm-modal-backdrop-method button, .currency-modal-backdrop:not([hidden]) button")].filter((b) => b.checkVisibility()).map((b) => b.id + ":" + b.textContent.trim().slice(0, 16)).join(" | ")));
    if (await vis("#pmm-compare-btn")) { await T("#pmm-compare-btn", "r2 Method: run compare"); await sleep(1500); }
    await c.shot("mth");
    c.log("btns2", await p.evaluate(() => [...document.querySelectorAll(".currency-modal-backdrop:not([hidden]) button")].filter((b) => b.checkVisibility()).map((b) => b.id + ":" + b.className + ":" + b.textContent.trim().slice(0, 18)).join(" | ")));
    const use = p.locator(".currency-modal-backdrop:not([hidden]) button:has-text('Use'), .currency-modal-backdrop:not([hidden]) button:has-text('use')").first();
    if (await use.count()) await T((pg) => use, "r2 Method: use this method");
    await sleep(900);
  },
  planIncome: async (c) => {
    const { vis, p } = c;
    await closeSheets(p);
    c.log("plan income line", await p.locator("#projections-plan-income").count());
  },
}});
