// Lane M follow-up A2: Balances from statements + the tip button; delete a move record for good.
const { begin, sleep } = require("./sweep-M-lib");
(async () => {
  const t = await begin("M6-a2", "owner", 4377);
  const { s, p, V, vis, tap, maybe, dump, shot, guard, home, openMyData, confirm } = t;
  try {
    await s.start(); await s.reload();
    await guard("balance", async () => {
      await tap('.nav-btn[data-screen="overview"]', "Tab: Overview"); await sleep(3500);
      await p.evaluate(() => document.getElementById("balances-list").scrollIntoView()); await sleep(500);
      await dump("#balances-card"); await shot("ovbal2");
      console.log("BALTEXT", (await p.evaluate(() => document.getElementById("balances-card").innerText)).slice(0, 700).replace(/\n/g, " | "));
      await maybe(".balance-stmt-item", "Balances: a card known only from statements"); await sleep(1200); await dump("#balance-modal-backdrop"); await shot("bal1");
      await maybe("#balance-from-stmt-btn", "Balance window: Use statement balance"); await sleep(1500); await dump("#balance-modal-backdrop");
      await maybe("#balance-modal-close", "Balance window: close"); await sleep(600);
      await maybe("#add-balance-btn", "Balances: + Add balance"); await sleep(1200);
      if (await vis("#balance-account-picker")) await s.pick("#balance-account-picker", { index: 0 }, "Add balance: pick Main debit"); await sleep(800); await dump("#balance-modal-backdrop"); await shot("bal3");
      await maybe("#balance-stmt-tip-btn", "Add balance: 'Start from a statement' tip button"); await sleep(1000);
    });
    await guard("deleted", async () => {
      await openMyData(); await maybe("#more-deleted-btn", "My data: open Recently deleted"); await sleep(2000);
      await s.tap((pg) => pg.locator("#deleted-list .deleted-batch").filter({ hasText: "Account history moved" }).last().locator(".deleted-forget"), "Deleted: Delete a move record for good"); await sleep(800); await confirm("Deleted: confirm delete for good (move)"); await sleep(2500);
    });
  } finally { await t.fin(); }
})();
