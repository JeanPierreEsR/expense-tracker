// Gap agent B, loans leftovers. COPY=owner (default). Port 4333.
const { R, sleep, NAV, tools } = require("./gap-b-lib");
const note = (m) => console.log("[gap-b-loans] " + m);
const TAB = (t) => `#entry-type-tabs .type-tab[data-type="${t}"]`;
const copyName = process.env.COPY || "owner";

(async () => {
  const copy = await R.startCopy({ agent: "gapbl", copy: copyName, port: 4333 });
  try {
    const s = await R.open(copy);
    const p = s.page;
    const t = tools(s, note);
    const { T, TF, has, closeSheets, yes, section } = t;
    const post = (path, body) => fetch(copy.base + path, { method: "POST", body: JSON.stringify(body) });
    const go = async () => { await closeSheets(); await p.evaluate(() => { document.querySelector('.nav-btn[data-screen="loans"]').click(); }); await sleep(2500); };
    const byName = (n) => (pg) => pg.locator("#loans-owed-to-me-list .loan-row, #loans-i-owe-list .loan-row, #loans-settled-list .balance-row", { hasText: n }).first();
    const PK = async (sel, val, label) => { const ok = await p.evaluate(([sel, val]) => !![...document.querySelectorAll(sel + " option")].find((o) => o.value === val), [sel, val]); if (!ok) { note("no option " + val + " in " + sel); return; } return s.pick(sel, val, label); };
    const optByText = (sel, re) => p.evaluate(([sel, re]) => { const o = [...document.querySelectorAll(sel + " option")].find((x) => new RegExp(re, "i").test(x.textContent)); return o ? o.value : ""; }, [sel, re]);
    const optVal = (sel, i) => p.evaluate(([sel, i]) => { const o = [...document.querySelectorAll(sel + " option")].filter((x) => x.value && !x.value.startsWith("__")); return o[i] ? o[i].value : ""; }, [sel, i]);
    try {
      await s.start(); await s.exitTutorial();
      await s.tap(NAV("loans"), "Tab: Loans"); await s.exitTutorial(); await sleep(1500);

      await section("forgive", async () => {   // FIRST on a fresh copy
        await s.tap(byName("Kai"), "Loans: open a friend's screen (Kai)");
        await T("#loan-forgive-any-btn", "Loan screen: Forgive a debt (several loans)");
        await T("#forgive-pick-close", "Forgive: close the picker (its own close button)", { force: true });
        await T("#loan-forgive-any-btn", "Loan screen: Forgive a debt (again)");
        await T("#forgive-pick-list .loan-forgive-choice", "Forgive: pick a loan");
        await T("#forgive-convert-checkbox", "Forgive: tick 'turn into an expense'", { force: true });
        await T("#forgive-convert-checkbox", "Forgive: untick", { force: true });
        await T("#forgive-modal-close", "Forgive: close with the X");
      });
      await go();

      await section("addpals", async () => {
        // two new friends through the loan form: one owing in two currencies, one with nothing
        for (const [name, loans] of [["Pal Two", [["PEN", "30"], ["USD", "15"]]], ["Pal Zero", []], ["Pal Orph", []]]) {
          await T("#add-loan-btn", "Loans: + (they owe me)");
          await s.pick("#loan-friend", "__add__", "Loan form: pick Add a friend");
          await s.type("#name-ask-input", name, "Friend prompt: type the name");
          await T("#name-ask-ok", "Friend prompt: Add");
          await sleep(2500);
          if (!loans.length) { await T("#loan-modal-close", "Loan form: close"); continue; }
          for (let i = 0; i < loans.length; i++) {
            if (i > 0) { await T("#add-loan-btn", "Loans: + (again)"); await s.pick("#loan-friend", { label: name }, "Loan form: pick the friend"); }
            if (loans[i][0] !== "PEN") await T("#loan-currency-chips .currency-chip:has-text('" + loans[i][0] + "')", "Loan form: currency chip " + loans[i][0]);
            await s.type("#loan-amount", loans[i][1], "Loan form: type the amount");
            await s.pick("#loan-payment-method", { index: 1 }, "Loan form: pick an account");
            await s.type("#loan-description", "Gap " + loans[i][0], "Loan form: description");
            await T("#loan-save-btn", "Loan form: Save a new loan"); await sleep(3000);
          }
          await go();
        }
      });
      await go();

      await section("chips", async () => {
        await s.tap(byName("Pal Two"), "Loans: open Pal Two");
        await T("#record-repayment-btn", "Loan screen: Record repayment (two currencies)");
        await T("#settlement-currency-chips .currency-chip:not(.active)", "Repayment: tap the other currency chip");
        await s.type("#settlement-amount", "5", "Repayment: type the amount");
        await s.pick("#settlement-payment-method", { index: 1 }, "Repayment: pick an account");
        await T("#settlement-save-btn", "Repayment: Save"); await sleep(3500);
        // edit the repayment: tap its row in the sheet, then Delete
        await go(); await s.tap(byName("Pal Two"), "Loans: open Pal Two (again)");
        await T("#record-repayment-btn", "Loan screen: Record repayment (again)");
        await sleep(800);
        await T("#settlement-list .loan-detail-row.editable", "Repayment: tap an earlier repayment row (edit mode)");
        await T("#settlement-delete-btn", "Repayment: Delete this repayment (edit mode)");
        await yes("Repayment: confirm the delete"); await sleep(3000);
      });
      await go();

      await section("owedswitch", async () => {
        await s.tap(NAV("entries"), "Tab: Home"); await sleep(1200);
        await T("#fab-new-entry", "Home: open the + form"); await s.exitTutorial();
        if (await has("#draft-banner:not([hidden])")) await p.evaluate(() => document.getElementById("draft-start-over-btn").click());
        await T(TAB("transfer"), "+ form: Transfer tab");
        await PK("#transfer-kind", "repayment", "Transfer: kind Repayments");
        await T("#repayment-field .type-tab >> nth=0", "Repayment: I paid them");
        const kai = await optByText("#repayment-friend", "Kai");
        if (kai) await s.pick("#repayment-friend", kai, "Repayment: pick a friend who owes me");
        await T(".owed-switch", "Repayment: switch to 'They paid me' (hint button)");
        // nothing owed either way: the question sheet
        const zero = await optByText("#repayment-friend", "Pal Zero");
        if (zero) await s.pick("#repayment-friend", zero, "Repayment: pick a friend owing nothing");
        await s.type("#amount", "8", "+ form: type the amount");
        const pm = await optVal("#payment_method", 0); if (pm) await s.pick("#payment_method", pm, "Repayment: pick the account");
        for (const [id, label] of [["#nothing-owed-back", "Nothing owed: back to the form"], ["#nothing-owed-entry", "Nothing owed: it is an expense/income"]]) {
          await T("#submit-btn", "+ form: Save a repayment (nothing owed)"); await sleep(1800);
          if (await has("#nothing-owed-backdrop")) { await sleep(600); await T(id, label); await sleep(2500); }
        }
        await p.evaluate(() => { const b = document.getElementById("cancel-new-entry-btn"); if (b && b.checkVisibility()) b.click(); }); await sleep(600); await yes("discard").catch(() => {});
      });
      await go();

      await section("opening", async () => {
        await s.step("Loans: open Pal Zero's screen (opened by script: a friend with no loans is not listed)", (pg) => pg.evaluate(() => { const f = meta.friends.find((x) => x.name === "Pal Zero"); return openLoanDetail(f.id, f.name); }), { maxMs: 15000 });
        await T("#loan-detail-opening-btn", "Loan screen: 'a debt from before the app'");
        await T("#loan-opening", "Loan form: From before the app", { force: true });
      });
      await go();

      await section("bank-next", async () => {
        await T("#add-bank-loan-btn", "Loans: Bank loan");
        await T("#bank-opening", "Bank loan form: tick From before the app", { force: true });
        await T('input[name="bank-opening-how"][value="today"]', "Bank loan form: as it stands today", { force: true });
        await s.type("#bank-next-number", "3", "Bank loan form: type the next installment number");
        await T("#bank-cancel", "Bank loan form: Cancel");
      });
      await go();

      await section("orphan", async () => {
        const fid = await p.evaluate(() => { const f = (meta.friends || []).find((x) => x.name === "Pal Orph"); return f && f.id; });
        if (!fid) { note("no Pal Orph id"); return; }
        await post("/__typerow", { sheet: "Loans", fields: { id: "gap-orphan-1", friend_id: fid, direction: "they_owe_me", origin: "entry", amount: "22", currency: "PEN", date: "2026-12-02", description: "Orphan loan", status: "outstanding" } });
        // many small loans for the same person so All loans lists more than 50 lines
        for (let i = 0; i < 60; i++) await post("/__typerow", { sheet: "Loans", fields: { id: "gap-many-" + i, friend_id: fid, direction: "they_owe_me", origin: "cash", amount: "1", currency: "PEN", date: "2026-11-" + String(1 + (i % 27)).padStart(2, "0"), description: "Many " + i, status: "outstanding" } });
        await s.reload("Reopen the app (typed loans)"); await s.exitTutorial();
        await s.tap(NAV("loans"), "Tab: Loans"); await sleep(1500);
        await T("#loans-moves-toggle", "Loans: open All loans and repayments");
        await sleep(1500);
        await T("#loans-moves-list .flow-more", "Loans: Load more in All loans");
        await sleep(1500);
        await T("#loans-moves-toggle", "Loans: close All loans and repayments");
        await s.tap(byName("Pal Orph"), "Loans: open Pal Orph");
        await T("#loan-detail-list .loan-detail-row-main:has-text('Orphan loan')", "Loan screen: tap a loan with no entry");
        await yes("Loan with no entry: confirm delete"); await sleep(2500);
      });
      await go();

      await section("remind", async () => {
        await s.tap(byName("Kai"), "Loans: open Kai (remind)");
        await T("#loan-remind-btn", "Loan screen: Remind on WhatsApp");
        const info = await p.evaluate(() => [...document.querySelectorAll("#loan-remind-langs [data-lang]")].map((b) => b.dataset.lang + (b.classList.contains("active") ? "*" : "")).join(","));
        note("remind langs " + info);
        await T("#loan-remind-langs [data-lang].active", "Remind: tap the language already shown");
        await T("#loan-remind-template", "Remind: Change the template");
        await T("#remind-tpl-tags .currency-chip", "Template: tap a tag button");
        await T("#remind-tpl-close", "Template: close");
      });
    } finally { await s.done("gap-b-loans-" + copyName); }
  } finally { copy.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
