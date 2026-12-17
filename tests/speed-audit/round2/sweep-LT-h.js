// Round 2, lane LT, part H: real tutorials on a brand-new copy (empty, REAL_NEW=1): Needs review, first "+", transfer, stuck link.
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-h", copy: "empty", port: 4382, env: { REAL_NEW: "1" } });
  const s = await R.open(copy, { teach: true });
  const h = make(s, "H");
  const { p, T, TI, TY, PK, X, look, stage, sleep, nav, vis } = h;
  const pending = (o) => fetch(copy.base + "/__pending", { method: "POST", body: JSON.stringify(o) }).then((r) => r.json());
  const spot = () => p.evaluate(() => Spotlight.isRunning());
  try {
    await s.start(); await sleep(2500);
    // close the "update ready" / any window
    await h.closeAll("entries");
    await pending({ description: "Audit coffee", amount: 12, category: "Restaurants" });
    await pending({ description: "Audit taxi", amount: 18, category: "Transport" });
    await s.reload(); await sleep(2500);
    await look("home", "#screen-entries");
    await stage("guided", "entries", async () => {
      await s.exitTutorial(); await sleep(500);
      await T("#fab-new-entry", "r2 Home: open the + form (first entry tutorial)");
      await sleep(2500);
      console.log("spot running:", await spot());
      for (let k = 0; k < 6; k++) {
        const txt = await p.evaluate(() => { const g = document.querySelector(".spot-go"); return (document.querySelector(".spot-text") || {}).textContent + " | go:" + (g && !g.hidden ? g.textContent : "-"); }).catch(() => "none");
        console.log("STEP", k, txt);
        if (/go:-$/.test(txt) || txt === "none") break;
        await T(".spot-go", "r2 Real tutorial: its own button (step " + k + ")");
        await sleep(1200);
      }
      const ok = await p.waitForFunction(() => { const b = document.querySelector(".spot-stuck"); return b && !b.hidden && b.checkVisibility(); }, null, { timeout: 40000 }).then(() => true, () => false);
      console.log("stuck link shown:", ok);
      if (ok) await T(".spot-stuck", "r2 Real tutorial: Skip this step (after 25 s)");
      await sleep(800);
      await s.exitTutorial();
    }, ONLY);

    await stage("transfer", "entries", async () => {
      await T("#fab-new-entry", "r2 Home: open the + form (again)");
      await sleep(1000); await s.exitTutorial();
      await T('#entry-type-tabs .type-tab[data-type="transfer"]', "r2 + form: Transfer tab (its tutorial is offered)");
      await sleep(1500);
      await look("transfer offer", "#entry-modal-backdrop");
      console.log("bubble:", await vis(".pop-tip"), await p.evaluate(() => (document.querySelector(".pop-tip") || {}).innerText));
      await TI(".pop-tip .pop-tip-ok", "r2 Transfer: 'Guide me' on the bubble");
      await sleep(1500);
      console.log("spot running:", await spot());
      await p.evaluate(() => { window.__sub = 0; document.getElementById("entry-form").addEventListener("submit", () => window.__sub++, true); document.getElementById("submit-btn").focus(); });
      await p.locator("#amount").fill("5").catch(() => {});
      await X("r2 + form: Save entry while the transfer tutorial runs (click sent by script: the walkthrough's dim blocks a real tap outside its lit part)", async (pg) => { await pg.evaluate(() => document.getElementById("entry-form").dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }))); });
      await sleep(1500);
      console.log("SUBMITS seen:", await p.evaluate(() => window.__sub), "spot running:", await spot());
    }, ONLY);

    await stage("review", "entries", async () => {
      await s.exitTutorial(); await h.closeAll("entries"); await sleep(500);
      await T("#review-toggle", "r2 Home: open Needs review (its real tutorial starts)");
      await sleep(2500);
      const state = () => p.evaluate(() => { const g = document.querySelector(".spot-go"); const t = document.querySelector(".spot-text"); return t ? t.textContent.slice(0, 70) + " | go:" + (g && !g.hidden ? g.textContent : "-") : "none"; }).catch(() => "none");
      let txt = await state(); console.log("STEP intro", txt);
      if (/go:Start/.test(txt)) { await T(".spot-go", "r2 Real tutorial: Start"); await sleep(1200); }
      await T("#review-list .review-item-top >> nth=0", "r2 Needs review: tap the item (tutorial step)");
      await sleep(1200);
      for (let k = 0; k < 8; k++) {
        txt = await state(); console.log("STEP", k, txt);
        if (txt === "none") break;
        if (!/go:-$/.test(txt)) { await T(".spot-go", "r2 Real tutorial: its own button (review step " + k + ")"); await sleep(1200); continue; }
        if (/More actions|more actions|actions/i.test(txt) || k >= 2) {
          const ok = await p.waitForFunction(() => { const b = document.querySelector(".spot-stuck"); return b && !b.hidden && b.checkVisibility(); }, null, { timeout: 30000 }).then(() => true, () => false);
          console.log("stuck link shown:", ok);
          if (ok) { await T(".spot-stuck", "r2 Real tutorial: Skip this step (after 25 s)"); await sleep(800); }
          break;
        }
        break;
      }
      await s.exitTutorial();
      await TI("#review-list .review-more-actions", "r2 Needs review: More actions");
      await sleep(500);
      await p.evaluate(() => { reviewDecideOn_ = true; });
      await T("#review-list .review-item-secondary-actions button >> nth=0", "r2 Needs review: a conversion button (tutorial on its last step; set by script)");
      await sleep(1500);
    }, ONLY);
  } finally {
    await s.done("r2-LT-h-empty-" + (process.env.TAG || "1")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
