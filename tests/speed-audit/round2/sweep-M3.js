// Lane M, part 3: files on the Bank statements / Import screens: send-sample sheet, another app's export, dates question, new account, remembered layout, statement viewer, plan.
const { begin, sleep, R } = require("./sweep-M-lib");
const files = require("./files");
const F = require("../areas/mydata-files");
const J = require("../../journey/files");
(async () => {
  const COPY = process.env.COPY || "owner";
  const t = await begin("M3-files-" + COPY, COPY, 4377);
  const { s, p, V, vis, tap, maybe, dump, shot, guard, jobs, home, openMyData, confirm, upload, unblock } = t;
  const exitTut = async () => { await s.exitTutorial(); };
  const fresh = async () => { await p.reload({ waitUntil: "commit" }); await p.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }); await sleep(2500); await p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").first().click({ timeout: 1500 }).catch(() => {}); await exitTut(); };
  const junk = { name: "audit-unreadable.pdf", mimeType: "application/pdf", buffer: J.pdf ? J.pdf([[{ x: 40, str: "Hello nothing to read here" }]]) : Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF") };
  try {
    await s.start();
    if (COPY !== "owner") { await p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").first().click().catch(() => {}); }
    await s.reload();
    if (COPY !== "owner") { await p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").first().click().catch(() => {}); }
    await openMyData();
    await tap("#data-statements-btn", "My data: open Bank statements");
    await sleep(1200);
    await guard("chooser", async () => {
      await s.step("Bank statements: tap the 'Choose statement files' button (file chooser opens)", async (pg) => { const [fc] = await Promise.all([pg.waitForEvent("filechooser"), pg.locator("label.stmt-upload-btn").locator("visible=true").first().click()]); await fc.setFiles(files.ambiguousCsv(12)); });
      await sleep(1200); await exitTut(); await shot("amb"); await dump("#screen-statements");
      await maybe(".tm-dord[data-order=\"dmy\"]", "Columns: answer 'day/month' for the dates");
      await maybe(".tm-dord[data-order=\"mdy\"]", "Columns: answer 'month/day' for the dates");
      await sleep(500);
      await dump("#screen-statements");
      if (await vis(".tm-vacct")) await s.pick(V(".tm-vacct"), { index: 1 }, "Columns: pick the account");
      await maybe(".tm-newacct input.tm-nname", "Columns: tap the new account name box");
      if (await vis(".tm-newacct input.tm-nname")) await s.type(V(".tm-newacct input.tm-nname"), "Audit New Acct", "Columns: type the new account's name");
      await maybe(".tm-newacct details summary", "Columns: open 'More about this account'");
      if (await vis(".tm-newacct input.tm-nlast4")) await s.type(V(".tm-newacct input.tm-nlast4"), "4821", "Columns: type the last 4 digits");
      await unblock(); await dump("#screen-statements"); await shot("amb2");
      await maybe(".tm-use", "Columns: Continue");
      await sleep(800);
      await maybe("#stmt-next-2", "Check: Next to the preview");
      await sleep(800); await dump("#screen-statements"); await shot("amb3");
    });
    await guard("export", async () => {
      await fresh(); await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements (export file)");
      await sleep(1000);
      await upload(F.importCsv(20, "Z"), "Bank statements: choose another app's export"); await sleep(1200); await exitTut(); await shot("exp"); await dump("#screen-statements");
      await maybe(".stmt-result-body .imp-go", "Bank statements: 'This looks like another app's export' > Open Import");
      await sleep(1000); await shot("exp2");
    });
    await guard("newacct", async () => {
      await fresh(); await openMyData(); await tap("#data-import-btn", "My data: open Import (new account file)"); await sleep(1000);
      const sp = J.spendeeCsv; const mk = (tag) => { const e = []; for (let i = 0; i < 8; i++) e.push({ date: F.day(3 + i), time: "10:1" + i, type: "expense", amount: 9 + i + 0.31, currency: "PEN", category: "Groceries", description: "Audit Newacct " + tag + i, account: "Audit Brand New" }); return { name: "audit-newacct-" + tag + ".csv", mimeType: "text/csv", buffer: Buffer.from(sp(e)) }; };
      await upload(mk("a"), "Import: choose a file with a new account"); await sleep(1200); await exitTut(); await dump("#screen-statements"); await shot("na");
      if (await vis(".tm-vacct")) { const o = await p.locator(".tm-vacct").locator("visible=true").first().locator("option").evaluateAll((x) => x.map((y) => y.value + "=" + y.textContent)); console.log("VACCT", o.join(" | ")); await s.pick(V(".tm-vacct"), { index: 1 }, "Columns: pick 'create the accounts' for the account column"); }
      await sleep(500); await dump("#screen-statements"); await shot("na2");
      await maybe("input.tm-nname", "Columns: tap the new account's name box");
      if (await vis("input.tm-nname")) await s.type(V("input.tm-nname"), "Audit Brand New 2", "Columns: type the new account's name");
      await maybe(".tm-newacct summary", "Columns: open 'More about this account'");
      if (await vis("input.tm-nlast4")) await s.type(V("input.tm-nlast4"), "4821", "Columns: type the last 4 digits");
      await unblock(); await maybe(".tm-use", "Columns: Continue (new account)"); await sleep(800);
      await maybe("#stmt-next-2", "Check: Next to the preview (new account)"); await sleep(1000);
      await maybe("#statement-history-save", "Preview: Add to my history"); await confirm("Preview: confirm Add"); await sleep(2500); await dump("#screen-statements"); await shot("na3");
      await maybe("#statement-review-status #statement-open-accounts", "Saved: Review the N accounts added"); await sleep(800); await fresh();
      await openMyData(); await tap("#data-import-btn", "My data: open Import (again)"); await sleep(1000);
      await upload(mk("b"), "Import: choose a second file with the same layout"); await sleep(1200); await exitTut(); await dump("#screen-statements"); await shot("na4");
      await maybe(".tm-fmt-change", "Import: change the remembered layout"); await maybe(".tm-forget", "Import: Forget this layout");
    });
    await guard("pdfimport", async () => {
      await fresh(); await openMyData(); await tap("#data-import-btn", "My data: open Import");
      await sleep(1000);
      await upload(F.bankPdf(20), "Import: choose a PDF statement"); await sleep(1500); await exitTut(); await shot("pdfimp"); await dump("#screen-statements");
      await maybe(".stmt-result-body .imp-go", "Import: 'Statements are read on the Bank statements tab' button");
      await sleep(1000);
    });
    await guard("unreadable", async () => {
      await fresh(); await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements (unreadable PDF)");
      await sleep(1000);
      await upload(junk, "Bank statements: choose an unreadable PDF"); await sleep(2500); await exitTut(); await shot("junk"); await dump("#screen-statements");
      await maybe("#statement-results .stmt-result-body button.add-inline:not(.stmt-see-btn)", "Result card: 'Send this statement to JP'");
      await sleep(800); await shot("ss"); await dump("#ss-bank");
      await maybe("#ss-close", "Send sheet: close with the X");
      await maybe("#statement-results .stmt-result-body button.add-inline:not(.stmt-see-btn)", "Result card: 'Send this statement to JP' again");
      await sleep(500);
      if (await vis("#ss-bank")) await s.type("#ss-bank", "Audit Bank", "Send sheet: type the bank");
      await maybe("#ss-send", "Send sheet: Send");
      await sleep(1500); await shot("ss2"); await dump("body");
      await maybe("#ss-done", "Send sheet: Done");
      await sleep(600);
      await maybe("#statement-results .stmt-result-body button.add-inline:not(.stmt-see-btn)", "Result card: 'Send the full version'");
      await sleep(600); await maybe("#ss-close", "Send sheet: close after the full version");
    });
    await guard("locked", async () => {
      await fresh(); await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements (locked PDF)");
      await sleep(1000);
      await upload({ name: "audit-locked2.pdf", mimeType: "application/pdf", buffer: files.lockedPdf([[{ x: 40, str: "AUDIT" }]], "audit123") }, "Bank statements: choose a locked PDF");
      await sleep(1500); await exitTut();
      await maybe("#statement-password-cancel", "Password sheet: Skip this file (uploaded file)");
    });
    await guard("pdfview", async () => {
      await fresh(); await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements (a readable PDF)");
      await sleep(1000);
      await upload(F.bankPdf(40, "200-3001299"), "Bank statements: choose a readable PDF"); await sleep(2500); await exitTut(); await shot("pdf"); await dump("#screen-statements");
      await maybe(".stmt-see-btn", "Bank statements: See the statement");
      await sleep(1500); await shot("viewer"); await dump("#stmt-viewer-backdrop");
      await s.step("Statement viewer: finger down on the page (touchstart)", async (pg) => { await pg.evaluate(() => { const el = document.getElementById("stmt-viewer-scroll"); const mk = (type, pts) => new TouchEvent(type, { bubbles: true, cancelable: true, touches: pts.map((p, i) => new Touch({ identifier: i, target: el, clientX: p[0], clientY: p[1] })), targetTouches: [], changedTouches: [] }); window.__mk = mk; el.dispatchEvent(mk("touchstart", [[100, 300], [200, 300]])); el.dispatchEvent(mk("touchmove", [[80, 300], [220, 300]])); }); }).catch(() => {});
      await s.step("Statement viewer: finger up (touchend)", async (pg) => { await pg.evaluate(() => { const el = document.getElementById("stmt-viewer-scroll"); el.dispatchEvent(new TouchEvent("touchend", { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [] })); }); }).catch(() => {});
      await maybe("#stmt-viewer-back", "Statement viewer: Back");
      await sleep(600);
    });
    await guard("plan", async () => {
      // a file with an account the plan can save, then look at the plan
      await shot("p0");
      await maybe(".tm-use", "Columns: Continue (readable PDF)");
      await sleep(600);
      await maybe("#stmt-next-2", "Check: Next to the preview (readable PDF)");
      await sleep(1000); await shot("plan"); await dump("#stmt-step-3");
      await maybe("#statement-history input[data-due-stmt]", "Plan: pay-by date box");
      if (await vis("#statement-history input[data-due-stmt]")) await s.type(V("#statement-history input[data-due-stmt]"), "2026-12-28", "Plan: type a pay-by date");
      await maybe("#statement-add-accounts", "Plan: Add N accounts");
      await sleep(1500);
      await maybe("#statement-open-accounts", "Plan: Review the N accounts added");
      await sleep(800); await shot("plan2");
    });
  } finally { await t.fin(); }
})();
