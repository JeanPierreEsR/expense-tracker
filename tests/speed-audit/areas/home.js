// Speed audit, area "home": the Home tab. COPY=owner|friend|empty (default: all three in turn).
const R = require("../recorder");
const PORT = 4320;
const NAV = (n) => `.nav-btn[data-screen="${n}"]`;
const vis = (sel) => (p) => p.locator(sel + ":visible").first();

async function sweep(copyName) {
  const copy = await R.startCopy({ agent: "home", copy: copyName, port: PORT });
  const s = await R.open(copy);
  const p = s.page;
  // on a failed tap, save a screenshot (for me while writing the script) so the cause is visible
  for (const k of ["tap", "type", "pick", "check", "press"]) {
    const orig = s[k];
    s[k] = async (...a) => { const row = await orig(...a); if (row && row.failed) await p.screenshot({ path: `/tmp/home-fail-${copyName}-${s.rows.length}.png` }).catch(() => {}); return row; };
  }
  const has = async (sel) => (await p.locator(sel + ":visible").count()) > 0;
  const tapIf = async (sel, label, opts) => { if (await has(sel)) return s.tap(vis(sel), label, opts); return null; };
  const note = (m) => console.log(`[${copyName}] ${m}`);
  const home = () => s.tap(NAV("entries"), "Tab bar: Home");
  try {
    await s.start();
    await s.exitTutorial();
    await s.reload();
    await s.exitTutorial();

    const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
    const want = (n) => !ONLY.length || ONLY.includes(n);
    // put the screen back to a clean Home between sections (untimed): close sheets, clear search, leave Edit mode
    const reset = async () => {
      await p.evaluate(() => {
        document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click());
        const c = document.getElementById("entry-search-clear"); if (c && !c.hidden) c.click();
        const d = document.getElementById("entries-done-btn"); if (d && d.checkVisibility && d.checkVisibility()) d.click();
      }).catch(() => {});
      await R.sleep(500);
      await p.evaluate(() => document.querySelector('.nav-btn[data-screen="entries"]').click());
      await R.sleep(800);
      await s.exitTutorial();
    };
    const closeTop = (label) => s.tap((pg) => pg.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close:visible").last(), label);
    const closeTopIf = async (label) => { if (await has(".currency-modal-backdrop:not([hidden]):not(#edit-entry-modal-backdrop) .currency-modal-close")) await s.tap((pg) => pg.locator(".currency-modal-backdrop:not([hidden]):not(#edit-entry-modal-backdrop) .currency-modal-close:visible").last(), label); };
    const rowN = (n) => (pg) => pg.locator("#entry-list .entry:visible").nth(n);

    if (want("tabs")) {
      for (const n of ["overview", "budgets", "projections", "loans", "more", "entries"]) {
        await s.tap(NAV(n), `Tab bar: ${n}`);
        await s.exitTutorial();
      }
      await s.tap(NAV("entries"), "Tab bar: tap Home while on Home");
      // pull down to refresh (a finger drag from the top)
      await s.step("Home: pull down to refresh", async (pg) => {
        const cdp = await s.ctx.newCDPSession(pg);
        const pt = (y) => [{ x: 195, y }];
        await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(120) });
        for (let y = 120; y <= 420; y += 30) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt(y) }); await R.sleep(30); }
        await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      });
    }

    if (want("cards")) {
      await reset();
      await tapIf("#notices-summary", "Home: alerts summary (open)");
      await tapIf("#notices-list .notice-x", "Home: dismiss one alert (x)");
      await tapIf("#notices-list .notice-open", "Home: open the budget from an alert");
      await reset();
      if (!(await has("#notices-list"))) await tapIf("#notices-summary", "Home: alerts summary (open again)");
      await tapIf("#notices-dismiss-all", "Home: alerts dismiss all");
      await tapIf("#expected-head", "Home: Programmed this month (open)");
      await tapIf("#expected-head", "Home: Programmed this month (close)");
      await tapIf("#review-toggle", "Home: Needs review (open the row)");
      await tapIf("#review-toggle", "Home: Needs review (close the row)");
      await tapIf("#home-glance .home-wait-line", "Home: glance card waiting line");
      await reset();
      await tapIf("#home-glance .home-bar-col", "Home: glance card bar");
      await reset();
      await tapIf("#home-glance .home-card-main", "Home: glance card (main)");
      await reset();
      if (await has("#home-charges")) {
        await s.tap("#home-charges", "Home: charges to fill in (open)");
        await tapIf(".charge-open", "Charges: open a line");
        await tapIf(".charge-save", "Charges: save a line");
        await tapIf(".charge-keep", "Charges: keep a line");
        await tapIf(".charge-delete", "Charges: delete a line");
        await closeTop("Charges: close with the cross");
      }
      await tapIf("#home-xlinks", "Home: exchange suggestions");
      await tapIf("#xsugg-close", "Exchange suggestions: close");
      await tapIf("#home-suggest .tip-invite-go", "Home: suggestion card (go)");
    }

    if (want("search")) {
      await reset();
      await s.tap("#entry-search", "Home search: tap the box");
      await s.type("#entry-search", "caf", "Home search: type 3 letters");
      await s.press("Enter", "Home search: press Enter");
      await s.tap("#entry-search-refresh", "Home search: reload all entries", { force: true });
      await s.tap(vis("#search-results .entry"), "Home search: open a result");
      await tapIf("#cancel-edit-btn-2", "Edit entry sheet: close without saving");
      if (await has("#search-results .search-show-more")) await s.tap(vis("#search-results .search-show-more"), "Home search: show more results");
      await s.tap("#entry-search-clear", "Home search: clear");
      await s.tap("#entry-search", "Home search: tap the box again");
      for (const k of ["types", "period", "cats", "accts", "amount", "friends", "tags", "trips"]) {
        await s.tap(vis(`.search-fbtn-text[data-filter="${k}"]`), `Home search filter: open ${k}`);
        if (k === "types" || k === "period") {
          await s.tap(vis("#search-filters-body .search-pick-row"), `Home search filter ${k}: pick first row`);
          if (k === "period") { await s.tap(vis('#search-filters-body .search-pick-row[data-v="custom"]'), "Home search filter period: choose dates"); }
          await s.tap("#search-filters-done", `Home search filter ${k}: Show`);
        } else if (k === "amount") {
          await s.type(vis("#search-filters-body input"), "10", "Home search filter amount: type minimum");
          await s.tap("#search-filters-done", "Home search filter amount: Show");
        } else {
          if (await has("#friend-search")) await s.type("#friend-search", "a", `Home search filter ${k}: type in the More… search`);
          await s.tap(vis("#friend-option-list button, #friend-option-list .friend-option"), `Home search filter ${k}: pick a row`);
          await s.tap("#friend-screen-done", `Home search filter ${k}: Show`);
        }
      }
      // with filters on, results show: open one from there, then the edit mode on results
      await tapIf("#search-edit-btn", "Home search results: Edit (pencil)");
      await tapIf("#entries-selectall-btn", "Home search results: select all matches");
      await tapIf("#entries-done-btn", "Home search results: Done");
      while (await has(".search-fbtn-x")) { await s.tap(vis(".search-fbtn-x"), "Home search: remove a filter (x)"); }
      await tapIf("#entry-search-clear", "Home search: clear (end)");
    }

    // a Home row by what it shows (the made-up data has the same rows on the owner and friend copies)
    const rowText = (re, n = 0) => (pg) => pg.locator("#entry-list .entry:visible").filter({ hasText: re }).nth(n);
    const fillDate = (sel, v, label) => s.step(label, (pg) => pg.locator(sel + ":visible").first().fill(v));
    const inSheet = "#edit-entry-modal-backdrop:not([hidden])";
    const openRow = async (re, label, n = 0) => { if (await p.locator("#entry-list .entry:visible").filter({ hasText: re }).count() > n) { await s.tap(rowText(re, n), label); return true; } note("no row for " + label); return false; };
    const cancelSheet = async (label) => { if (await has("#cancel-edit-btn-2")) await s.tap("#cancel-edit-btn-2", label); else await closeTop(label); };

    if (want("edit")) {
      await reset();
      await tapIf("#entry-load-more", "Home: Load more entries");
      await tapIf("#entry-load-more", "Home: Load more entries (again)");
      // --- an ordinary expense: edit most fields, save ---
      await reset();
      if (await openRow(/Pizza Place/, "Home: open an expense (edit sheet)")) {
        await s.type("#amount", "130", "Edit entry: type the amount");
        await fillDate("#date", "2026-12-10", "Edit entry: set the date");
        await s.type("#description", "Cafe Test", "Edit entry: type the description");
        await tapIf("#payee-suggest-apply", "Edit entry: apply the payee suggestion");
        await s.pick("#payment_method", { index: 1 }, "Edit entry: pick another account");
        await s.pick("#paid_by", { index: 2 }, "Edit entry: pick who paid");
        await s.check("#split-toggle", "Edit entry: turn on Split");
        await tapIf("#split-mode-tabs .type-tab:not(.active)", "Edit entry: Split mode tab");
        await tapIf("#split-group-plus", "Edit entry: one person more");
        if (await has("#split-group-count")) await s.type("#split-group-count", "3", "Edit entry: type the group size");
        await tapIf("#split-due-add", "Edit entry: add a due date");
        await tapIf("#split-due-month", "Edit entry: due date end of month");
        await fillDate("#split-due", "2026-12-30", "Edit entry: type the due date");
        await tapIf("#split-friend-chips .tag-chip", "Edit entry: tick a friend chip");
        if (await has("#split-add-friend-btn")) {
          await s.tap("#split-add-friend-btn", "Edit entry: add a friend to the split");
          if (await has("#name-ask-input")) {
            await s.type("#name-ask-input", "Audit Pal", "Edit entry: type the new friend's name");
            await s.tap("#name-ask-ok", "Edit entry: new friend Add");
          }
          await tapIf("#friend-screen-close", "Friend screen: close with the cross");
        }
        if (await has("#split-toggle")) await s.check("#split-toggle", "Edit entry: turn off Split", { value: false });
        await s.tap("#add-tag-btn", "Edit entry: add a tag");
        await s.type("#name-ask-input", "Audit", "Edit entry: type the new tag name");
        await s.tap("#name-ask-ok", "Edit entry: new tag Add");
        await s.pick("#entry-trip", { index: 1 }, "Edit entry: pick a trip");
        await tapIf("#trip-auto-chip-x", "Edit entry: remove the trip chip");
        await tapIf("#change-category-btn", "Edit entry: Change category");
        await tapIf("#edit-entry-modal-backdrop button:has-text(\"Groceries\")", "Edit entry: pick a category");
        await tapIf("#parts-open-btn", "Edit entry: Split into categories");
        await tapIf("#parts-remove-btn", "Edit entry: remove category split");
        await tapIf("#refund-open-btn", "Edit entry: Refund…");
        await tapIf("#refund-list-btn", "Edit entry: refund list");
        await closeTopIf("Edit entry: refund list: close its sheet");
        await tapIf("#refund-of-btn", "Edit entry: refund of");
        await closeTopIf("Edit entry: refund of: close its sheet");
        await tapIf("#entry-history-btn", "Edit entry: this entry's changes");
        await s.tap("#submit-btn", "Edit entry: Update entry (save)");
      }
      // --- a transfer between accounts ---
      await reset();
      if (await openRow(/Own transfer/, "Home: open a transfer")) {
        await s.type("#amount", "50", "Edit transfer: type the amount");
        await s.pick("#to_payment_method", { index: 1 }, "Edit transfer: pick the destination account");
        await s.pick("#payment_method", { index: 2 }, "Edit transfer: pick the source account");
        await s.pick("#transfer-kind", { index: 1 }, "Edit transfer: change the kind");
        await tapIf("#repayment-friend", "Edit transfer: friend box");
        await s.pick("#transfer-kind", { index: 0 }, "Edit transfer: kind back");
        await s.tap(vis(inSheet + " .type-tab:not(.active)"), "Edit transfer: tap another type tab");
        await cancelSheet("Edit transfer: Cancel edit");
      }
      // --- a loan ---
      await reset();
      if (await openRow(/Demo advance/, "Home: open a loan")) {
        await s.type("#amount", "45", "Edit loan: type the amount");
        await s.pick("#transfer-kind", { index: 2 }, "Edit loan: change the kind");
        await tapIf("#repayment-friend", "Edit loan: friend box");
        if (await has("#repayment-friend")) await s.pick("#repayment-friend", { index: 1 }, "Edit loan: pick a friend");
        await s.pick("#transfer-kind", { index: 1 }, "Edit loan: change the kind again");
        await cancelSheet("Edit loan: Cancel edit");
      }
      // --- a repayment ---
      await reset();
      if (await openRow(/Repayment from/, "Home: open a repayment")) {
        await fillDate("#date", "2026-12-14", "Edit repayment: set the date");
        await s.type("#amount", "90", "Edit repayment: type the amount");
        await tapIf("#entry-repay-choose-btn", "Edit repayment: choose which loans");
        await closeTopIf("Edit repayment: close the loan list");
        if (await has("#repayment-friend")) await s.pick("#repayment-friend", { index: 1 }, "Edit repayment: pick a friend");
        await cancelSheet("Edit repayment: Cancel edit");
      }
      // --- a shared expense with a trip and a company ---
      await reset();
      if (await openRow(/Cinema One/, "Home: open a shared expense")) {
        await tapIf("#entry-history-btn", "Edit shared: this entry's changes");
        await closeTopIf("Edit shared: close the changes list");
        await tapIf("#entry-paid-unlink-btn", "Edit shared: unlink paid");
        await s.type("#amount", "120", "Edit shared: type the amount");
        await s.pick("#entry-trip", { index: 0 }, "Edit shared: take the trip off");
        await s.pick("#entry-trip", { index: 1 }, "Edit shared: put the trip back");
        await s.tap("#submit-btn", "Edit shared: Update entry (save)");
      }
      await reset();
      if (await openRow(/Demo Studio/, "Home: open a company entry")) {
        await tapIf("#igv-toggle", "Edit company entry: IGV toggle");
        await tapIf("#detraction-toggle", "Edit company entry: detraction toggle");
        await tapIf("#split-client-btn", "Edit company entry: client repays");
        await tapIf("#entry-psplit-btn", "Edit company entry: project split");
        await closeTopIf("Edit company entry: close the project split");
        if (await has("#entry-partner")) await s.pick("#entry-partner", { index: 1 }, "Edit company entry: pick a partner");
        await s.type("#description", "Plotter x", "Edit company entry: type the description");
        await s.tap("#submit-btn", "Edit company entry: Update entry (save)");
      }
      // --- an income (found through the search box), and the company box ---
      const openViaSearch = async (term, label) => {
        await reset();
        await s.type("#entry-search", term, `Home search: type "${term}"`);
        if (!(await has("#search-results .entry"))) { note("no search result for " + term); return false; }
        await s.tap(vis("#search-results .entry"), label);
        return true;
      };
      if (await openViaSearch("Business Payment", "Home search: open an income")) {
        await s.type("#amount", "5800", "Edit income: type the amount");
        if (await has("#income-waiting-toggle")) await s.check("#income-waiting-toggle", "Edit income: Not received yet");
        if (await has("#entry-opening")) await s.check("#entry-opening", "Edit income: opening balance");
        if (await has("#entry-expected")) await s.pick("#entry-expected", { index: 1 }, "Edit income: pick an expected payment");
        if (await has("#entry-business")) {
          await s.pick("#entry-business", { index: 1 }, "Edit income: pick a company");
          await s.pick("#entry-business", { index: 2 }, "Edit income: pick a project");
          if (await has("#igv-toggle")) await s.check("#igv-toggle", "Edit income: IGV toggle");
          if (await has("#igv-amount")) await s.type("#igv-amount", "10", "Edit income: IGV amount");
          if (await has("#detraction-toggle")) await s.check("#detraction-toggle", "Edit income: detraction toggle");
          if (await has("#detraction-rate")) await s.type("#detraction-rate", "4", "Edit income: detraction rate");
          if (await has("#detraction-pen")) await s.type("#detraction-pen", "100", "Edit income: detraction amount");
          if (await has("#contract-pay-pick")) await s.pick("#contract-pay-pick", { index: 1 }, "Edit income: contract payment kind");
          for (const id of ["contract-val-gross", "contract-val-amort", "contract-val-held"]) if (await has("#" + id)) await s.type("#" + id, "100", "Edit income: " + id);
          await s.pick("#entry-business", { index: 0 }, "Edit income: back to personal");
        }
        if (await has("#entry-partner")) {
          await s.pick("#entry-partner", { index: 1 }, "Edit income: pick a partner");
          if (await has("#entry-partner-withholding")) await s.type("#entry-partner-withholding", "5", "Edit income: partner withholding");
        }
        await cancelSheet("Edit income: Cancel edit");
      }
      if (await openViaSearch("Other Payment", "Home search: open another income")) {
        if (await has("#income-waiting-toggle")) { await s.check("#income-waiting-toggle", "Edit income 2: Not received yet"); await s.check("#income-waiting-toggle", "Edit income 2: received", { value: false }); }
        await s.tap("#submit-btn", "Edit income 2: Update entry (save)");
      }
      await reset();
      // --- extras of the expense form ---
      await reset();
      if (await openRow(/Streamly/, "Home: open an expense (extras)")) {
        await tapIf("#repeat-open-btn", "Edit expense: Repeat…");
        await tapIf("#repeat-open-btn ~ * .type-tab:not(.active), #repeat-fields .type-tab:not(.active)", "Edit expense: repeat option tab");
        await tapIf("#repeat-remove-btn", "Edit expense: remove the repeat");
        await tapIf("#parts-open-btn", "Edit expense: Split into categories");
        await tapIf("#parts-add-btn", "Edit expense: add a category part");
        await tapIf("#parts-remove-btn", "Edit expense: remove the category split");
        await tapIf("#refund-open-btn", "Edit expense: Refund…");
        await tapIf("#refund-list-btn", "Edit expense: refund list");
        await closeTopIf("Edit expense: refund list: close its sheet");
        await tapIf("#refund-of-btn", "Edit expense: refund of");
        await closeTopIf("Edit expense: refund of: close its sheet");
        await s.check("#split-toggle", "Edit expense: turn on Split");
        await tapIf("#split-items-tab", "Edit expense: Split by items");
        await tapIf("#split-bill-line", "Edit expense: open the bill");
        await closeTopIf("Edit expense: close the bill");
        await tapIf("#split-due-add", "Edit expense: add a due date");
        await tapIf("#split-due-week", "Edit expense: due in a week");
        await tapIf("#split-due-clear", "Edit expense: no due date");
        await tapIf("#entry-history-btn", "Edit expense: this entry's changes");
        await closeTopIf("Edit expense: close the changes list");
        await cancelSheet("Edit expense: Cancel edit");
      }
      // --- delete: the confirm window ---
      await reset();
      if (await openRow(/Demo dup lunch/, "Home: open an entry to delete")) {
        await s.tap("#delete-entry-btn", "Edit entry: Delete this entry");
        await s.tap("#app-confirm-close", "Confirm window: close with the cross");
        await s.tap("#delete-entry-btn", "Edit entry: Delete this entry (again)");
        await s.tap("#app-confirm-back", "Confirm window: Cancel");
        await s.tap("#delete-entry-btn", "Edit entry: Delete this entry (third time)");
        await s.tap("#app-confirm-ok", "Confirm window: Delete");
      }
      await reset();
      if (await openRow(/Bakery 24/, "Home: open an entry (close with the cross)")) await closeTop("Edit entry: close with the cross");
    }

    if (want("bulk") && await has("#entry-list .entry")) {
      await reset();
      await s.tap("#entries-edit-btn", "Home: Edit mode on (pencil)");
      await s.tap(rowN(0), "Home Edit mode: tick the first entry");
      await s.tap(rowN(1), "Home Edit mode: tick the second entry");
      await s.tap(rowN(1), "Home Edit mode: untick the second entry");
      await s.tap("#entries-selectall-btn", "Home Edit mode: Select all");
      await s.tap("#entries-selectall-btn", "Home Edit mode: Select none");
      await s.tap(rowN(0), "Home Edit mode: tick one entry");
      await s.tap(rowN(2), "Home Edit mode: tick another entry");
      await s.tap("#entries-change-selected-btn", "Home Edit mode: Change");
      await s.tap(vis("#entries-bulk-body .entries-change-choice"), "Home Edit mode: Change menu, first choice");
      await closeTop("Home Edit mode: close the sheet with the cross");
      await tapIf("#entries-bulk-close", "Home Edit mode: close the change sheet");
      await s.tap("#entries-delete-selected-btn", "Home Edit mode: Delete (n)");
      await tapIf("#entries-bulk-go", "Home Edit mode: confirm the delete");
      await tapIf("#entries-done-btn", "Home Edit mode: Done");
      await s.tap("#entries-edit-btn", "Home: Edit mode on again");
      await s.tap("#entries-done-btn", "Home: Edit mode Done");
    }

    if (want("offline") && await has("#entry-list .entry")) {
      await reset();
      await s.tap(rowText(/Metro Ride/, 0), "Offline: open an entry");
      await s.type("#amount", "77", "Offline: type the amount");
      await s.step("Go offline", async () => { await s.ctx.setOffline(true); }, {});
      await s.tap("#submit-btn", "Offline: save the entry (no connection)");
      await R.sleep(3000);
      await s.tap(rowText(/Bakery 24/, 0), "Offline: open another entry");
      await s.type("#amount", "88", "Offline: type another amount");
      await s.tap("#submit-btn", "Offline: save another (no connection)");
      await tapIf("#save-waiting-banner, .save-waiting-banner", "Offline: tap the waiting bar");
      await s.step("Back online", async () => { await s.ctx.setOffline(false); }, {});
      await R.sleep(8000);
      await tapIf("#save-failed-banner", "Not saved bar: tap");
      await tapIf("#not-saved-list button", "Not saved list: first button");
      await tapIf("#not-saved-close", "Not saved list: close");
    }
  } finally {
    const rows = await s.done("home-" + copyName);
    copy.stop();
    for (const r of rows) console.log(copyName.padEnd(6), r.label.padEnd(52), "react", r.reactionMs, "ready", r.readyMs, "ph", r.phoneEstMs, r.calls.map((c) => `${c.action}${c.bg ? "(bg)" : ""}:${c.reads}r${c.repeated ? "!" + c.repeated : ""}`).join(" "), "long", r.longestTaskMs, r.failed || "", r.errors || "", r.timedOut ? "TIMEOUT" : "");
  }
}
(async () => {
  const which = process.env.COPY ? [process.env.COPY] : ["owner", "friend", "empty"];
  for (const c of which) await sweep(c);
})().catch((e) => { console.error(e); process.exit(1); });
