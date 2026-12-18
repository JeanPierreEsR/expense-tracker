// Lane M follow-up B: a saved statement chain: plan step controls, Past uploads, links that need a saved statement.
const { begin, sleep } = require("./sweep-M-lib");
const files = require("./files");
const F = require("../areas/mydata-files");
(async () => {
  const t = await begin("M6-b", "owner", 4376);
  const { s, p, V, vis, tap, maybe, dump, shot, guard, home, openMyData, confirm, upload, unblock, jobs } = t;
  const exitTut = async () => { await s.exitTutorial(); };
  const fresh = async () => { await p.reload({ waitUntil: "commit" }); await p.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }); await sleep(2500); await exitTut(); };
  const csv = (name, body) => ({ name, mimeType: "text/csv", buffer: Buffer.from(body) });
  const pickAcct = async (label, text) => {
    const o = await p.locator(".tm-account").locator("visible=true").first().locator("option").evaluateAll((x) => x.map((y) => [y.value, y.textContent]));
    const m = o.find((x) => x[1].includes(text)); if (!m) { t.missing.push("account option " + text + " in " + JSON.stringify(o.map((x) => x[1])).slice(0, 200)); return; }
    await s.pick(V(".tm-account"), m[0], label);
  };
  const toPlan = async (file, acctText, tagl) => {
    await fresh(); await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements (" + tagl + ")"); await sleep(1200);
    await upload(file, "Bank statements: choose " + tagl); await sleep(1500); await exitTut();
    if (await vis(".tm-account")) await pickAcct("Columns: pick " + acctText + " (" + tagl + ")", acctText);
    await unblock(); await dump("#screen-statements");
    await maybe(".tm-use", "Columns: Continue (" + tagl + ")"); await sleep(800);
    await maybe("#stmt-next-2", "Check: Next to the preview (" + tagl + ")"); await sleep(1500);
  };
  try {
    await s.start(); await jobs(); await s.reload();
    await guard("plan1", async () => {
      await toPlan(csv("audit-plan1.csv", "Date,Description,Amount\n2026-11-14,AUDIT TAXI RIDE,-31.50\n2026-11-03,TRANSFERENCIA A CUENTA 5555,-500.00\n2026-11-10,TRANSFERENCIA A CUENTA 5555,-250.00\n2026-11-12,AUDIT MARKET,-42.10\n2026-11-20,TRANSFERENCIA DE CUENTA 5555,300.00\n"), "Main debit", "transfers and taxi file");
      await dump("#stmt-step-3"); await shot("plan1");
      await maybe("#statement-history [data-noacct][data-pick=\"add\"]", "Plan: Keep it out toggle");
      await maybe("#statement-history input[type=checkbox]", "Plan: tick a checkbox in the plan");
      if (await vis("#statement-history select.stmt-nc-account")) { await maybe("#statement-history [data-nc=\"0\"][data-pick=\"move\"]", "Plan: choose to move an unpaid entry"); await s.pick(V("#statement-history select.stmt-nc-account"), { index: 1 }, "Plan: pick the account for a not-charged entry"); }
      for (const d of ["#statement-history-aside summary", "#statement-history summary"]) { if (await vis(d)) { await s.tap(V(d), "Plan: open a fold"); } }
      await sleep(500); await dump("#stmt-step-3"); await shot("plan1b");
      if (await vis("#statement-history select.stmt-platform[data-pgroup]")) await s.pick(V("#statement-history select.stmt-platform[data-pgroup]"), { index: 1 }, "Plan: pick a platform for a group of investment lines");
      if (await vis("#statement-history select.stmt-platform[data-pidx]")) await s.pick(V("#statement-history select.stmt-platform[data-pidx]"), { index: 1 }, "Plan: pick a platform for one investment line");
      await maybe("#statement-history-save", "Preview: Add to my history"); await sleep(600); await confirm("Preview: confirm Add"); await sleep(3000); await shot("saved1"); await dump("#screen-statements");
      await maybe("#statement-review-status .stmt-start-bal", "Saved: Set a starting balance");
    });
    await guard("plan2", async () => {
      await toPlan(F.bankCsv(10, "Q"), "Shop card", "card file");
      await dump("#stmt-step-3"); await shot("plan2");
      if (await vis("#statement-history input[data-due-stmt]")) { await maybe("#statement-history input[data-due-stmt]", "Plan: tap the pay-by date box"); await s.type(V("#statement-history input[data-due-stmt]"), "2026-12-28", "Plan: type a pay-by date"); }
      await maybe("#statement-history-save", "Preview: Add to my history (card)"); await sleep(600); await confirm("Preview: confirm Add (card)"); await sleep(3000);
    });
    await guard("after", async () => {
      await fresh(); await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements after saving"); await sleep(1500); await shot("after"); await dump("#screen-statements");
      await maybe("#stmt-status-toggle", "Bank statements: open the status line");
      await maybe("#statement-coverage-list .stmt-older-link", "Bank statements: 'Look for older statements' link in an account row"); await sleep(500);
      await maybe("#statement-find-toggle", "Bank statements: 'Look through past emails' link");
      await maybe("#statement-inbox-list .stmt-inbox-earlier-toggle", "Inbox: 'already read' toggle");
      await maybe("#statement-inbox-list .stmt-inbox-open", "Inbox: Open a statement"); await sleep(2500);
      await maybe("#statement-past-btn", "Bank statements: open Past uploads"); await sleep(1500); await shot("past"); await dump("#statement-past");
      await maybe("#statement-batches .stmt-row-title", "Past uploads: tap a row title");
      await maybe("#statement-batches .stmt-row", "Past uploads: tap an upload row");
      await maybe("#statement-batches .stmt-move-row", "Past uploads: tap a move row");
      await s.tap((pg) => pg.locator("#statement-batches .stmt-undo-row").locator("visible=true").last(), "Past uploads: Undo the last upload").catch(() => t.missing.push("undo row")); await sleep(600); await confirm("Past uploads: confirm Undo"); await sleep(2500);
    });
  } finally { await t.fin(); }
})();
