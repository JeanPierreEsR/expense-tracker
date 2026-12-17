// Lane H part 6: Programmed items leftovers
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4370, tag: "prog", sections: {
  paid: async (c) => {
    const { T, vis, p } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(800);
    await T("#expected-head", "r2 Home: open Programmed this month");
    await sleep(400);
    await T("#expected-recurring-groups .expected-recurring-summary >> nth=0", "r2 Home: open a group");
    const E = "#expected-recurring-groups .expected-recurring-editable[data-id]";
    c.log("paid btns", await p.locator(`${E} [data-act="paid"]`).count());
    await T(`${E} [data-act="paid"] >> nth=0`, "r2 Programmed: Mark as paid…");
    await sleep(900); await c.shot("paidpicker");
    if (await vis("#paid-picker-close")) await T("#paid-picker-close", "r2 Mark as paid: close with ✕");
    await sleep(600);
    await T(`${E} [data-act="paid"] >> nth=0`, "r2 Programmed: Mark as paid… (again)");
    await sleep(900);
    await T("#paid-new-save", "r2 Mark as paid: Not logged yet");
    await sleep(1200); await c.shot("notlogged");
    c.log("open", JSON.stringify(await c.anyOpen()));
  },
  list: async (c) => {
    const { T, TY, vis, p } = c;
    const shut = async () => { await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]):not(#app-confirm-backdrop) .currency-modal-close").forEach((b) => b.click())); await sleep(600); };
    await shut();
    await c.nav("more", "r2 tab: More"); await sleep(400);
    await T("#more-recurring-btn", "r2 More: open Programmed items");
    await sleep(800);
    const n = await p.locator("#screen-recurring .recurring-row").count();
    c.log("rows", n);
    // open first item, find matches, link
    for (let i = 0; i < Math.min(n, 6); i++) {
      await T((pg) => pg.locator("#screen-recurring .recurring-row").nth(i), `r2 Programmed: open item ${i}`);
      await sleep(600);
      if (await vis("#recurring-pay-toggle")) await T("#recurring-pay-toggle", "r2 Programmed form: open Past payments");
      if (await vis("#recurring-find-matches-btn")) {
        await T("#recurring-find-matches-btn", "r2 Programmed form: Find matching entries");
        await sleep(700);
        if (await vis("#recurring-link-list input[type=checkbox]")) {
          await T("#recurring-link-list input[type=checkbox] >> nth=0", "r2 Programmed form: tick a found entry");
          await T("#recurring-link-selected-btn", "r2 Programmed form: Link selected");
          await sleep(1000);
          await shut(); break;
        }
      }
      await shut();
    }
  },
  words: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(400);
    await T("#more-recurring-btn", "r2 More: open Programmed items");
    await sleep(600);
    await T("#add-recurring-btn", "r2 Programmed: tap +");
    await sleep(500);
    await TY("#recurring-amount", "20", "r2 Programmed form: amount").catch(() => {});
    await T("#recurring-variable-toggle", "r2 Programmed form: tick amount changes each time");
    await T("#recurring-save-btn", "r2 Programmed form: Save (needs words)");
    await sleep(600); await c.shot("words");
    await TY("#recurring-match-words", "audit rent", "r2 Programmed form: type match words");
  },
  bulk: async (c) => {
    const { T, vis, p } = c;
    const shut = async () => { await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]):not(#app-confirm-backdrop) .currency-modal-close").forEach((b) => b.click())); await sleep(600); };
    await shut();
    await c.nav("more", "r2 tab: More"); await sleep(400);
    await T("#more-recurring-btn", "r2 More: open Programmed items");
    await sleep(600);
    await T("#recurring-edit-btn, #recurring-edit", "r2 Programmed: pencil").catch(() => {});
    const n = await p.locator("#screen-recurring .recurring-row").count();
    for (let i = 0; i < Math.min(n, 8); i++) await T((pg) => pg.locator("#screen-recurring .recurring-row").nth(i), "r2 Programmed edit: tick a row");
    await T("#recurring-delete-selected-btn", "r2 Programmed edit: Delete (n)");
    await sleep(900); await c.shot("bulk");
    c.log("stop", await vis("#recurring-bulk-stop"));
    if (await vis("#recurring-bulk-stop")) { await T("#recurring-bulk-stop", "r2 Programmed bulk: Stop it"); await sleep(1000); }
  },
}});
