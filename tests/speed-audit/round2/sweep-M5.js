// Lane M, part 5: moving / joining accounts (full account list), Recently deleted (move record + batches).
const { begin, sleep } = require("./sweep-M-lib");
(async () => {
  const t = await begin("M5-moves", "owner", 4379);
  const { s, p, V, vis, tap, maybe, dump, shot, guard, home, openMyData, confirm, goMore } = t;
  const acct = async (name, label) => { await goMore(); for (let i = 0; i < 4 && !(await vis("#more-accounts-btn")); i++) { await p.locator(".screen:not([hidden]) .back-btn").first().click({ timeout: 2000 }).catch(() => {}); await sleep(400); } await tap("#more-accounts-btn", "More: open Accounts"); await sleep(500); await s.tap((pg) => pg.locator("#accounts-list .recurring-row", { hasText: name }).first(), label); await sleep(500); };
  const pickMore = async (name, label) => { await s.pick("#move-to", "__more__", "Move: pick More… in the account box"); await sleep(700); await s.tap((pg) => pg.getByText(name, { exact: false }).locator("visible=true").first(), label); await sleep(1500); };
  try {
    await s.start(); await s.reload();
    await guard("join", async () => {
      await acct("Audit BCP soles", "Accounts: open Audit BCP soles"); await tap("#pm-move-btn", "Account: Move or join with another account"); await sleep(500);
      await pickMore("Audit BCP dollars (7102)", "Move: choose Audit BCP dollars on the full list"); await dump("#move-modal-backdrop"); await shot("j1");
      await maybe("#move-summary", "Move: tap the preview text");
      await maybe("#move-merge", "Move: tick Join them into one account"); await maybe("#move-merge", "Move: untick Join"); await maybe("#move-old-bank", "Move: tap the old-bank box");
      await maybe("#move-modal-close", "Move: close the sheet"); await sleep(500); await maybe("#pm-modal-close", "Account: close"); await sleep(400);
    });
    await guard("balance", async () => {
      await acct("Audit old savings", "Accounts: open Audit old savings"); await tap("#pm-move-btn", "Account: Move or join (old savings)"); await sleep(500);
      await pickMore("Audit new savings (7202)", "Move: choose Audit new savings on the full list"); await dump("#move-modal-backdrop"); await shot("j2");
      await maybe('#move-bal-box button[data-movebal][data-keep="0"]', "Move: choose 'Add the old balance'");
      await maybe('#move-bal-box button[data-movebal][data-keep="1"]', "Move: choose 'Keep the new account's balance'");
      await maybe("#move-summary", "Move: tap the preview text (balance case)");
      await maybe("#move-save-btn", "Move: Move and delete"); await sleep(600); await confirm("Move: confirm"); await sleep(3000); await shot("j3");
    });
    await guard("deleted", async () => {
      await home(); await openMyData(); await maybe("#more-deleted-btn", "My data: open Recently deleted"); await sleep(1500); await dump("#screen-deleted-entries"); await shot("d1");
      await s.tap((pg) => pg.locator("#deleted-list .deleted-batch", { hasText: /moved|Moved/ }).first().locator(".deleted-all"), "Deleted: Restore on the account move record").catch(() => t.missing.push("move restore"));
      await sleep(600); await confirm("Deleted: confirm restore (move)"); await sleep(2500);
      await s.tap((pg) => pg.locator("#deleted-list .deleted-batch", { hasText: /moved|Moved/ }).first().locator(".deleted-forget"), "Deleted: Delete the move record for good").catch(() => t.missing.push("move forget"));
      await sleep(600); await confirm("Deleted: confirm delete for good (move)"); await sleep(2000);
      await dump("#screen-deleted-entries"); await shot("d2");
      await maybe("#deleted-list .deleted-batch-actions button.deleted-all", "Deleted: Restore all of one batch"); await sleep(600); await confirm("Deleted: confirm restore all"); await sleep(2500);
      await maybe("#deleted-list .deleted-forget", "Deleted: Delete a batch for good"); await sleep(600); await confirm("Deleted: confirm delete a batch"); await sleep(1500);
    });
  } finally { await t.fin(); }
})();
