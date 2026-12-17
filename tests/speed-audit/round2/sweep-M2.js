// Lane M, part 2: Past emails (first use), then after something was read: the older-statements link, the find link, the Inbox's "already read" fold, Past uploads.
const { begin, sleep } = require("./sweep-M-lib");
(async () => {
  const t = await begin("M2-past", "owner", 4376);
  const { s, p, V, vis, tap, maybe, dump, shot, guard, jobs, home, openMyData, confirm } = t;
  try {
    await s.start();
    await jobs();
    await s.reload();
    await openMyData();
    await tap("#data-statements-btn", "My data: open Bank statements");
    await sleep(1500);
    await s.pick("#statement-find-months", { index: 2 }, "Past emails: pick 12 months").catch((e) => t.missing.push("find months " + e.message.slice(0, 40)));
    await maybe("#statement-find-btn", "Past emails: Search");
    await sleep(2500); await dump("#statement-find-results");
    await maybe("#statement-find-results input.stmt-find-pick", "Past emails results: untick a statement");
    await maybe("#statement-find-results .stmt-find-group", "Past emails results: Deselect all of a bank group");
    await maybe("#statement-find-all", "Past emails results: top Select all");
    await maybe("#statement-find-results .stmt-find-group", "Past emails results: group button again");
    await maybe("#statement-find-read", "Past emails results: Read N statements", { force: true });
    await sleep(5000); await shot("read"); await dump("#screen-statements");
    if (await vis("#statement-password-input")) { await s.type("#statement-password-input", "audit123", "Password sheet: type the right password (Past emails read)"); await maybe("#statement-password-ok", "Password sheet: OK with the right password"); await sleep(4500); }
    await maybe("#stmt-next-2", "Check: Next to the preview");
    await sleep(800); await dump("#screen-statements"); await shot("prev");
    await guard("plan", async () => {
      await dump("#statement-history");
      await maybe("#statement-history input[data-due-stmt]", "Plan: pay-by date box (tap)");
      if (await vis("#statement-history input[data-due-stmt]")) await s.type(V("#statement-history input[data-due-stmt]"), "2026-12-28", "Plan: type a pay-by date");
      await maybe("#statement-add-accounts", "Plan: Add N accounts");
      await sleep(1500);
      await maybe("#statement-open-accounts", "Plan: Review the N accounts added");
      await sleep(800); await shot("planacc");
      await maybe("#statement-history-save", "Preview: Add to my history"); await confirm("Preview: confirm Add"); await sleep(3000); await shot("saved"); await dump("#screen-statements");
      await home();
    });
    await guard("again", async () => {
      await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements after reading");
      await sleep(1500); await shot("after"); await dump("#screen-statements");
      await maybe("#stmt-status-toggle", "Bank statements: open the status line");
      await maybe("#statement-coverage-list .stmt-older-link", "Bank statements: 'Look for older statements' link in an account row");
      await sleep(600);
      await maybe("#statement-find-toggle", "Bank statements: 'Look through past emails' link");
      await maybe("#statement-inbox-list .stmt-inbox-earlier-toggle", "Inbox: 'already read' toggle");
      await maybe("#statement-past-btn", "Bank statements: open Past uploads");
      await sleep(1500); await shot("past"); await dump("#statement-past");
      await maybe("#statement-gaps-list .stmt-gap-toggle", "Past uploads: Mark resolved on a difference");
      await maybe("#statement-gaps-list .stmt-gap-toggle", "Past uploads: Reopen a difference");
      await maybe("#statement-batches .stmt-row-title", "Past uploads: tap a row title");
      await maybe("#statement-batches .stmt-row", "Past uploads: tap an upload row");
      await maybe("#statement-batches .stmt-move-row", "Past uploads: tap a move row");
      await maybe("#statement-batches .stmt-undo-row", "Past uploads: Undo one upload");
      await confirm("Past uploads: confirm Undo");
      await sleep(1500);
    });
  } finally { await t.fin(); }
})();
