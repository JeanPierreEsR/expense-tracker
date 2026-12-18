// Speed audit, area "business": the Business pack on the owner-style copy (More -> Companies & projects and everything under it).
// Company-copy-only handlers (units, contracts, accountant package, partners, funding, month close, constancias, share) are not reachable here.
const R = require("../recorder");
const PORT = 4327;
const COPIES = process.env.COPY ? [process.env.COPY] : ["owner", "friend", "empty"];

async function sweep(copyName) {
  const copy = await R.startCopy({ agent: "business", copy: copyName, port: PORT });
  const s = await R.open(copy);
  const page = s.page;
  const where = () => page.evaluate(() => "open: " + [...document.querySelectorAll(".currency-modal-backdrop:not([hidden]), #app-confirm-backdrop:not([hidden])")].map((e) => e.id).join(",") + " screens: " + [...document.querySelectorAll(".screen:not([hidden])")].map((e) => e.id).join(",")).catch(() => "?");
  const T = async (sel, label, o) => { const r = await s.tap(sel, label, o); if (r.failed) console.log("  FAILED:", label, "-", r.failed, "|", await where()); return r; };
  const TY = async (sel, text, label) => { const r = await s.type(sel, text, label); if (r.failed) console.log("  FAILED:", label, "-", r.failed); return r; };
  const PK = async (sel, val, label) => { const r = await s.pick(sel, val, label); if (r.failed) console.log("  FAILED:", label, "-", r.failed); return r; };
  const vis = (sel) => page.locator(sel).first().isVisible().catch(() => false);
  const backdropTap = async (id, label) => { const r = await s.step(label, (p) => p.locator("#" + id).click({ position: { x: 4, y: 4 }, timeout: 4000 })); if (r.failed) console.log("  FAILED:", label, "-", r.failed); return r; };
  const yes = (label) => T("#app-confirm-ok", label);
  const no = (label) => T("#app-confirm-back", label);
  const moreTab = '.nav-btn[data-screen="more"]';
  try {
    await s.start();
    await s.exitTutorial();
    await T(moreTab, "More tab: open");
    if (!(await vis("#more-business-btn"))) {
      console.log(copyName + ": Business pack not shown (expected on friend/empty copies); only the tab was timed");
      return;
    }
    await T("#more-business-btn", "More: open Companies & projects");
    await s.exitTutorial();
    // period selector
    for (const v of ["this_month", "last_month", "this_year", "last_year", "all"]) {
      const opts = await page.locator("#business-period option").evaluateAll((os) => os.map((o) => o.value));
      const val = opts.find((o) => o.includes(v.replace("_", "")) || o === v) || opts[1];
      await PK("#business-period", val, "Companies: pick period " + v);
    }
    await PK("#business-period", await page.locator("#business-period option").first().getAttribute("value"), "Companies: back to first period");

    await TY("#business-invite-email", "someone@example.com", "Companies: type the invited company's e-mail");
    await T("#business-invite-copy", "Companies: Copy the invitation");
    // edit mode on the list
    await T("#business-edit-btn", "Companies: Edit mode on");
    await T("#business-selectall-btn", "Companies: Select all");
    await T("#business-selectall-btn", "Companies: Select none");
    await T("#business-list .business-company-head", "Companies: tick a company (edit mode)");
    await T("#business-list .recurring-row", "Companies: tick a project (edit mode)");
    await T("#business-delete-selected-btn", "Companies: Delete ticked (asks)");
    if (await vis("#app-confirm-back")) await no("Companies: cancel the delete question");
    await T("#business-done-btn", "Companies: Done editing");
    await T("#business-edit-btn", "Companies: Edit mode on again");
    await T("#business-back-btn", "Companies: Back arrow while editing (leaves More sub-screen)");
    await T(moreTab, "More tab: return to Companies");
    if (!(await vis("#screen-business:not([hidden])"))) await T("#more-business-btn", "More: open Companies & projects again");

    // add a company, close with X, close with outside tap, then save
    await T("#business-add-company-btn", "Companies: + add a company");
    await T("#company-modal-close", "Company form: close with X");
    await T("#business-add-company-btn", "Companies: + add a company (again)");
    await backdropTap("company-modal-backdrop", "Company form: close with a tap outside");
    await T("#business-add-company-btn", "Companies: + add a company (third)");
    await T("#company-save-btn", "Company form: Save with empty name (refused)");
    await TY("#company-name", "Speed Test Co", "Company form: type name");
    await TY("#company-emoji", "🏭", "Company form: type emoji");
    await s.check("#company-igv", "Company form: tick Includes IGV");
    await TY("#company-tax-id", "20123456789", "Company form: type tax id");
    await T("#company-save-btn", "Company form: Save a new company");

    // add a project from the list
    await T((p) => p.locator("#business-list .add-inline").filter({ hasText: /Project/ }).last(), "Companies: + Project under a company");
    await PK("#project-company", await page.locator("#project-company option").first().getAttribute("value"), "Project form: pick company");
    await T("#project-save-btn", "Project form: Save with empty name (refused)");
    await TY("#project-name", "Speed Test Project", "Project form: type name");
    await TY("#project-emoji", "🏗️", "Project form: type emoji");
    await T("#project-add-budget-btn", "Project form: + Add a currency budget");
    await TY("#project-budgets .budget-cur", "PEN", "Project form: budget currency");
    await TY("#project-budgets .budget-amt", "5000", "Project form: budget amount");
    await T("#project-close, #project-modal-close", "Project form: close with X");
    await T((p) => p.locator("#business-list .add-inline").filter({ hasText: /Project/ }).last(), "Companies: + Project (again)");
    await backdropTap("project-modal-backdrop", "Project form: close with a tap outside");
    await T((p) => p.locator("#business-list .add-inline").filter({ hasText: /Project/ }).last(), "Companies: + Project (third)");
    await TY("#project-name", "Speed Test Project", "Project form: type name (third)");
    if (await page.locator("#project-client option").count() > 2) await PK("#project-client", await page.locator("#project-client option").nth(1).getAttribute("value"), "Project form: pick client");
    await T("#project-save-btn", "Project form: Save a new project");

    // Setup (not timed): entries in two currencies and two years for the new IGV company, an expected payment due today.
    await page.evaluate(async () => {
      const co = meta.companies.find((c) => /Speed Test/.test(c.name));
      const pr = meta.projects.find((x) => /Speed Test Project/.test(x.name));
      const cat = (type) => meta.categories.find((c) => c.type === type) || meta.categories[0];
      const pm = (meta.paymentMethods || meta.payment_methods || [])[0];
      const base = { company_id: co.id, project_id: pr.id, payment_method_id: pm ? pm.id : "", paid_by: "me" };
      await callApi("createEntry", Object.assign({}, base, { type: "expense", date: "2026-12-01", amount: 118, currency: "PEN", category_id: cat("expense").id, description: "Seed cost", igv_amount: 18 }));
      await callApi("createEntry", Object.assign({}, base, { type: "expense", date: "2025-06-10", amount: 59, currency: "PEN", category_id: cat("expense").id, description: "Seed cost 2025", igv_amount: 9 }));
      await callApi("createEntry", Object.assign({}, base, { type: "income", date: "2026-12-02", amount: 500, currency: "USD", category_id: cat("income").id, description: "Seed income USD" }));
      await callApi("addExpectedPayment", { project_id: pr.id, client_id: "", amount: "250", currency: "PEN", due_date: new Date().toISOString().slice(0, 10), invoice_no: "", note: "seed", igv_included: false });
    }).catch((e) => console.log("  seed failed:", e.message));
    await PK("#business-period", await page.locator("#business-period option").first().getAttribute("value"), "Companies: refresh list after seeding");
    // a closed projects toggle, if any
    if (await vis("#business-list button.add-inline:has-text('closed')")) await T("#business-list button.add-inline:has-text('closed')", "Companies: toggle closed projects");

    // a project straight from the list
    await T("#business-list .recurring-row:has(.recurring-row-sub)", "Companies: open a project from the list");
    await T("#business-detail-back-btn", "Project screen: Back to the list");
    // company detail
    await T("#business-list h3", "Companies: open a company (title)");
    await T("#business-detail-back-btn", "Company screen: Back");
    await T("#business-list .recurring-row", "Companies: open a company (summary row)");
    // currency chips
    if (await vis("#business-detail-body .business-chip")) await T("#business-detail-body .business-chip", "Company screen: currency chip");
    // expected payment row from the company screen opens the project
    if (await vis("#business-detail-body .xp-row .xp-main")) {
      await T("#business-detail-body .xp-row .xp-main", "Company screen: tap an expected payment (opens its project)");
      await T("#business-detail-back-btn", "Project screen: Back to company");
      // back goes to the list; reopen the company
      await T("#business-list .business-company-head h3", "Companies: reopen a company");
    }
    await T("#business-detail-statement-btn", "Company screen: Statement of this company");
    await statement(T, TY, vis, backdropTap, yes, no, s, page);
    // back from statement returns to detail
    await T("#statement-back-btn", "Statement: Back");
    if (await vis("#business-detail-igv-btn")) {
      await T("#business-detail-igv-btn", "Company screen: IGV button");
      await igv(T, TY, PK, vis, backdropTap, yes, s, page);
      await T("#igv-back-btn", "IGV screen: Back");
    }
    await T("#business-detail-add-project", "Company screen: + Project");
    await T("#project-modal-close", "Project form: close with X (from company screen)");
    await T(".business-project-row", "Company screen: open a project row");
    await project(T, TY, PK, vis, backdropTap, yes, no, s, page);
    await T("#business-detail-back-btn", "Project screen: Back");
    // the new company has IGV switched on
    await T((p) => p.locator("#business-list .business-company-head h3").filter({ hasText: /Speed Test/ }), "Companies: open the IGV company");
    if (await vis("#business-detail-body .business-chip")) { await T("#business-detail-body .business-chip >> nth=1", "IGV company screen: currency chip"); await T("#business-detail-body .business-chip >> nth=0", "IGV company screen: currency chip (other)"); }
    await T("#business-detail-body .xp-row .xp-main", "IGV company screen: tap an expected payment");
    await T("#business-detail-back-btn", "Project screen: Back (from expected payment)");
    await T((p) => p.locator("#business-list .business-company-head h3").filter({ hasText: /Speed Test/ }), "Companies: open the IGV company (again)");
    if (await vis("#business-detail-igv-btn")) {
      await T("#business-detail-igv-btn", "Company screen: IGV button");
      await igv(T, TY, PK, vis, backdropTap, yes, s, page);
      await T("#igv-back-btn", "IGV screen: Back");
    }
    await T("#business-detail-back-btn", "Company screen: Back to list (IGV company)");
    // company edit + delete (asks)
    await T("#business-list .business-company-head h3", "Companies: reopen the first company");
    await T("#business-detail-edit-btn", "Company screen: edit pencil");
    await T("#company-name", "Company form: focus the name");
    await TY("#company-name", "Demo Studio Renamed", "Company form: retype name");
    await T("#company-save-btn", "Company form: Save changes");
    await T("#business-detail-edit-btn", "Company screen: edit pencil (again)");
    await T("#company-delete-btn", "Company form: Delete (asks)");
    if (await vis("#app-confirm-back")) await no("Company form: cancel the delete question");
    await T("#company-modal-close", "Company form: close with X after the question");
    await T("#business-detail-back-btn", "Company screen: Back to list");

    // people
    await T("#business-people-btn", "Companies: People button");
    await people(T, TY, PK, vis, backdropTap, yes, no, s, page);
    await T("#people-back-btn", "People: Back");

    // delete the empty company from the list via edit mode
    await T("#business-edit-btn", "Companies: Edit mode (to delete)");
    await T((p) => p.locator("#business-list .business-company-head").filter({ hasText: /EMPTY|Speed Test/i }).first(), "Companies: tick a company to delete");
    await T("#business-delete-selected-btn", "Companies: Delete ticked company (asks)");
    if (await vis("#app-confirm-ok")) await yes("Companies: confirm the delete");
    if (await vis("#business-done-btn")) await T("#business-done-btn", "Companies: Done editing (after delete)");

    // Home's expected-payments card
    await T('.nav-btn[data-screen="entries"]', "Home tab: open");
    await s.exitTutorial();
    if (await vis("#business-expected-card .business-expected-row")) await T("#business-expected-card .business-expected-row", "Home: tap an expected payment in the business card");
    else console.log("  note: Home business card not showing");
    // the company test copy ("Try a company copy"), last because it switches the phone into a demo
    await T(moreTab, "More tab: open (before the company test copy)");
    if (!(await vis("#business-demo-open"))) { if (await vis("#more-business-btn")) await T("#more-business-btn", "More: open Companies & projects (last time)"); }
    // NOT tapped: "Try a company copy" reloads the whole page into a demo app, which throws away this run's code coverage.
    if (process.env.BIZ_DEMO && await vis("#business-demo-open")) await T("#business-demo-open", "Companies: Try a company copy", { timeout: 15000 });
  } finally {
    const rows = await s.done("business-" + copyName).catch((e) => { console.log("done failed", e.message); return s.rows; });
    copy.stop();
    for (const r of rows) console.log(copyName.padEnd(6), r.label.padEnd(60), "react", r.reactionMs, "ready", r.readyMs, "phone", r.phoneEstMs, "w", r.waves, "c", r.calls.filter((c) => !c.bg).map((c) => `${c.action}:${c.reads}r${c.repeated ? "!" : ""}`).join(","), r.failed ? "FAILED" : "", r.timedOut ? "TIMEOUT" : "", r.errors ? "ERR " + r.errors : "");
  }
}

async function statement(T, TY, vis, backdropTap, yes, no, s, page) {
  if (await vis("#statement-body .statement-opening-row")) await T("#statement-body .statement-opening-row", "Statement: open an opening-figures row");
  else await T("#statement-add-opening-btn", "Statement: add opening figures");
  if (await vis("#opening-modal-backdrop:not([hidden])")) {
    await T("#opening-modal-close", "Opening figures: close with X");
    await T("#statement-add-opening-btn", "Statement: add opening figures");
    await backdropTap("opening-modal-backdrop", "Opening figures: close with a tap outside");
    await T("#statement-add-opening-btn", "Statement: add opening figures (again)");
    await s.step("Opening figures: type a date", (p) => p.fill("#opening-date", "2026-01-01"));
    await TY("#opening-income", "1000", "Opening figures: type income");
    await TY("#opening-igv-collected", "180", "Opening figures: type IGV collected");
    await TY("#opening-costs", "400", "Opening figures: type costs");
    await TY("#opening-igv-credit", "72", "Opening figures: type IGV credit");
    await TY("#opening-note", "start", "Opening figures: type note");
    await T("#opening-save-btn", "Opening figures: Save");
    await T("#statement-body .statement-opening-row", "Statement: open the saved opening row");
    await T("#opening-delete-btn", "Opening figures: Delete (asks)");
    if (await vis("#app-confirm-back")) await no("Opening figures: cancel the delete question");
    await T("#opening-modal-close", "Opening figures: close with X (edit)");
  }
  await T("#statement-add-compare-btn", "Statement: add accountant's figures");
  await T("#accountant-modal-close", "Accountant figures: close with X");
  await T("#statement-add-compare-btn", "Statement: add accountant's figures (again)");
  await backdropTap("accountant-modal-backdrop", "Accountant figures: close with a tap outside");
  await T("#statement-add-compare-btn", "Statement: add accountant's figures (third)");
  await TY("#accountant-income", "1000", "Accountant figures: type income");
  await TY("#accountant-igv-collected", "180", "Accountant figures: type IGV collected");
  await TY("#accountant-costs", "400", "Accountant figures: type costs");
  await TY("#accountant-igv-credit", "72", "Accountant figures: type IGV credit");
  await TY("#accountant-note", "check", "Accountant figures: type note");
  await T("#accountant-save-btn", "Accountant figures: Save");
  await T("#statement-body .statement-compare", "Statement: open saved accountant figures");
  await T("#accountant-delete-btn", "Accountant figures: Delete");
  if (await vis("#app-confirm-ok")) await yes("Accountant figures: confirm delete");
  await T("#statement-csv-btn", "Statement: CSV / share button");
}

async function igv(T, TY, PK, vis, backdropTap, yes, s, page) {
  const years = await page.locator("#igv-year option").evaluateAll((os) => os.map((o) => o.value));
  if (years.length > 1) { await PK("#igv-year", years[1], "IGV: pick another year"); await PK("#igv-year", years[0], "IGV: pick the first year"); }
  await T("#igv-add-payment-btn", "IGV: + add a payment");
  await T("#igv-payment-modal-close", "IGV payment: close with X");
  await T("#igv-add-payment-btn", "IGV: + add a payment (again)");
  await backdropTap("igv-payment-modal-backdrop", "IGV payment: close with a tap outside");
  await T("#igv-add-payment-btn", "IGV: + add a payment (third)");
  await T("#igv-payment-save-btn", "IGV payment: Save with no amount (refused)");
  await TY("#igv-payment-amount", "50", "IGV payment: type amount");
  await TY("#igv-payment-note", "paid", "IGV payment: type note");
  await T("#igv-payment-save-btn", "IGV payment: Save");
  if (await vis("#igv-body .igv-payment-row")) {
    await T("#igv-body .igv-payment-row", "IGV: open a saved payment");
    await T("#igv-payment-delete-btn", "IGV payment: Delete");
    if (await vis("#app-confirm-ok")) await yes("IGV payment: confirm delete");
  }
}

async function project(T, TY, PK, vis, backdropTap, yes, no, s, page) {
  // owed rows
  if (await vis("#business-detail-body .business-owed-row")) { await T("#business-detail-body .business-owed-row", "Project screen: tap who owes (opens loan screen)"); await T('.nav-btn[data-screen="more"]', "More tab: back after loan screen"); }
  await T("#business-detail-add-expected", "Project screen: + Expected payment");
  await T("#expected-modal-close", "Expected payment form: close with X");
  await T("#business-detail-add-expected", "Project screen: + Expected payment (again)");
  await backdropTap("expected-modal-backdrop", "Expected payment form: close with a tap outside");
  await T("#business-detail-add-expected", "Project screen: + Expected payment (third)");
  await T("#expected-save-btn", "Expected payment form: Save with no amount (refused)");
  if (await page.locator("#expected-client option").count() > 1) await PK("#expected-client", await page.locator("#expected-client option").nth(1).getAttribute("value"), "Expected payment form: pick client");
  await TY("#expected-amount", "300", "Expected payment form: type amount");
  await TY("#expected-invoice", "F001-1", "Expected payment form: type invoice");
  await TY("#expected-note", "note", "Expected payment form: type note");
  if (await vis("#expected-igv")) await s.check("#expected-igv", "Expected payment form: tick Includes IGV");
  await T("#expected-save-btn", "Expected payment form: Save");
  await T("#business-detail-body .xp-row .xp-main", "Project screen: open an expected payment");
  await T("#expected-delete-btn", "Expected payment form: Delete");
  if (await vis("#app-confirm-ok")) await yes("Expected payment form: confirm delete");
  if (await vis("#expected-modal-backdrop:not([hidden])")) await T("#expected-modal-close", "Expected payment form: close with X (edit)");
  await T('#business-detail-body [data-act="cover"]', "Project screen: Cover an expected payment");
  if (await vis('#business-detail-body [data-act="uncover"]')) await T('#business-detail-body [data-act="uncover"]', "Project screen: Uncover an expected payment");
  // "Received" opens the + form
  if (await vis('#business-detail-body [data-act="received"]')) {
    await T('#business-detail-body [data-act="received"]', "Project screen: Received (opens the + income form)");
    await T("#entry-modal-close, #new-entry-close, .currency-modal-close:visible", "Income form: close with X");
  }
  // project statement
  await T("#business-detail-statement-btn", "Project screen: Statement of this project");
  await T("#statement-back-btn", "Project statement: Back");
  // project edit
  await T("#business-detail-edit-btn", "Project screen: edit pencil");
  await T("#project-save-btn", "Project form: Save changes");
  await T("#business-detail-edit-btn", "Project screen: edit pencil (again)");
  await T("#project-delete-btn", "Project form: Delete (asks)");
  if (await vis("#app-confirm-back")) await no("Project form: cancel the delete question");
  await T("#project-modal-close", "Project form: close with X (edit)");
  await T("#business-detail-status-btn", "Project screen: Close project");
  await T("#business-detail-back-btn", "Project screen: Back (project is closed)");
  await T("#business-list button.add-inline:has-text('closed')", "Companies: show closed projects");
  await T("#business-list button.add-inline:has-text('closed') + div .recurring-row", "Companies: open a closed project");
  await T("#business-detail-status-btn", "Project screen: Reopen project");
  // project entries
  if (await vis("#business-detail-entries .entry-row")) await T("#business-detail-entries .entry-row", "Project screen: open an entry");
}

async function people(T, TY, PK, vis, backdropTap, yes, no, s, page) {
  await T("#people-add-btn", "People: + add a person");
  await T("#person-modal-close", "Person form: close with X");
  await T("#people-add-btn", "People: + add a person (again)");
  await backdropTap("person-modal-backdrop", "Person form: close with a tap outside");
  await T("#people-add-btn", "People: + add a person (third)");
  await T("#person-save-btn", "Person form: Save with empty name (refused)");
  await TY("#person-name", "Speed Test Client", "Person form: type name");
  await PK("#person-role", "supplier", "Person form: pick role");
  await PK("#person-role", "client", "Person form: pick role client");
  await T("#person-save-btn", "Person form: Save");
  await T("#people-edit-btn", "People: Edit mode on");
  await T("#people-selectall-btn", "People: Select all");
  await T("#people-selectall-btn", "People: Select none");
  await T("#people-list .recurring-row, #people-list .friends-check-row", "People: tick a person");
  await T("#people-delete-selected-btn", "People: Delete ticked (asks)");
  if (await vis("#app-confirm-back")) await no("People: cancel the delete question");
  await T("#people-done-btn", "People: Done editing");
  await T("#people-list .recurring-row", "People: open a person");
  if (await vis("#person-debts-btn")) {
    await T("#person-debts-btn", "Person form: See their debts");
    await T('.nav-btn[data-screen="more"]', "More tab: back from the loan screen");
    if (!(await vis("#screen-business-people:not([hidden])"))) { console.log("  note: not back on People after loan screen"); }
  } else await T("#person-modal-close", "Person form: close with X (existing person)");
  await T((p) => p.locator("#people-list .recurring-row").filter({ hasText: /Speed Test Client/ }), "People: open the person just added");
  await T("#person-delete-btn", "Person form: Delete (asks)");
  if (await vis("#app-confirm-ok")) await yes("Person form: confirm delete");
}

(async () => { for (const c of COPIES) await sweep(c); })().catch((e) => { console.error(e); process.exit(1); });
