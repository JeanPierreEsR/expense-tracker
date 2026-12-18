// Round 2, lane LT, part J: What's new window dots, and the Bank-emails pop-up from Home's Getting started card (friend copy).
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-j", copy: "friend", port: 4384, env: { WHATS_NEW: "1" } });
  const s = await R.open(copy, { teach: true });
  const h = make(s, "J");
  const { p, T, TI, TY, X, look, stage, sleep, vis } = h;
  try {
    await s.start();
    await sleep(1500);
    if (await vis("#update-modal-backdrop:not([hidden])")) { await p.evaluate(() => { const x = document.querySelector("#update-modal-backdrop .currency-modal-close"); if (x) x.click(); }); await sleep(800); }
    for (let i = 0; i < 30 && !(await vis("#whats-new-backdrop:not([hidden])")); i++) await sleep(500);
    console.log("whats new open:", await vis("#whats-new-backdrop:not([hidden])"), "dots:", await p.locator("#whats-new-dots .whats-new-dot").count());
    await look("whats new", "#whats-new-backdrop");
    await stage("whatsnew", "entries", async () => {
      await T("#whats-new-dots .whats-new-dot >> nth=1", "r2 What's new: tap a dot");
      await sleep(600);
      await T("#whats-new-dots .whats-new-dot >> nth=0", "r2 What's new: tap the first dot");
    }, ONLY);
    await stage("bankmail", "entries", async () => {
      await h.closeAll("entries"); await sleep(800);
      await s.exitTutorial();
      await look("home", "#screen-entries");
      console.log("first steps:", await vis("#first-steps-card"));
      await T("#first-steps-card .first-step:has-text('bank'), #first-steps-card .first-step:has-text('mail')", "r2 Getting started: the bank emails step");
      await sleep(1000);
      await look("bm", "#bank-mail-modal-backdrop");
      await TI("#bm-copy-btn", "r2 Bank emails pop-up: Copy this address");
      await T("#bm-teach-btn", "r2 Bank emails pop-up: My bank isn't listed");
    }, ONLY);
  } finally {
    await s.done("r2-LT-j-friend-" + (process.env.TAG || "1")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
