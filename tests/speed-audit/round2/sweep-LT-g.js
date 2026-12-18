// Round 2, lane LT, part G: pop-up tip bubble buttons and the "In my budgets" guide (owner copy). Bubbles are opened by script.
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-g", copy: "owner", port: 4381, env: { BUBBLE_EXTRAS: "1", ANNUAL_DEMO: "1", POP_MONTH_OLD: "1" } });
  const s = await R.open(copy, { teach: true });
  const h = make(s, "G");
  const { p, T, TI, TY, PK, X, look, stage, sleep, nav, vis } = h;
  const bubble = (act) => p.evaluate((act) => {
    const el = document.getElementById("add-budget-btn") || document.querySelector(".nav-btn[data-screen=budgets]");
    const tip = { key: "audit-" + Math.random(), text: "Audit bubble (opened by script)" };
    if (act) { const t = (meta.trips || [])[0]; tip.act = { label: "Show me", run: () => startTripBudgetsGuide_(t.id, null) }; }
    popTipShowNow_(tip, el);
  }, act);
  try {
    await s.start(); await sleep(2500); await s.exitTutorial();
    await T(nav("budgets"), "r2 Tab: Budgets"); await s.exitTutorial(); await sleep(2000);
    console.log("bubble open at start:", await vis(".pop-tip"));
    await stage("gotit", "budgets", async () => {
      if (await vis(".pop-tip .pop-tip-ok")) await T(".pop-tip .pop-tip-ok", "r2 Bubble: Got it (natural bubble)");
      await bubble(false); await sleep(600);
      await T(".pop-tip .pop-tip-ok", "r2 Bubble: Got it (opened by script)");
    }, ONLY);
    await stage("act", "budgets", async () => {
      await bubble(true); await sleep(600);
      await T(".pop-tip .pop-tip-act", "r2 Bubble: action button 'Show me' (opened by script; runs the In my budgets guide)");
      await sleep(2500);
      await look("guide", "#trip-modal-backdrop");
      console.log("spot running:", await p.evaluate(() => Spotlight.isRunning()), "trip open:", await vis("#trip-modal-backdrop"), "inbudgets:", await vis("#trip-inbudgets-field"));
      await X("r2 In my budgets guide: Save on the trip form (click sent by script: the walkthrough's dim blocks a real tap outside its lit part)", async (pg) => { await pg.evaluate(() => document.getElementById("trip-save-btn").click()); });
      await sleep(2500);
      console.log("trip save btn:", await p.evaluate(() => { const b = document.getElementById("trip-save-btn"); return b ? [b.disabled, b.hidden, b.type, b.checkVisibility()].join() : "none"; }), "rows:", JSON.stringify(s.rows.slice(-1)[0].calls), s.rows.slice(-1)[0].failed);
      await s.exitTutorial();
    }, ONLY);
  } finally {
    await s.done("r2-LT-g-owner-" + (process.env.TAG || "1")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
