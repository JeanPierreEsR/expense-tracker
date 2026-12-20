// Lane H part 2: Home, Edit mode, Needs review, exchange links
const { run, sleep } = require("./sweep-H-lib");
const NAV = (n) => `.nav-btn[data-screen="${n}"]`;
run({ port: 4371, tag: "home", sections: {
  norate: async (c) => {
    const { T, vis, shot } = c;
    await shot("home0");
    c.log("norate", await vis("#home-norate-btn"));
    if (await vis("#home-norate-btn")) await T("#home-norate-btn", "r2 Home: Add the rate (red card)");
    await sleep(500); await shot("norate");
  },
  suggest: async (c) => {
    const { T, vis, p } = c;
    c.log("suggest", await vis("#home-suggest"), await p.evaluate(() => (document.getElementById("home-suggest") || {}).innerHTML));
    if (await vis("#home-suggest .tip-invite-alt")) await T("#home-suggest .tip-invite-alt", "r2 Home: tip suggestion alt button");
    if (await vis("#home-suggest .tip-invite-go")) await T("#home-suggest .tip-invite-go", "r2 Home: tip suggestion Go");
    await c.closeAll();
    if (await vis("#home-suggest .home-suggest-x")) await T("#home-suggest .home-suggest-x", "r2 Home: close the tip suggestion");
  },
  keyboardCard: async (c) => {
    const { s, p, vis } = c;
    await c.nav("overview", "r2 tab: Overview");
    await sleep(800);
    for (const sel of [".ov-sum-tile.tappable", ".legend-row", "#loans-ov-card"]) {
      if (await p.locator(sel).first().count()) {
        await p.locator(sel).first().focus();
        await s.press("Enter", "r2 Overview: Enter on " + sel);
        await sleep(600); await c.closeAll(); await c.nav("overview", "r2 tab: Overview (back)");
      }
    }
    await c.nav("entries", "r2 tab: Home");
    await sleep(600);
    if (await p.locator(".home-card-tap").first().count()) { await p.locator(".home-card-tap").first().focus(); await s.press("Enter", "r2 Home: Enter on a card"); await sleep(600); await c.closeAll(); }
    // info button via keyboard
    await c.nav("overview", "r2 tab: Overview");
    if (await p.locator("button.info-btn:visible").first().count()) { await p.locator("button.info-btn:visible").first().focus(); await s.press("Enter", "r2 Overview: Enter on an info button"); await sleep(500); await c.closeAll(); }
  },
  editMode: async (c) => {
    const { T, vis, p, sleep } = c;
    await c.nav("entries", "r2 tab: Home");
    await T("#entries-edit-btn", "r2 Home: Edit pencil");
    await sleep(500); await c.shot("edit");
    c.log("edit review note", await vis("#entries-edit-review-note"));
    if (await vis("#entries-edit-review-note")) await T("#entries-edit-review-note", "r2 Home Edit: line saying items wait in Needs review");
    await T("#entries-edit-btn", "r2 Home: Edit off").catch(() => {});
  },
  bulkSplit: async (c) => {
    const { T, TY, vis, p } = c;
    await p.evaluate(() => { const d = document.getElementById("entries-done-btn"); if (d && d.checkVisibility()) d.click(); });
    await c.nav("entries", "r2 tab: Home");
    await c.shot("beforesearch");
    await T("#entries-edit-btn", "r2 Home: Edit pencil");
    c.log("rows", await p.locator("#entry-list .entry").count());
    const n = await p.locator("#entry-list .entry").count();
    for (const w of ["A", "B"]) await T((pg) => pg.locator("#entry-list .entry:has-text('Audit split way " + w + "')").first(), "r2 Home Edit: tick an entry");
    await T("#entries-change-selected-btn", "r2 Home Edit: Change selected");
    await sleep(500); await c.shot("change");
    const splitBtn = p.locator("button:has-text('Split'):visible").first();
    c.log("split btn", await splitBtn.count());
    if (await splitBtn.count()) await T((pg) => splitBtn, "r2 Home Edit: Split");
    await sleep(800); await c.shot("splitways");
    c.log("ways html", await p.evaluate(() => (document.getElementById("entries-bulk-split-ways") || {}).innerHTML.slice(0, 400)));
    await T("#entries-bulk-split-ways .split-way-row >> nth=0", "r2 Bulk split: tap a way row");
    await sleep(500); await c.shot("splitways2");
    for (const id of ["#entries-bulk-split-plus", "#entries-bulk-split-minus"]) if (await vis(id)) await T(id, "r2 Bulk split: " + id);
  },
}});
