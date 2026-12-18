// Lane H follow-up F: friend copy with teaching on: Home suggestion card, Bank emails pop-up
const { run, sleep } = require("./sweep-H-lib");
const closeSheets = (p) => p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]):not(#app-confirm-backdrop) .currency-modal-close").forEach((b) => b.click())).catch(() => {});
run({ port: 4372, tag: "H12-teach", copyName: "friend", open: { teach: true },
  after: async (c) => { const { T, vis, p } = c; await sleep(1500); await closeSheets(p); await sleep(700); if (await vis("#backend-update-close")) await T("#backend-update-close", "r2 Backend update bar: ✕ (teach copy)"); },
  sections: {
  suggest: async (c) => {
    const { T, vis, p } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(2500); await c.shot("s0");
    const txt = () => p.evaluate(() => (document.getElementById("home-suggest") || {}).textContent || "");
    c.log("suggest 1:", (await txt()).slice(0, 80));
    if (await vis("#home-suggest .home-suggest-x")) { await T("#home-suggest .home-suggest-x", "r2 Home: close the tip suggestion"); await sleep(600); }
    await p.evaluate(() => { if (typeof renderHomeSuggest_ === "function") renderHomeSuggest_(); }); await sleep(800);
    c.log("suggest 2:", (await txt()).slice(0, 80), "alt", await vis("#home-suggest .tip-invite-alt"));
    if (await vis("#home-suggest .tip-invite-alt")) { await T("#home-suggest .tip-invite-alt", "r2 Home: tip suggestion alt button"); await sleep(1500); await closeSheets(p); await c.nav("entries", "r2 tab: Home (back)"); await sleep(1500); }
    await p.evaluate(() => { if (typeof renderHomeSuggest_ === "function") renderHomeSuggest_(); }); await sleep(800);
    if (await vis("#home-suggest .tip-invite-go")) { await T("#home-suggest .tip-invite-go", "r2 Home: tip suggestion Go"); await sleep(1500); await closeSheets(p); }
  },
  bankPopup: async (c) => {
    const { T, vis, p } = c;
    await closeSheets(p);
    await c.nav("entries", "r2 tab: Home"); await sleep(600);
    await p.evaluate(() => { document.getElementById("bank-mail-modal-backdrop").hidden = false; }); await sleep(700);
    if (await vis("#bm-check-btn")) { await T("#bm-check-btn", "r2 Bank emails pop-up: Check now (opened by script)"); await sleep(1200); }
    c.log("popup bank rows", await p.locator("#bm-alerts .bm-bank").count());
    if (await p.locator("#bm-alerts .bm-bank summary").count()) { await T("#bm-alerts .bm-bank summary >> nth=0", "r2 Bank emails pop-up: expand a bank row"); await sleep(400); }
    if (await vis("#bm-alerts .bm-bank button.add-inline")) { await T("#bm-alerts .bm-bank button.add-inline >> nth=0", "r2 Bank emails pop-up: Teach the app my bank"); await sleep(800); await closeSheets(p); await sleep(500); }
    if (await vis("#bank-mail-close")) await T("#bank-mail-close", "r2 Bank emails pop-up: close with ✕");
  },
}});
