// Lane H part 4: trips (Demo Beach weekend)
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4373, tag: "trips", sections: {
  trip: async (c) => {
    const { T, vis, p, s, PK, optVal } = c;
    const shut = async () => { await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]):not(#app-confirm-backdrop) .currency-modal-close").forEach((b) => b.click())); await sleep(600); };
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await T("#more-trips-btn", "r2 More: open Trips & events");
    await T("#trips-list .recurring-row:has-text('Demo Beach')", "r2 Trips: open Demo Beach weekend");
    await sleep(900); await c.shot("trip");
    if ((await c.anyOpen()).length) { await T(".currency-modal-backdrop:not([hidden]) .currency-modal-close", "r2 Trip: close the rate window that came by itself"); await sleep(600); }
    await T("#trip-detail-missing-rates .add-inline", "r2 Trip: Set the rate");
    await sleep(700); await shut();
    c.log("missing rates", await vis("#trip-detail-missing-rates .add-inline"), "unlinked", await vis("#trip-detail-unlinked button.add-inline"), "settle", await vis("#trip-group-settle-btn"));
    // group settle currency
    if (await vis("#trip-group-settle-btn")) {
      await T("#trip-group-settle-btn", "r2 Trip: Settle the group");
      await sleep(600); await c.shot("settle");
      const opts = await p.evaluate(() => [...document.querySelectorAll("#trip-group-cur option")].map((o) => o.value));
      c.log("settle currencies", JSON.stringify(opts));
      if (opts.length > 1) await PK("#trip-group-cur", opts[1], "r2 Trip settle: pick another currency");
      await shut();
    }
    // Add to trip
    if (await vis("#trip-detail-unlinked button.add-inline")) { await T("#trip-detail-unlinked button.add-inline", "r2 Trip: Add to trip (payment not in the trip)"); await sleep(1500); }
    // Edit mode: tick a row, bulk split ±
    await T("#trip-entries-edit-btn", "r2 Trip: Edit pencil");
    await T("#trip-detail-entries .entry >> nth=0", "r2 Trip Edit: tap a row (ticks it)");
    await T("#trip-detail-entries .entry >> nth=1", "r2 Trip Edit: tap a second row");
    await T("#entries-change-selected-btn", "r2 Trip Edit: Change selected");
    await sleep(500);
    const splitBtn = p.locator("button:has-text('Split'):visible").first();
    if (await splitBtn.count()) await T((pg) => splitBtn, "r2 Trip Edit: Split");
    await sleep(700); await c.shot("tripsplit");
    const g = p.locator("#entries-bulk-split-chips .tag-chip:has-text('👥'), #entries-bulk-split-chips button:has-text('👥'), .currency-modal-backdrop:not([hidden]) .tag-chip:has-text('👥')").first();
    c.log("group chip", await g.count());
    if (await g.count()) await T((pg) => g, "r2 Bulk split: tap the group chip");
    await sleep(500);
    for (const id of ["#entries-bulk-split-minus", "#entries-bulk-split-plus"]) if (await vis(id)) await T(id, "r2 Bulk split (trip): " + id);
    await shut();
    await p.evaluate(() => { const d = document.getElementById("trip-entries-done-btn"); if (d && d.checkVisibility()) d.click(); });
    await sleep(500);
  },
}});
