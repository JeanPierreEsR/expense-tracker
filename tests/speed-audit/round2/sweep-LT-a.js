// Round 2, lane LT, part A: Loans items on the owner copy (AUDIT_STATES=1). ONLY=stage,stage ; TAG=suffix
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-a", copy: "owner", port: 4380, env: { AUDIT_STATES: "1" } });
  const s = await R.open(copy);
  const h = make(s, "A");
  const { p, T, TI, TY, PK, X, look, stage, byName, sleep, nav } = h;
  const L = (lbl, root) => look(lbl, root);
  try {
    await s.start(); await s.exitTutorial();
    await T(nav("loans"), "r2 Tab: Loans"); await s.exitTutorial(); await sleep(1500);

    await stage("sheetcheck", "loans", async () => {
      await L("loans top");
      await T("#loans-sheetcheck .loans-sheetover-friend", "r2 Loans: tap a person in the 'rows typed in the Sheet' warning");
      await L("after sheetcheck tap");
    }, ONLY);

    await stage("keyboard", "loans", async () => {
      await p.locator("#loans-owed-to-me-list [role=button]").first().focus();
      await X("r2 Loans: press Enter on a focused friend row", async (pg) => { await pg.keyboard.press("Enter"); });
    }, ONLY);

    await stage("forgivepick", "loans", async () => {
      await T(byName("Audit Many loans"), "r2 Loans: open Audit Many loans");
      await T("#loan-forgive-any-btn", "r2 Loan screen: Forgive a debt (3 loans)");
      await L("forgive pick", "#forgive-pick-backdrop");
      await T("#forgive-pick-close", "r2 Forgive pick: close with the X");
    }, ONLY);

    await stage("bankrow", "loans", async () => {
      await T(byName("Audit Bank"), "r2 Loans: open Audit Bank (lender)");
      await L("bank person", "#loan-detail-modal-backdrop");
      await T("#loan-detail-list .loan-detail-row-main:has-text('car loan'), #loan-detail-pending .loan-detail-row-main", "r2 Loan screen: tap a bank loan row");
      await L("after bank row");
    }, ONLY);

    await stage("opening", "loans", async () => {
      // a friend with no records: Demo Free A, found via Settled people or Friends
      await TI("#loans-settled-toggle", "r2 Loans: open Settled people");
      await L("settled");
      await T((pg) => pg.locator("#loans-settled-list > *", { hasText: "Typed in Sheet" }).first(), "r2 Loans: open a settled person");
      await L("free A", "#loan-detail-modal-backdrop");
      await T("#loan-detail-opening-btn", "r2 Loan screen: Debt from before the app");
      await L("opening form");
    }, ONLY);

    // set-up by script (not timed): two friends the app can only reach through long flows
    await p.evaluate(async () => {
      const pm = meta.paymentMethods[0].id, d = new Date().toISOString().slice(0, 10), idOf = (r) => r.id || (r.loan && r.loan.id) || (r.friend && r.friend.id);
      const keep = await callApi("addFriend", { name: "Audit Keep" });
      const l1 = await callApi("addLoan", { friend_id: idOf(keep), direction: "they_owe_me", amount: 30, currency: "PEN", date: d, payment_method_id: pm, description: "Audit kept loan" });
      await callApi("recordRepayment", { friend_id: idOf(keep), direction: "they_owe_me", amount: 30, currency: "PEN", date: d, payment_method_id: pm });
      await callApi("deleteLoan", { id: idOf(l1), repayments: "keep" });
      await callApi("addLoan", { friend_id: idOf(keep), direction: "they_owe_me", amount: 25, currency: "PEN", date: d, payment_method_id: pm, description: "Audit new debt" });
      const c = await callApi("addFriend", { name: "Audit Cancel" });
      await callApi("addLoan", { friend_id: idOf(c), direction: "they_owe_me", amount: 40, currency: "PEN", date: d, payment_method_id: pm, description: "Audit cancel loan" });
      await callApi("recordRepayment", { friend_id: idOf(c), direction: "they_owe_me", amount: 10, currency: "PEN", date: d, payment_method_id: pm });
    });
    await h.closeAll("loans"); await p.evaluate(() => document.querySelector('.nav-btn[data-screen="more"]').click()); await sleep(500); await p.evaluate(() => document.querySelector('.nav-btn[data-screen="loans"]').click()); await sleep(2500);

    await stage("applyloan", "loans", async () => {
      await T(byName("Audit Keep"), "r2 Loans: open Audit Keep");
      await L("keep", "#loan-detail-modal-backdrop");
      await T("#loan-detail-list .loan-detail-row-main:has-text('Paid earlier')", "r2 Loan screen: tap the kept-payment row");
      await L("keep loan edit", "#loan-modal-backdrop");
      await T("#loan-apply-btn", "r2 Loan form: Apply to a loan");
    }, ONLY);

    await stage("curchip", "loans", async () => {
      await T(byName("Demo Owes me"), "r2 Loans: open Demo Owes me");
      await T("#record-repayment-btn", "r2 Loan screen: Record repayment (two currencies)");
      await T("#settlement-currency-chips .currency-chip:not(.active)", "r2 Repayment: tap the other currency chip");
    }, ONLY);

    await stage("forgiverest", "loans", async () => {
      await T(byName("Audit Small rest"), "r2 Loans: open Audit Small rest");
      await T("#record-repayment-btn", "r2 Loan screen: Record repayment (small rest)");
      await TY("#settlement-amount", "48", "r2 Repayment: type 48.00");
      await L("small rest", "#settlement-modal-backdrop");
      await TI("#settlement-one-forgive", "r2 Repayment: tick Forgive the small rest (one loan)", { force: true });
      await TI("#settlement-choose-btn", "r2 Repayment: Choose which loans this pays");
      await TI("#settlement-choose-limit", "r2 Repayment: tick Pay only the selected", { force: true });
      await L("choose", "#settlement-modal-backdrop");
      await TI("#settlement-choose-forgive-row .reassign-limit-label", "r2 Repayment: untick Forgive the small rest (several)");
    }, ONLY);

    await stage("forgivemany", "loans", async () => {
      await T(byName("Audit Many loans"), "r2 Loans: open Audit Many loans (repay)");
      await T("#record-repayment-btn", "r2 Loan screen: Record repayment (three loans)");
      await TY("#settlement-amount", "29.5", "r2 Repayment: type 29.50 (short of a 30.00 loan)");
      await TI("#settlement-choose-btn", "r2 Repayment: Choose which loans this pays");
      await L("many choose", "#settlement-modal-backdrop");
      if (process.env.LOOK) console.log("CHOOSE", await p.evaluate(() => [...document.querySelectorAll("#settlement-choose-panel input[type=checkbox]")].map((c) => c.checked + ":" + (c.closest("label,div") || c).innerText.replace(/\n/g, " ").slice(0, 50)).join(" | ")));
      await TI("#settlement-choose-panel input[type=checkbox] >> nth=0", "r2 Repayment: tick a loan", { force: true });
      await sleep(800);
      console.log("LIMITROW", await p.evaluate(() => { const r = document.getElementById("settlement-choose-limit-row"); return r ? r.hidden + " " + r.outerHTML.slice(0, 200) : "none"; }));
      await s.check("#settlement-choose-limit", "r2 Repayment: tick Pay only the selected (several)");
      if (process.env.LOOK) console.log("STATE", await p.evaluate(() => JSON.stringify({ rowHidden: document.getElementById("settlement-choose-forgive-row").hidden, boxes: [...document.querySelectorAll("#settlement-choose-list input[data-loan]")].map((c) => c.checked), limit: document.getElementById("settlement-choose-limit").checked, sum: document.getElementById("settlement-choose-summary") && document.getElementById("settlement-choose-summary").innerText, cap: !!meta.capabilities.repayForgiveRest })));
      await TI("#settlement-choose-forgive-row .reassign-limit-label", "r2 Repayment: untick Forgive the small rest (several)");
    }, ONLY);

    await stage("repedit", "loans", async () => {
      await T(byName("Audit Cancel"), "r2 Loans: open Audit Cancel");
      await T("#record-repayment-btn", "r2 Loan screen: Record repayment (to edit one)");
      await sleep(800);
      if (process.env.LOOK) console.log("LIST", await p.evaluate(() => { const r = document.querySelector("#settlement-list .loan-detail-row"); const b = r.getBoundingClientRect(); let e = r, hid = []; while (e) { if (getComputedStyle(e).display === "none" || e.hidden) hid.push(e.id || e.className); e = e.parentElement; } return JSON.stringify([b.x, b.y, b.width, b.height, hid]) + document.getElementById("settlement-list").innerText.slice(0, 200); }));
      await T("#settlement-list .loan-detail-row.editable >> nth=0", "r2 Repayment sheet: tap a past repayment");
      await sleep(500);
      await T("#settlement-delete-btn", "r2 Repayment sheet: Delete this repayment");
      await sleep(500);
      await TI("#app-confirm-back", "r2 Repayment delete question: keep it");
    }, ONLY);

    await stage("overpay", "loans", async () => {
      await T(byName("Audit Small rest"), "r2 Loans: open Audit Small rest (2)");
      await T("#record-repayment-btn", "r2 Loan screen: Record repayment (extra)");
      await TY("#settlement-amount", "60", "r2 Repayment: type 60 (more than owed)");
      await s.pick("#settlement-payment-method", { index: 1 }, "r2 Repayment: pick an account").catch(() => {});
      await L("overpay", "#settlement-modal-backdrop");
      await T("#settlement-save-btn", "r2 Repayment: Save (extra)");
      await sleep(3000);
      await L("after overpay save", "#settlement-modal-backdrop");
      await TI("#settlement-overpay-category", "r2 Extra paid: focus category");
      const v = await h.optI("#settlement-overpay-category", 0);
      if (v) await PK("#settlement-overpay-category", v, "r2 Extra paid: pick a category");
      await TI("#settlement-overpay-save-btn", "r2 Extra paid: Save");
      await sleep(2500);
    }, ONLY);

    await stage("repaychoice", "loans", async () => {
      await T(byName("Audit Cancel"), "r2 Loans: open Audit Cancel (2)");
      await T("#loan-detail-list .loan-detail-row-main:has-text('Audit cancel loan')", "r2 Loan screen: tap the loan with a repayment");
      await T("#loan-delete-btn", "r2 Loan form: Delete the loan (with repayments)");
      await L("repay choice", "#repay-choice-backdrop");
      await T("#repay-choice-cancel", "r2 Repayments of a deleted loan: Delete and cancel the repayments");
      await sleep(2500);
    }, ONLY);
  } finally {
    await s.done("r2-LT-a-owner-" + (process.env.TAG || "1")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
