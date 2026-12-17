// Lane M, part 1: Bank statements screen on the owner copy: status list, Inbox, password sheet.
const { begin, sleep } = require("./sweep-M-lib");
(async () => {
  const t = await begin("M1-inbox", "owner", 4375);
  const { s, p, V, vis, tap, maybe, dump, shot, guard, jobs, home, openMyData, confirm } = t;
  const row = (n) => (pg) => pg.locator("#statement-inbox-list .stmt-inbox-open").locator("visible=true").nth(n);
  try {
    await s.start();
    await jobs();
    await s.reload();
    await openMyData();
    await tap("#data-statements-btn", "My data: open Bank statements");
    await sleep(1500);
    await guard("status", async () => {
      await maybe("#stmt-status-toggle", "Bank statements: open the status line");
      await sleep(300);
      await maybe("#statement-coverage-list .stmt-row", "Bank statements: tap an account row of the status list");
      await maybe("#statement-coverage-list .stmt-older-link", "Bank statements: 'Look for older statements' link in an account row");
      await maybe("#stmt-status-toggle", "Bank statements: close the status line");
      await maybe("#stmt-inbox-toggle", "Bank statements: close the Inbox");
      await maybe("#stmt-inbox-toggle", "Bank statements: open the Inbox");
    });
    await guard("inbox", async () => {
      await maybe("#statement-inbox-list .stmt-inbox-see", "Inbox: Preview a statement (the locked one asks for the password)");
      await sleep(1500); await shot("pw");
      await maybe("#statement-password-cancel", "Password sheet: Skip this file");
      await sleep(800); await dump("body");
      await maybe(".currency-modal-backdrop:not([hidden]) .currency-modal-close, #stmt-viewer-back", "Inbox: close the preview");
      await sleep(500);
      await maybe("#statement-inbox-list .stmt-inbox-see", "Inbox: Preview the locked statement again");
      await sleep(1500);
      if (await vis("#statement-password-input")) {
        await s.type("#statement-password-input", "wrongpass", "Password sheet: type a wrong password");
        await maybe("#statement-password-ok", "Password sheet: OK with the wrong password");
        await sleep(1500); await shot("pw2");
        await s.type("#statement-password-input", "audit123", "Password sheet: type the right password");
        await s.press("Enter", "Password sheet: press Enter in the password box");
        await sleep(2500);
      }
      await shot("afterpw"); await dump("body");
      await maybe(".currency-modal-backdrop:not([hidden]) .currency-modal-close, #stmt-viewer-back", "Inbox: close the preview after the password");
      await sleep(600);
      await s.tap((pg) => pg.locator("#statement-inbox-list .stmt-inbox-dismiss").locator("visible=true").last(), "Inbox: Remove one from the list");
      await sleep(600); await confirm("Inbox: confirm Remove from the list");
      await sleep(1000);
      await s.tap(row(0), "Inbox: Open a statement");
      await sleep(2500); await shot("opened"); await dump("#screen-statements");
      await maybe("#stmt-add-more", "Result: Add more statements");
      await sleep(1000); await shot("addmore");
      await maybe("#statement-inbox-list .stmt-inbox-earlier-toggle", "Inbox: 'already read' toggle");
      await maybe("#statement-inbox-list .stmt-inbox-open-all", "Inbox: Open all waiting");
      await sleep(2500); await shot("openall"); await dump("#screen-statements");
    });
  } finally { await t.fin(); }
})();
