// Speed audit, area "mydata": More -> My data and everything under it (Bank statements, Import, Tidy my history, Recently deleted,
// Export, the bulk-change sheet). COPY=owner|friend|empty (default all three). SECTIONS=a,b limits the sections (a trial run).
const R = require("../recorder");
const F = require("./mydata-files");
const sleep = R.sleep;
const SECTIONS = (process.env.SECTIONS || "hub,import,bank,tidy,bulk,deleted,moves,pdf,fx,export").split(",");
const PORT = 4328;

async function run(copyName) {
  const copy = await R.startCopy({ agent: "mydata", copy: copyName, port: PORT });
  const s = await R.open(copy);
  const p = s.page;
  const V = (sel) => (pg) => pg.locator(sel).locator("visible=true").first();
  const vis = async (sel) => (await p.locator(sel).locator("visible=true").count()) > 0;
  // taps only when something visible matches: a screen that is empty on one copy simply has fewer rows
  const maybe = async (sel, label, opts) => { if (await vis(sel)) return s.tap(V(sel), label, opts); return null; };
  const tap = (sel, label, opts) => s.tap(V(sel), label, opts);
  const confirm = async (label) => { await sleep(700); if (await vis("#app-confirm-ok")) return s.tap(V("#app-confirm-ok"), label); return null; };
  const upload = (file, label) => s.step(label, async (pg) => { await pg.locator("#statement-file-input").setInputFiles(file); });
  const goMore = async () => { await tap('.nav-btn[data-screen="more"]', "Tab: More"); };
  // what a brand-new copy asks before "Continue" works: how dates are written, which account the lines belong to
  const unblock = async () => {
    for (let i = 0; i < 3 && (await vis(".tm-use[disabled]")); i++) {
      if (await vis(".tm-dord")) await s.tap(V(".tm-dord"), "Columns: say how dates are written");
      else if (await vis(".tm-vacct")) await s.pick(V(".tm-vacct"), { index: 1 }, "Columns: pick what to do with the account column");
      else if (await vis(".tm-account")) await s.pick(V(".tm-account"), { index: 1 }, "Columns: pick the account");
      else break;
      await sleep(400);
    }
  };
  const guard = async (name, fn) => { if (!SECTIONS.includes(name)) return; try { await fn(); } catch (e) { console.error(`[mydata ${copyName}] section ${name} stopped: ${String(e.message).split("\n")[0]}`); } };
  // back to Home whatever is open (not timed as a tap: used only to start a section clean)
  const home = async () => { await p.evaluate(() => { document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click()); }); await p.locator('.nav-btn[data-screen="entries"]').click().catch(() => {}); await sleep(900); };
  const openMyData = async () => { if (await vis("#screen-my-data")) return; await goMore(); for (let i = 0; i < 5 && !(await vis("#screen-my-data")) && !(await vis("#more-my-data-btn")); i++) { await p.locator(".screen:not([hidden]) .back-btn").first().click({ timeout: 3000 }).catch(() => {}); await sleep(500); } if (!(await vis("#screen-my-data"))) await tap("#more-my-data-btn", "More: open My data"); };
  const dump = async (scope) => { if (!process.env.DUMP) return; console.log("--- DUMP", scope, "\n" + (await p.evaluate((sel) => [...document.querySelectorAll(sel + " button, " + sel + " select, " + sel + " input, " + sel + " summary, " + sel + " [role=button]")].filter((e) => e.checkVisibility && e.checkVisibility()).map((e) => e.tagName + "#" + e.id + "." + (typeof e.className === "string" ? e.className : "") + " " + (e.textContent || e.value || "").trim().replace(/\s+/g, " ").slice(0, 40)).join("\n"), scope))); };
  const setDate = (sel, iso, label) => s.step(label, async (pg) => { await pg.evaluate(([sel, v]) => { const e = document.getElementById(sel); e.value = v; e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, [sel, iso]); });
  try {
    await s.start();
    await s.reload();
    if (process.env.DUMP) await p.screenshot({ path: "/tmp/md/" + copyName + "0.png" });

    await guard("hub", async () => {
      await goMore();
      await tap("#more-my-data-btn", "More: open My data");
      await tap("#my-data-back-btn", "My data: Back");
      await tap("#more-my-data-btn", "More: open My data again (remembers its place)");
    });

    await guard("import", async () => {
      await openMyData();
      await tap("#data-import-btn", "My data: open Import from another app");
      await maybe("#statement-past-btn", "Import: open Past imports");
      await maybe("#statement-past-back", "Import: Past imports Back");
      await tap("#stmt-mode-bank", "Import: switch tab to Bank statements");
      await tap("#stmt-mode-import", "Import: switch tab back to From another app");
      await upload(F.importCsv(80, "A"), "Import: choose a file of 80 lines");
      await sleep(500);
      // look at the column picks
      for (const [sel, label] of [[".tm-sign", "sign"], [".tm-mode", "one or two amount columns"]]) {
        if (await vis(sel)) { const opts = await p.locator(sel).locator("visible=true").first().locator("option").evaluateAll((o) => o.map((x) => x.value)); if (opts.length > 1) await s.pick(V(sel), opts[1], "Import: columns, change " + label); if (opts.length > 1) await s.pick(V(sel), opts[0], "Import: columns, put " + label + " back"); }
      }
      await maybe(".tm-fmt-change", "Import: change the remembered layout");
      await maybe(".tm-dord", "Import: say how dates are written");
      await maybe(".tm-cname", "Import: tap a category name box");
      await unblock();
      await tap(".tm-use", "Import: Continue after checking the columns");
      await maybe(".stmt-result-card .stmt-lines-toggle, details summary", "Import: open the lines read");
      await tap("#stmt-next-2", "Import: Next to the preview");
      await maybe("#statement-history details summary", "Import: open 'See the new lines'");
      await tap("#statement-history-save", "Import: Add to my history (opens the question)");
      await confirm("Import: Confirm Add to my history");
      await sleep(1500);
      await maybe(".stmt-added-btn", "Import: See what it added");
      await maybe("#statement-added-close", "Import: close the added sheet");
      await maybe("#stmt-undo-btn", "Import: Undo (asks)");
      await confirm("Import: confirm Undo");
      await sleep(1200);
      await maybe("#stmt-another", "Import: Add another file");
      await tap("#statements-back-btn", "Import: Back to My data");
    });

    await guard("bank", async () => {
      await home();
      await openMyData();
      await tap("#data-statements-btn", "My data: open Bank statements");
      await dump("#screen-statements");
      await maybe("#stmt-status-toggle", "Bank statements: open the status line");
      await maybe("#stmt-status-toggle", "Bank statements: close the status line");
      await maybe("#stmt-inbox-toggle", "Bank statements: open the Inbox");
      await dump("#statement-inbox-card");
      await maybe(".stmt-inbox-earlier-toggle", "Bank statements: Inbox earlier statements");
      await maybe("#stmt-inbox-toggle", "Bank statements: close the Inbox");
      await maybe("#statement-find-toggle", "Bank statements: open Past emails search");
      await maybe("#statement-find-btn", "Bank statements: Search past emails");
      await dump("#statement-find-card");
      await maybe("#statement-past-btn", "Bank statements: open Past uploads");
      await dump("#statement-past");
      await maybe("#statement-past-back", "Bank statements: Past uploads Back");
      await upload(F.bankCsv(80, "B"), "Bank statements: choose a file of 80 lines");
      await sleep(500);
      await maybe("#screen-statements summary.hint", "Bank statements: open Check against my balance");
      await dump("#screen-statements");
      await s.tap(V("#screen-statements summary:not(.hint)"), "Bank statements: open More options").catch(() => {});
      await dump("#screen-statements");
      if (await vis(".tm-bal")) { await s.type(V(".tm-bal"), "9000", "Bank statements: type a balance"); }
      if (await vis(".tm-account")) await s.pick(V(".tm-account"), { index: 1 }, "Bank statements: pick the account");
      await maybe(".tm-fmt-change", "Bank statements: change the remembered layout");
      await maybe(".tm-dord", "Bank statements: say how dates are written");
      await dump("#screen-statements");
      await p.screenshot({ path: "/tmp/md/bank1.png", fullPage: true });
      await unblock();
      await tap(".tm-use", "Bank statements: Continue after checking the columns");
      await sleep(300);
      await maybe("#stmt-add-more", "Bank statements: Add more statements (back to step 1)");
      await maybe("#stmt-step1-continue", "Bank statements: Continue to check (1 file)");
      await maybe("#screen-statements summary", "Bank statements: open the lines read");
      await tap("#stmt-next-2", "Bank statements: Next to the preview");
      await dump("#stmt-step-3");
      await maybe("#statement-history summary", "Bank statements: open the new lines");
      await maybe("#stmt-back-3", "Bank statements: Back to check");
      await tap("#stmt-next-2", "Bank statements: Next to the preview again");
      await maybe(".stmt-pill:has-text('Check')", "Bank statements: tap step 2 in the stepper");
      await tap("#stmt-next-2", "Bank statements: Next to the preview (third time)");
      await tap("#statement-history-save", "Bank statements: Add to my history (opens the question)");
      await confirm("Bank statements: Confirm Add to my history");
      await sleep(1500);
      await dump("#stmt-step-4");
      await maybe(".stmt-added-btn", "Bank statements: See what it added");
      await maybe("#statement-added-close", "Bank statements: close the added sheet");
      await maybe(".stmt-tidy-btn", "Bank statements: go to Tidy my history from the result");
    });

    await guard("tidy", async () => {
      if (!(await vis("#screen-tidy"))) { await home(); await openMyData(); await tap("#data-tidy-btn", "My data: open Tidy my history"); }
      const G = (n) => (pg) => pg.locator("#tidy-list .tidy-group").locator("visible=true").nth(n);
      const g = (n, sel) => (pg) => G(n)(pg).locator(sel).first();
      if (await vis("#tidy-list .tidy-group")) {
        await s.tap(g(0, ".tidy-lines"), "Tidy: show the entries of a group");
        await maybe("#tidy-list .tidy-open-entry", "Tidy: open one entry of a group");
        await sleep(300);
        await maybe("#edit-entry-modal-close", "Tidy: close the entry");
        await s.tap(g(0, ".tidy-lines"), "Tidy: hide the entries of a group");
        await s.pick(g(0, "select.tidy-select"), { index: 1 }, "Tidy: pick a category for a group");
        await s.tap(g(0, ".tidy-apply"), "Tidy: Apply a group");
        await sleep(1200);
        await maybe("#tidy-list .annualcu-undo, #tidy-list .tidy-undo, #tidy-list .cancel-edit-btn, #app-undo-btn", "Tidy: Undo an applied group");
        await sleep(800);
        await s.pick(g(0, "select.tidy-select"), { index: 1 }, "Tidy: pick a category for another group");
        await s.tap(g(0, ".tidy-skip"), "Tidy: skip a group");
        if (await vis("#tidy-list .tidy-group")) { await s.pick(g(0, "select.tidy-select"), { index: 1 }, "Tidy: pick a category for a third group"); }
        await dump("#screen-tidy");
      }
      await maybe("#tidy-apply-all-btn", "Tidy: Apply all");
      await confirm("Tidy: confirm Apply all");
      await sleep(1500);
      await maybe(".noacct-month-head", "Tidy: open a month of Entries with no account");
      if (await vis(".noacct-month-select")) await s.pick(V(".noacct-month-select"), { index: 1 }, "Tidy: pick one account for a whole month");
      if (await vis("#noacct-list select:not(.noacct-month-select)")) await s.pick(V("#noacct-list select:not(.noacct-month-select)"), { index: 1 }, "Tidy: pick an account for one entry");
      await maybe("#noacct-save:not([disabled])", "Tidy: Save accounts");
      await sleep(1000);
      if (await vis("#annualcu-list select")) await s.pick(V("#annualcu-list select"), { index: 1 }, "Tidy: annual cleanup, pick a category");
      await maybe("#annualcu-list .tidy-lines", "Tidy: annual cleanup, show lines");
      await maybe("#annualcu-list .tidy-apply", "Tidy: annual cleanup, Apply a group");
      await maybe("#annualcu-list .annualcu-undo", "Tidy: annual cleanup, Undo");
      await maybe("#annualcu-apply-all-btn", "Tidy: annual cleanup, Apply all");
      await confirm("Tidy: annual cleanup, confirm");
      await maybe("#annualcu-finish-btn", "Tidy: annual cleanup, Finish");
      await maybe("#tidy-back-btn", "Tidy: Back to My data");
    });

    await guard("bulk", async () => {
      await home();
      await tap('.nav-btn[data-screen="entries"]', "Tab: Home");
      const choices = ["Category", "Trip or event", "Tag", "Split with friends"];
      for (let k = 0; k < 4; k++) {
        if (!(await vis("#entries-editbar"))) await maybe("#entries-edit-btn", "Home: turn on Edit");
        if (await vis("#entries-change-selected-btn[disabled]")) await maybe("#entries-selectall-btn", "Home Edit: Select all");
        await maybe("#entries-change-selected-btn:not([disabled])", "Home Edit: Change (n)");
        const n = await p.locator(".entries-change-choice").locator("visible=true").count();
        if (k < n) await s.tap((pg) => pg.locator(".entries-change-choice").locator("visible=true").nth(k), "Bulk sheet: choose " + choices[k]);
        await sleep(400);
        await dump("#entries-bulk-backdrop");
        if (k === 0) {
          if (await vis("#entries-bulk-cat-expense")) await s.pick(V("#entries-bulk-cat-expense"), { index: 2 }, "Bulk sheet: pick a category");
          await maybe("#entries-bulk-cat-go", "Bulk sheet: Change category");
          await confirm("Bulk sheet: confirm the change");
          await sleep(2500);
        } else {
          // the other sheets: tap the first control of each kind, then close without saving
          if (await vis("#entries-bulk-body select")) await s.pick(V("#entries-bulk-body select"), { index: 1 }, "Bulk sheet: pick in " + choices[k]);
          await maybe("#entries-bulk-body .stmt-choice, #entries-bulk-body .chip, #entries-bulk-body input[type=checkbox]", "Bulk sheet: tap a choice in " + choices[k]);
          await dump("#entries-bulk-backdrop");
          await maybe("#entries-bulk-body .primary:not([disabled])", "Bulk sheet: save in " + choices[k]);
          await confirm("Bulk sheet: confirm save in " + choices[k]);
          await sleep(2000);
          await maybe("#entries-bulk-close", "Bulk sheet: close with the X");
        }
      }
      if (!(await vis("#entries-editbar"))) await maybe("#entries-edit-btn", "Home: Edit again");
      if (await vis("#entries-delete-selected-btn[disabled]")) await maybe("#entries-selectall-btn", "Home Edit: Select all for delete");
      await maybe("#entries-delete-selected-btn:not([disabled])", "Home Edit: Delete (n)");
      await sleep(500);
      await maybe("#entries-bulk-go", "Delete sheet: Delete (n)");
      await confirm("Delete sheet: confirm");
      await sleep(3000);
      if (process.env.DUMP) await p.screenshot({ path: "/tmp/md/afterdelete.png" });
      await maybe("#app-undo-btn", "Home: Undo the delete from the toast");
      await sleep(1500);
      if (!(await vis("#entries-editbar"))) await maybe("#entries-edit-btn", "Home: turn Edit on for a second delete");
      if (await vis("#entries-editbar")) {
        if (await vis("#entries-delete-selected-btn[disabled]")) await maybe("#entries-selectall-btn", "Home Edit: Select all again");
        await maybe("#entries-delete-selected-btn:not([disabled])", "Home Edit: Delete (n) again");
        await sleep(500);
        await maybe("#entries-bulk-go", "Delete sheet: Delete (n) again");
        await confirm("Delete sheet: confirm again");
        await sleep(3000);
      }
      await maybe("#entries-done-btn", "Home Edit: Done");
    });

    await guard("deleted", async () => {
      await home();
      await openMyData();
      await maybe("#more-deleted-btn", "My data: open Recently deleted");
      await sleep(1500);
      if (process.env.DUMP) await p.screenshot({ path: "/tmp/md/deleted.png" });
      await dump("#screen-deleted-entries");
      await maybe(".deleted-one", "Deleted: restore one entry");
      await sleep(1200);
      await maybe(".deleted-forget", "Deleted: delete a batch for good");
      await confirm("Deleted: confirm delete for good");
      await sleep(1000);
      await maybe(".deleted-all", "Deleted: restore a whole batch");
      await confirm("Deleted: confirm restore");
      await sleep(1500);
      await maybe("#deleted-back-btn", "Deleted: Back to My data");
    });

    await guard("moves", async () => {
      await home();
      await goMore();
      for (let i = 0; i < 4 && !(await vis("#more-accounts-btn")); i++) { await p.locator(".screen:not([hidden]) .back-btn").first().click({ timeout: 3000 }).catch(() => {}); await sleep(500); }
      await tap("#more-accounts-btn", "More: open Accounts");
      await sleep(500);
      await tap("#accounts-list .recurring-row", "Accounts: open an account");
      await sleep(400);
      await dump("#pm-modal-backdrop");
      await maybe("#pm-move-btn", "Account: Move or join with another account");
      await dump("#move-modal-backdrop");
      if (await vis("#move-to")) await s.pick(V("#move-to"), { index: 1 }, "Move account: pick the account to move to");
      await dump("#move-modal-backdrop");
      await maybe("#move-summary [data-movebal]", "Move account: choose how balances combine");
      await maybe("#move-merge", "Move account: tick merge");
      await maybe("#move-save-btn", "Move account: Move");
      await confirm("Move account: confirm");
      await sleep(2000);
      await maybe("#move-modal-close", "Move account: close the sheet");
    });

    await guard("pdf", async () => {
      await home();
      await openMyData();
      await tap("#data-statements-btn", "My data: open Bank statements (for a PDF)");
      await maybe("#stmt-another", "Bank statements: Add another statement");
      await upload(F.bankPdf(60), "Bank statements: choose a PDF of 60 lines");
      await sleep(2500);
      await dump("#screen-statements");
      await maybe(".stmt-see-btn", "Bank statements: See the statement");
      await sleep(800);
      await dump("#stmt-viewer-backdrop");
      await maybe("#stmt-viewer-back", "Bank statements: close the statement viewer");
      await maybe(".stmt-result-remove", "Bank statements: Remove this file");
      await maybe("#stmt-add-more", "Bank statements: Add more statements");
      await maybe("#statement-password-cancel", "Bank statements: password sheet Cancel");
    });

    await guard("fx", async () => {
      await home();
      await openMyData();
      await tap("#data-statements-btn", "My data: open Bank statements (for an exchange)");
      await maybe("#stmt-another", "Bank statements: Add another statement");
      await upload(F.bankCsvFx(30), "Bank statements: choose a file with an exchange");
      await sleep(500);
      if (await vis(".tm-currency")) { const o = await p.locator(".tm-currency").locator("visible=true").first().locator("option").evaluateAll((x) => x.map((y) => y.value)); if (o.length > 4) await s.pick(V(".tm-currency"), o[4], "Bank statements: pick the currency column"); }
      if (await vis(".tm-account")) await s.pick(V(".tm-account"), { index: 1 }, "Bank statements: pick the account");
      await dump("#screen-statements");
      await unblock();
      await maybe(".tm-use", "Bank statements: Continue");
      await maybe("#stmt-next-2", "Bank statements: Next to the preview");
      await dump("#stmt-step-3");
      await maybe("[data-xlink]", "Bank statements: link a suggested exchange");
      await maybe("[data-xunlink]", "Bank statements: unlink the exchange");
      await maybe("[data-xmanual]", "Bank statements: pick an exchange by hand");
      await dump("#statement-exchange-backdrop");
      await maybe("#statement-exchange-list .stmt-match-row", "Exchange picker: pick the money-out line");
      await maybe("#statement-exchange-list .stmt-match-row", "Exchange picker: pick the money-in line");
      await maybe("#statement-exchange-cancel", "Exchange picker: Cancel");
      await maybe("#statement-history-save", "Bank statements: Add to my history (opens the question)");
      await confirm("Bank statements: Confirm Add");
      await sleep(1500);
      await maybe("#stmt-undo-btn", "Bank statements: Undo");
      await confirm("Bank statements: confirm Undo");
      await sleep(1500);
      await maybe("#statements-back-btn", "Bank statements: Back to My data");
    });

    await guard("export", async () => {
      await home();
      await openMyData();
      await tap("#data-export-btn", "My data: open Export my data");
      await s.check("#export-entries-check", "Export: tick Entries spreadsheet", { value: true });
      await s.pick("#export-range", "year", "Export: pick This year");
      await s.pick("#export-range", "custom", "Export: pick Custom dates");
      await setDate("export-start", "2026-01-01", "Export: type a start date");
      await setDate("export-end", "2026-12-01", "Export: type an end date");
      await s.pick("#export-range", "all", "Export: pick All time");
      await s.check("#export-pending-check", "Export: tick include waiting entries");
      await s.check("#export-backup-check", "Export: tick Full backup");
      await s.check("#export-backup-check", "Export: untick Full backup", { value: false });
      await tap("#export-get-btn", "Export: Get my files");
      await maybe("#export-ready button", "Export: Save the file");
      await maybe("#export-send-btn", "Export: Send to my email instead");
      await tap("#export-back-btn", "Export: Back to My data");
    });
  } finally {
    const rows = await s.done("mydata-" + copyName);
    copy.stop();
    for (const r of rows) console.log(copyName.padEnd(6), r.label.slice(0, 58).padEnd(58), "react", String(r.reactionMs).padStart(5), "ready", String(r.readyMs).padStart(6), "phone", String(r.phoneEstMs).padStart(6), "fg", r.fgCalls, "w", r.waves, "long", r.longestTaskMs, r.failed ? "FAILED " + r.failed : "", r.errors ? "ERR " + r.errors : "", r.timedOut ? "TIMEOUT" : "");
  }
}
(async () => {
  const which = process.env.COPY ? [process.env.COPY] : ["owner", "friend", "empty"];
  for (const c of which) await run(c);
})();
