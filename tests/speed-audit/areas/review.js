// Speed audit, area "review": Needs review on Home (cards, conversions, exchange legs, Edit mode, bulk confirm), the exchange
// forms it opens, the "in process" sheet. Run: COPY=owner|friend|empty node tests/speed-audit/areas/review.js
const R = require("../recorder");
const sleep = R.sleep;
const PORT = Number(process.env.PORT || 4322);
const TODAY = new Date().toISOString().slice(0, 10);

async function sweep(which) {
  const copy = await R.startCopy({ agent: "review", copy: which, port: PORT });
  const s = await R.open(copy);
  const p = s.page;
  // the recorder takes a selector string or a function returning a locator: these wrappers accept a Locator too
  const W = (x) => (typeof x === "string" ? x : () => x);
  const tap = (x, label, o) => s.tap(W(x), label, o);
  const pick = (x, v, label, o) => s.pick(W(x), v, label, o);
  const type = (x, v, label, o) => s.type(W(x), v, label, o);
  const check = (x, label, o) => s.check(W(x), label, o);
  const log = (...a) => console.log(`[${which}]`, ...a);
  const pending = (o) => fetch(copy.base + "/__pending", { method: "POST", body: JSON.stringify(o) }).then((r) => r.json());
  const typerow = (fields) => fetch(copy.base + "/__typerow", { method: "POST", body: JSON.stringify({ sheet: "Entries", fields }) }).then((r) => r.text());
  const card = (desc) => p.locator("#review-list .review-item").filter({ hasText: desc }).first();
  const visible = async (loc) => (await loc.count()) > 0 && (await loc.first().isVisible().catch(() => false));
  // a step that fails (or leaves a window open) must not block the next one: windows still open are closed with their ✕ (not timed)
  const closeAll = async () => {
    const n = await p.evaluate(() => { let k = 0; document.querySelectorAll(".currency-modal-backdrop:not([hidden])").forEach((b) => { const x = b.querySelector(".currency-modal-close"); if (x) { x.click(); k++; } }); return k; }).catch(() => 0);
    if (n) { log("closed", n, "window(s) left open"); await sleep(900); }
  };
  let phase = 1;
  const step = async (name, fn) => { if (process.env.SKIP1 && phase === 1 && name !== "exchange from a card") return; try { await fn(); } catch (e) { log("STEP FAILED", name, String(e.message).split("\n")[0]); } await closeAll(); };
  // answers the app's own question window (waits past its 0.4 s guard)
  const answer = async (yes, label) => {
    try { await p.locator("#app-confirm-backdrop:not([hidden])").waitFor({ timeout: 6000 }); } catch (e) { log("no question for", label); return false; }
    await sleep(600);
    await tap(yes ? "#app-confirm-ok" : "#app-confirm-back", label);
    return true;
  };
  const closeSheet = async (id, label) => { if (await visible(p.locator(`#${id}:not([hidden])`))) await tap(`#${id} .currency-modal-close`, label); };
  const reopenReview = async () => {
    const open = await p.evaluate(() => document.getElementById("review-toggle").getAttribute("aria-expanded"));
    if (open !== "true") { await tap("#review-toggle", "Home: open Needs review"); await s.exitTutorial(); }
  };
  // find a seeded card, loading more cards if it is further down the list
  const findIn = async (sel, desc) => {
    const loc = () => p.locator(sel).filter({ hasText: desc }).first();
    for (let i = 0; i < 3; i++) {
      if (await visible(loc())) return loc();
      if (!(await visible(p.locator("#review-show-more:not([hidden])")))) break;
      await tap("#review-show-more", "Needs review: show more cards");
    }
    await p.evaluate(() => { reviewShown_ = 1e6; applyReviewLimit_(); });   // (not timed) a card far down the list: show them all
    if (await visible(loc())) return loc();
    log("not found:", sel, desc);
    return null;
  };
  const find = async (desc) => {
    for (let i = 0; i < 3; i++) {
      if (await visible(card(desc))) return card(desc);
      const more = p.locator("#review-show-more:not([hidden])");
      if (!(await visible(more))) break;
      await tap("#review-show-more", "Needs review: show more cards");
    }
    await p.evaluate(() => { reviewShown_ = 1e6; applyReviewLimit_(); });
    if (await visible(card(desc))) return card(desc);
    log("card not found:", desc);
    return null;
  };

  try {
    // ---- seeds (not timed): waiting entries of every kind ----
    const seedFriend = which === "empty" ? "" : "Ana Lo";
    const cats = { r: "Restaurants", g: "Groceries" };
    await pending({ description: "RV coffee", amount: 12.5, category: cats.r });
    await pending({ description: "RV lunch", amount: 33.3, category: cats.r });
    await pending({ description: "RV discard quick", amount: 9.9, category: cats.r });
    await pending({ description: "RV discard full", amount: 8.8, category: cats.r });
    await pending({ description: "RV dollars", amount: 20, currency: "USD" });
    await pending({ description: "RV salary", amount: 1500, type: "income", category: "Salary" });
    await pending({ description: "RV move money", amount: 200 });
    await pending({ description: "RV repay", amount: 40, type: "income" });
    await pending({ description: "RV loan", amount: 55 });
    await pending({ description: "RV swap", amount: 100 });
    await pending({ description: "RV usd in", amount: 27.5, currency: "USD", type: "income" });
    await pending({ description: "RV tags", amount: 15, category: cats.g });
    await pending({ description: "RV full form", amount: 18, category: cats.g });
    await pending({ description: "RV parts", amount: 44, category: cats.g });
    await pending({ description: "RV acct", amount: 21 });
    for (let i = 1; i <= 7; i++) await pending({ description: `RV rapid ${i}`, amount: 3 + i, category: cats.g, date: "2019-05-05" });
    for (let i = 1; i <= 8; i++) await pending({ description: `RV bulk ${i}`, amount: 5 + i, category: cats.g });
    if (seedFriend) await pending({ description: "RV intent", amount: 30, repay_friend: seedFriend });
    await pending({ description: "RV transfer", amount: 60, type: "transfer" });
    await pending({ description: "RV invest", amount: 70, type: "investment" });
    await s.start();
    await tap("#review-toggle", "Home: open Needs review");
    await s.exitTutorial();
    log("review open; cards:", await p.locator("#review-list .review-item").count());

    // ---- helpers that need the page ----
    const optValue = (loc, text) => loc.evaluate((sel, tx) => { const o = [...sel.options].find((x) => x.textContent.includes(tx)); return o ? o.value : ""; }, text);
    const pickText = async (loc, text, label) => { const v = await optValue(loc, text); if (v) await pick(loc, v, label); else log("no option", text, "for", label); };
    const pickIndex = async (loc, i, label) => { if ((await loc.count()) && (await loc.locator("option").count()) > i) await pick(loc, { index: i }, label); };
    // after a tap that may ask a question (trip, no account...), answer yes
    const maybeAnswer = async (label, yes = true) => { try { await p.locator("#app-confirm-backdrop:not([hidden])").waitFor({ timeout: 1500 }); } catch (e) { return false; } return answer(yes, label); };
    const openMore = async (c, label) => { if ((await c.getAttribute("class")).includes("review-more-closed")) await tap(c.locator(".review-more-actions"), label || "Needs review: open More actions"); };
    const openCard = async (c) => { if ((await c.getAttribute("class")).includes("review-collapsed")) await tap(c.locator(".review-item-top"), "Needs review: tap a closed card to open it"); };
    const scrollHome = async () => { await p.evaluate(() => window.scrollTo(0, 0)); };

    // ---- one card: open, close, jump to its boxes ----
    await step("card open/close", async () => {
      const c = await find("RV lunch"); if (!c) return;
      await tap(c.locator(".review-item-top"), "Needs review: tap a closed card to open it");
      await tap(c.locator(".review-item-top"), "Needs review: tap the open card's top to close it");
      await tap(c.locator(".review-item-desc"), "Needs review: tap a closed card's description (jumps to its box)");
      await type(c.locator(".review-description"), "RV lunch", "Needs review: type in the description box");
      await tap(c.locator(".review-item-top"), "Needs review: close the card again");
      await tap(c.locator(".review-item-amount"), "Needs review: tap a closed card's amount (jumps to its box)");
      await type(c.locator(".review-amount"), "34.1", "Needs review: type an amount");
      await s.step("Needs review: Enter key on a card's top (opens/closes)", async () => { await c.locator(".review-item-top").focus(); await p.keyboard.press("Enter"); });
      await s.step("Needs review: Enter key on a card's top (second time)", async () => { await c.locator(".review-item-top").focus(); await p.keyboard.press("Enter"); });
    });
    await step("category and boxes", async () => {
      const c = await find("RV dollars"); if (!c) return;
      await tap(c.locator(".review-quick-cat"), "Needs review: tap the category line of a closed card");
      await pickText(c.locator(".review-category"), "Restaurants", "Needs review: pick a category in the open card");
      await pickIndex(c.locator(".review-account"), 1, "Needs review: pick the account in the open card");
      await pickIndex(c.locator(".review-trip"), 1, "Needs review: pick a trip in the open card");
      await tap(c.locator(".review-more-actions"), "Needs review: open More actions");
      await tap(c.locator(".review-more-actions"), "Needs review: close More actions");
      await tap(c.locator(".review-confirm-btn"), "Needs review: Confirm an open card (USD expense)");
      await maybeAnswer("Needs review: answer the question after Confirm");
    });

    // ---- quick confirm / discard ----
    await step("quick confirm", async () => {
      const c = await find("RV coffee"); if (!c) return;
      await s.step("Needs review: quick Confirm (✓) on a closed card, then a tap on the card while it leaves", async () => {
        await c.locator(".review-quick-confirm").click();
        await p.waitForTimeout(150);
        await c.locator(".review-item-top").click({ force: true, timeout: 1500 }).catch(() => {});
      });
      await maybeAnswer("Needs review: answer the question after quick Confirm");
    });
    await step("quick discard", async () => {
      const c = await find("RV discard quick"); if (!c) return;
      await tap(c.locator(".review-quick-discard"), "Needs review: quick Discard (bin) on a closed card");
      await answer(false, "Needs review: say No to Discard");
      await tap(c.locator(".review-quick-discard"), "Needs review: quick Discard again");
      await answer(true, "Needs review: say Yes to Discard");
    });
    await step("full discard", async () => {
      const c = await find("RV discard full"); if (!c) return;
      await openCard(c);
      await tap(c.locator(".review-discard-btn"), "Needs review: Discard on an open card");
      await answer(true, "Needs review: say Yes to Discard (open card)");
    });
    await step("lunch confirm", async () => {
      const c = await find("RV lunch"); if (!c) return;
      await openCard(c);
      await tap(c.locator(".review-confirm-btn"), "Needs review: Confirm an edited card");
      await maybeAnswer("Needs review: answer the question after Confirm");
    });
    await step("salary confirm", async () => {
      const c = await find("RV salary"); if (!c) return;
      await openCard(c);
      await pickIndex(c.locator(".review-account"), 1, "Needs review: pick where the income arrived");
      await tap(c.locator(".review-confirm-btn"), "Needs review: Confirm an income");
      await maybeAnswer("Needs review: answer the question after Confirm");
    });
    await step("no category error", async () => {
      const c = await find("RV acct"); if (!c) return;
      await tap(c.locator(".review-quick-confirm"), "Needs review: Confirm with something missing (shows a message)");
      await maybeAnswer("Needs review: answer the question");
      await pickText(c.locator(".review-category"), "Groceries", "Needs review: pick the missing category");
      await pickIndex(c.locator(".review-account"), 1, "Needs review: pick the account");
      await tap(c.locator(".review-confirm-btn"), "Needs review: Confirm after fixing");
      await maybeAnswer("Needs review: answer the question after Confirm");
    });

    // ---- conversions from More actions ----
    await step("make transfer", async () => {
      const c = await find("RV move money"); if (!c) return;
      await openCard(c); await openMore(c);
      await tap(c.locator(".review-transfer-btn"), "Needs review: More actions → Make it a transfer");
      await answer(false, "Needs review: say No to Make it a transfer");
      await tap(c.locator(".review-transfer-btn"), "Needs review: More actions → Make it a transfer (again)");
      await answer(true, "Needs review: say Yes to Make it a transfer");
    });
    const friendPick = async (label, prefer) => {
      const sel = p.locator("#review-transfer-friend");
      const n = await sel.locator("option").count();
      if (n <= 2) return false;
      let v = prefer ? await optValue(sel, prefer) : "";
      if (!v) v = await sel.locator("option").nth(1).getAttribute("value");
      await pick(sel, v, label);
      return true;
    };
    const saveIfEnabled = async (label) => {
      const b = p.locator("#review-transfer-save-btn");
      if (await b.isEnabled().catch(() => false)) await tap(b, label); else log("save disabled:", label);
    };
    await step("mark as repayment", async () => {
      const c = await find("RV repay"); if (!c) return;
      await openCard(c); await openMore(c);
      await tap(c.locator(".review-repay-btn"), "Needs review: More actions → Mark as repayment (opens the window)");
      await s.step("Needs review: tap outside the repayment window to close it", async () => { await sleep(700); await p.touchscreen.tap(4, 4); });
      await openMore(c);
      await tap(c.locator(".review-repay-btn"), "Needs review: Mark as repayment (second time)");
      await tap("#review-transfer-modal-close", "Needs review: close the repayment window with ✕");
      await tap(c.locator(".review-repay-btn"), "Needs review: Mark as repayment (third time)");
      const had = await friendPick("Needs review: repayment window: pick a friend", "Demo Owes");
      await type("#review-transfer-amount", "20", "Needs review: repayment window: type the amount");
      if (had && await visible(p.locator("#review-transfer-choose-btn"))) {
        await tap("#review-transfer-choose-btn", "Needs review: repayment window: Choose which loans this pays");
        const rows = p.locator("#review-transfer-choose-list input[type=checkbox]");
        if (await rows.count()) await check(rows.first(), "Needs review: repayment window: tick a loan");
        if (await visible(p.locator("#review-transfer-choose-limit-row"))) await check("#review-transfer-choose-limit", "Needs review: repayment window: limit box");
      }
      await pickIndex(p.locator("#review-transfer-payment-method"), 1, "Needs review: repayment window: pick the account");
      await saveIfEnabled("Needs review: repayment window: Save");
      await maybeAnswer("Needs review: answer after the repayment Save");
    });
    await step("mark as loan", async () => {
      const c = await find("RV loan"); if (!c) return;
      await openCard(c); await openMore(c);
      await tap(c.locator(".review-loan-btn"), "Needs review: More actions → Convert to a loan (opens the window)");
      await friendPick("Needs review: loan window: pick a friend");
      await saveIfEnabled("Needs review: loan window: Save");
      await maybeAnswer("Needs review: answer after the loan Save");
    });
    await step("add friend from the window", async () => {
      const c = await find("RV intent"); if (!c) return;
      await openCard(c);
      await tap(c.locator(".review-confirm-btn"), "Needs review: Confirm a card marked as a repayment (opens its window)");
      if (await visible(p.locator("#review-transfer-modal-backdrop:not([hidden])"))) {
        await pick("#review-transfer-friend", "__add__", "Needs review: repayment window: pick 'Add a friend'");
        await sleep(300);
        if (await visible(p.locator("#name-ask-backdrop:not([hidden])"))) {
          await type("#name-ask-input", "RV Friend", "Needs review: type the new friend's name");
          await tap("#name-ask-ok", "Needs review: add the new friend");
        }
        await tap("#review-transfer-modal-close", "Needs review: close the repayment window with ✕");
      }
    });
    await step("exchange from a card", async () => {
      const c = await find("RV swap"); if (!c) return;
      await openCard(c); await openMore(c);
      await tap(c.locator(".review-exchange-btn"), "Needs review: More actions → Currency exchange (opens the window)");
      await tap("#exchange-modal-close", "Needs review: close the exchange window with ✕");
      await tap(c.locator(".review-exchange-btn"), "Needs review: Currency exchange (second time)");
      await s.step("Needs review: tap outside the exchange window to close it", async () => { await sleep(700); await p.touchscreen.tap(4, 4); });
      await tap(c.locator(".review-exchange-btn"), "Needs review: Currency exchange (third time)");
      const other = p.locator("#exchange-other-pending-sel");
      if (await visible(other) && (await other.locator("option").count()) > 1) await pickIndex(other, 1, "Needs review: exchange window: pick the waiting other side");
      await tap("#exchange-in-date-btn", "Needs review: exchange window: The money arrived another day");
      await tap("#exchange-in-date-same", "Needs review: exchange window: Same day");
      await pickIndex(p.locator("#exchange-out-account"), 1, "Needs review: exchange window: pick the account that left");
      await pickIndex(p.locator("#exchange-in-account"), 2, "Needs review: exchange window: pick the account that arrived");
      await type("#exchange-in-amount", "27.5", "Needs review: exchange window: type the amount that arrived");
      await type("#exchange-out-amount", "100", "Needs review: exchange window: type the amount that left");
      await pick("#exchange-in-currency", "USD", "Needs review: exchange window: pick the currency that arrived");
      await tap("#exchange-save-btn", "Needs review: exchange window: Save exchange");
    });
    await step("tags", async () => {
      const c = await find("RV tags"); if (!c) return;
      await openCard(c); await openMore(c);
      const b = c.locator(".review-tags-btn");
      if (!(await b.count())) { log("no tags button"); return; }
      await tap(b, "Needs review: More actions → Tags (opens the sheet)");
      await tap("#review-tags-add", "Needs review: tags sheet: Add a tag");
      await type("#name-ask-input", "rvtag", "Needs review: tags sheet: type the tag name");
      await tap("#name-ask-ok", "Needs review: tags sheet: save the new tag name");
      await tap("#review-tags-save", "Needs review: tags sheet: Save");
    });
    await step("full form and parts", async () => {
      const c = await find("RV full form"); if (!c) return;
      await openCard(c); await openMore(c);
      await tap(c.locator(".review-full-btn"), "Needs review: More actions → Edit in full form");
      await tap("#edit-entry-modal-close", "Needs review: close the full form with ✕");
      const c2 = await find("RV parts"); if (!c2) return;
      await openCard(c2); await openMore(c2);
      if (await c2.locator(".review-parts-btn").count()) {
        await tap(c2.locator(".review-parts-btn"), "Needs review: More actions → Split by category");
        await tap("#edit-entry-modal-close", "Needs review: close the split form with ✕");
      }
    });
    await step("transfer and investment cards", async () => {
      const c = await find("RV transfer"); if (c) {
        await openCard(c);
        await pickIndex(c.locator(".review-from"), 1, "Needs review: transfer card: pick From");
        await pickIndex(c.locator(".review-to"), 2, "Needs review: transfer card: pick To");
        await tap(c.locator(".review-confirm-btn"), "Needs review: Confirm a transfer");
        await maybeAnswer("Needs review: answer the question after Confirm");
      }
      const i = await find("RV invest"); if (i) {
        await openCard(i);
        await pickIndex(i.locator(".review-platform"), 1, "Needs review: investment card: pick the platform");
        await tap(i.locator(".review-confirm-btn"), "Needs review: Confirm an investment");
        await maybeAnswer("Needs review: answer the question after Confirm");
      }
    });
    await step("duplicate and charge buttons already in the list", async () => {
      const d = p.locator("#review-list .review-dup-discard:visible").first();
      if (await d.count()) { await tap(d, "Needs review: Discard this copy (duplicate warning)"); await answer(false, "Needs review: say No to Discard this copy"); }
      const ch = p.locator("#review-list .review-charge-btn:visible").first();
      if (await ch.count()) await tap(ch, "Needs review: 'Is this the charge of…' Yes");
      const rf = p.locator("#review-list .review-refund-btn:visible").first();
      if (await rf.count()) await tap(rf, "Needs review: 'Is this the refund' Yes");
      const wt = p.locator("#review-list .review-waiting-btn:visible").first();
      if (await wt.count()) await tap(wt, "Needs review: 'Is this the payment you were waiting for' Yes");
    });
    await s.exitTutorial();
    phase = 2;
    log("DONE phase 1");

    // ---- phase 2: seeds that need the exchange column (it exists now): waiting pairs, a lone side, and unlinked confirmed sides ----
    const ids = await p.evaluate(() => meta.paymentMethods.filter((x) => !x.hidden).map((x) => x.id));
    const A = ids[1] || ids[0], B = ids[2] || ids[0];
    const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    let seq = 0;
    const legRow = (o) => typerow({ id: "rvx-" + (++seq), type: "transfer", paid_by: "me", exchange: "1", source: "email", category_id: "", ...o });
    const pair = async (name, outAmt, inAmt, status = "pending", dOut = TODAY, dIn = TODAY) => {
      const pid = "pair-rv-" + (++seq);
      await legRow({ status, date: dOut, amount: outAmt, currency: "PEN", payment_method_id: A, description: `Currency exchange (${name})`, exchange_pair: pid, external_id: "cm-out-" + seq });
      await legRow({ status, date: dIn, amount: inAmt, currency: "USD", to_payment_method_id: B, description: `Currency exchange (${name})`, exchange_pair: pid, external_id: "cm-in-" + seq });
    };
    await pair("RV pair ok", 111, 30);
    await pair("RV pair no", 222, 60);
    await legRow({ status: "pending", date: TODAY, amount: 333, currency: "PEN", payment_method_id: A, description: "Currency exchange (RV lone)", external_id: "cm-out-lone" });
    // confirmed sides with no link: Home offers to link them (xsugg); one more with no partner at all (xlink)
    await legRow({ status: "confirmed", date: day(3), amount: 370, currency: "PEN", payment_method_id: A, description: "Currency exchange (RV s1)" });
    await legRow({ status: "confirmed", date: day(1), amount: 100, currency: "USD", to_payment_method_id: B, description: "Currency exchange (RV s1)" });
    await legRow({ status: "confirmed", date: day(3), amount: 740, currency: "PEN", payment_method_id: A, description: "Currency exchange (RV s2)" });
    await legRow({ status: "confirmed", date: day(1), amount: 200, currency: "USD", to_payment_method_id: B, description: "Currency exchange (RV s2)" });
    await legRow({ status: "confirmed", date: day(3), amount: 1110, currency: "PEN", payment_method_id: A, description: "Currency exchange (RV s3)" });
    await legRow({ status: "confirmed", date: day(0), amount: 300, currency: "USD", to_payment_method_id: B, description: "Currency exchange (RV s3)" });
    await legRow({ status: "confirmed", date: day(3), amount: 1480, currency: "PEN", payment_method_id: A, description: "Currency exchange (RV s4)" });
    await legRow({ status: "confirmed", date: day(1), amount: 400, currency: "USD", to_payment_method_id: B, description: "Currency exchange (RV s4)" });
    await legRow({ status: "confirmed", date: day(5), amount: 5000, currency: "PEN", payment_method_id: A, description: "Currency exchange (RV alone)" });
    // a duplicate warning on every copy: a hand-typed entry and a waiting e-mail entry with the same amount and day
    await typerow({ id: "rvd-1", type: "expense", status: "confirmed", date: TODAY, amount: 77.77, currency: "PEN", description: "RV existing", paid_by: "me", source: "manual", payment_method_id: A });
    await pending({ description: "RV dup", amount: 77.77 });
    // (no reload: the browser's code coverage is lost on a page reload, so the lists are refreshed from inside the app)
    await p.evaluate(() => Promise.all([refreshReviewQueue(), refreshEntryList(), refreshHomeGlance_(true)])).catch(() => {});
    await sleep(2500);

    await step("exchange pair cards", async () => {
      await reopenReview();
      const okCard = await find("RV pair ok");
      if (!okCard) return;
      await pickIndex(okCard.locator(".review-x-out"), 1, "Needs review: exchange card: pick the account it left");
      await pickIndex(okCard.locator(".review-x-in"), 2, "Needs review: exchange card: pick the account it arrived in");
      await tap(okCard.locator(".review-confirm-btn"), "Needs review: Confirm a waiting currency exchange (both sides)");
      await maybeAnswer("Needs review: answer the question after Confirm");
      const no = await find("RV pair no");
      if (no) {
        await tap(no.locator(".review-discard-btn"), "Needs review: Discard a waiting currency exchange");
        await answer(false, "Needs review: say No to discarding the exchange");
        await tap(no.locator(".review-discard-btn"), "Needs review: Discard a waiting currency exchange (again)");
        await answer(true, "Needs review: say Yes to discarding the exchange");
      }
    });
    await step("one-sided exchange card", async () => {
      const c = await find("RV lone"); if (!c) return;
      await openCard(c);
      await tap(c.locator(".review-confirm-btn"), "Needs review: Confirm one side of an exchange (partner not here)");
      await maybeAnswer("Needs review: answer the question after Confirm");
    });
    await step("duplicate warning", async () => {
      const c = await find("RV dup"); if (!c) return;
      await tap(c.locator(".review-dup-discard"), "Needs review: Discard this copy (duplicate warning)");
      await answer(true, "Needs review: say Yes to Discard this copy");
    });

    // ---- Home: the exchange rows (edit form of a whole exchange, the sides sheet), the "link" card, the lone side ----
    await step("home exchange rows", async () => {
      await scrollHome();
      const row = () => p.locator("#screen-entries .entry-exchange").first();
      if (!(await row().count())) { log("no exchange row on Home"); return; }
      await tap(row(), "Home: tap a currency exchange (opens its edit window)");
      await tap("#exchange-in-date-btn", "Exchange edit window: The money arrived another day");
      await type("#exchange-in-amount", "29.5", "Exchange edit window: type the amount that arrived");
      await tap("#exchange-in-date-same", "Exchange edit window: Same day");
      await tap("#exchange-sides-btn", "Exchange edit window: Edit each side on its own (opens the sides sheet)");
      await tap("#xpair-close", "Sides sheet: close with ✕");
      await tap(row(), "Home: tap a currency exchange (second time)");
      await tap("#exchange-sides-btn", "Exchange edit window: Edit each side on its own (second time)");
      await s.step("Sides sheet: tap outside to close", async () => { await sleep(700); await p.touchscreen.tap(4, 4); });
      await tap(row(), "Home: tap a currency exchange (third time)");
      await tap("#exchange-sides-btn", "Exchange edit window: Edit each side on its own (third time)");
      if (await visible(p.locator("#xpair-sides .add-inline"))) {
        await tap(p.locator("#xpair-sides .add-inline").first(), "Sides sheet: Edit this side (opens the entry's edit window)");
        await tap("#edit-entry-modal-close", "Entry edit window: close with ✕");
      }
      await tap(row(), "Home: tap a currency exchange (fourth time)");
      await tap("#exchange-sides-btn", "Exchange edit window: Edit each side on its own (fourth time)");
      await tap("#xpair-delete-btn", "Sides sheet: Delete this exchange");
      await answer(false, "Sides sheet: say No to deleting the exchange");
      await tap("#xpair-close", "Sides sheet: close with ✕ (after No)");
      await tap(row(), "Home: tap a currency exchange (fifth time)");
      await tap("#exchange-delete-btn", "Exchange edit window: Delete this exchange");
      await answer(false, "Exchange edit window: say No to deleting");
      await tap("#exchange-save-btn", "Exchange edit window: Save the changes");
      await tap(row(), "Home: tap a currency exchange (sixth time)");
      await tap("#exchange-delete-btn", "Exchange edit window: Delete this exchange (again)");
      await answer(true, "Exchange edit window: say Yes to deleting");
    });
    await step("exchange suggestions", async () => {
      await scrollHome();
      await p.evaluate(() => refreshHomeGlance_(true));
      await sleep(1500);
      if (!(await visible(p.locator("#home-xlinks:not([hidden])")))) { log("no exchange-link card"); return; }
      await tap("#home-xlinks", "Home: tap 'Exchanges to link' (opens the list)");
      const stop = p.locator("#xsugg-body > button.add-inline").last();
      if (await stop.count()) { await tap(stop, "Exchanges to link: Don't suggest again"); await answer(false, "Exchanges to link: say No to stop suggesting"); }
      await tap(p.locator('#xsugg-body [data-act="no"]').first(), "Exchanges to link: Not these");
      await tap(p.locator('#xsugg-body [data-act="link"]').first(), "Exchanges to link: Link");
      await tap("#xsugg-close", "Exchanges to link: close with ✕");
      await tap("#home-xlinks", "Home: tap 'Exchanges to link' (again)");
      const all = p.locator("#xsugg-body > button.primary").first();
      if (await all.count()) await tap(all, "Exchanges to link: Link all");
      else await tap("#xsugg-close", "Exchanges to link: close with ✕ (again)");
    });
    await step("link a lone side", async () => {
      await scrollHome();
      const row = p.locator("#screen-entries .entry").filter({ hasText: "RV alone" }).first();
      if (!(await row.count())) { log("no lone-side row"); return; }
      await tap(row, "Home: tap a lone currency-exchange side");
      log("open after lone-side tap:", await p.evaluate(() => [...document.querySelectorAll(".currency-modal-backdrop:not([hidden])")].map((x) => x.id).join(",")), "| kind:", await p.evaluate(() => (document.getElementById("transfer-kind") || {}).value));
      if (await visible(p.locator("#exchange-link-btn"))) {
        await tap("#exchange-link-btn", "Entry edit window: Link to the other side (opens the list)");
        await tap("#xlink-close", "Link list: close with ✕");
      } else log("no link button");
      await tap("#edit-entry-modal-close", "Entry edit window: close with ✕");
    });

    // ---- Edit mode and bulk ----
    await step("edit mode", async () => {
      await scrollHome();
      await reopenReview();
      await tap("#review-edit-btn", "Needs review: tap the pencil (Edit mode)");
      const row = (d) => findIn("#review-list .review-compact", d);
      const tick = async (d, again) => { const r = await row(d); if (r) await tap(r, `Needs review: Edit mode: tick a row${again ? " (again)" : ""}`); };
      await tick("RV bulk 1"); await tick("RV bulk 2");
      if (await visible(p.locator("#review-tag-selected-btn:not([hidden])"))) {
        await tap("#review-tag-selected-btn", "Needs review: Edit mode: Tag the selected");
        await tap("#entries-bulk-backdrop .currency-modal-close", "Needs review: tag sheet: close with ✕");
      }
      await tap("#review-selectall-btn", "Needs review: Edit mode: Select all");
      await tap("#review-selectall-btn", "Needs review: Edit mode: Select all (again, clears)");
      await tick("RV bulk 1", true); await tick("RV bulk 2", true);
      if (await p.locator("#review-discard-selected-btn").isEnabled()) {
        await tap("#review-discard-selected-btn", "Needs review: Edit mode: Discard the selected");
        await answer(false, "Needs review: Edit mode: say No to discarding");
        await tap("#review-discard-selected-btn", "Needs review: Edit mode: Discard the selected (again)");
        await answer(true, "Needs review: Edit mode: say Yes to discarding");
      } else log("discard-selected disabled");
      await sleep(1500);
      if (!(await visible(p.locator("#review-done-btn")))) await tap("#review-edit-btn", "Needs review: tap the pencil again (Edit mode)");   // a bulk action ends Edit mode
      await tick("RV bulk 3"); await tick("RV bulk 4");
      if (await p.locator("#review-confirm-selected-btn").isEnabled()) {
        await tap("#review-confirm-selected-btn", "Needs review: Edit mode: Confirm the selected");
        await maybeAnswer("Needs review: Edit mode: answer the questions after Confirm");
        await maybeAnswer("Needs review: Edit mode: answer the second question");
      } else log("confirm-selected disabled");
      await sleep(1500);
      if (await visible(p.locator("#review-done-btn"))) await tap("#review-done-btn", "Needs review: Edit mode: Done");
    });
    // several Confirms tapped together go to the server in ONE call (saveEntryAllMany)
    await step("quick confirms together", async () => {
      await reopenReview();
      const cs = [];
      for (let i = 1; i <= 7; i++) { const c = await find(`RV rapid ${i}`); if (c) cs.push(c); }
      if (cs.length < 2) return;
      await s.step(`Needs review: tap ✓ on ${cs.length} closed cards one after another (they go in one call)`, async () => {
        for (const c of cs) await c.locator(".review-quick-confirm").click({ timeout: 4000 });
      });
      await maybeAnswer("Needs review: answer the question after the quick Confirms");
    });
    await step("confirm ready", async () => {
      await reopenReview();
      if (await visible(p.locator("#review-confirm-ready-btn:not([hidden])"))) {
        await tap("#review-confirm-ready-btn", "Needs review: 'Confirm the N that are ready'");
        for (let i = 0; i < 3; i++) await maybeAnswer("Needs review: answer a question about the bulk confirm");
      } else log("no ready button");
      if (await visible(p.locator("#review-show-more:not([hidden])"))) await tap("#review-show-more", "Needs review: show more cards");
    });
    await step("home load more", async () => {
      await scrollHome();
      const more = p.locator("#entry-load-more");
      if (await more.count()) await tap(more, "Home: tap 'Load more' at the end of the entries list");
    });
    await s.exitTutorial();
    phase = 3;
    log("DONE phase 2");

    // ---- phase 3: the "payments in process" sheet (Overview → a balance row → Add up payments in process; Interbank/Diners accounts only) ----
    await step("in process sheet", async () => {
      const pmId = await p.evaluate(() => { const pm = meta.paymentMethods.find((x) => inprocBankKnown_(x)); return pm ? pm.id : ""; });
      if (!pmId) { log("no Interbank/Diners account on this copy: in-process sheet not reachable"); return; }
      await tap('.nav-btn[data-screen="overview"]', "Tab: Overview");
      // the Balances list only shows accounts with a balance and the picker only 5 accounts: the account's own balance window is
      // opened with the same call a balance row makes (not timed)
      await tap("#add-balance-btn", "Overview: tap + on Balances (opens the balance window)");
      await p.evaluate((id) => { const sel = document.getElementById("balance-account-picker"); if (![...sel.options].some((o) => o.value === id)) sel.insertAdjacentHTML("afterbegin", `<option value="${id}">x</option>`); sel.value = id; sel.dispatchEvent(new Event("change", { bubbles: true })); }, pmId);
      await sleep(2500);
      if (!(await visible(p.locator("#inproc-open-btn")))) { log("in-process button hidden"); return; }
      await tap("#inproc-open-btn", "Balance window: Add up payments in process…");
      await tap("#inproc-modal-close", "In-process sheet: close with ✕");
      await tap("#inproc-open-btn", "Balance window: Add up payments in process… (second time)");
      await s.step("In-process sheet: tap outside to close", async () => { await sleep(700); await p.touchscreen.tap(4, 4); });
      await tap("#inproc-open-btn", "Balance window: Add up payments in process… (third time)");
      // a tiny picture stands in for a screenshot of the bank app (the phone's photo picker cannot be driven)
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
      await s.step("In-process sheet: Add screenshots (a tiny picture, to see the reader work)", async () => {
        const [fc] = await Promise.all([p.waitForEvent("filechooser", { timeout: 6000 }), p.locator("#inproc-pick").tap()]);
        await fc.setFiles({ name: "movements.png", mimeType: "image/png", buffer: png });
      }, { maxMs: 90000 });
      // the reader finds nothing in a blank picture: made-up rows are put in so the row boxes, totals and the apply button can be used
      await p.evaluate(() => { inprocItems_.push({ name: "RV shop", when: "15 DIC", amount: -25.5, currency: "PEN", on: true }, { name: "RV cafe", when: "14 DIC", amount: -12, currency: "PEN", on: true }); renderInproc_(); });
      const rows = p.locator("#inproc-list input[type=checkbox]");
      if (await rows.count()) { await check(rows.first(), "In-process sheet: untick a payment", { value: false }); await check(rows.first(), "In-process sheet: tick a payment again"); }
      await type("#inproc-balance", "500", "In-process sheet: type the balance the bank app shows");
      await check("#inproc-negative", "In-process sheet: tick 'Negative'");
      await check("#inproc-negative", "In-process sheet: untick 'Negative'", { value: false });
      await tap("#inproc-apply", "In-process sheet: Put the new balance in the balance sheet");
    });
    log("DONE phase 3");
  } finally {
    const rows = await s.done(`review-${which}${process.env.TAG || ""}`);
    copy.stop();
    for (const r of rows) console.log(r.label.padEnd(70), "react", r.reactionMs, "ready", r.readyMs, "phone", r.phoneEstMs, "calls", r.calls.map((c) => `${c.action}${c.bg ? "(bg)" : ""}:${c.reads}r${c.repeated ? "!" + c.repeated : ""}`).join(" "), "long", r.longestTaskMs, r.failed || "", r.errors || "", r.timedOut ? "TIMEOUT" : "");
  }
}

(async () => {
  const which = process.env.COPY ? [process.env.COPY] : ["owner", "friend", "empty"];
  for (const w of which) await sweep(w);
})();
