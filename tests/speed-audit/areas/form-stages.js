// Stages of the "form" sweep (see form.js). Each stage opens its own "+" and leaves the app on Home.
module.exports = [
  { name: "tabs", run: async (c) => {
    const { T, openPlus, pickCat, cancelPlus, TAB, p } = c;
    await openPlus();
    await T(TAB("income"), "+ form: Income tab");
    await T(TAB("investment"), "+ form: Investment tab");
    await T(TAB("transfer"), "+ form: Transfer tab");
    await T(TAB("expense"), "+ form: Expense tab");
    await pickCat("Groceries");
    await T("#change-category-btn", "+ form: Change category");
    await T("#category-picker .category-tile:has-text('later')", "+ form: pick Categorize later");
    if (await c.vis("#change-category-btn")) await T("#change-category-btn", "+ form: Change category (again)");
    await T(TAB("income"), "+ form: Income tab (from the picker)");
    await T("#category-picker .category-tile >> nth=0", "+ form: pick the first Income category");
    await cancelPlus("+ form: Cancel (income, nothing typed)");
  } },

  { name: "expense", run: async (c) => {
    const { T, TY, PK, X, openPlus, pickCat, cancelPlus, saveForm, optVal, fill, p, today, waitIdle, log, vis } = c;
    await openPlus();
    await pickCat("Groceries");
    await TY("#amount", "45.50", "+ form: type the amount");
    await X("+ form: set the date", async (pg) => { await pg.locator("#date").fill(await today()); await pg.locator("#date").dispatchEvent("change"); });
    await T(".currency-chip:has-text('USD')", "+ form: currency chip USD");
    await T(".currency-chip:has-text('PEN')", "+ form: currency chip PEN");
    await T(".currency-chip.more", "+ form: currency More…");
    await TY("#currency-search", "sol", "Currency screen: type in the search");
    await T("#currency-option-list .currency-option >> nth=0", "Currency screen: pick the first found");
    await T(".currency-chip.more", "+ form: currency More… (again)");
    await T("#currency-modal-close", "Currency screen: close with ✕");
    await T(".currency-chip.more", "+ form: currency More… (third)");
    await c.X("Currency screen: tap outside", (pg) => pg.touchscreen.tap(195, 6));
    if ((await c.anyOpen()).includes("currency-modal-backdrop")) await T("#currency-modal-close", "Currency screen: close with ✕ (outside tap had no gap)");
    const pm = await optVal("#payment_method", 0);
    if (pm) await PK("#payment_method", pm, "+ form: pick the account");
    await TY("#description", "Demo market run", "+ form: type the description");
    await T("#more-details-toggle", "+ form: open More details");
    await PK("#entry-trip", await optVal("#entry-trip", 0), "+ form: pick a trip");
    await T("#tags-field .tag-chip >> nth=1", "+ form: pick a tag");
    await T("#tags-field .tag-chip >> nth=1", "+ form: unpick the tag");
    await T("#more-details-toggle", "+ form: close More details");
    await saveForm("+ form: Save expense (PEN)");
    await waitIdle();
  } },

  { name: "split", run: async (c) => {
    const { T, TY, PK, X, openPlus, pickCat, cancelPlus, saveForm, optVal, p, waitIdle, sleep, anyOpen } = c;
    await openPlus();
    await pickCat("Restaurants");
    await TY("#amount", "90", "+ form: type the amount");
    await T("#more-details-toggle", "+ form: open More details");
    await T("#split-toggle", "+ form: tick Split with friends");
    await T("#split-friend-chips .tag-chip >> nth=2", "Split: pick a friend (quick chip)");
    await T("#split-friend-chips .tag-chip >> nth=3", "Split: pick a second friend (quick chip)");
    await T("#split-mode-tabs .type-tab[data-mode=percent]", "Split: % tab");
    await TY("#split-rows input >> nth=1", "30", "Split: type a friend's %");
    await T("#split-mode-tabs .type-tab[data-mode=custom]", "Split: Custom tab");
    await TY("#split-rows input >> nth=1", "20", "Split: type a friend's amount");
    await T("#split-mode-tabs .type-tab[data-mode=equal]", "Split: Equal tab");
    await T("#split-friend-chips .tag-chip.more-chip", "Split: More… (friends screen)");
    await TY("#friend-search", "a", "Friends screen: type in the search").catch(() => {});
    await T("#friend-option-list .friend-option >> nth=0", "Friends screen: tick a person");
    await T("#friend-screen-done", "Friends screen: Done");
    await T("#split-friend-chips .tag-chip.more-chip", "Split: More… (again)");
    await T("#friend-screen-close", "Friends screen: close with ✕");
    await T("#split-due-add", "Split: + Add due date");
    await X("Split: type a due date", async (pg) => { await pg.locator("#split-due").fill("2027-01-15"); await pg.locator("#split-due").dispatchEvent("change"); });
    await T("#split-add-friend-btn", "Split: + Add friend…");
    if (await c.vis("#name-ask-backdrop:not([hidden])")) {
      await TY("#name-ask-input", "Test Friend", "Add friend: type the name");
      await T("#name-ask-ok", "Add friend: OK");
      await waitIdle();
    }
    await T("#split-toggle", "+ form: untick Split with friends");
    await T("#split-toggle", "+ form: tick Split with friends (again)");
    const pm = await optVal("#payment_method", 0);
    if (pm) await PK("#payment_method", pm, "+ form: pick the account");
    await saveForm("+ form: Save a shared expense");
    await waitIdle();
  } },

  { name: "bill", run: async (c) => {
    const { T, TY, PK, X, openPlus, pickCat, anyOpen, waitIdle, p, sleep, PNG, optVal } = c;
    await openPlus();
    await pickCat("Restaurants");
    await TY("#amount", "90", "+ form: type the amount");
    await T("#more-details-toggle", "+ form: open More details");
    await T("#split-toggle", "+ form: tick Split with friends");
    await T("#split-friend-chips .tag-chip >> nth=2", "Split: pick a friend (quick chip)");
    await T("#split-items-tab", "Split: By items tab (opens the bill)");
    await TY("#bill-total", "90", "Bill: type the total");
    await T("#bill-people-chips .tag-chip >> nth=2", "Bill: pick another person");
    await T("#bill-people-chips .tag-chip.more-chip", "Bill: people More…");
    await T("#friend-screen-close", "Friends screen: close with ✕ (from the bill)");
    await T("#bill-add-item", "Bill: Add item");
    await TY("#bill-items .bill-item-name >> nth=0", "Pasta", "Bill: type an item's name");
    await TY("#bill-items .bill-item-price >> nth=0", "60", "Bill: type an item's price");
    await T("#bill-items .bill-item >> nth=0 >> .tag-chip >> nth=0", "Bill: item Everyone chip");
    await T("#bill-items .bill-item >> nth=0 >> .tag-chip >> nth=1", "Bill: item person chip (off)");
    await T("#bill-items .bill-item >> nth=0 >> .tag-chip >> nth=1", "Bill: item person chip (on)");
    await T("#bill-items .bill-insert-chip >> nth=0", "Bill: insert a line below");
    await TY("#bill-items .bill-item-name >> nth=1", "Pasta promo", "Bill: type the new line's name");
    await TY("#bill-items .bill-item-price >> nth=1", "5", "Bill: type the new line's price");
    await T("#bill-items .bill-discount-toggle >> nth=1", "Bill: mark the line as a discount");
    await T("#bill-add-item", "Bill: Add item (second)");
    await TY("#bill-items .bill-item-price >> nth=2", "35", "Bill: type the second item's price");
    await T("#bill-items .bill-item >> nth=2 >> .tag-chip >> nth=0", "Bill: second item Everyone chip");
    await T("#bill-add-item", "Bill: Add item (third, to remove)");
    await T("#bill-items .bill-item-remove >> nth=3", "Bill: remove an item");
    await T("#bill-add-discount", "Bill: Discount on the whole bill");
    await TY("#bill-adjs .bill-item-name >> nth=0", "Promo", "Bill: type a whole-bill discount's name");
    await TY("#bill-adjs .bill-item-price >> nth=0", "3", "Bill: type a whole-bill discount's amount");
    await T("#bill-adjs .bill-adj >> nth=0 >> .type-tab >> nth=1", "Bill: discount shared Equal");
    await T("#bill-add-charge", "Bill: Extra charge");
    await TY("#bill-adjs .bill-item-price >> nth=1", "2", "Bill: type an extra charge's amount");
    await T("#bill-adjs .bill-item-remove >> nth=1", "Bill: remove the extra charge");
    await T("#bill-tip-type-tabs .type-tab >> nth=1", "Bill: tip Fixed amount tab");
    await T("#bill-tip-type-tabs .type-tab >> nth=0", "Bill: tip Percent tab");
    await TY("#bill-tip-value", "10", "Bill: type the tip");
    await T("#bill-tip-mode-tabs .type-tab >> nth=1", "Bill: tip shared Equal");
    await T("#bill-tip-mode-tabs .type-tab >> nth=2", "Bill: tip shared Custom");
    await TY("#bill-tip-custom-rows input >> nth=0", "1", "Bill: type a custom tip share").catch(() => {});
    await T("#bill-tip-mode-tabs .type-tab >> nth=0", "Bill: tip shared By what each ordered");
    await T("#bill-add-friend", "Bill: Add friend…");
    if (await c.vis("#name-ask-backdrop:not([hidden])")) { await T("#name-ask-cancel", "Add friend: Cancel"); }
    await T("#bill-adjs .bill-item-remove >> nth=0", "Bill: remove the whole-bill discount");
    c.log("BILL STATE before apply:", await p.evaluate(() => ["bill-error", "bill-check"].map((i) => document.getElementById(i).textContent).join(" | ") + " disabled=" + document.getElementById("bill-apply").disabled + " addfriendask=" + !document.getElementById("name-ask-backdrop").hidden));
    await T("#bill-apply", "Bill: Use this split");
    { const e = await p.evaluate(() => { const b = document.getElementById("bill-modal-backdrop"); return b.hidden ? "" : (document.getElementById("bill-error").textContent + " | " + document.getElementById("bill-check").textContent); }); if (e) { c.log("BILL NOT APPLIED:", e); } }
    await waitIdle();
    // the bill again, closed by the ✕ and by the outside tap
    const billLine = async () => ((await c.vis("#split-bill-line")) ? "#split-bill-line" : "#split-items-tab");
    c.log("bill line visible:", await c.vis("#split-bill-line"), "open now:", await anyOpen());
    await T(await billLine(), "Split: reopen the bill (its line, else the By items tab)");
    await T("#bill-modal-close", "Bill: close with ✕");
    await T(await billLine(), "Split: reopen the bill (third time)");
    await X("Bill: tap outside the sheet", (pg) => pg.touchscreen.tap(195, 12));
    c.log("after outside tap, open:", await anyOpen());
    // photo
    await T(await billLine(), "Split: reopen the bill (photo)");
    await T("#bill-photo-btn", "Bill: Read the items from a photo (button)");
    await X("Bill: choose a photo", async (pg) => { await pg.locator("#bill-photo-input").setInputFiles({ name: "bill.png", mimeType: "image/png", buffer: PNG }); }, { maxMs: 60000 });
    for (let i = 0; i < 30 && !(await c.vis("#bill-photo-again")); i++) await sleep(1000);
    c.log("photo status:", await p.evaluate(() => document.getElementById("bill-photo-status").textContent + " | again visible=" + document.getElementById("bill-photo-again").checkVisibility() + " | " + document.getElementById("bill-error").textContent));
    if (await c.vis("#bill-photo-again")) await T("#bill-photo-again", "Bill: read another photo");
    if (await c.vis("#bill-photo-raw summary")) await T("#bill-photo-raw summary", "Bill: show the text it read");
    if (await c.vis("#bill-photo-text")) await TY("#bill-photo-text", "Pasta 60.00\nSalad 30.00\nTotal 90.00", "Bill: correct the text it read");
    if (await c.vis("#bill-photo-reparse")) await T("#bill-photo-reparse", "Bill: read the corrected text");
  } },

  { name: "foreign", run: async (c) => {
    const { T, TY, PK, X, openPlus, pickCat, saveForm, optVal, optByText, p, waitIdle, sleep, vis } = c;
    await openPlus();
    await pickCat("Shopping");
    await TY("#amount", "20", "+ form: type the amount");
    await T(".currency-chip:has-text('USD')", "+ form: currency chip USD");
    const card = await optByText("#payment_method", "BCP card");
    if (card) await PK("#payment_method", card, "+ form: pick a credit card");
    c.log("charge-open visible:", await vis("#charge-open"));
    if (await vis("#charge-open")) {
      await T("#charge-open", "+ form: What was charged in another currency?");
      await TY("#charge-amount", "75", "+ form: type what the card charged");
      await PK("#charge-currency", "PEN", "+ form: pick the charge currency");
      await T("#charge-remove", "+ form: remove the charge line");
    }
    await saveForm("+ form: Save a USD expense (card)");
    await waitIdle();
  } },

  { name: "charges", run: async (c) => {
    const { T, TY, PK, X, p, waitIdle, sleep, vis, cnt } = c;
    if (!(await vis("#home-charges"))) { c.log("no charges card on Home"); return; }
    await T("#home-charges", "Home: open Charges to fill in");
    await TY("#charges-list .charge-line-input >> nth=0", "70", "Charges: type what was charged");
    await T("#charges-list .cur-pick-btn >> nth=0", "Charges: currency More…").catch(() => {});
    if (await vis("#currency-modal-backdrop:not([hidden])")) await T("#currency-modal-close", "Currency screen: close with ✕ (from charges)");
    await T("#charges-list .charge-save >> nth=0", "Charges: Save a line");
    await waitIdle();
    if (await cnt("#charges-list .charge-keep")) { await T("#charges-list .charge-keep >> nth=0", "Charges: Keep it as listed"); await waitIdle(); }
    if (await cnt("#charges-list .charge-delete")) { await T("#charges-list .charge-delete >> nth=0", "Charges: delete a line"); if (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-ok", "Charges: confirm the delete"); await waitIdle(); } }
    await T("#charges-modal-close", "Charges: close with ✕");
  } },

  { name: "amountask", run: async (c) => {
    const { T, TY, X, openPlus, pickCat, saveForm, optVal, PK, p, sleep, waitIdle } = c;
    await openPlus();
    await pickCat("Groceries");
    const pm = await optVal("#payment_method", 0); if (pm) await PK("#payment_method", pm, "+ form: pick the account");
    await TY("#amount", "1.234", "+ form: type an amount that can be read two ways");
    await T("#submit-btn", "+ form: Save (asks how to read the amount)");
    await sleep(1000);
    await T("#amount-ask-close", "Amount question: close with ✕");
    await T("#submit-btn", "+ form: Save (asks again)");
    await sleep(1000);
    await T("#amount-ask-choices button >> nth=0", "Amount question: pick the first reading");
    await sleep(300);
    if (await c.vis("#app-confirm-backdrop:not([hidden])")) await T("#app-confirm-ok", "Save: answer its question");
    await waitIdle();
  } },

  { name: "extras", run: async (c) => {
    const { T, TY, PK, X, openPlus, pickCat, cancelPlus, saveForm, optVal, p, sleep, waitIdle, vis, cnt } = c;
    await openPlus();
    await pickCat("Groceries");
    await TY("#amount", "33", "+ form: type the amount");
    await T("#parts-open-btn", "+ form: Split into categories");
    await PK(".part-cat >> nth=0", await optVal(".part-cat >> nth=0", 0).catch(() => ""), "Parts: pick part 1's category").catch(() => {});
    await T("#parts-add-btn", "Parts: add a part");
    await T("#parts-add-btn", "Parts: add a third part");
    await T(".part-del >> nth=0", "Parts: remove a part");
    await TY(".part-amt >> nth=0", "10", "Parts: type part 1's amount");
    await T(".part-share >> nth=0", "Parts: part 1's share (opens the share sheet)");
    await T("#part-share-chips .tag-chip >> nth=1", "Part share: pick a friend");
    await T("#part-share-tabs .type-tab >> nth=1", "Part share: Custom tab");
    await TY("#part-share-rows input >> nth=0", "2", "Part share: type a friend's amount");
    await T("#part-share-tabs .type-tab >> nth=0", "Part share: Equal tab");
    await T("#part-share-chips .tag-chip.more-chip", "Part share: More…");
    await T("#friend-screen-close", "Friends screen: close with ✕ (from the part share)");
    await T("#part-share-done", "Part share: Done");
    await T(".part-share >> nth=1", "Parts: part 2's share");
    await T("#part-share-close", "Part share: close with ✕");
    await T("#parts-remove-btn", "Parts: back to one category");
    // repeat
    await T("#repeat-open-btn", "+ form: Repeat…");
    await T("#repeat-tabs .type-tab[data-frequency=yearly]", "Repeat: Yearly");
    await T("#repeat-tabs .type-tab[data-frequency=custom]", "Repeat: Custom");
    await TY("#repeat-interval", "2", "Repeat: type the interval");
    await PK("#repeat-unit", "weeks", "Repeat: pick the unit");
    await T("#repeat-tabs .type-tab[data-frequency=monthly]", "Repeat: Monthly");
    await T("#repeat-remove-btn", "Repeat: remove");
    // receipt photo
    await T("#receipt-read-btn", "+ form: Read a receipt or payment");
    await X("+ form: choose a receipt photo", async (pg) => { await pg.locator("#receipt-read-input").setInputFiles({ name: "receipt.png", mimeType: "image/png", buffer: c.PNG }); }, { maxMs: 60000 });
    if (await vis("#receipt-read-raw summary")) await T("#receipt-read-raw summary", "Receipt: show the text it read");
    // tags
    await T("#more-details-toggle", "+ form: open More details");
    await T("#add-tag-btn", "+ form: + Add tag…");
    if (await vis("#name-ask-backdrop:not([hidden])")) { await TY("#name-ask-input", "Demo tag", "Add tag: type the name"); await T("#name-ask-ok", "Add tag: OK"); await waitIdle(); }
    if (await cnt("#tags-list .tag-chip.more-chip") && await vis("#tags-list .tag-chip.more-chip")) {
      await T("#tags-list .tag-chip.more-chip", "+ form: tags More…");
      await T("#friend-option-list .friend-option >> nth=0", "Tags screen: tick a tag");
      await T("#friend-screen-done", "Tags screen: Done");
    }
    await T("#trip-auto-chip-x", "+ form: remove the trip the form picked").catch(() => {});
    await PK("#paid_by", await optVal("#paid_by", 0), "+ form: pick who paid").catch(() => {});
    await PK("#entry-business", await optVal("#entry-business", 0), "+ form: pick a company / project").catch(() => {});
    await cancelPlus("+ form: Cancel (typed entry)");
  } },

  { name: "income", run: async (c) => {
    const { T, TY, PK, X, openPlus, saveForm, optVal, optByText, p, waitIdle, sleep, vis, cnt, TAB } = c;
    await openPlus();
    await T(TAB("income"), "+ form: Income tab");
    const cats = await p.evaluate(() => [...document.querySelectorAll("#category-picker .category-tile-name")].map((e) => e.textContent));
    c.log("income categories:", cats.join(", "));
    await T("#category-picker .category-tile >> nth=0", "+ form: pick an Income category");
    await TY("#amount", "1500", "+ form: type the amount");
    const pm = await optVal("#payment_method", 0); if (pm) await PK("#payment_method", pm, "+ form: pick the account");
    await T("#more-details-toggle", "+ form: open More details");
    await T("#income-waiting-toggle", "+ form: tick Not received yet");
    await X("+ form: type the expected-by date", async (pg) => { await pg.locator("#income-waiting-due").fill("2027-01-20"); await pg.locator("#income-waiting-due").dispatchEvent("change"); });
    await T("#income-waiting-toggle", "+ form: untick Not received yet");
    if (await cnt("#paid_by option") > 1) await PK("#paid_by", await optVal("#paid_by", 0), "+ form: pick who paid you");
    await saveForm("+ form: Save an income");
    await waitIdle();
    // income in Refunds
    await openPlus();
    await T(TAB("income"), "+ form: Income tab (for a refund)");
    if (await cnt("#category-picker .category-tile:has-text('Refund')")) {
      await T("#category-picker .category-tile:has-text('Refund')", "+ form: pick the Refunds category");
      await T("#refund-of-btn", "+ form: Choose the purchase…");
      await TY("#refund-pick-search", "a", "Refund pick: type in the search");
      await T("#refund-pick-list .refund-pick-row >> nth=0", "Refund pick: choose a purchase");
      await TY("#amount", "1", "+ form: type the refund amount");
      const pm2 = await optVal("#payment_method", 0); if (pm2) await PK("#payment_method", pm2, "+ form: pick the account");
      await T("#refund-of-btn", "+ form: Choose the purchase… (again)");
      await T("#refund-pick-close", "Refund pick: close with ✕");
      await saveForm("+ form: Save a refund income");
      await sleep(800);
      c.log("refund sheet open after save:", await vis("#refund-backdrop:not([hidden])"));
      if (await vis("#refund-backdrop:not([hidden])")) await c.refundSheet();
      await waitIdle();
    } else c.log("no Refunds category on this copy");
  } },

  { name: "invest", run: async (c) => {
    const { T, TY, PK, openPlus, saveForm, optVal, waitIdle, TAB } = c;
    await openPlus();
    await T(TAB("investment"), "+ form: Investment tab");
    await TY("#amount", "200", "+ form: type the amount");
    const from = await optVal("#payment_method", 0); if (from) await PK("#payment_method", from, "+ form: pick the account");
    const to = await optVal("#to_payment_method", 0); if (to) await PK("#to_payment_method", to, "+ form: pick the platform");
    await PK("#paid_by", await optVal("#paid_by", 0), "+ form: pick who paid").catch(() => {});
    await saveForm("+ form: Save an investment");
    await waitIdle();
  } },

  { name: "transfer", run: async (c) => {
    const { T, TY, PK, X, openPlus, saveForm, optVal, optByText, p, waitIdle, sleep, vis, cnt, TAB } = c;
    await openPlus();
    await T(TAB("transfer"), "+ form: Transfer tab");
    await TY("#amount", "100", "+ form: type the amount");
    const a = await optVal("#payment_method", 0), b = await optVal("#to_payment_method", 1);
    if (a) await PK("#payment_method", a, "Transfer: pick From");
    if (b) await PK("#to_payment_method", b, "Transfer: pick To");
    await saveForm("+ form: Save a transfer between accounts");
    await waitIdle();
    // a repayment from a friend
    await openPlus();
    await T(TAB("transfer"), "+ form: Transfer tab (repayment)");
    await PK("#transfer-kind", "repayment", "Transfer: kind Repayments");
    await T("#repayment-field .type-tab >> nth=1", "Repayment: They paid me");
    await T("#repayment-field .type-tab >> nth=0", "Repayment: I paid them");
    const fr = await optByText("#repayment-friend", "Owes|Ivo|Gus|Milo"); const fr2 = fr || await optVal("#repayment-friend", 0);
    if (fr2) await PK("#repayment-friend", fr2, "Repayment: pick a friend");
    await TY("#amount", "10", "+ form: type the amount");
    if (await vis("#entry-repay-choose-btn")) { await T("#entry-repay-choose-btn", "Repayment: Choose which loans this pays"); await sleep(600); }
    const pm = await optVal("#payment_method", 0); if (pm) await PK("#payment_method", pm, "Repayment: pick the account");
    await saveForm("+ form: Save a repayment");
    await waitIdle();
    // a new loan
    await openPlus();
    await T(TAB("transfer"), "+ form: Transfer tab (loan)");
    await PK("#transfer-kind", "loan", "Transfer: kind New loan");
    if (fr2) await PK("#repayment-friend", fr2, "Loan: pick a friend");
    await TY("#amount", "50", "+ form: type the amount");
    await X("Loan: type the due date", async (pg) => { await pg.locator("#loan-due-date").fill("2027-02-01"); await pg.locator("#loan-due-date").dispatchEvent("change"); });
    await T("#entry-opening", "Loan: tick 'already owed before the app'");
    await T("#entry-opening", "Loan: untick it");
    const pm3 = await optVal("#payment_method", 0); if (pm3) await PK("#payment_method", pm3, "Loan: pick the account");
    await saveForm("+ form: Save a new loan");
    await waitIdle();
  } },

  { name: "exchange", run: async (c) => {
    const { T, TY, PK, X, openPlus, saveForm, optVal, p, waitIdle, sleep, vis, cnt, TAB } = c;
    await openPlus();
    await T(TAB("transfer"), "+ form: Transfer tab (exchange)");
    await PK("#transfer-kind", "exchange", "Transfer: kind Currency exchange");
    const a = await optVal("#exchange-out-account", 0), b = await optVal("#exchange-in-account", 1);
    if (a) await PK("#exchange-out-account", a, "Exchange: pick the account it left");
    if (b) await PK("#exchange-in-account", b, "Exchange: pick the account it arrived in");
    await TY("#exchange-out-amount", "100", "Exchange: type the amount that left");
    await PK("#exchange-out-currency", "USD", "Exchange: pick the left currency");
    await PK("#exchange-in-currency", "PEN", "Exchange: pick the arrived currency");
    await TY("#exchange-in-amount", "375", "Exchange: type the amount that arrived");
    await T(".cur-pick:has(#exchange-out-currency) .cur-pick-btn", "Exchange: currency More… (left side)");
    await T("#currency-option-list .currency-option >> nth=0", "Currency screen: pick the first");
    await PK("#exchange-out-currency", "USD", "Exchange: pick the left currency (again)");
    await T(".cur-pick:has(#exchange-in-currency) .cur-pick-btn", "Exchange: currency More… (arrived side)");
    await T("#currency-modal-close", "Currency screen: close with ✕ (exchange)");
    await TY("#exchange-house", "Demo house", "Exchange: type the exchange house");
    await T("#exchange-in-date-btn", "Exchange: The money arrived another day");
    await X("Exchange: type the exchange date", async (pg) => { await pg.locator("#exchange-date").fill(await c.today()); await pg.locator("#exchange-date").dispatchEvent("change"); });
    if (await vis("#exchange-link-btn")) { await T("#exchange-link-btn", "Exchange: link to a waiting entry"); await sleep(800); }
    await PK("#exchange-out-currency", "USD", "Exchange: set the left currency back");
    await PK("#exchange-in-currency", "PEN", "Exchange: set the arrived currency back");
    await saveForm("+ form: Save an exchange", "#exchange-save-btn");
    await waitIdle();
  } },

  { name: "edit", run: async (c) => {
    const { T, TY, PK, X, saveForm, optVal, p, waitIdle, sleep, vis, cnt, closeAll } = c;
    const row = (re, nth = 0) => `#entry-list .entry:has-text("${re}") >> nth=${nth}`;
    const done = async () => { await closeAll(); await sleep(300); };
    await closeAll();
    // a shared expense: change it, see its history, refund part of it
    await T("#entry-list .entry:has-text('With') >> nth=0", "Home: open a shared expense (edit form)");
    await sleep(500);
    c.log("edit form open:", await c.anyOpen(), "history btn:", await vis("#entry-history-btn"));
    await TY("#amount", "12.30", "Edit: change the amount");
    await TY("#description", "Demo edited", "Edit: change the description");
    if (await vis("#entry-history-btn")) {
      await T("#entry-history-btn", "Edit: History of this entry");
      await T("#entry-log-close", "Entry history: close with ✕");
      await T("#entry-history-btn", "Edit: History of this entry (again)");
      await X("Entry history: tap outside the sheet", (pg) => pg.touchscreen.tap(195, 10));
      if (await vis("#entry-log-backdrop:not([hidden])")) await T("#entry-log-close", "Entry history: close with ✕ (no gap)");
    } else c.log("history button hidden on this entry");
    if (await vis("#refund-open-btn")) {
      await T("#refund-open-btn", "Edit: Refund…");
      await c.refundSheet();
      await sleep(800);
    }
    if (await vis("#refund-list-btn")) await T("#refund-list-btn", "Edit: See the refunds");
    if (await vis("#refund-list-backdrop:not([hidden])")) await T("#refund-list-close", "Refunds list: close with ✕");
    await saveForm("Edit: Save the changed expense");
    await waitIdle();
    await done();
    // Cancel an edit
    await T("#entry-list .entry:has-text('With') >> nth=0", "Home: open a shared expense again");
    await sleep(400);
    await T("#cancel-edit-btn-2", "Edit: Cancel");
    await sleep(300);
    await done();
    // a transfer, an investment, an exchange, a loan
    for (const [re, name] of [["Between Accounts", "a transfer"], ["Investment in", "an investment"], ["Loan from", "a loan"]]) {
      if (!(await cnt(`#entry-list .entry:has-text("${re}")`))) { c.log("no row for", name); continue; }
      await T(`#entry-list .entry:has-text("${re}") >> nth=0`, `Home: open ${name}`);
      await sleep(600);
      c.log("opened", name, await c.anyOpen());
      if (await vis("#amount")) await TY("#amount", "11", `Edit: change ${name}'s amount`);
      await saveForm(`Edit: Save ${name}`);
      await waitIdle();
      await done();
    }
    if (await cnt("#entry-list .entry:has-text('Currency exchange')")) {
      await T("#entry-list .entry:has-text('Currency exchange') >> nth=0", "Home: open an exchange");
      await sleep(700);
      c.log("exchange form:", await c.anyOpen(), await vis("#exchange-save-btn"));
      if (await vis("#exchange-out-amount")) await TY("#exchange-out-amount", "101", "Exchange edit: change the amount");
      if (await vis("#exchange-save-btn")) { await saveForm("Edit: Save an exchange", "#exchange-save-btn"); await waitIdle(); }
      await done();
    }
    // delete from the form
    await T("#entry-list .entry:has-text('Investment in') >> nth=0", "Home: open an entry to delete");
    await sleep(500);
    await T("#delete-entry-btn", "Edit: Delete this entry");
    await sleep(300);
    if (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-ok", "Edit: confirm the delete"); await waitIdle(); }
    await done();
  } },

  { name: "draft", run: async (c) => {
    const { T, TY, openPlus, pickCat, p, sleep, vis, closeAll } = c;
    await openPlus();
    await pickCat("Groceries");
    await TY("#amount", "5", "+ form: type the amount");
    await T("#edit-entry-modal-close", "+ form: close with ✕ (keeps the draft)");
    await closeAll();
    await T("#fab-new-entry", "Home: open the + form (a draft comes back)");
    await sleep(500);
    if (await vis("#draft-start-over-btn")) await T("#draft-start-over-btn", "+ form: Start over");
    await pickCat("Groceries");
    await TY("#amount", "5", "+ form: type the amount");
    await c.X("+ form: tap outside the sheet", (pg) => pg.touchscreen.tap(195, 12));
    await sleep(400);
    if (!(await vis("#edit-entry-modal-backdrop:not([hidden])"))) { await T("#fab-new-entry", "Home: open the + form (draft again)"); await sleep(400); }
    await T("#cancel-new-entry-btn", "+ form: Cancel entry (asks to discard)");
    await sleep(300);
    if (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-back", "Question: keep typing"); }
    await T("#cancel-new-entry-btn", "+ form: Cancel entry (again)");
    await sleep(300);
    if (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-ok", "Question: discard"); }
  } },

  { name: "partssave", run: async (c) => {
    const { T, TY, PK, openPlus, pickCat, saveForm, optVal, waitIdle, p } = c;
    await openPlus();
    await pickCat("Groceries");
    await TY("#amount", "60", "+ form: type the amount");
    await T("#parts-open-btn", "+ form: Split into categories");
    const cats = await p.evaluate(() => [...document.querySelectorAll(".part-cat")].slice(0, 1).map((s) => [...s.options].filter((o) => o.value).map((o) => o.value)));
    const opts = cats[0] || [];
    await PK(".part-cat >> nth=0", opts[0], "Parts: pick part 1's category");
    await PK(".part-cat >> nth=1", opts[1], "Parts: pick part 2's category");
    await TY(".part-amt >> nth=0", "20", "Parts: type part 1's amount");
    const pm = await optVal("#payment_method", 0); if (pm) await PK("#payment_method", pm, "+ form: pick the account");
    await saveForm("+ form: Save an expense split into categories");
    await waitIdle();
    // edit it: the parts come back
    await T("#entry-list .entry >> nth=0", "Home: open the split-into-categories entry");
    await c.sleep(600);
    await T("#cancel-edit-btn-2", "Edit: Cancel").catch(() => {});
  } },

  { name: "payee", run: async (c) => {
    const { T, TY, PK, X, openPlus, pickCat, p, sleep, vis, waitIdle, TAB } = c;
    // a description that an earlier entry of ANOTHER kind used: the form offers to switch
    const d = await p.evaluate(() => { const r = (searchIndex || []).find((e) => e.type === "investment" && e.description); return r ? r.description : ""; });
    c.log("payee description:", d);
    if (!d) return;
    await openPlus();
    await pickCat("Groceries");
    await TY("#description", d, "+ form: type a place the app knows");
    await X("+ form: leave the description", (pg) => pg.locator("#amount").focus());
    await sleep(800);
    if (await vis("#payee-suggest:not([hidden])")) await T("#payee-suggest-apply", "+ form: Use this (payee suggestion)");
    else c.log("no payee suggestion showed");
  } },
];
