// Round 2, lane LT, part E: owner copy: welcome preview (business buttons, Exit), What's new dots.
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-e", copy: "owner", port: 4380, env: { AUDIT_STATES: "1" } });
  const s = await R.open(copy, { teach: true });
  const h = make(s, "E");
  const { p, T, TI, TY, PK, X, look, stage, sleep, nav, vis } = h;
  try {
    await s.start(); await sleep(2000);
    await s.exitTutorial();
    await h.closeAll("entries");
    await stage("preview", "more", async () => {
      await T(nav("more"), "r2 Tab: More"); await s.exitTutorial();
      await T("#more-preview-welcome-btn", "r2 More: Preview the welcome flow");
      await sleep(1000);
      await look("preview step1", "#welcome-overlay");
      await T("#welcome-continue-btn", "r2 Welcome preview 1: Next");
      await sleep(1000);
      await look("preview step2", "#welcome-overlay");
      await T("[data-welcome-business]:not(.active) >> nth=0", "r2 Welcome preview 2: Business yes/no");
      await T("[data-welcome-business]:not(.active) >> nth=0", "r2 Welcome preview 2: Business yes/no (again)");
      await look("preview after business", "#welcome-overlay");
      await s.holdReload();
      await T("#welcome-preview-exit", "r2 Welcome preview: Exit (the app reloads)");
      await s.releaseReload();
    }, ONLY);
  } finally {
    await s.done("r2-LT-e-owner-" + (process.env.TAG || "1")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
