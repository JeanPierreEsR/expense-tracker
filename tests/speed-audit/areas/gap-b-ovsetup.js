// Gap agent B, overview + setup leftovers. PHASE=ov|heals. Port 4332.
const { R, sleep, NAV, tools } = require("./gap-b-lib");
const note = (m) => console.log("[gap-b-ov] " + m);
const PHASES = (process.env.PHASE || "ov,heals").split(",");
async function withCopy(copyName, env, tag, fn) {
  const copy = await R.startCopy({ agent: "gapbo", copy: copyName, port: 4332, env });
  try {
    const s = await R.open(copy);
    const t = tools(s, note);
    try { await s.start(); await s.exitTutorial(); await fn(s, t, copy); } finally { await s.done("gap-b-" + tag); }
  } finally { copy.stop(); }
}
(async () => {
  if (PHASES.includes("ov")) await withCopy("owner", { ANNUAL_DEMO: "1" }, "ov-owner", async (s, t) => {
    const { p, T, TF, more, section, closeSheets, has } = t;
    await section("retry", async () => {
      await s.ctx.setOffline(true);
      await s.tap(NAV("overview"), "Tab: Overview (offline, first time)", { maxMs: 20000 });
      await s.ctx.setOffline(false);
      await T(".state-error-retry", "Overview: Try again (after a failed first load)");
      await sleep(2000);
    });
    await section("annual", async () => {
      for (const v of await p.evaluate(() => [...document.querySelectorAll("#ov-annual-views [data-view]")].map((b) => b.dataset.view))) await T(`#ov-annual-views [data-view="${v}"]`, "Overview: category view " + v);
    });
    await section("tabs", async () => {
      await more();
      await TF("#more-my-profile-btn", "More: open My profile");
      await TF("#tabs-toggle", "My profile: open My tabs");
      await s.step("My tabs: untick Budgets", (pg) => pg.locator('#tabs-list [data-tab-show="budgets"]').setChecked(false, { force: true, timeout: 8000 }));
      await sleep(800);
      await more();
      await T("#more-tab-budgets", "More: open Budgets from its row (tab removed from the bar)");
    });
    await section("proj", async () => {
      await s.tap(NAV("projections"), "Tab: Projections"); await s.exitTutorial(); await sleep(1500);
      await T("#projections-plan-income", "Projections: plan income button");
      await sleep(1500); await s.tap(NAV("projections"), "Tab: Projections (back)"); await sleep(1500);
      const n = await p.locator("#projections-categories-list .projection-row-expanded").count();
      note("projection categories: " + n);
      let gotExp = false, gotMeth = false;
      for (let i = 0; i < Math.min(n, 14) && !(gotExp && gotMeth); i++) {
        await s.tap((pg) => pg.locator("#projections-categories-list .projection-row-expanded").nth(i), `Projections: open category ${i + 1}`);
        await sleep(800);
        if (await has("#drilldown-projection-expected-row")) { await T("#drilldown-projection-expected-row", "Projection detail: Expected row"); gotExp = true; }
        if (await has("#drilldown-projection-method-btn")) {
          await T("#drilldown-projection-method-btn", "Projection detail: Change method"); gotMeth = true;
          await T("#pmm-close", "Projection detail method: close");
        }
        await T("#drilldown-projection-row", "Projection detail: tap the projected total (override)");
        await T("#projection-override-modal-close", "Override: close"); 
        await closeSheets();
      }
    });
  });
  if (PHASES.includes("heals")) await withCopy("friend", { HEALS_DEMO: "1" }, "heals-friend", async (s, t) => {
    const { p, T, closeSheets, has } = t;
    for (let i = 0; i < 20 && !(await has("#payor-merge-backdrop")); i++) await sleep(500);
    note("payor merge open: " + (await has("#payor-merge-backdrop")));
    await T("#payor-merge-list .type-tab[data-same='0']", "Payor merge: mark a person as different");
    await T("#payor-merge-save", "Payor merge: Save");
    await sleep(2000);
  });
})().catch((e) => { console.error(e); process.exit(1); });
