// Speed audit, gap agent A: areas home, form, review, shared + welcome. COPY=owner|friend|empty STAGES=a,b node tests/speed-audit/areas/gap-a.js
const R = require("../recorder");
const { makeCtx } = require("./form");
const sleep = R.sleep;
const COPIES = process.env.COPY ? process.env.COPY.split(",") : ["owner", "friend", "empty"];
const STAGES = process.env.STAGES ? process.env.STAGES.split(",") : null;
const PORT = Number(process.env.PORT || 4330);

const stages = [];
const S = (name, run) => stages.push({ name, run });

// ---------- refunds: list, "won't come", and the Needs review refund / waiting-income buttons ----------
S("refund", async (c) => {
  const { T, TY, X, p, sleep, vis, cnt, closeAll, saveAnswer, waitIdle, today } = c;
  const pending = (o) => fetch(c.base + "/__pending", { method: "POST", body: JSON.stringify(o) }).then((r) => r.json());
  const open = async (label) => {
    await closeAll();
    await T("#entry-list .entry:has-text('With') >> nth=0", label); await sleep(600);
    if (!(await vis("#refund-open-btn"))) c.log("no refund button");
  };
  // 1. a received refund (so the purchase has refunds to list)
  await open("Home: open a shared expense (for a refund)");
  await T("#refund-open-btn", "Edit: Refund…"); await sleep(400);
  await TY("#refund-amount", "1", "Refund: type the amount");
  await T("#refund-save", "Refund: Save (received)"); await sleep(600); await saveAnswer("Refund: Save"); await waitIdle();
  // 2. its list of refunds, a row of it, close
  await open("Home: open the refunded expense");
  c.log("refund-list-btn visible:", await vis("#refund-list-btn"));
  if (await vis("#refund-list-btn")) {
    await T("#refund-list-btn", "Edit: See the refunds"); await sleep(500);
    await T("#refund-list-rows [role=button] >> nth=0", "Refunds list: open a refund row"); await sleep(500);
    await closeAll();
    await open("Home: open the refunded expense (again)");
    await T("#refund-list-btn", "Edit: See the refunds (again)"); await sleep(500);
    await T("#refund-list-close", "Refunds list: close with ✕");
  }
  // 3. a refund on its way (Not received yet), then "won't come"
  await closeAll();
  await open("Home: open a shared expense (refund on its way)");
  await T("#refund-open-btn", "Edit: Refund…"); await sleep(400);
  await T("#refund-when-tabs .type-tab[data-when=waiting]", "Refund: Not received yet tab");
  await TY("#refund-amount", "2.5", "Refund: type the amount on its way");
  await T("#refund-save", "Refund: Save (not received yet)"); await sleep(600); await saveAnswer("Refund: Save"); await waitIdle();
  await open("Home: open the purchase with a refund on its way");
  await T("#refund-open-btn", "Edit: Refund… (on its way)"); await sleep(500);
  c.log("wont-come visible:", await vis("#refund-wont-come"));
  if (await vis("#refund-wont-come")) {
    await T("#refund-wont-come", "Refund: It won't come"); await sleep(500);
    await T("#app-confirm-ok", "Refund: It won't come — confirm"); await waitIdle();
  }
  // 4. a refund on its way again, and a money-in waiting entry that matches it
  await open("Home: open a shared expense (refund on its way, again)");
  await T("#refund-open-btn", "Edit: Refund… (again)"); await sleep(400);
  await T("#refund-when-tabs .type-tab[data-when=waiting]", "Refund: Not received yet tab (again)");
  await TY("#refund-amount", "3.5", "Refund: type the amount on its way (again)");
  await T("#refund-save", "Refund: Save (on its way, again)"); await sleep(600); await saveAnswer("Refund: Save"); await waitIdle();
  await closeAll();
  await pending({ description: "GA refund arrives", amount: 3.5, type: "income" });
  await refreshAll(c);
  await T("#review-toggle", "Home: open Needs review"); await c.s.exitTutorial(); await sleep(600);
  c.log("refund-btn:", await cnt(".review-refund-btn"));
  if (await cnt(".review-refund-btn")) { await T(".review-refund-btn >> nth=0", "Needs review: Yes, that refund"); await waitIdle(); }
});

// ---------- Home Edit mode: the split sheet and the tag sheet ----------
S("bulk", async (c) => {
  const { T, TY, PK, X, p, sleep, vis, cnt, closeAll, waitIdle, optVal } = c;
  const row = (n) => `#entry-list .entry >> nth=${n}`;
  const openChange = async (label, re, nTick = 3) => {
    await closeAll();
    await T("#entries-edit-btn", "Home: Edit mode on (pencil)");
    for (let i = 0; i < nTick; i++) await T(row(i), `Home Edit mode: tick entry ${i + 1}`);
    await T("#entries-change-selected-btn", "Home Edit mode: Change"); await sleep(400);
    const ch = await p.evaluate((re) => [...document.querySelectorAll(".entries-change-choice")].map((b) => b.textContent.trim()), re);
    c.log("choices:", ch.join(" | "));
    const idx = ch.findIndex((t) => new RegExp(re, "i").test(t));
    if (idx < 0) { c.log("no choice", re); return false; }
    await T(`.entries-change-choice >> nth=${idx}`, label); await sleep(700);
    return true;
  };
  if (await openChange("Home Edit mode: Change → Split", "split|share|👥")) {
    c.log("split ways:", await cnt("#entries-bulk-split-ways .split-way-row[data-way]"), "unsplit btn:", await vis("#entries-bulk-unsplit-apply"));
    await T("#entries-bulk-split-modes .type-tab[data-mode=percent]", "Bulk split: Percent tab");
    if (await cnt("#entries-bulk-split-chips .chip, #entries-bulk-split-chips button")) await T("#entries-bulk-split-chips button >> nth=0", "Bulk split: pick a person");
    if (await cnt("#entries-bulk-split-rows input")) await TY("#entries-bulk-split-rows input >> nth=0", "50", "Bulk split: type a percent");
    await T("#entries-bulk-split-modes .type-tab[data-mode=equal]", "Bulk split: Equal tab");
    if (await vis("#entries-bulk-split-minus")) { await T("#entries-bulk-split-minus", "Bulk split: group size minus"); await T("#entries-bulk-split-plus", "Bulk split: group size plus"); }
    if (await cnt("#entries-bulk-split-ways [data-way]")) { await T("#entries-bulk-split-ways [data-way] >> nth=0", "Bulk split: tap a way"); await T("#entries-bulk-split-ways [data-way] >> nth=0", "Bulk split: tap the way again"); }
    if (await vis("#entries-bulk-unsplit-apply")) { await T("#entries-bulk-unsplit-apply", "Bulk split: Not shared any more"); await waitIdle(); }
  }
  if (await openChange("Home Edit mode: Change → Tag", "tag|🔖")) {
    const tg = await optVal("#entries-bulk-tag", 0);
    if (tg) await PK("#entries-bulk-tag", tg, "Bulk tag: pick a tag");
    await T("#entries-bulk-tag-add", "Bulk tag: add"); await waitIdle();
    await closeAll();
    if (await openChange("Home Edit mode: Change → Tag (again)", "tag|🔖")) {
      if (tg) await PK("#entries-bulk-tag", tg, "Bulk tag: pick a tag (again)");
      await T("#entries-bulk-tag-remove", "Bulk tag: remove"); await waitIdle();
    }
  }
});
async function refreshAll(c) { await c.p.evaluate(() => Promise.all([refreshReviewQueue(), refreshEntryList(), refreshHomeGlance_(true)])).catch(() => {}); await sleep(2500); }
S("waitinc", async (c) => {
  const { T, TY, PK, X, p, sleep, vis, cnt, closeAll, openPlus, saveForm, optVal, waitIdle, TAB } = c;
  const pending = (o) => fetch(c.base + "/__pending", { method: "POST", body: JSON.stringify(o) }).then((r) => r.json());
  await openPlus();
  await T(TAB("income"), "+ form: Income tab");
  await T("#category-picker .category-tile >> nth=0", "+ form: pick an Income category");
  await TY("#amount", "777", "+ form: type the amount");
  const pm = await optVal("#payment_method", 0); if (pm) await PK("#payment_method", pm, "+ form: pick the account");
  await T("#more-details-toggle", "+ form: open More details");
  await T("#income-waiting-toggle", "+ form: tick Not received yet");
  const fr = await optVal("#paid_by", 0); c.log("payer options:", await cnt("#paid_by option"), fr);
  if (fr) await PK("#paid_by", fr, "+ form: pick who owes it");
  await saveForm("+ form: Save an income not received yet");
  await waitIdle();
  await pending({ description: "GA income arrives", amount: 777, type: "income" });
  await refreshAll(c);
  await T("#review-toggle", "Home: open Needs review"); await c.s.exitTutorial(); await sleep(600);
  c.log("waiting-btn:", await cnt(".review-waiting-btn"));
  if (await cnt(".review-waiting-btn")) { await T(".review-waiting-btn >> nth=0", "Needs review: Yes, that payment"); await waitIdle(); }
});
S("choices", async (c) => {
  const { T, TY, X, p, sleep, vis, cnt, closeAll, waitIdle } = c;
  const pending = (o) => fetch(c.base + "/__pending", { method: "POST", body: JSON.stringify(o) }).then((r) => r.json());
  const d = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  // set-up (not timed, "opened by script"): a second trip covering today next to the demo "Beach weekend"
  await p.evaluate((o) => callApi("addTrip", o), { name: "GA Trip Two", kind: "trip", emoji: "", start_date: d(-2), end_date: d(4), budget_amount: "", currency: "PEN", budget_currency: "", alert_thresholds: "" });
  await p.evaluate(() => loadMeta()).catch((e) => c.log("loadMeta", e.message));
  await sleep(1500);
  c.log("trips:", await p.evaluate(() => (meta.trips || []).filter((t) => /GA Trip/.test(t.name)).length));
  await pending({ description: "GA overlap 1", amount: 11, category: "Groceries" });
  await pending({ description: "GA overlap 2", amount: 12, category: "Groceries" });
  await refreshAll(c);
  if (!(await vis("#review-list:not([hidden])"))) { await T("#review-toggle", "Home: open Needs review"); await c.s.exitTutorial(); await sleep(600); }
  c.log("ready btn:", await vis("#review-confirm-ready-btn:not([hidden])"));
  if (await vis("#review-confirm-ready-btn:not([hidden])")) {
    await T("#review-confirm-ready-btn", "Needs review: 'Confirm the N that are ready'"); await sleep(700);
    for (let i = 0; i < 4; i++) {
      if (!(await vis("#app-confirm-backdrop:not([hidden])"))) break;
      if (await cnt("#app-confirm-choices button")) await T("#app-confirm-choices button >> nth=0", "Needs review: pick the second trip in the question");
      else await T("#app-confirm-ok", "Needs review: answer the question");
      await sleep(700);
    }
    await waitIdle();
  }
  // delete a purchase that has refunds: the "keep the refund" choice
  await closeAll();
  const row = "#entry-list .entry:has-text('With') >> nth=0";
  await T(row, "Home: open a shared expense (to refund then delete)"); await sleep(600);
  await T("#refund-open-btn", "Edit: Refund…"); await sleep(400);
  await TY("#refund-amount", "1", "Refund: type the amount");
  await T("#refund-save", "Refund: Save"); await sleep(600); await c.saveAnswer("Refund: Save"); await waitIdle();
  await T(row, "Home: open the refunded expense to delete it"); await sleep(600);
  await T("#delete-entry-btn", "Edit: Delete this entry (it has refunds)"); await sleep(700);
  if (await vis("#repay-choice-backdrop:not([hidden])")) { await T("#repay-choice-keep", "Delete question: keep the repayments"); await sleep(800); }
  c.log("delete question:", await p.evaluate(() => document.getElementById("app-confirm-text").textContent));
  c.log("choices in delete question:", await cnt("#app-confirm-choices button"));
  if (await cnt("#app-confirm-choices button")) { await T("#app-confirm-choices button >> nth=0", "Delete question: keep the refund as income"); await waitIdle(); }
});
const typerow = (c, sheet, fields) => fetch(c.base + "/__typerow", { method: "POST", body: JSON.stringify({ sheet, fields }) }).then((r) => r.text());
const todayISO = () => new Date().toISOString().slice(0, 10);

S("homeextras", async (c) => {
  const { T, TY, PK, X, p, sleep, vis, cnt, closeAll, waitIdle } = c;
  // 1. a currency with no rate at all: "home-norate-btn" inside Home's unreadable box
  await typerow(c, "Entries", { id: "ga-sek-1", type: "expense", date: todayISO(), amount: 10, currency: "ZZZ", description: "GA odd money", status: "confirmed", paid_by: "me" });
  await refreshAll(c);
  c.log("glance unreadable:", await p.evaluate(() => JSON.stringify(homeGlance_ && homeGlance_.unreadable)));
  c.log("unreadable box:", await vis("#home-unreadable:not([hidden])"), "norate:", await vis("#home-norate-btn"));
  if (await vis("#home-norate-btn")) { await T("#home-norate-btn", "Home: 'Add the rate' in the no-rate warning"); await sleep(600); await closeAll(); }
  else if (await vis("#home-unreadable:not([hidden])")) await T("#home-unreadable", "Home: tap the unreadable-rows box");
  // 2. the "Is this you?" card
  const seen = { "gomez maria perez": { name: "Maria Gomez Perez", sources: ["stmt:a"] }, "carlos rivas soto": { name: "Carlos Rivas Soto", sources: ["stmt:b"] } };
  await typerow(c, "Settings", { key: "owner_names_seen", value: JSON.stringify(seen) });
  await p.evaluate(() => callApi("addTag", { name: "GA bump" })).catch(() => {});   // set-up: a write that renews the server's cached Settings
  await p.evaluate(() => loadMeta()).catch(() => {}); await sleep(1500);
  c.log("own-name card:", await vis("#own-name-card:not([hidden])"), await p.evaluate(() => meta.ownNameAsk));
  if (await vis("#own-name-no")) { await T("#own-name-no", "Home: 'Is this you?' — No"); await waitIdle(); }
  if (await vis("#own-name-yes")) { await T("#own-name-yes", "Home: 'Is this you?' — Yes"); await waitIdle(); }
  // 3. the Mail health warning (state set by script: the fake Gmail never fails)
  await p.evaluate(() => { meta.emailInfo = meta.emailInfo || {}; meta.emailInfo.health = { problem: "stale", lastOk: Date.now() - 9 * 3600 * 1000, lastAttempt: Date.now(), fails: 3 }; mailHealthChecked_ = true; renderMailHealth_(); }).catch((e) => c.log("health set", e.message));
  await sleep(400);
  c.log("mail health card:", await vis("#mail-health-card:not([hidden])"));
  if (await vis("#mail-health-check")) await T("#mail-health-check", "Home: mail warning 'Check now' (opened by script: problem state set in the page)");
  // 4. first steps (not on the owner's copy)
  if (await vis("#first-steps-hide")) await T("#first-steps-hide", "Home: first steps — Hide");
  else c.log("no first-steps card");
  // 5. search: edit pencil on results, the date-range picker
  await closeAll();
  await T("#entry-search", "Home search: tap the box");
  await TY("#entry-search", "caf", "Home search: type 3 letters");
  await c.s.press("Enter", "Home search: press Enter"); await sleep(800);
  if (await vis("#search-edit-btn")) { await T("#search-edit-btn", "Home search results: Edit (pencil)"); await T("#entries-done-btn", "Home search results: Done"); }
  else c.log("no search-edit-btn");
  await T("#entry-search-clear", "Home search: clear");
  await T("#entry-search", "Home search: tap the box again");
  await T('.search-fbtn-text[data-filter="period"]', "Home search filter: open period"); await sleep(400);
  await T('#search-filters-body .search-pick-row[data-v="custom"]', "Home search filter period: choose dates"); await sleep(500);
  c.log("range picker:", await vis("#range-done"));
  if (!(await vis("#range-done"))) await p.screenshot({ path: "/tmp/ga-range.png" });
  if (await vis("#range-done")) {
    await T("#range-backdrop [data-step] >> nth=0", "Date range: previous month");
    await T(".range-day >> nth=3", "Date range: pick the first day");
    await T(".range-day >> nth=9", "Date range: pick the last day");
    if (await vis("#range-remove-end")) await T("#range-remove-end", "Date range: remove the end day");
    await T(".range-day >> nth=9", "Date range: pick the last day again");
    if (await vis("#range-clear")) await T("#range-clear", "Date range: Clear");
    await T(".range-day >> nth=2", "Date range: pick a day"); await T(".range-day >> nth=5", "Date range: pick another day");
    await T("#range-done", "Date range: Done"); await sleep(500);
  }
  if (await vis("#search-filters-done")) await T("#search-filters-done", "Home search filter period: Show");
  await closeAll();
});

S("notsaved", async (c) => {
  const { T, TY, p, sleep, vis, closeAll, waitIdle } = c;
  // open an entry, delete it behind the form (setup by script), then Save: the server refuses ("not found") -> the red bar
  await T("#entry-list .entry >> nth=1", "Home: open an entry"); await sleep(600);
  const id = await p.evaluate(() => editingEntryId);
  await p.evaluate((id) => callApi("deleteEntries", { ids: [id] }), id).catch((e) => c.log("delete", e.message));
  await TY("#amount", "13.37", "Edit: change the amount");
  await T("#submit-btn", "Edit: Save (the entry no longer exists)"); await sleep(600); await c.saveAnswer("Edit: Save"); await sleep(2500); await waitIdle();
  await p.screenshot({ path: "/tmp/ga-red.png" });
  c.log("red bar:", await vis("#save-failed-banner:not([hidden])"));
  if (await vis("#save-failed-banner")) {
    await T("#save-failed-banner", "Home: tap the red 'Not saved' bar"); await sleep(400);
    await T("#not-saved-close", "Not saved list: close with ✕");
  }
});

S("tags", async (c) => {
  const { T, TY, p, sleep, vis, cnt, closeAll, waitIdle, openPlus } = c;
  // set-up by script: 15 tags, so the form shows "More…" (the real add-tag button is already timed by other areas)
  for (let i = 1; i <= 30; i++) await p.evaluate((n) => callApi("addTag", { name: "Audit tag number " + n }), i).catch(() => {});
  await p.evaluate(() => loadMeta()).catch(() => {}); await sleep(1200);
  await openPlus();
  await c.pickCat("Groceries");
  await T("#more-details-toggle", "+ form: open More details"); await sleep(300);
  c.log("tag chips:", await p.evaluate(() => { const l = document.getElementById("tags-list"); return l ? l.children.length + " hiddenAttr:" + [...l.children].filter((x) => x.hidden).length + " more:" + (l.querySelector(".more-chip") || {}).hidden + " open:" + document.getElementById("more-details-toggle").getAttribute("aria-expanded") : "none"; }));
  c.log("tags more chip:", await vis("#tag-chips .more-chip:not([hidden]), .tag-chip.more-chip:not([hidden])"));
  if (await vis("#tags-list .more-chip:not([hidden])")) { await T("#tags-list .more-chip", "+ form: Tags More…"); await sleep(500); await closeAll(); }
  await closeAll();
  await T('.nav-btn[data-screen="more"]', "Tab bar: More"); await sleep(400);
  await T("#more-categories-btn", "More: Categories & tags"); await sleep(600);
  if (await vis("#tags-fold-toggle")) await T("#tags-fold-toggle", "Categories: open the Tags part"); await sleep(300);
  await T("#categories-edit-btn", "Categories: Edit mode on (pencil)"); await sleep(300);
  await T(".friends-check-row >> nth=2", "Categories Edit mode: tick a tag"); await sleep(200);
  await T("#categories-edit-btn", "Categories: Edit mode off"); await sleep(300);
});
S("range", async (c) => {
  const { T, TY, p, sleep, vis, closeAll } = c;
  await T('.nav-btn[data-screen="more"]', "Tab bar: More"); await sleep(400);
  await T("#more-trips-btn", "More: Trips & events"); await sleep(600);
  await T("#trips-add-btn", "Trips: tap + (new trip)"); await sleep(500);
  await T("#trip-modal-backdrop .range-field", "Trip form: tap the dates"); await sleep(400);
  c.log("range picker:", await vis("#range-done"));
  if (await vis("#range-done")) {
    await T('#range-picker-backdrop [data-step="1"]', "Date range: next month");
    await T('#range-picker-backdrop [data-step="-1"]', "Date range: previous month");
    await T('#range-picker-backdrop [data-step="12"]', "Date range: next year");
    await T('#range-picker-backdrop [data-step="-12"]', "Date range: previous year");
    await T(".range-day >> nth=3", "Date range: pick the first day");
    await T(".range-day >> nth=9", "Date range: pick the last day");
    if (await vis("#range-remove-end")) await T("#range-remove-end", "Date range: remove the end day");
    await T(".range-day >> nth=9", "Date range: pick the last day again");
    if (await vis("#range-clear")) await T("#range-clear", "Date range: Clear");
    await T(".range-day >> nth=2", "Date range: pick a day"); await T(".range-day >> nth=5", "Date range: pick another day");
    await T("#range-done", "Date range: Done");
  }
});
S("limits", async (c) => {
  const { T, TY, PK, X, p, sleep, vis, cnt, closeAll, waitIdle, openPlus, optVal, optByText, TAB } = c;
  const pending = (o) => fetch(c.base + "/__pending", { method: "POST", body: JSON.stringify(o) }).then((r) => r.json());
  // "+" form repayment: choose loans, then untick the "pay only the selected" box (a change event)
  await openPlus();
  await T(TAB("transfer"), "+ form: Transfer tab (repayment)");
  await PK("#transfer-kind", "repayment", "Transfer: kind Repayments");
  await T("#repayment-field .type-tab >> nth=1", "Repayment: They paid me");
  const fr = await optByText("#repayment-friend", "Owes|Ivo|Gus|Milo"); const fr2 = fr || await optVal("#repayment-friend", 0);
  if (fr2) await PK("#repayment-friend", fr2, "Repayment: pick a friend");
  await TY("#amount", "10", "+ form: type the amount");
  if (await vis("#entry-repay-choose-btn")) {
    await T("#entry-repay-choose-btn", "Repayment: Choose which loans this pays"); await sleep(600);
    if (await cnt("#entry-repay-choose-list input[type=checkbox]")) await T("#entry-repay-choose-list input[type=checkbox] >> nth=0", "Repayment: tick a loan");
    c.log("entry limit row:", await vis("#entry-repay-choose-limit-row:not([hidden])"));
    if (await vis("#entry-repay-choose-limit-row:not([hidden])")) await c.s.check("#entry-repay-choose-limit", "Repayment: untick 'pay only the selected'", { value: false });
  } else c.log("no choose btn (form)");
  await closeAll();
  // Needs review: Mark as repayment window
  await pending({ description: "GA repay", amount: 40, type: "income" });
  await refreshAll(c);
  await T("#review-toggle", "Home: open Needs review"); await c.s.exitTutorial(); await sleep(500);
  const card = p.locator("#review-list .review-item").filter({ hasText: "GA repay" }).first();
  if (!(await card.count())) { await p.evaluate(() => { reviewShown_ = 1e6; applyReviewLimit_(); }); await sleep(500); }
  await T(() => card.locator(".review-item-top"), "Needs review: open the card");
  if ((await card.getAttribute("class")).includes("review-more-closed")) await T(() => card.locator(".review-more-actions"), "Needs review: open More actions");
  await T(() => card.locator(".review-repay-btn"), "Needs review: More actions → Mark as repayment"); await sleep(500);
  const sel = p.locator("#review-transfer-friend");
  const v = await sel.evaluate((s) => { const o = [...s.options].find((x) => /Owes/.test(x.textContent)); return o ? o.value : (s.options[1] || {}).value; });
  if (v) await PK("#review-transfer-friend", v, "Needs review: repayment window: pick a friend");
  await TY("#review-transfer-amount", "20", "Needs review: repayment window: type the amount");
  if (await vis("#review-transfer-choose-btn")) {
    await T("#review-transfer-choose-btn", "Needs review: repayment window: Choose which loans this pays"); await sleep(600);
    if (await cnt("#review-transfer-choose-list input[type=checkbox]")) await T("#review-transfer-choose-list input[type=checkbox] >> nth=0", "Needs review: repayment window: tick a loan");
    c.log("review limit row:", await vis("#review-transfer-choose-limit-row:not([hidden])"));
    if (await vis("#review-transfer-choose-limit-row:not([hidden])")) await c.s.check("#review-transfer-choose-limit", "Needs review: repayment window: untick 'pay only the selected'", { value: false });
  } else c.log("no choose btn (review)");
});

S("formmisc", async (c) => {
  const { T, TY, PK, X, p, sleep, vis, cnt, closeAll, waitIdle, openPlus, optVal, TAB, pickCat } = c;
  // investment direction tabs
  await openPlus();
  await T(TAB("investment"), "+ form: Investment tab"); await sleep(300);
  await T("#investment-direction-tabs .type-tab >> nth=1", "Investment: Withdrawal"); await T("#investment-direction-tabs .type-tab >> nth=0", "Investment: Deposit");
  await closeAll();
  // the form's submit event: Enter in the amount box
  await openPlus();
  await pickCat("Groceries");
  await TY("#amount", "9.9", "+ form: type the amount");
  const pm = await optVal("#payment_method", 0); if (pm) await PK("#payment_method", pm, "+ form: pick the account");
  await X("+ form: press Enter in the amount box", async (pg) => { await pg.locator("#amount").focus(); await pg.keyboard.press("Enter"); });
  await sleep(600); await c.saveAnswer("+ form: Enter");
  await waitIdle();
  // payee suggestion: a place whose earlier entries were another kind
  const hist = await p.evaluate(() => { const r = (searchIndex || []).find((e) => e.type === "investment" && e.description); return r ? r.description : ""; });
  c.log("payee history:", hist);
  // paid by a friend, then Split on (pre-selects that friend)
  await openPlus();
  await pickCat("Groceries");
  await TY("#amount", "30", "+ form: type the amount");
  const fr = await optVal("#paid_by", 1); if (fr) await PK("#paid_by", fr, "+ form: Paid by a friend");
  if (await vis("#split-toggle")) await T("#split-toggle", "+ form: tick Split with friends (paid by a friend)");
  // trip group size boxes
  const trip = await optVal("#entry-trip", 0); c.log("trip options:", trip);
  if (trip) await PK("#entry-trip", trip, "+ form: pick a trip");
  c.log("group size visible:", await vis("#split-group-size:not([hidden])"));
  if (await vis("#split-group-count")) {
    await T("#split-group-plus", "Split: group size plus"); await T("#split-group-minus", "Split: group size minus");
    await TY("#split-group-count", "6", "Split: type the group size");
  }
});
S("paidlink", async (c) => {
  const { T, p, sleep, vis, cnt, closeAll, waitIdle } = c;
  const E = "#expected-recurring-groups .expected-recurring-editable[data-id]";
  await T("#expected-head", "Home: open the Programmed this month card"); await sleep(400);
  if (await vis("#expected-recurring-groups .expected-recurring-summary")) await T("#expected-recurring-groups .expected-recurring-summary >> nth=0", "Home: open a group");
  if (!(await vis(`${E} [data-act="paid"]`))) { c.log("no paid button"); return; }
  await T(`${E} [data-act="paid"] >> nth=0`, "Programmed: Mark as paid…"); await sleep(900);
  const name = await p.evaluate(() => { const r = document.querySelector("#paid-picker-list .link-candidate-row"); return r ? (r.innerText.split("\n").find((l) => l.trim().length > 3 && !/^[\d\-+,.\sA-Z]{3,}$/.test(l)) || "").trim() : ""; });
  c.log("linked entry text:", name);
  await T("#paid-picker-list .link-candidate-row >> nth=0", "Programmed: pick the entry that paid it"); await sleep(900); await waitIdle();
  await closeAll();
  if (name) {
    await T(`#entry-list .entry:has-text("${name.replace(/"/g, "")}") >> nth=0`, "Home: open the linked entry"); await sleep(700);
    c.log("unlink visible:", await vis("#entry-paid-unlink-btn"));
    if (await vis("#entry-paid-unlink-btn")) { await T("#entry-paid-unlink-btn", "Edit: Remove link (to the Programmed item)"); await waitIdle(); }
  }
  // the second "Mark as paid…": 'Record the payment…'
  await closeAll();
  await T("#expected-head", "Home: open the Programmed this month card"); await sleep(400);
  if (await vis(`${E} [data-act="paid"]`)) {
    await T(`${E} [data-act="paid"] >> nth=0`, "Programmed: Mark as paid… (another)"); await sleep(900);
    if (await vis("#paid-new-save")) { await T("#paid-new-save", "Programmed: Record the payment…"); await sleep(900); }
  }
});
async function s_start_wait(c) { await c.p.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }); await sleep(1500); await c.s.exitTutorial(); }

async function sweep(copyName) {
  const copy = await R.startCopy({ agent: "gap-a", copy: copyName, port: PORT, env: copyName === "empty" && process.env.WELCOME ? { SKIP_WELCOME: "" } : {} });
  const s = await R.open(copy, { teach: !!process.env.TEACH });
  const ctx = makeCtx(s, copyName);
  ctx.base = copy.base;
  try {
    await s.start(); await s.exitTutorial(); await sleep(1500);
    for (const st of stages) {
      if (STAGES && !STAGES.includes(st.name)) continue;
      const n0 = s.rows.length;
      try { await st.run(ctx); } catch (e) { ctx.log("STAGE ERR", st.name, e.stack.split("\n").slice(0, 3).join(" | ")); }
      try { await ctx.closeAll(); } catch (e) { ctx.log("closeAll ERR", e.message); }
      const rs = s.rows.slice(n0);
      ctx.log(`stage ${st.name}: ${rs.length} rows, failed ${rs.filter((r) => r.failed).length}`);
    }
  } finally {
    await s.done((process.env.TAG || "gap-a") + "-" + copyName);
    copy.stop();
  }
}
(async () => { for (const c of COPIES) { try { await sweep(c); } catch (e) { console.log("SWEEP ERR", c, e.stack); } } })();
