// Round 2, lane LT, part B: "+" form items and business/Programmed/Friends items on the owner copy (AUDIT_STATES=1).
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
const TAB = (t) => `#entry-type-tabs .type-tab[data-type="${t}"]`;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-b", copy: "owner", port: 4382, env: { AUDIT_STATES: "1" } });
  const s = await R.open(copy);
  const h = make(s, "B");
  const { p, T, TI, TY, PK, X, look, stage, sleep, nav, vis, opt, optI, fill } = h;
  const L = (l, r) => look(l, r);
  const plus = async () => { await T("#fab-new-entry", "r2 Home: open the + form"); await s.exitTutorial(); if (await vis("#draft-banner:not([hidden])")) { await p.evaluate(() => document.getElementById("draft-start-over-btn").click()); await sleep(500); } await p.evaluate(() => { const t = document.querySelector('#entry-type-tabs .type-tab[data-type="expense"]'); if (t && !t.classList.contains("active")) t.click(); }); await sleep(400); };
  // pick a person in a short list, or through "More…" and the friend screen
  const pickFriend = async (sel, re, label) => {
    const v = await opt(sel, re);
    if (v) return PK(sel, v, label);
    await PK(sel, "__more__", label + " (More…)");
    await sleep(500);
    await TY("#friend-search", re.split("|")[0], label + ": search");
    await T(`#friend-screen-backdrop .friend-option:has-text("${re.split("|")[0]}")`, label + ": tap the person");
    await sleep(500);
  };
  const more = async () => { await p.locator("#more-details-toggle").first().isVisible().then(async (v) => { if (v) await p.evaluate(() => document.getElementById("more-details-toggle").click()); }).catch(() => {}); await sleep(300); };
  const cat = async () => { if (!(await vis("#category-picker:not([hidden])")) && (await vis("#change-category-btn"))) await p.evaluate(() => document.getElementById("change-category-btn").click()); await sleep(300); await p.locator("#category-picker .category-tile").first().tap().catch(() => {}); await sleep(500); };
  try {
    await s.start(); await s.exitTutorial(); await sleep(1500);

    await stage("owedswitch", "entries", async () => {
      await plus();
      await T(TAB("transfer"), "r2 + form: Transfer tab");
      await PK("#transfer-kind", "repayment", "r2 Transfer: kind Repayments");
      await pickFriend("#repayment-friend", "Demo Owes me", "r2 Repayment: pick Demo Owes me (they owe me, auto tab)");
      await sleep(800);
      await T("#repayment-direction-tabs .type-tab[data-direction=i_owe_them]", "r2 Repayment: tap I paid them by hand");
      await sleep(800);
      await L("owed hint", "#entry-modal-backdrop");
      await T(".owed-switch", "r2 Repayment: tap the 'Switch to They paid' link");
    }, ONLY);

    await stage("nothingowed", "entries", async () => {
      for (const [btn, lbl] of [["#nothing-owed-before", "From before the app"], ["#nothing-owed-entry", "Record it as an entry"], ["#nothing-owed-back", "Back"]]) {
        await plus();
        await T(TAB("transfer"), "r2 + form: Transfer tab (nothing owed, " + lbl + ")");
        await PK("#transfer-kind", "repayment", "r2 Transfer: kind Repayments (nothing owed)");
        await pickFriend("#repayment-friend", "Free A", "r2 Repayment: pick Demo Free A (" + lbl + ")");
        await sleep(600);
        await TY("#amount", "15", "r2 Repayment: type the amount (nothing owed)");
        const pm = await optI("#payment_method", 0); if (pm) await PK("#payment_method", pm, "r2 Repayment: pick an account (nothing owed)").catch(() => {});
        await T("#submit-btn", "r2 Repayment: Save (nothing owed)");
        await sleep(600);
        await L("nothing owed", "#nothing-owed-backdrop");
        await T(btn, "r2 Nothing owed: " + lbl);
        await sleep(1500);
        await h.closeAll("entries");
      }
    }, ONLY);

    await stage("splitpaid", "entries", async () => {
      await plus(); await cat();
      await T("#more-details-toggle", "r2 + form: open More details");
      await pickFriend("#paid_by", "Lia Soto", "r2 + form: pick a friend in Paid by");
      await T("#split-toggle", "r2 + form: tick Split (friend paid)");
    }, ONLY);

    await stage("editfriendpaid", "entries", async () => {
      await TY("#entry-search", "Audit paid by a friend", "r2 Home: search the friend-paid entry");
      await sleep(1500);
      console.log("RESULTS", await p.evaluate(() => { const r = document.getElementById("search-results"); return r.innerText.slice(0, 200).replace(/\n/g, " | ") + " :: " + r.innerHTML.slice(0, 300); }));
      await T("#search-results .entry >> nth=0", "r2 Home: open the friend-paid entry");
      await L("edit entry", "#entry-modal-backdrop");
      await T(TAB("transfer"), "r2 Edit: switch to Transfer");
      await PK("#transfer-kind", "repayment", "r2 Edit: kind Repayments (friend-paid expense)");
    }, ONLY);

    await stage("client", "entries", async () => {
      for (const proj of ["Demo House 1", "Demo House 2"]) {
        await plus(); await cat();
        await T("#more-details-toggle", "r2 + form: open More details (" + proj + ")");
        const v = await opt("#entry-business", proj);
        await PK("#entry-business", v, "r2 + form: pick project " + proj);
        await L("business", "#entry-modal-backdrop");
        await T("#split-toggle", "r2 + form: tick Split (project)");
        await T("#split-client-btn", "r2 + form: 'Client will repay this' (" + proj + ")");
        await sleep(600);
        if (await vis("#split-client-select")) {
          const o = await optI("#split-client-select", 0); if (o) await PK("#split-client-select", o, "r2 + form: pick a client");
        }
        await h.closeAll("entries");
      }
    }, ONLY);

    await stage("recsplit", "more", async () => {
      await T(nav("more"), "r2 Tab: More"); await s.exitTutorial();
      await T("#more-recurring-btn", "r2 More: Programmed items");
      await sleep(1000);
      await T("#add-recurring-btn", "r2 Programmed: +");
      await sleep(500);
      await T("#recurring-category-chips > *:not([hidden]) >> nth=0", "r2 Programmed form: pick a category");
      await sleep(500);
      await T("#recurring-split-toggle", "r2 Programmed form: tick Split");
      await sleep(400);
      await T("#recurring-split-mode-tabs .type-tab[data-mode=percent]", "r2 Programmed form: split % tab");
      await T("#recurring-split-friend-chips .tag-chip:not(.more-chip) >> nth=0", "r2 Programmed form: tick a friend chip");
      await sleep(300);
      await L("rec split", "#recurring-modal-backdrop");
      await TY("#recurring-split-rows input[data-key='me']", "60", "r2 Programmed form: type my % box");
      await TY("#recurring-split-rows input:not([data-key='me']) >> nth=0", "40", "r2 Programmed form: type a friend % box");
      await T("#recurring-split-mode-tabs .type-tab[data-mode=custom]", "r2 Programmed form: split Custom tab");
      await TY("#recurring-split-rows input:not([data-key='me']) >> nth=0", "10", "r2 Programmed form: type a friend amount box");
    }, ONLY);

    await stage("bankrows", "loans", async () => {
      await T(nav("loans"), "r2 Tab: Loans"); await sleep(1500);
      await T("#add-bank-loan-btn", "r2 Loans: Bank loan");
      await TY("#bank-lender", "Audit Bank Two", "r2 Bank form: type the bank");
      await TY("#bank-amount", "1200", "r2 Bank form: type the amount");
      await X("r2 Bank form: type the date", (pg) => pg.fill("#bank-date", "2026-11-01"));
      await TI("#bank-opening", "r2 Bank form: tick From before the app", { force: true });
      await TI('input[name="bank-mode"][value="rate"]', "r2 Bank form: mode Rate", { force: true });
      await TY("#bank-gen-count", "6", "r2 Bank form: number of installments");
      await X("r2 Bank form: first date", (pg) => pg.fill("#bank-gen-first", "2026-12-01"));
      await TY("#bank-gen-rate", "1.5", "r2 Bank form: rate");
      await T("#bank-gen-btn", "r2 Bank form: Make the installments");
      await sleep(1200);
      await L("bank rows", "#bank-loan-modal-backdrop");
      await TY("#bank-rows .bank-row input[data-f='principal'] >> nth=0", "210", "r2 Bank form: type an installment principal");
      await X("r2 Bank form: change an installment due date", async (pg) => { const l = pg.locator("#bank-rows input[data-f='due_date']").nth(1); await l.fill("2026-12-20"); await l.dispatchEvent("change"); });
      await T("#bank-rows .bank-row-remove >> nth=2", "r2 Bank form: remove an installment (✕)");
      await T('input[name="bank-opening-how"][value="today"]', "r2 Bank form: opening as it stands today", { force: true });
      await sleep(500);
      await TY("#bank-next-number", "3", "r2 Bank form: type the number of the next installment");
    }, ONLY);
  } finally {
    await s.done("r2-LT-b-owner-" + (process.env.TAG || "1")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
