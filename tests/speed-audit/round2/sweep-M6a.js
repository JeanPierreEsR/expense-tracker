// Lane M follow-up A: Recently deleted batches + moves, Balances from statements, Annual apply-all.
const { begin, sleep } = require("./sweep-M-lib");
(async () => {
  const t = await begin("M6-a", "owner", 4375, { ANNUAL_DEMO: "1" });
  const { s, p, V, vis, tap, maybe, dump, shot, guard, home, openMyData, confirm } = t;
  try {
    await s.start(); await s.reload();
    await guard("deleted", async () => {
      await openMyData(); await maybe("#more-deleted-btn", "My data: open Recently deleted"); await sleep(1500); await dump("#screen-deleted-entries"); await shot("d1");
      await maybe("#deleted-list .deleted-batch-actions button.deleted-all", "Deleted: Restore all of one batch"); await sleep(600); await confirm("Deleted: confirm restore all"); await sleep(2500);
      await s.tap((pg) => pg.locator("#deleted-list .deleted-batch", { hasText: /moved|Moved/ }).first().locator(".deleted-all"), "Deleted: Restore one account move record").catch(() => t.missing.push("move restore"));
      await sleep(600); await confirm("Deleted: confirm restore (move)"); await sleep(3000);
      await s.tap((pg) => pg.locator("#deleted-list .deleted-batch", { hasText: /moved|Moved/ }).first().locator(".deleted-forget"), "Deleted: Delete the other move record for good").catch(() => t.missing.push("move forget"));
      await sleep(600); await confirm("Deleted: confirm delete for good (move)"); await sleep(2000); await dump("#screen-deleted-entries"); await shot("d2");
    });
    await guard("balance", async () => {
      await home(); await tap('.nav-btn[data-screen="overview"]', "Tab: Overview"); await sleep(2500);
      await shot("ovbal");
      await maybe("#balances-list .balance-stmt-item", "Balances: a card known only from statements"); await sleep(1000); await dump("#balance-modal-backdrop"); await shot("bal1");
      await maybe("#balance-from-stmt-btn", "Balance window: Use statement balance"); await sleep(1000);
      await maybe("#balance-modal-close, .currency-modal-backdrop:not([hidden]) .currency-modal-close", "Balance window: close"); await sleep(500);
      await maybe("#add-balance-btn", "Balances: + Add balance"); await sleep(1000); await dump("#balance-modal-backdrop"); await shot("bal2");
      if (await vis("#balance-account")) await s.pick("#balance-account", { index: 1 }, "Add balance: pick an account");
      await sleep(500); await dump("#balance-modal-backdrop");
      await maybe("#balance-stmt-tip-btn", "Add balance: 'Start from a statement' tip button"); await sleep(1000); await shot("bal3");
    });
    await guard("annual", async () => {
      await home(); await openMyData(); await tap("#data-tidy-btn", "My data: open Tidy my history"); await sleep(2000); await shot("an1"); await dump("#annualcu-card");
      await maybe("#annualcu-apply-all-btn", "Annual clean-up: Apply all suggestions"); await sleep(600); await confirm("Annual clean-up: confirm Apply all"); await sleep(2500); await shot("an2");
    });
  } finally { await t.fin(); }
})();
