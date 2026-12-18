// Speed audit, area "loans": the Loans tab, a friend's loan screen, repayments, forgiving, reminders, bank loans, money queue, More -> Friends.
const R = require("../recorder");
const { look } = require("./loans-lib");
const COPIES = process.env.COPY ? process.env.COPY.split(",") : ["owner", "friend", "empty"];
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sweep(copyName) {
  const copy = await R.startCopy({ agent: "loans", copy: copyName, port: 4324 });
  // a loan typed by hand in the Sheet for someone who is not in Friends (the Loans tab then asks who this is)
  await fetch(copy.base + "/__typerow", { method: "POST", body: JSON.stringify({ sheet: "Loans", fields: { id: "audit-ghost-loan", friend_id: "audit-ghost-friend", direction: "they_owe_me", origin: "cash", amount: "30", currency: "PEN", date: "2026-12-01", description: "Ghost loan", status: "outstanding" } }) });
  const s = await R.open(copy);
  const p = s.page;
  const L = async (l, root) => { if (process.env.LOOK) { await p.evaluate((r) => { window.__lookRoot = r; }, root || null); await look(p, l); } };
  const T = (sel, label, o) => s.tap(sel, label, o);
  const has = async (sel) => (await p.locator(sel).first().count()) > 0 && (await p.locator(sel).first().isVisible().catch(() => false));
  // tap only when the thing is on screen on this copy (a copy without it simply has no such tap)
  const TI = async (sel, label, o) => { if (await has(sel)) return T(sel, label, o); console.log(`[${copyName}] skip (not on screen): ${label}`); };
  const backdropTap = (label) => s.step(label, (pg) => pg.touchscreen.tap(4, 4));
  // untimed: close every open window and go back to the Loans tab, then wait until it is calm
  const reset = async () => {
    for (let i = 0; i < 10; i++) {
      const n = await p.evaluate(() => {
        const bds = [...document.querySelectorAll(".currency-modal-backdrop")].filter((e) => !e.hidden && getComputedStyle(e).display !== "none");
        if (!bds.length) return 0;
        const b = bds[bds.length - 1]; const x = b.querySelector(".currency-modal-close, [id$=-close], [id$=-cancel], [id$=-back]");
        if (x) x.click(); else b.hidden = true;
        return bds.length;
      });
      if (!n) break;
      await sleep(500);
    }
    await p.evaluate(() => { const b = document.querySelector('.nav-btn[data-screen="loans"]'); if (b) b.click(); });
    await sleep(2500);
  };
  const section = async (name, fn) => {
    if (ONLY && !ONLY.includes(name)) return;
    const before = s.rows.length;
    try { await fn(); } catch (e) { console.log(`[${copyName}] SECTION ${name} threw: ${String(e.message).split("\n")[0]}`); }
    const bad = s.rows.slice(before).filter((r) => r.failed);
    bad.forEach((r) => console.log(`[${copyName}] FAILED ${r.label}: ${r.failed}`));
    await reset().catch((e) => console.log("reset failed", e.message));
  };
  const friendRow = (n) => (pg) => pg.locator("#loans-owed-to-me-list .loan-row").nth(n);

  try {
    await s.start();
    await s.exitTutorial();
    await T('.nav-btn[data-screen="loans"]', "Tab: Loans");
    await s.exitTutorial();
    await sleep(1000);

    await section("list", async () => {
      await TI("#loans-scope", "Loans: tap the Show filter").catch(() => {});
      if (await has("#loans-scope option:nth-child(2)") || (await p.locator("#loans-scope option").count()) > 1) {
        await s.pick("#loans-scope", { index: 1 }, "Loans: Show filter, pick the second choice");
        await s.pick("#loans-scope", { index: 0 }, "Loans: Show filter, back to Everything");
        if ((await p.locator("#loans-scope option").count()) > 2) await s.pick("#loans-scope", { index: 2 }, "Loans: Show filter, pick a company");
        await s.pick("#loans-scope", { index: 0 }, "Loans: Show filter, back to Everything (2)");
      }
      if (await has("#loans-search")) {
        await s.type("#loans-search", "Lia", "Loans: type in the search box");
        await s.type("#loans-search", "", "Loans: clear the search box");
      }
      await TI("#loans-moves-toggle", "Loans: open All loans and repayments");
      await TI("#loans-moves-list .entry-row, #loans-moves-list .flow-row, #loans-moves-list > div:not(.status-msg)", "Loans: tap a line of All loans and repayments");
      await reset();
      await TI("#loans-moves-toggle", "Loans: close All loans and repayments");
      await TI("#loans-settled-toggle", "Loans: open Settled people");
      await TI("#loans-settled-list .balance-row", "Loans: open a settled person");
      await L("settled person", "#loan-detail-modal-backdrop");
      await backdropTap("Loan screen: tap outside to close");
      await TI("#loans-settled-toggle", "Loans: close Settled people");
    });

    await section("friendScreen", async () => {
      await T(friendRow(2), "Loans: open a friend's screen");
      await L("detail", "#loan-detail-modal-backdrop");
      await TI("#loan-detail-paid-toggle", "Loan screen: show already paid");
      await TI("#loan-detail-paid-list .loan-detail-row-main", "Loan screen: tap an already-paid loan");
      await L("after paid tap");
      await reset(); await T(friendRow(2), "Loans: open a friend's screen (2)");
      await TI("#loan-detail-paid-toggle", "Loan screen: show already paid (2)");
      await TI("#loan-detail-paid-toggle", "Loan screen: hide already paid");
      await TI("#loan-detail-list .loan-detail-row-main", "Loan screen: tap a shared-expense loan");
      await L("after loan row tap");
      await reset(); await T(friendRow(2), "Loans: open a friend's screen (3)");
      await TI("#loan-detail-modal-close", "Loan screen: close with the X");
      await T(friendRow(2), "Loans: open a friend's screen (4)");
    });

    await section("history", async () => {
      await T(friendRow(2), "Loans: open a friend's screen (history)");
      await T("#loan-history-btn", "Loan screen: open Repayment history");
      await L("history", "#history-modal-backdrop");
      const rows = "#history-repayments .loan-detail-row";
      await T((pg) => pg.locator(rows).nth(0), "History: tap a repayment");
      await L("reassign", "#reassign-modal-backdrop");
      await TI("#reassign-limit", "Reassign: tick Pay only the selected loans", { force: true });
      await T("#reassign-close", "Reassign: close with the X");
      await T((pg) => pg.locator(rows).nth(1), "History: tap a repayment (2)");
      await TI("#reassign-amount", "Reassign: focus the amount");
      await s.type("#reassign-amount", "5", "Reassign: type an amount");
      await T("#reassign-cancel", "Reassign: Cancel");
      await T((pg) => pg.locator(rows).nth(2), "History: tap a repayment (3)");
      await TI("#reassign-record-btn", "Reassign: record the repayment entry");
      await T((pg) => pg.locator(rows).first(), "History: tap a repayment (4)");
      await T("#reassign-save", "Reassign: Save");
      await sleep(2000);
      await L("after reassign save");
      await T((pg) => pg.locator(rows).first(), "History: tap a repayment (5)");
      await T("#reassign-delete", "Reassign: Delete the repayment");
      await L("delete confirm");
      await TI("#app-confirm-ok", "Reassign: confirm the delete");
      await sleep(2000);
      await TI("#history-modal-close", "History: close with the X");
    });

    await section("repay", async () => {
      await T(friendRow(3), "Loans: open a friend's screen (repay)");
      await T("#record-repayment-btn", "Loan screen: Record repayment");
      await L("settlement", "#settlement-modal-backdrop");
      await TI("#settlement-currency-chips .currency-chip", "Repayment: tap a currency chip");
      await s.type("#settlement-amount", "10", "Repayment: type the amount");
      await TI("#settlement-choose-btn", "Repayment: Choose which loans this pays");
      await L("choose", "#settlement-modal-backdrop");
      await TI("#settlement-choose-limit", "Repayment: tick Pay only the selected", { force: true });
      await TI("#settlement-choose-panel input[type=checkbox], #settlement-choose-list input[type=checkbox]", "Repayment: tick a loan", { force: true });
      await TI("#settlement-choose-forgive, #settlement-one-forgive", "Repayment: tick forgive the rest", { force: true });
      await s.pick("#settlement-payment-method", { index: 1 }, "Repayment: pick an account");
      await TI("#settlement-list .settlement-row, #settlement-list > div", "Repayment: tap a repayment row");
      await T("#settlement-save-btn", "Repayment: Save");
      await sleep(3000);
      await L("after save");
    });
    const byName = (n) => (pg) => pg.locator("#loans-owed-to-me-list .loan-row", { hasText: n }).first();

    await section("forgive", async () => {
      await T(byName("Kai"), "Loans: open a friend's screen (forgive)");
      await T("#loan-forgive-any-btn", "Loan screen: Forgive a debt (several loans)");
      await L("forgive pick", "#forgive-pick-backdrop");
      await T("#forgive-pick-close", "Forgive: close the picker with the X");
      await T("#loan-forgive-any-btn", "Loan screen: Forgive a debt (several loans) again");
      await T("#forgive-pick-list .loan-forgive-choice", "Forgive: pick a loan");
      await L("forgive modal", "#forgive-modal-backdrop");
      await s.type("#forgive-amount", "1", "Forgive: type an amount");
      await s.pick("#forgive-category", { index: 1 }, "Forgive: pick a category");
      await T("#forgive-modal-close", "Forgive: close with the X");
      await T("#loan-forgive-any-btn", "Loan screen: Forgive a debt (3)");
      await T("#forgive-pick-list .loan-forgive-choice", "Forgive: pick a loan (2)");
      await backdropTap("Forgive: tap outside to close");
      await T("#loan-forgive-any-btn", "Loan screen: Forgive a debt (4)");
      await T("#forgive-pick-list .loan-forgive-choice", "Forgive: pick a loan (3)");
      await s.pick("#forgive-category", { index: 1 }, "Forgive: pick a category (2)");
      await T("#forgive-save-btn", "Forgive: Save");
      await sleep(3000);
      await reset();
      // a person with one single debt: the button opens the Forgive window at once
      await T(byName("Demo Owing"), "Loans: open a friend's screen (one debt)");
      await T("#loan-forgive-any-btn", "Loan screen: Forgive a debt (one loan)");
      await L("forgive modal one", "#forgive-modal-backdrop");
      await s.pick("#forgive-category", { index: 1 }, "Forgive: pick a category (one loan)");
      await T("#forgive-save-btn", "Forgive: Save (one loan)");
      await sleep(3000);
    });

    await section("remind", async () => {
      await T(friendRow(5), "Loans: open a friend's screen (remind)");
      await TI("#loan-remind-btn", "Loan screen: Remind on WhatsApp");
      await L("remind", "#loan-remind-modal-backdrop");
      await s.type("#loan-remind-text", "My own words about the debt {list}", "Remind: edit the message");
      await TI("#loan-remind-reset", "Remind: Reset the message");
      await TI("#loan-remind-langs [data-lang]:not(.active)", "Remind: pick another language");
      await TI("#app-confirm-ok", "Remind: keep my words / rewrite (confirm)");
      await sleep(600);
      await TI("#loan-remind-langs [data-lang]:not(.active)", "Remind: pick the other language");
      await s.type("#loan-remind-phone", "912345678", "Remind: type a phone number");
      await TI("#loan-remind-template", "Remind: Change the template");
      await L("tpl", "#remind-tpl-modal-backdrop");
      await TI("#remind-tpl-default", "Template: back to the default");
      await s.type("#remind-tpl-text", "Hi {name}, you owe {amount}", "Template: type the text");
      await TI("#remind-tpl-save", "Template: Save");
      await TI("#loan-remind-template", "Remind: Change the template (2)");
      await TI("#remind-tpl-close", "Template: close with the X");
      await TI("#loan-remind-copy", "Remind: Copy the message");
      await TI("#loan-remind-send", "Remind: Send on WhatsApp");
      await sleep(1000);
      await p.evaluate(() => { document.querySelectorAll("a[target=_blank]").forEach(() => {}); });
      await TI("#loan-remind-close", "Remind: close with the X");
    });

    await section("cashLoan", async () => {
      await T("#add-loan-btn", "Loans: + (they owe me)");
      await L("loan modal", "#loan-modal-backdrop");
      await TI("#loan-direction-tabs .type-tab:nth-child(2)", "Loan form: tab I owe them");
      await TI("#loan-direction-tabs .type-tab:nth-child(1)", "Loan form: tab they owe me");
      await TI("#loan-opening", "Loan form: tick From before the app", { force: true });
      await TI("#loan-opening", "Loan form: untick From before the app", { force: true });
      await s.pick("#loan-friend", { index: 2 }, "Loan form: pick a friend");
      await s.pick("#loan-friend", "__more__", "Loan form: pick More… in the friend list");
      await L("friend screen", "#friend-screen-backdrop");
      await s.type("#friend-search", "a", "Friend screen: type in the search");
      await TI("#friend-screen-add", "Friend screen: add a friend");
      await L("add prompt");
      await TI("#name-ask-close", "Friend prompt: close with the X");
      await s.pick("#loan-friend", "__more__", "Loan form: pick More… in the friend list (2)");
      await TI("#friend-screen-close", "Friend screen: close with the X");
      await s.pick("#loan-friend", "__more__", "Loan form: pick More… in the friend list (3)");
      await TI("#friend-screen-done", "Friend screen: Done");
      await s.pick("#loan-friend", "__more__", "Loan form: pick More… in the friend list (4)");
      await T("#friend-screen-backdrop .friend-option >> nth=1", "Friend screen: pick a friend");
      await s.type("#loan-amount", "25.5", "Loan form: type the amount");
      await s.pick("#loan-payment-method", { index: 1 }, "Loan form: pick an account");
      await s.type("#loan-description", "Audit loan", "Loan form: type a description");
      await T("#loan-modal-close", "Loan form: close with the X");
      await T("#add-loan-btn", "Loans: + (2)");
      await backdropTap("Loan form: tap outside to close");
      // a brand-new friend added from the loan form
      await T("#add-loan-btn", "Loans: + (3)");
      await s.pick("#loan-friend", "__add__", "Loan form: pick Add a friend");
      await L("add friend prompt");
      await s.type("#name-ask-input", "Audit Pal", "Friend prompt: type the name");
      await T("#name-ask-ok", "Friend prompt: Add");
      await sleep(2500);
      await s.type("#loan-amount", "40", "Loan form: type the amount (2)");
      await s.pick("#loan-payment-method", { index: 1 }, "Loan form: pick an account (2)");
      await s.type("#loan-description", "Audit R1", "Loan form: type a description (2)");
      await T("#loan-save-btn", "Loan form: Save a new loan");
      await sleep(3000);
      await reset();
      await T("#add-loan-owe-btn", "Loans: + (I owe)");
      await s.pick("#loan-friend", { label: "Audit Pal" }, "Loan form: pick a friend (I owe)");
      await s.type("#loan-amount", "12", "Loan form: type the amount (I owe)");
      await s.pick("#loan-payment-method", { index: 1 }, "Loan form: pick an account (I owe)");
      await s.type("#loan-description", "Audit debt", "Loan form: type a description (I owe)");
      await T("#loan-save-btn", "Loan form: Save a new debt I owe");
      await sleep(3000);
      await reset();
      // a repayment on that friend, then deleting the loan the repayment paid
      const pal = byName("Audit Pal");
      await T(pal, "Loans: open a friend's screen (Audit Pal)");
      await L("pal", "#loan-detail-modal-backdrop");
      await T("#record-repayment-btn", "Loan screen: Record repayment (Audit Pal)");
      await s.type("#settlement-amount", "10", "Repayment: type the amount (Audit Pal)");
      await s.pick("#settlement-payment-method", { index: 1 }, "Repayment: pick an account (Audit Pal)");
      await T("#settlement-save-btn", "Repayment: Save (Audit Pal)");
      await sleep(3500);
      await L("pal after repay", "#loan-detail-modal-backdrop");
      const r1 = "#loan-detail-list .loan-detail-row-main:has-text('Audit R1')";
      for (const [btn, label] of [["#repay-choice-close", "close with the X"], ["#repay-choice-back", "Back"]]) {
        await T(r1, "Loan screen: tap a cash loan (" + label + ")");
        await T("#loan-delete-btn", "Loan form: Delete the loan (" + label + ")");
        await L("repay choice", "#repay-choice-backdrop");
        await T(btn, "Repayments of a deleted loan: " + label);
        await sleep(600);
        await TI("#loan-modal-close", "Loan form: close with the X (after " + label + ")");
      }
      await T(r1, "Loan screen: tap a cash loan (keep)");
      await T("#loan-delete-btn", "Loan form: Delete the loan (keep)");
      await T("#repay-choice-keep", "Repayments of a deleted loan: Keep the payments");
      await sleep(3500);
      await L("pal after delete", "#loan-detail-modal-backdrop");
      await reset();
      // a new loan for the same person: the kept payment can be applied to it
      await T("#add-loan-btn", "Loans: + (4)");
      await s.pick("#loan-friend", { label: "Audit Pal" }, "Loan form: pick a friend (R2)");
      await s.type("#loan-amount", "25", "Loan form: type the amount (R2)");
      await s.pick("#loan-payment-method", { index: 1 }, "Loan form: pick an account (R2)");
      await s.type("#loan-description", "Audit R2", "Loan form: type a description (R2)");
      await T("#loan-save-btn", "Loan form: Save a new loan (R2)");
      await sleep(3500);
      await reset();
      await T(pal, "Loans: open a friend's screen (Audit Pal, R2)");
      await L("pal R2", "#loan-detail-modal-backdrop");
      await TI("#loan-detail-list .loan-detail-forgive-btn", "Loan screen: Apply a kept payment");
      await L("apply", "#reassign-modal-backdrop");
      await TI("#reassign-close", "Apply: close with the X");
      const r2 = "#loan-detail-list .loan-detail-row-main:has-text('Audit R2')";
      await T("#loan-detail-list .loan-detail-row-main:has-text('Audit debt')", "Loan screen: tap the debt that has a kept payment");
      await L("loan edit debt", "#loan-modal-backdrop");
      await TI("#loan-apply-btn", "Loan form: Apply to a loan");
      await TI("#reassign-list input[type=checkbox]", "Apply: tick a loan", { force: true });
      await TI("#reassign-save", "Apply: Save");
      await sleep(3500);
      await reset();
      await T(pal, "Loans: open a friend's screen (Audit Pal, R2) (2)");
      await T(r2, "Loan screen: tap a cash loan (R2) (2)");
      await TI("#loan-forgive-btn", "Loan form: Forgive");
      await TI("#forgive-modal-close", "Forgive: close with the X (from loan form)");
      await T(r2, "Loan screen: tap a cash loan (R2) (3)");
      await s.type("#loan-description", "Audit R2 edited", "Loan form: edit the description");
      await T("#loan-save-btn", "Loan form: Save changes");
      await sleep(3500);
      await T("#loan-detail-list .loan-detail-row-main:has-text('Audit R2')", "Loan screen: tap a cash loan (R2) (4)");
      await T("#loan-delete-btn", "Loan form: Delete the loan (R2)");
      await L("delete R2", "#repay-choice-backdrop");
      await L("delete R2 confirm", "#app-confirm-backdrop");
      if (await has("#repay-choice-cancel")) await T("#repay-choice-cancel", "Repayments of a deleted loan: Delete and cancel the repayments");
      else await TI("#app-confirm-ok", "Loan form: confirm the delete");
      await sleep(3500);
    });

    await section("unknown", async () => {
      await T(byName("unknown"), "Loans: tap a person not in Friends");
      await L("unknown", "#loan-unknown-modal-backdrop");
      await T("#loan-unknown-close", "Unknown person: close with the X");
      await T(byName("unknown"), "Loans: tap a person not in Friends (2)");
      await s.pick("#loan-unknown-friend", { index: 1 }, "Unknown person: pick who it is");
      await T("#loan-unknown-save", "Unknown person: Save");
      await sleep(3000);
    });

    await section("bankLoan", async () => {
      await T("#add-bank-loan-btn", "Loans: Bank loan");
      await L("bank form", "#bank-loan-modal-backdrop");
      await T("#bank-loan-close", "Bank loan form: close with the X");
      await T("#add-bank-loan-btn", "Loans: Bank loan (2)");
      await T("#bank-cancel", "Bank loan form: Cancel");
      await T("#add-bank-loan-btn", "Loans: Bank loan (3)");
      await s.type("#bank-lender", "Audit Bank", "Bank loan form: type the bank");
      await s.type("#bank-description", "Audit bank loan", "Bank loan form: type a description");
      await s.type("#bank-amount", "1200", "Bank loan form: type the amount");
      await s.pick("#bank-currency", { index: 1 }, "Bank loan form: pick a currency");
      await s.pick("#bank-currency", { index: 0 }, "Bank loan form: pick the first currency");
      await s.step("Bank loan form: type the date", (pg) => pg.fill("#bank-date", "2026-11-01"));
      await s.pick("#bank-account", { index: 1 }, "Bank loan form: pick the account");
      await TI("#bank-opening", "Bank loan form: tick From before the app", { force: true });
      await TI("#bank-opening", "Bank loan form: untick From before the app", { force: true });
      await TI('input[name="bank-mode"][value="installment"]', "Bank loan form: mode Installment", { force: true });
      await TI('input[name="bank-mode"][value="manual"]', "Bank loan form: mode Manual", { force: true });
      await TI("#bank-add-row", "Bank loan form: Add an installment");
      await TI('input[name="bank-mode"][value="rate"]', "Bank loan form: mode Rate", { force: true });
      await s.type("#bank-gen-count", "6", "Bank loan form: type the number of installments");
      await s.step("Bank loan form: type the first date", (pg) => pg.fill("#bank-gen-first", "2026-12-01"));
      await s.pick("#bank-gen-freq", { index: 1 }, "Bank loan form: pick the frequency");
      await s.pick("#bank-gen-freq", { index: 0 }, "Bank loan form: pick the frequency (monthly)");
      await s.type("#bank-gen-grace", "1", "Bank loan form: type the grace months");
      await s.type("#bank-gen-grace", "0", "Bank loan form: type zero grace");
      await L("bank gen", "#bank-loan-modal-backdrop");
      await s.type("#bank-gen-rate", "1.5", "Bank loan form: type the rate");
      await T("#bank-gen-btn", "Bank loan form: Make the installments");
      await sleep(1500);
      await L("bank gen after", "#bank-loan-modal-backdrop");
      if (process.env.LOOK) console.log("bank error:", await p.evaluate(() => document.getElementById("bank-error").textContent), "rows:", await p.evaluate(() => document.querySelectorAll("#bank-rows input, #bank-rows-body input").length));
      await TI("#bank-rows input", "Bank loan form: focus an installment box");
      await T("#bank-save", "Bank loan form: Save");
      await sleep(4000);
      await L("after bank save");
      // the loan's own screen opened: open its schedule
      await TI(".loan-sched-btn", "Loan screen: open the schedule");
      await L("schedule", "#bank-schedule-modal-backdrop");
      await TI("#bank-schedule-list .bank-inst.tappable", "Schedule: tap an installment");
      await L("record", "#bank-record-modal-backdrop");
      await s.type("#bank-record-principal", "100", "Installment: type the principal");
      await s.type("#bank-record-interest", "10", "Installment: type the interest");
      await s.type("#bank-record-fees", "1", "Installment: type the fees");
      await s.pick("#bank-record-account", { index: 1 }, "Installment: pick the account");
      await TI("#bank-record-withholding", "Installment: focus withholding");
      await T("#bank-record-close", "Installment: close with the X");
      await TI("#bank-schedule-list .bank-inst.tappable", "Schedule: tap an installment (2)");
      await T("#bank-record-cancel", "Installment: Cancel");
      await TI("#bank-schedule-list .bank-inst.tappable", "Schedule: tap an installment (3)");
      await s.pick("#bank-record-account", { index: 1 }, "Installment: pick the account (2)");
      await T("#bank-record-save", "Installment: Save");
      await sleep(4000);
      await TI("#bank-schedule-early", "Schedule: Early payment");
      await L("early", "#bank-early-modal-backdrop");
      await s.type("#bank-early-principal", "200", "Early payment: type the principal");
      await s.type("#bank-early-fee", "2", "Early payment: type the fee");
      await TI('input[name="bank-early-mode"][value="reduce"]', "Early payment: mode Reduce", { force: true });
      await TI('input[name="bank-early-mode"][value="shorten"]', "Early payment: mode Shorten", { force: true });
      await T("#bank-early-close", "Early payment: close with the X");
      await TI("#bank-schedule-early", "Schedule: Early payment (2)");
      await T("#bank-early-cancel", "Early payment: Cancel");
      await TI("#bank-schedule-early", "Schedule: Early payment (3)");
      await s.type("#bank-early-principal", "200", "Early payment: type the principal (2)");
      await s.pick("#bank-early-account", { index: 1 }, "Early payment: pick the account");
      await T("#bank-early-save", "Early payment: Save");
      await sleep(4000);
      await TI("#bank-schedule-edit", "Schedule: Edit the schedule");
      await L("edit schedule", "#bank-loan-modal-backdrop");
      await T("#bank-save", "Schedule editor: Save");
      await sleep(4000);
      await TI("#bank-schedule-close", "Schedule: close with the X");
    });

    await section("friends", async () => {
      await T('.nav-btn[data-screen="more"]', "Tab: More");
      await T("#more-friends-btn", "More: Friends");
      await L("friends", "#screen-friends");
      await TI("#friends-search", "Friends: focus the search");
      await s.type("#friends-search", "Lia", "Friends: type in the search");
      await TI("#friends-search-clear", "Friends: clear the search");
      await T("#friends-add-btn", "Friends: + add a friend");
      await L("person modal", "#person-modal-backdrop");
      await s.type("#person-name", "Audit Friend", "Add friend: type the name");
      await TI("#person-save-btn, #person-save", "Add friend: Save");
      await sleep(2500);
      await T("#friends-list .recurring-row >> nth=0", "Friends: open a friend");
      await L("person edit", "#person-modal-backdrop");
      await s.type("#person-name", "Audit Renamed", "Edit friend: rename");
      await TI("#person-save-btn, #person-save", "Edit friend: Save");
      await sleep(2500);
      await TI("#friends-hidden-toggle", "Friends: open Hidden friends");
      await TI("#friends-hidden-list button", "Friends: Unhide a friend");
      await sleep(2000);
      await T("#friends-edit-btn", "Friends: Edit mode on");
      await T("#friends-list .recurring-row >> nth=1", "Friends: tick a friend");
      await T("#friends-list .recurring-row >> nth=2", "Friends: tick another friend");
      await T("#friends-selectall-btn", "Friends: Select all");
      await T("#friends-list .recurring-row >> nth=3", "Friends: untick a friend");
      await T("#friends-done-btn", "Friends: Done");
      await T("#friends-edit-btn", "Friends: Edit mode on (2)");
      await T("#friends-list .recurring-row >> nth=0", "Friends: tick a friend (2)");
      await T("#friends-delete-selected-btn", "Friends: Delete selected");
      await L("confirm", "#app-confirm-backdrop");
      await TI("#app-confirm-ok", "Friends: confirm the delete");
      await sleep(3000);
      await TI("#friends-back-btn", "Friends: Back");
    });

    await section("repayExtra", async () => {
      // a past repayment edited / cancelled-edit / deleted from the repayment window
      await T(byName("Ben"), "Loans: open a friend's screen (repayments)");
      await T("#record-repayment-btn", "Loan screen: Record repayment (repayments)");
      await sleep(1500);
      const pastRow = (label, n) => s.step(label, (pg) => pg.evaluate((n) => { const r = [...document.querySelectorAll("#settlement-list .loan-detail-row.editable")][n || 0]; r.scrollIntoView({ block: "center" }); r.click(); }, n));   // (recorder tap could not reach it: clicks the row from the page)
      await pastRow("Repayment: tap a past repayment");
      await L("settlement edit", "#settlement-modal-backdrop");
      await T("#settlement-cancel-edit-btn", "Repayment: Cancel the edit");
      await pastRow("Repayment: tap a past repayment (2)");
      await s.type("#settlement-amount", "3", "Repayment: change the amount of a past repayment");
      await T("#settlement-save-btn", "Repayment: Save changes to a past repayment");
      await sleep(3500);
      await L("after edit", "#settlement-modal-backdrop");
      await pastRow("Repayment: tap a past repayment (3)");
      await TI("#settlement-delete-btn", "Repayment: Delete a past repayment");
      await L("confirm", "#app-confirm-backdrop");
      await TI("#app-confirm-ok", "Repayment: confirm the delete");
      await sleep(3500);
      await reset();
      // paying more than is owed
      await T(friendRow(6), "Loans: open a friend's screen (overpay)");
      await T("#record-repayment-btn", "Loan screen: Record repayment (overpay)");
      const owed = await p.evaluate(() => parseFloat(document.getElementById("settlement-amount").value) || 10);
      await s.type("#settlement-amount", String(Math.round((owed + 7) * 100) / 100), "Repayment: type more than is owed");
      await L("overpay", "#settlement-modal-backdrop");
      await TI("#settlement-overpay-pick", "Repayment: focus the extra's category");
      await s.pick("#settlement-overpay-pick", { index: 1 }, "Repayment: pick the extra's category");
      await s.pick("#settlement-payment-method", { index: 1 }, "Repayment: pick an account (overpay)");
      await T("#settlement-save-btn", "Repayment: Save with an extra");
      await sleep(3500);
      await reset();
      // several loans: choose, limit, forgive the rest
      await T(friendRow(7), "Loans: open a friend's screen (choose)");
      await T("#record-repayment-btn", "Loan screen: Record repayment (choose)");
      await s.type("#settlement-amount", "20", "Repayment: type the amount (choose)");
      await T("#settlement-choose-btn", "Repayment: Choose which loans this pays (choose)");
      await TI("#settlement-choose-list input[type=checkbox], #settlement-choose-panel input[type=checkbox]:not(#settlement-choose-limit)", "Repayment: tick a loan (choose)", { force: true });
      await TI("#settlement-choose-limit", "Repayment: tick Pay only the selected (choose)", { force: true });
      await L("choose forgive", "#settlement-modal-backdrop");
      await TI("#settlement-choose-forgive", "Repayment: tick forgive the rest (choose)", { force: true });
      await TI("#settlement-choose-btn", "Repayment: Back to oldest first");
      await s.pick("#settlement-payment-method", { index: 1 }, "Repayment: pick an account (choose)");
      await T("#settlement-save-btn", "Repayment: Save (choose)");
      await sleep(3500);
      await reset();
      // one loan only (a person with a single debt): the small rest can be forgiven
      if (!(await p.locator("#loans-owed-to-me-list .loan-row", { hasText: "Demo Owing" }).count())) { console.log("skip: Demo Owing no longer owes (forgiven earlier)"); return; }
      await T(byName("Demo Owing"), "Loans: open a friend's screen (one debt, repay)");
      await T("#record-repayment-btn", "Loan screen: Record repayment (one debt)");
      await s.type("#settlement-amount", "39", "Repayment: type a little less than the debt");
      await L("one forgive", "#settlement-modal-backdrop");
      await TI("#settlement-one-forgive", "Repayment: tick forgive the small rest", { force: true });
      await TI("#settlement-modal-close", "Repayment: close with the X");
      await T("#loan-detail-modal-close", "Loan screen: close with the X (2)");
    });

    await section("nothingOwed", async () => {
      let settled = "";
      const owedMe = "Lia";
      const openTransfer = async (kind) => {
        await T("#fab-new-entry", "Home: + " + kind);
        await T('#entry-type-tabs .type-tab[data-type="transfer"]', "+ form: Transfer tab (" + kind + ")");
        await s.pick("#transfer-kind", "repayment", "+ form: pick Repayments (" + kind + ")");
      };
      const pickFriend = async (name, label) => {
        const val = await p.evaluate((n) => { const o = [...document.querySelectorAll("#repayment-friend option")].find((x) => x.textContent.includes(n)); return o ? o.value : null; }, name);
        if (val) await s.pick("#repayment-friend", val, label);
        else console.log(`[${copyName}] no friend ${name} in the repayment list`);
      };
      const toHome = async () => { await p.evaluate(() => { const b = document.querySelector('.nav-btn[data-screen="loans"]'); b && b.click(); }); await sleep(1500); };
      await T('.nav-btn[data-screen="entries"]', "Tab: Home");
      await openTransfer("repayment, owed switch");
      await L("transfer repayment", "#entry-form");
      await pickFriend(owedMe, "+ form: pick a friend who owes me (I paid them)");
      await sleep(2000);
      settled = await p.evaluate(() => { const names = [...document.querySelectorAll("#repayment-friend option")].map((o) => o.textContent); const sn = [...document.querySelectorAll("#loans-settled-list .balance-row .balance-row-name")].map((r) => r.childNodes[0].textContent.trim()); return sn.find((n) => names.some((x) => x.includes(n))) || ""; });
      await TI(".owed-switch", "+ form: tap Switch to They paid me");
      await TI("#entry-repay-choose-btn", "+ form: Choose which loans this pays");
      await TI("#entry-repay-choose-btn", "+ form: Back to oldest first");
      await TI('#repayment-direction-tabs .type-tab[data-direction="they_owe_me"]', "+ form: tab They paid me");
      await TI('#repayment-direction-tabs .type-tab[data-direction="i_owe_them"]', "+ form: tab I paid them");
      if (settled) {
        await TI('#repayment-direction-tabs .type-tab[data-direction="they_owe_me"]', "+ form: tab They paid me (2)");
        await pickFriend(settled, "+ form: pick a settled friend");
        await s.type("#amount", "10", "+ form: type the amount (repayment)");
        await s.pick("#payment_method", { index: 1 }, "+ form: pick the account (repayment)");
        for (const [btn, label] of [["#nothing-owed-back", "Back"], ["#nothing-owed-close", "close with the X"]]) {
          await T("#submit-btn", "+ form: Save a repayment from a settled friend (" + label + ")");
          await L("nothing owed", "#nothing-owed-backdrop");
          await sleep(500);
          await T(btn, "Nothing owed: " + label);
        }
        await T("#submit-btn", "+ form: Save a repayment from a settled friend (extra income)");
        await sleep(600);
        await T("#nothing-owed-entry", "Nothing owed: Record it as income");
        await sleep(3500);
        await reset();
        await openTransfer("repayment, before the app");
        await TI('#repayment-direction-tabs .type-tab[data-direction="they_owe_me"]', "+ form: tab They paid me (3)");
        await pickFriend(settled, "+ form: pick a settled friend (2)");
        await s.type("#amount", "10", "+ form: type the amount (repayment 2)");
        await s.pick("#payment_method", { index: 1 }, "+ form: pick the account (repayment 2)");
        await T("#submit-btn", "+ form: Save a repayment from a settled friend (before the app)");
        await sleep(600);
        await T("#nothing-owed-before", "Nothing owed: It was a debt from before the app");
        await L("opening loan form", "#loan-modal-backdrop");
        await T("#loan-save-btn", "Debt from before the app: Save");
        await sleep(3500);
      }
    });

    await section("queue", async () => {
      // a save made with no connection waits, then goes by itself
      await T("#add-loan-btn", "Loans: + (offline loan)");
      await s.pick("#loan-friend", { index: 2 }, "Loan form: pick a friend (offline)");
      await s.type("#loan-amount", "15", "Loan form: type the amount (offline)");
      await s.pick("#loan-payment-method", { index: 1 }, "Loan form: pick an account (offline)");
      await s.type("#loan-description", "Audit offline loan", "Loan form: type a description (offline)");
      await p.context().setOffline(true);
      await T("#loan-save-btn", "Loan form: Save with no connection");
      await sleep(1500);
      await L("offline queue");
      await s.step("Back online: the waiting loan is sent", async () => { await p.context().setOffline(false); });
      await sleep(3000);
      // a save the server refuses becomes a "Not saved" row; tapping it opens the loan form again
      await p.route("**/api", async (route) => {
        let action = ""; try { action = JSON.parse(route.request().postData() || "{}").action; } catch (e) {}
        if (action === "addLoan") return route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ ok: false, error: "Refused on purpose (speed audit)" }) });
        return route.continue();
      });
      await T("#add-loan-btn", "Loans: + (refused loan)");
      await s.pick("#loan-friend", { index: 2 }, "Loan form: pick a friend (refused)");
      await s.type("#loan-amount", "16", "Loan form: type the amount (refused)");
      await s.pick("#loan-payment-method", { index: 1 }, "Loan form: pick an account (refused)");
      await s.type("#loan-description", "Audit refused loan", "Loan form: type a description (refused)");
      await T("#loan-save-btn", "Loan form: Save (the server refuses)");
      await sleep(2500);
      await L("refused queue");
      await p.unroute("**/api");
      await T(".money-queue-row.money-queue-failed", "Loans: tap a loan that was not saved");
      await L("reopened", "#loan-modal-backdrop");
      await TI("#loan-save-btn", "Loan form: Save again after a refusal");
      await sleep(3500);
    });

    await section("paidPicker", async () => {
      // "Mark as paid…" on a Programmed item that is expected this month (opens the picker of entries)
      for (const scr of ["overview", "entries"]) {
        await T(`.nav-btn[data-screen="${scr}"]`, `Tab: ${scr === "entries" ? "Home" : "Overview"} (programmed items)`);
        await sleep(1500);
        if (await has("#expected-head")) { await T("#expected-head", "Overview: open Programmed this month"); await sleep(800); }
        const where = await p.evaluate(() => { const b = document.querySelector('.expected-recurring-detail button[data-act="paid"]'); if (!b) return ""; const d = b.closest(".expected-recurring-detail"); if (d.hidden) { const h = d.previousElementSibling; if (h) h.click(); } return "yes"; });
        if (where) break;
      }
      await sleep(600);
      await TI('.expected-recurring-detail button[data-act="paid"]', "Programmed this month: Mark as paid");
      await L("paid picker", "#paid-picker-modal-backdrop");
      await TI("#paid-picker-close", "Mark as paid: close with the X");
      await TI('.expected-recurring-detail button[data-act="paid"]', "Programmed this month: Mark as paid (2)");
      await sleep(1200);
      if (await has("#paid-picker-modal-backdrop")) await backdropTap("Mark as paid: tap outside to close");
    });

  } finally {
    const rows = await s.done("loans-" + copyName);
    copy.stop();
    for (const r of rows) console.log(`${copyName}|${r.label}|react ${r.reactionMs}|ready ${r.readyMs}|phone ${r.phoneEstMs}|fg ${r.fgCalls}/${r.waves}|long ${r.longestTaskMs}|${r.calls.map((c) => c.action + (c.bg ? "(bg)" : "") + ":" + c.reads + "r" + (c.repeated ? "!" + c.repeated : "")).join(",")}${r.failed ? "|FAILED " + r.failed : ""}${r.timedOut ? "|TIMEOUT" : ""}${r.errors ? "|ERR " + r.errors : ""}`);
  }
}
(async () => { for (const c of COPIES) await sweep(c); })();
