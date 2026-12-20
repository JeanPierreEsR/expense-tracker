// Round 2, lane LT, part C: Friends screen, load-failed retry (owner copy, AUDIT_STATES=1).
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-c", copy: "owner", port: 4383, env: { AUDIT_STATES: "1" } });
  const s = await R.open(copy);
  const h = make(s, "C");
  const { p, T, TI, TY, PK, X, look, stage, sleep, nav } = h;
  try {
    await s.start(); await s.exitTutorial(); await sleep(1500);

    await stage("loadfailed", "entries", async () => {
      // the Loans tab's FIRST load fails (the connection is cut), then the connection comes back
      await p.route("**/api**", (r) => { const b = r.request().postData() || ""; if (/getVersion|pingSession|reportPerf/.test(b)) return r.continue(); return r.abort("failed"); });
      await T(nav("loans"), "r2 Tab: Loans (first load, connection cut)");
      await sleep(1500);
      await look("loans failed", "#screen-loans");
      await p.unroute("**/api**");
      await T("#screen-loans .screen-load-failed .state-error-retry", "r2 Loans: Try again after a failed first load");
    }, ONLY);

    await stage("friends", "more", async () => {
      await T(nav("more"), "r2 Tab: More"); await s.exitTutorial();
      await T("#more-friends-btn", "r2 More: Friends");
      await sleep(1200);
      await T("#friends-list .recurring-row:has-text('Demo Owes me')", "r2 Friends: open Demo Owes me");
      await look("person", "#person-modal-backdrop");
      await T("#person-debts-btn", "r2 Friend window: Their debts");
      await sleep(1500);
      await h.closeAll("more");
      await T(nav("more"), "r2 Tab: More (again)");
      await sleep(800);
      if (!(await h.vis("#friends-edit-btn"))) { await T("#more-friends-btn", "r2 More: Friends (again)"); await sleep(1000); }
      await look("friends again", "#screen-friends");
      await T("#friends-edit-btn", "r2 Friends: Edit mode on");
      await sleep(500);
      await look("friends edit", "#screen-friends");
      await T("#friends-hidden-list .friends-hidden-row >> nth=0", "r2 Friends: tick a hidden friend");
      await T("#friends-done-btn", "r2 Friends: Done");
      await T("#friends-back-btn", "r2 Friends: Back");
    }, ONLY);
  } finally {
    await s.done("r2-LT-c-owner-" + (process.env.TAG || "1")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
