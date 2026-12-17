// Lane H part 5: "+" form leftovers (company, IGV, expected payment, listed price, bill), charges list, date range
const { run, sleep } = require("./sweep-H-lib");
const lastOpt = (p, sel, re) => p.evaluate(([sel, re]) => { const o = [...document.querySelectorAll(sel + " option")].find((x) => new RegExp(re, "i").test(x.textContent)); return o ? o.value : ""; }, [sel, re]);
run({ port: 4374, tag: "form2", sections: {
  business: async (c) => {
    const { T, TY, PK, openPlus, vis, p, optByText } = c;
    await openPlus();
    await T("#category-picker .category-tile:has-text('Restaurants')", "r2 + form: pick Restaurants");
    await TY("#amount", "118", "r2 + form: amount");
    await T("#more-details-toggle", "r2 + form: open More details");
    c.log("company/project/business", await vis("#entry-company"), await vis("#entry-project"), await vis("#entry-business"));
    const studio = await optByText("#entry-business", "Studio");
    c.log("opts", await p.evaluate(() => [...document.querySelectorAll("#entry-business option")].map((o) => o.value + "=" + o.textContent.trim()).join(" | ")));
    if (await vis("#entry-company")) await PK("#entry-company", await c.optVal("#entry-company", 0), "r2 + form: pick a company");
    if (await vis("#entry-project")) await PK("#entry-project", await c.optVal("#entry-project", 0), "r2 + form: pick a project");
    const comps = await p.evaluate(() => [...document.querySelectorAll("#entry-business option")].map((o) => o.value).filter((v) => /^[cp]:/.test(v)));
    for (const v of comps) { await PK("#entry-business", v, "r2 + form: pick a company / project"); await sleep(400); if (await vis("#igv-toggle")) break; }
    await sleep(300); await c.shot("igv");
    c.log("igv", await vis("#igv-toggle"));
    if (await vis("#igv-toggle")) { await T("#igv-toggle", "r2 + form: tick IGV"); await TY("#igv-amount", "18", "r2 + form: type the IGV amount"); }
    await c.cancelPlus("r2 + form: Cancel");
  },
  expected: async (c) => {
    const { T, TY, PK, openPlus, vis, p, optByText } = c;
    await openPlus();
    await T(c.TAB("income"), "r2 + form: Income tab");
    await T("#category-picker .category-tile >> nth=0", "r2 + form: pick an income category");
    await TY("#amount", "500", "r2 + form: amount");
    await T("#more-details-toggle", "r2 + form: open More details");
    const h1 = await optByText("#entry-business", "House 1");
    if (h1) await PK("#entry-business", h1, "r2 + form: pick Demo House 1");
    await sleep(600); await c.shot("expected");
    c.log("expected", await vis("#entry-expected"), await p.evaluate(() => [...document.querySelectorAll("#entry-expected option")].map((o) => o.value).join(",")));
    if (await vis("#entry-expected")) { const v = await p.evaluate(() => { const o = [...document.querySelectorAll("#entry-expected option")].filter((x) => x.value); return o.length ? o[0].value : ""; }); if (v) await PK("#entry-expected", v, "r2 + form: pick the expected payment"); }
    await c.cancelPlus("r2 + form: Cancel");
  },
  listed: async (c) => {
    const { T, TY, PK, openPlus, vis, p, optByText } = c;
    await openPlus();
    await T("#category-picker .category-tile:has-text('Restaurants')", "r2 + form: pick Restaurants");
    await TY("#amount", "30", "r2 + form: amount");
    const md = await optByText("#payment_method", "BCP soles");
    if (md) await PK("#payment_method", md, "r2 + form: pick an account with a currency list");
    await sleep(500); await c.shot("listed");
    c.log("charge-open", await vis("#charge-open"));
    if (await vis("#charge-open")) { await T("#charge-open", "r2 + form: Add the listed price"); await sleep(400); await T("#charge-remove", "r2 + form: remove the listed price"); }
    await c.cancelPlus("r2 + form: Cancel");
  },
  bill: async (c) => {
    const { T, TY, openPlus, vis, p, s, PNG } = c;
    await openPlus();
    await T("#category-picker .category-tile:has-text('Restaurants')", "r2 + form: pick Restaurants");
    await TY("#amount", "90", "r2 + form: amount");
    await T("#more-details-toggle", "r2 + form: open More details");
    await T("#split-toggle", "r2 + form: tick Split");
    await T("#split-friend-chips .tag-chip >> nth=2", "r2 split: pick a friend");
    await T("#receipt-read-btn", "r2 + form: Read a receipt or payment").catch(() => {});
    await c.X("r2 + form: choose a receipt photo", async (pg) => { await pg.locator("#receipt-read-input").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: PNG }); }, { maxMs: 60000 });
    await sleep(800);
    await p.evaluate(() => { document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => { if (!b.closest("#edit-entry-modal-backdrop")) b.click(); }); });
    await sleep(600);
    await T("#split-items-tab", "r2 split: By items tab");
    await sleep(800); await c.shot("bill");
    c.log("again", await vis("#bill-photo-again"));
    if (await vis("#bill-photo-again")) await T("#bill-photo-again", "r2 Bill: Read again");
    await sleep(800);
    await c.TY("#bill-total", "90", "r2 Bill: type the total");
    await T("#bill-add-item", "r2 Bill: Add item");
    await c.TY("#bill-items .bill-item-name >> nth=0", "Pasta", "r2 Bill: item name");
    await c.TY("#bill-items .bill-item-price >> nth=0", "90", "r2 Bill: item price");
    await T("#bill-items .bill-item >> nth=0 >> .tag-chip >> nth=0", "r2 Bill: item Everyone");
    await T("#bill-apply", "r2 Bill: Use this split");
    await sleep(1000); await c.shot("bill2");
    c.log("bill line visible", await vis("#split-bill-line"));
    if (await vis("#split-bill-line")) { await p.locator("#split-bill-line").focus(); await s.press("Enter", "r2 split: Enter on the bill line"); await sleep(700); }
  },
  charges: async (c) => {
    const { T, PK, vis, p } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(800);
    await T("#home-charges", "r2 Home: open Charges to fill in");
    await sleep(600); await c.shot("charges");
    const cur = p.locator("#charges-list .charge-line-cur").first();
    c.log("cur", await cur.count());
    if (await cur.count()) { const o = await p.evaluate(() => [...document.querySelector("#charges-list .charge-line-cur").options].map((x) => x.value)); await PK("#charges-list .charge-line-cur", o.find((v) => v !== "PEN") || o[0], "r2 Charges: pick another currency"); }
    if (await p.locator("#charges-list .charge-delete").count()) { await T("#charges-list .charge-delete", "r2 Charges: Delete a line"); await sleep(500); if (await vis("#app-confirm-backdrop:not([hidden])")) await T("#app-confirm-ok", "r2 Charges: yes delete"); }
  },
  range: async (c) => {
    const { T, vis, p } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(600);
    await T("#entry-search", "r2 Home: tap the search box");
    await T('.search-fbtn-text[data-filter="period"]', "r2 Home search: open period");
    await T('#search-filters-body .search-pick-row[data-v="custom"]', "r2 Home search: choose dates");
    await sleep(500); await c.shot("range");
    if (await vis("#range-clear")) await T("#range-clear", "r2 Range: Clear");
    await sleep(500);
  },
}});
