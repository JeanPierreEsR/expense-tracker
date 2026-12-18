// Lane H follow-up D: payors copy (owner) and empty copy with the Business pack
const { run, sleep } = require("./sweep-H-lib");
const which = process.env.WHICH || "payors";
if (which === "payors") run({ port: 4373, tag: "H12-payors", env: { AUDIT_STATES: "1,payors" }, after: async () => {}, sections: {
  payors: async (c) => {
    const { T, vis, p } = c;
    await sleep(2500); await c.shot("payors0");
    c.log("sheet", await vis("#payor-merge-list"), await p.locator("#payor-merge-list .payor-merge-tabs button").count());
    if (await p.locator("#payor-merge-list .payor-merge-tabs button").count()) {
      await T("#payor-merge-list .payor-merge-tabs button >> nth=0", "r2 People one list: Same person / Different");
      await T("#payor-merge-list .payor-merge-tabs button >> nth=1", "r2 People one list: other choice");
      await T("#payor-merge-save", "r2 People one list: Done"); await sleep(1500);
    }
  } } });
else run({ port: 4374, tag: "H12-empty", copyName: "empty", env: { BUBBLE_EXTRAS: "1", AUDIT_STATES: undefined }, sections: {
  first: async (c) => {
    const { T, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(600); await c.shot("e0");
    c.log("biz row", await vis("#more-business-btn"));
    await T("#more-business-btn", "r2 More: open Companies & projects"); await sleep(1200); await c.shot("e1");
    c.log("first", await vis("#business-first-btn"), "demo", await vis("#business-demo-open"));
    if (await vis("#business-first-btn")) { await T("#business-first-btn", "r2 Companies: Set up my first company"); await sleep(900); }
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click()));
  } } });
