// Gap agent B, plans leftovers (owner copy). Port 4332.
const { R, sleep, NAV, tools } = require("./gap-b-lib");
const note = (m) => console.log("[gap-b-plans] " + m);
(async () => {
  const copy = await R.startCopy({ agent: "gapbpl", copy: "owner", port: 4332 });
  try {
    const s = await R.open(copy);
    const p = s.page;
    const t = tools(s, note);
    const { T, TF, more, section, closeSheets, yes, no, has } = t;
    try {
      await s.start(); await s.exitTutorial();
      await section("link", async () => {
        await more();
        await T("#more-recurring-btn", "More: open Programmed items");
        await sleep(1500);
        const n = await p.locator("#screen-recurring .recurring-row").count();
        note("programmed rows: " + n);
        for (let i = 0; i < Math.min(n, 12); i++) {
          await s.tap((pg) => pg.locator("#screen-recurring .recurring-row").nth(i), `Programmed: open item ${i + 1} (find past entries)`);
          await T("#recurring-pay-toggle", "Programmed form: open Past payments");
          await T("#recurring-find-matches-btn", "Programmed form: Find past entries");
          await sleep(1200);
          if (await has("#recurring-link-list input[type=checkbox]")) {
            await s.step("Programmed form: tick a found entry", (pg) => pg.locator("#recurring-link-list input[type=checkbox]").first().setChecked(true, { force: true, timeout: 8000 }));
            await T("#recurring-link-selected-btn", "Programmed form: Link selected");
            await sleep(2500);
            break;
          }
          await closeSheets();
        }
        await closeSheets();
      });
      await section("bulk", async () => {
        await T("#recurring-edit-btn", "Programmed: Edit mode on (pencil)");
        await T("#recurring-selectall-btn", "Programmed edit bar: Select all");
        await T("#recurring-delete-selected-btn", "Programmed edit bar: Delete (all ticked)");
        await sleep(800);
        note("bulk stop visible: " + (await has("#recurring-bulk-stop")));
        await T("#recurring-bulk-stop", "Programmed bulk sheet: Stop them");
        await sleep(1500);
      });
    } finally { await s.done("gap-b-plans-owner"); }
  } finally { copy.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
