// Lane H follow-up G: owner copy: range Clear, receipt photo + Read again, match words
const { run, sleep } = require("./sweep-H-lib");
const closeSheets = (p) => p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]):not(#app-confirm-backdrop) .currency-modal-close").forEach((b) => b.click())).catch(() => {});
run({ port: 4373, tag: "H12-misc", sections: {
  range: async (c) => {
    const { T, vis, p } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(600);
    await T("#entry-search", "r2 Home: tap the search box");
    await T('.search-fbtn-text[data-filter="period"]', "r2 Home search: open Dates");
    await T('#search-filters-body .search-pick-row[data-v="custom"]', "r2 Home search: Choose dates"); await sleep(500);
    c.log("date inputs", await p.evaluate(() => [...document.querySelectorAll("#search-filters-body input")].map((i) => i.id + ":" + i.type).join(",")));
    await T("#search-filters-body input[type=date] >> nth=0", "r2 Dates: tap the From box (opens the picker)"); await sleep(700); await c.shot("rng");
    c.log("range clear", await vis("#range-clear"));
    if (await vis("#range-grid button:not([disabled]), #range-grid .range-day")) await T("#range-grid button:not([disabled]) >> nth=10", "r2 Range: pick a day");
    if (await vis("#range-clear")) await T("#range-clear", "r2 Range: Clear");
    await closeSheets(p);
  },
  receipt: async (c) => {
    const { T, TY, vis, p, openPlus, PNG } = c;
    await openPlus();
    await T("#category-picker .category-tile:has-text('Restaurants')", "r2 + form: pick Restaurants");
    await TY("#amount", "90", "r2 + form: amount");
    // a real-looking receipt: render text in a div and take its picture
    const buf = await p.evaluate(async () => {
      const cv = document.createElement("canvas"); cv.width = 300; cv.height = 400; const g = cv.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, 300, 400); g.fillStyle = "#000"; g.font = "20px monospace";
      ["DEMO RESTAURANT", "Pasta        60.00", "Soda         30.00", "TOTAL        90.00"].forEach((t, i) => g.fillText(t, 10, 40 + i * 40));
      return cv.toDataURL("image/png").split(",")[1];
    });
    await T("#receipt-read-btn", "r2 + form: Read a receipt or payment");
    await c.X("r2 + form: choose a receipt photo", async (pg) => { await pg.locator("#receipt-read-input").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: Buffer.from(buf, "base64") }); }, { maxMs: 60000 });
    await sleep(1500); await c.shot("rcpt");
    c.log("receipt file kept?", await p.evaluate(() => !!receiptFormFile_));
    await closeSheets(p); await sleep(500);
    await T("#more-details-toggle", "r2 + form: open More details");
    await T("#split-toggle", "r2 + form: tick Split");
    await T("#split-friend-chips .tag-chip >> nth=2", "r2 split: pick a friend");
    await T("#split-items-tab", "r2 split: By items tab"); await sleep(900);
    c.log("again", await vis("#bill-photo-again"));
    if (await vis("#bill-photo-again")) await T("#bill-photo-again", "r2 Bill: Read again");
    await sleep(800);
  },
  words: async (c) => {
    const { T, TY, vis, p } = c;
    await closeSheets(p);
    await c.nav("more", "r2 tab: More"); await sleep(500);
    if (await vis("#more-recurring-btn")) await T("#more-recurring-btn", "r2 More: open Programmed items");
    await sleep(700);
    await T("#add-recurring-btn", "r2 Programmed: tap +"); await sleep(600);
    await TY("#recurring-desc", "R2 words test", "r2 Programmed form: name").catch(() => {});
    await TY("#recurring-amount", "20", "r2 Programmed form: amount");
    await T("#recurring-variable-toggle", "r2 Programmed form: tick amount changes each time"); await sleep(300);
    await T("#recurring-save-btn", "r2 Programmed form: Save (needs words)"); await sleep(800); await c.shot("words");
    c.log("words field", await vis("#recurring-match-words"));
    await TY("#recurring-match-words", "audit rent", "r2 Programmed form: type match words");
  },
}});
