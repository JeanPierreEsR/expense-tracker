// Lane M, part 4: Tidy my history, Annual clean-up card, moving/joining accounts, Recently deleted, balance-from-statement buttons.
const { begin, sleep } = require("./sweep-M-lib");
(async () => {
  const t = await begin("M4-tidy", "owner", 4378, { ANNUAL_DEMO: "1" });
  const { s, p, V, vis, tap, maybe, dump, shot, guard, home, openMyData, confirm, goMore } = t;
  const grp = (txt) => (pg) => pg.locator("#tidy-list .tidy-group", { hasText: txt }).first();
  const acct = async (name, label) => { await goMore(); await sleep(300); for (let i = 0; i < 4 && !(await vis("#more-accounts-btn")); i++) { await p.locator(".screen:not([hidden]) .back-btn").first().click({ timeout: 2000 }).catch(() => {}); await sleep(400); } await tap("#more-accounts-btn", "More: open Accounts"); await sleep(500); await s.tap((pg) => pg.locator("#accounts-list .recurring-row", { hasText: name }).first(), label); await sleep(500); };
  try {
    await s.start(); await s.reload();
    await guard("tidy", async () => {
      await openMyData(); await tap("#data-tidy-btn", "My data: open Tidy my history"); await sleep(1500); await dump("#screen-tidy"); await shot("tidy");
      await s.tap((pg) => grp("MARIA PEREZ")(pg).locator(".tidy-lines"), "Tidy: show the lines of the person group");
      await s.tap((pg) => grp("MARIA PEREZ")(pg).locator(".tidy-open-entry").first(), "Tidy: Open the entry (money paid to a person)"); await sleep(600);
      await maybe("#edit-entry-modal-close", "Tidy: close the entry"); await sleep(400);
      await maybe("#tidy-apply-all-btn", "Tidy: Apply all N suggestions"); await sleep(500); await confirm("Tidy: confirm Apply all"); await sleep(2000); await shot("tidy2"); await dump("#screen-tidy");
    });
    await guard("annual", async () => {
      await dump("#annualcu-list"); await shot("annual");
      await s.tap((pg) => pg.locator("#annualcu-list .tidy-group").first().locator(".tidy-name, .tidy-title, strong").first(), "Annual clean-up: tap inside a group row").catch(() => t.missing.push("annual row tap"));
      await maybe("#annualcu-list .tidy-lines", "Annual clean-up: Show the lines");
      await maybe("#annualcu-list .tidy-lines", "Annual clean-up: hide the lines");
      for (let k = 0; k < 5; k++) {
        if (!(await vis("#annualcu-list select.tidy-select"))) break;
        await s.pick(V("#annualcu-list select.tidy-select"), { index: 2 }, "Annual clean-up: pick a category for a group");
        await maybe("#annualcu-list .tidy-apply", "Annual clean-up: Apply on one group"); await sleep(1800);
        if (k === 0) { await maybe("#annualcu-list .annualcu-undo", "Annual clean-up: Undo a moved group"); await sleep(1800); }
      }
      await sleep(500); await shot("annual3"); await dump("#annualcu-card");
      await maybe("#annualcu-apply-all-btn", "Annual clean-up: Apply all suggestions"); await sleep(500); await confirm("Annual clean-up: confirm Apply all"); await sleep(2000);
      await maybe("#annualcu-finish-btn", "Annual clean-up: Finish"); await sleep(500); await confirm("Annual clean-up: confirm Finish"); await sleep(1500);
      await maybe("#tidy-back-btn", "Tidy: Back to My data");
    });
    await guard("bulk", async () => {
      // two bulk deletes from Home so there are batches
      for (let k = 0; k < 2; k++) {
        await home(); await tap('.nav-btn[data-screen="entries"]', "Tab: Home");
        await maybe("#entries-edit-btn", "Home: turn on Edit");
        await s.tap((pg) => pg.locator("input.friends-check").locator("visible=true").nth(0), "Home Edit: tick an entry", { force: true }).catch(() => t.missing.push("tick1"));
        await s.tap((pg) => pg.locator("input.friends-check").locator("visible=true").nth(1), "Home Edit: tick a second entry", { force: true }).catch(() => t.missing.push("tick2"));
        await maybe("#entries-delete-selected-btn:not([disabled])", "Home Edit: Delete (n)"); await sleep(500);
        await maybe("#entries-bulk-go", "Delete sheet: Delete (n)"); await confirm("Delete sheet: confirm"); await sleep(3000);
        await maybe("#entries-done-btn", "Home Edit: Done");
      }
    });
    await guard("moves", async () => {
      await home();
      await acct("Audit BCP soles", "Accounts: open Audit BCP soles");
      await maybe("#pm-move-btn", "Account: Move or join with another account"); await sleep(500);
      if (await vis("#move-to")) { const o = await p.locator("#move-to option").evaluateAll((x) => x.map((y) => [y.value, y.textContent])); const v = o.find((x) => /BCP dollars/.test(x[1])); await s.pick("#move-to", "__more__", "Move: pick More… in the account box"); await sleep(800); await dump("body"); await shot("movemore"); await s.tap((pg) => pg.locator(".currency-modal-backdrop:not([hidden]), .screen:not([hidden])").locator("button, li, .recurring-row, label", { hasText: "Audit BCP dollars" }).locator("visible=true").first(), "Move: choose Audit BCP dollars on the full list").catch((e) => t.missing.push("pick dollars " + e.message.slice(0, 50))); }
      await sleep(600); await dump("#move-modal-backdrop"); await shot("move1");
      await maybe("#move-summary", "Move: tap the preview text");
      await maybe("#move-merge", "Move: tick Join them into one account");
      await maybe("#move-merge", "Move: untick Join");
      await maybe("#move-old-bank", "Move: tap the old-bank box");
      await maybe("#move-modal-close", "Move: close the sheet");
      await sleep(500); await maybe("#pm-modal-close", "Account: close"); await sleep(400);
      await home();
      await acct("Audit old savings", "Accounts: open Audit old savings");
      await maybe("#pm-move-btn", "Account: Move or join (old savings)"); await sleep(500);
      if (await vis("#move-to")) { const o = await p.locator("#move-to option").evaluateAll((x) => x.map((y) => [y.value, y.textContent])); const v = o.find((x) => /new savings/.test(x[1])); await s.pick("#move-to", "__more__", "Move: pick More… in the account box (savings)"); await sleep(800); await s.tap((pg) => pg.locator(".currency-modal-backdrop:not([hidden]), .screen:not([hidden])").locator("button, li, .recurring-row, label", { hasText: "Audit new savings" }).locator("visible=true").first(), "Move: choose Audit new savings on the full list").catch((e) => t.missing.push("pick new savings " + e.message.slice(0, 50))); }
      await sleep(600); await dump("#move-modal-backdrop"); await shot("move2");
      await maybe('#move-bal-box button[data-movebal][data-keep="0"]', "Move: choose 'Add the old balance'");
      await maybe('#move-bal-box button[data-movebal][data-keep="1"]', "Move: choose 'Keep the new account's balance'");
      await maybe("#move-save-btn", "Move: Move"); await sleep(500); await confirm("Move: confirm"); await sleep(2500); await shot("move3");
      await maybe("#move-modal-close", "Move: close the sheet");
    });
    await guard("deleted", async () => {
      await openMyData(); await maybe("#more-deleted-btn", "My data: open Recently deleted"); await sleep(1500); await dump("#screen-deleted-entries"); await shot("deleted");
      await s.tap((pg) => pg.locator("#deleted-list .deleted-batch:first-child .deleted-all").first(), "Deleted: Restore on the account move record").catch(() => t.missing.push("move restore"));
      await confirm("Deleted: confirm restore (move)"); await sleep(2000);
      await maybe("#deleted-list .deleted-batch .deleted-forget", "Deleted: Delete for good (a batch or move)"); await confirm("Deleted: confirm delete for good"); await sleep(1500);
      await maybe("#deleted-list .deleted-batch-actions button.deleted-all", "Deleted: Restore all of one batch"); await confirm("Deleted: confirm restore all"); await sleep(2000);
      await dump("#screen-deleted-entries");
    });
    await guard("balance", async () => {
      await home(); await tap('.nav-btn[data-screen="overview"]', "Tab: Overview"); await sleep(2500);
      await dump("#balances-card"); await shot("ovbal");
      await maybe("#balances-card .balance-stmt-item", "Balances: a card known only from statements"); await sleep(800); await dump("#balance-modal-backdrop");
      await maybe("#balance-from-stmt-btn", "Add balance: 'Use statement balance'"); await sleep(800);
    });
  } finally { await t.fin(); }
})();
