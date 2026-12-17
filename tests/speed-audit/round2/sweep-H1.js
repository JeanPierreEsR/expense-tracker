// Lane H part 1: the "+" form extras
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4370, tag: "plus", sections: {
  categorizeLater: async (c) => {
    const { T, PK, openPlus, optByText, p } = c;
    await openPlus();
    await T("#category-picker .category-tile:has-text('later')", "r2 + form: Categorize later");
    const t = await optByText("#category", "Travel");
    await PK("#category", t || (await c.optVal("#category", 1)), "r2 + form: pick Travel in the plain category box");
    await c.cancelPlus("r2 + form: Cancel");
  },
  payee: async (c) => {
    const { T, TY, openPlus, p, vis } = c;
    await openPlus();
    await T("#category-picker .category-tile >> nth=0", "r2 + form: pick first category");
    await TY("#description", "Zzz Audit Bakery", "r2 + form: type a habit payee");
    await p.locator("#description").blur();
    await sleep(900);
    c.log("payee suggest visible:", await vis("#payee-suggest-apply"));
    await c.shot("payee");
    if (await vis("#payee-suggest-apply")) await T("#payee-suggest-apply", "r2 + form: payee suggestion Do that");
    await c.cancelPlus("r2 + form: Cancel");
  },
  groupSplit: async (c) => {
    const { T, TY, openPlus, p, vis } = c;
    await openPlus();
    await T("#category-picker .category-tile:has-text('Restaurants')", "r2 + form: pick Restaurants");
    await TY("#amount", "90", "r2 + form: amount");
    await T("#more-details-toggle", "r2 + form: open More details");
    await T("#split-toggle", "r2 + form: tick Split");
    await c.shot("split");
    const chips = await p.evaluate(() => [...document.querySelectorAll("#split-friend-chips button, #split-friend-chips .tag-chip")].map((e) => e.className + ":" + e.textContent.trim().slice(0, 20)));
    c.log("chips", JSON.stringify(chips));
    const g = p.locator("#split-friend-chips .tag-chip:has-text('👥'), #split-friend-chips .tag-chip.group, #split-friend-chips [data-group]").first();
    if (await g.count()) await T((pg) => g, "r2 split: tap the group chip");
    await sleep(500);
    c.log("group size visible", await vis("#split-group-size"));
    if (await vis("#split-group-size")) {
      await T("#split-group-plus", "r2 split: group + one person");
      await T("#split-group-minus", "r2 split: group - one person");
      await TY("#split-group-count", "4", "r2 split: type head-count");
      await T("#split-group-minus", "r2 split: group - (again)");
      await c.X("r2 split: leave the head-count box (change)", async (pg) => { await pg.locator("#split-group-count").fill("5"); await pg.locator("#split-group-count").dispatchEvent("change"); await pg.locator("#split-group-count").blur(); });
    }
    await c.cancelPlus("r2 + form: Cancel");
  },
}});
