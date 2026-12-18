// Lane H part 3: Needs review leftovers, lone exchange legs, entry edit leftovers, exchange form, double taps
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4372, tag: "review", sections: {
  review: async (c) => {
    const { T, vis, p, s } = c;
    const pending = (o) => fetch(c.copy.base + "/__pending", { method: "POST", body: JSON.stringify(o) }).then((r) => r.json());
    for (const d of ["R2 leave one", "R2 leave two", "R2 leave three"]) await pending({ description: d, amount: 11, category: "Restaurants" });
    await p.evaluate(() => refreshHomeGlance_ && refreshHomeGlance_(true)).catch(() => {});
    await p.evaluate(() => document.querySelector('.nav-btn[data-screen="overview"]').click()); await sleep(300);
    await c.nav("entries", "r2 tab: Home"); await sleep(1500);
    if (!(await vis("#review-list"))) await T("#review-toggle", "r2 Home: open Needs review");
    await s.exitTutorial(); await sleep(800);
    await c.shot("review");
    // Edit mode Done
    await T("#review-edit-btn", "r2 Needs review: pencil");
    await T("#review-done-btn", "r2 Needs review: Edit Done");
    // quick confirm, then a tap on the card while it leaves
    const card = p.locator("#review-list .review-item").filter({ hasText: "R2 leave one" }).first();
    await s.step("r2 Needs review: quick confirm then tap the leaving card", async (pg) => {
      await card.locator(".review-quick-confirm").click();
      await pg.evaluate(() => { const l = document.querySelector("#review-list .review-leaving"); if (l) l.click(); });
    });
    await sleep(1500);
    while (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-ok", "r2 Needs review: answer question"); await sleep(500); }
  },
  entryEdit: async (c) => {
    const { T, vis, p, s } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(800);
    // Remove link
    await T((pg) => pg.locator("#entry-list .entry:has-text('Audit streaming paid')").first(), "r2 Home: open the entry paid to a Programmed item");
    await sleep(600); await c.shot("unlink");
    c.log("unlink", await vis("#entry-paid-unlink-btn"));
    if (await vis("#entry-paid-unlink-btn")) await T("#entry-paid-unlink-btn", "r2 Entry edit: Remove link");
    await sleep(800);
    // Save while the form is still loading: tap an entry, tap Save at once
    await c.closeAll();
    await c.nav("entries", "r2 tab: Home");
    await s.step("r2 Home: open an entry and tap Save at once", async (pg) => {
      await pg.locator("#entry-list .entry").nth(3).tap();
      await pg.evaluate(() => document.getElementById("submit-btn").click());
    });
    await sleep(1500);
    await c.closeAll();
    // Save, then a second submit after the window closed
    await c.nav("entries", "r2 tab: Home");
    await T((pg) => pg.locator("#entry-list .entry").nth(4), "r2 Home: open an entry");
    await sleep(2500);
    await s.step("r2 Entry edit: Save then a second Save after the window closed", async (pg) => {
      await pg.locator("#submit-btn").tap();
      await pg.waitForTimeout(150);
      await pg.evaluate(() => { const f = document.getElementById("entry-form"); if (f.requestSubmit) f.requestSubmit(); else document.getElementById("submit-btn").click(); });
    });
    await sleep(1500);
  },
  xlink: async (c) => {
    const { T, vis, p, s } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(1000);
    const row = p.locator("#screen-entries .entry:has-text('Currency exchange')").first();
    c.log("exchange rows", await p.locator("#screen-entries .entry:has-text('Currency exchange')").count());
    await T((pg) => row, "r2 Home: open a lone exchange leg"); await sleep(800);
    c.log("link btn", await vis("#exchange-link-btn"));
    if (await vis("#exchange-link-btn")) {
      await T("#exchange-link-btn", "r2 Exchange leg: Link to the other side");
      await sleep(600);
      c.log("candidates", await p.locator("#xlink-body .link-candidate-row").count());
      if (await vis("#xlink-body .link-candidate-row")) {
        await p.locator("#xlink-body .link-candidate-row").first().focus();
        await s.press("Enter", "r2 Link list: Enter on a candidate row");
        await sleep(800);
        while (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-ok", "r2 Link list: answer"); await sleep(500); }
      }
    }
  },
  xlink2: async (c) => {
    const { T, vis, p } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(1000);
    const row = p.locator("#screen-entries .entry:has-text('Currency exchange')").first();
    if (!(await row.count())) { c.log("no exchange row for click"); return; }
    await T((pg) => row, "r2 Home: open a lone exchange leg (2)"); await sleep(800);
    if (await vis("#exchange-link-btn")) {
      await T("#exchange-link-btn", "r2 Exchange leg: Link to the other side (2)");
      await sleep(600);
      if (await vis("#xlink-body .link-candidate-row")) { await T("#xlink-body .link-candidate-row", "r2 Link list: tap a candidate row"); await sleep(800);
        while (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-ok", "r2 Link list: answer"); await sleep(500); } }
    }
  },
  exchangeForm: async (c) => {
    const { T, PK, vis, p, openPlus, optByText } = c;
    await openPlus();
    await T(c.TAB("transfer"), "r2 + form: Transfer tab");
    await sleep(400); await c.shot("transfer");
    const kinds = await p.evaluate(() => [...document.querySelectorAll("#transfer-kind option, #transfer-kind-tabs .type-tab")].map((e) => e.value || e.dataset.kind + ":" + e.textContent.trim()));
    c.log("kinds", JSON.stringify(kinds));
    if (await p.locator("#transfer-kind").count()) await PK("#transfer-kind", "exchange", "r2 Transfer: Currency exchange");
    else await T("#transfer-kind-tabs .type-tab[data-kind=exchange]", "r2 Transfer: Currency exchange");
    await sleep(600); await c.shot("exchange");
    const md = await optByText("#exchange-in-account", "Main debit");
    const mo = await optByText("#exchange-out-account", "Travel|Dollar|USD");
    await PK("#exchange-out-currency", "PEN", "r2 Exchange: left currency PEN");
    await PK("#exchange-in-currency", "USD", "r2 Exchange: arrived currency USD");
    if (md) await PK("#exchange-in-account", md, "r2 Exchange: pick Main debit as the USD side");
    await sleep(500); await c.shot("exchange2");
    c.log("note", await p.evaluate(() => (document.getElementById("exchange-account-note") || {}).innerHTML));
    if (await vis("#exchange-account-note button.add-inline")) await T("#exchange-account-note button.add-inline", "r2 Exchange: Add USD to this account");
    c.log("sel", await p.evaluate(() => [...document.querySelectorAll("select")].filter((x) => x.checkVisibility()).map((x) => x.id).join(",")));
  },
}});
