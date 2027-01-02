// Speed audit, area "settings": the More tab itself and its remaining screens (Currencies, Bank emails & Apple Pay, My profile,
// Feedback & privacy, Performance log, Change log, How to use the app, What's new / update windows, welcome flow, Sign out, language).
// COPY=owner|friend|empty (default: all three in turn); EXTRA=company|whatsnew|welcome run the special copies (see bottom).
// SECTIONS=a,b,c runs only those sections (for iterating).
const R = require("../recorder");
const PORT = 4329;
const NAV = (n) => `.nav-btn[data-screen="${n}"]`;
const SECTIONS = (process.env.SECTIONS || "").split(",").filter(Boolean);

// A page reload throws away the code-coverage of everything run before it, so each stretch that ends in a reload (or a sign-out)
// is its own browser ("phase") with its own coverage file; the copy (server) is shared between the phases.
async function sweep(copyName, extra) {
  const tag = extra ? "settings-" + extra : "settings-" + copyName;
  const env = extra === "welcome" ? { SKIP_WELCOME: "" } : extra === "whatsnew" ? { WHATS_NEW: "1" } : extra === "company" ? { COMPANY_COPY: "1" } : {};
  const copy = await R.startCopy({ agent: "settings", copy: copyName, port: PORT, env });
  copyBaseRef.base = copy.base;
  const note = (m) => console.log(`[${tag}] ${m}`);
  const phases = extra === "welcome" ? [["welcome", ["welcome-new"]]]
    : extra === "company" ? [["company", ["changelog"]]]
    : extra === "whatsnew" ? [["whatsnew", ["whatsnew"]]]
    : [["a", ["more-tab", "currencies", "bankmail", "profile", "perf", "tour", "feedback"]], ["dates", ["dates"]], ["lang", ["language"]], ["welcomeprev", ["welcome-preview"]],
       ["signout", ["signout"]], ["maincur", ["maincurrency"]], ["erase", ["erase"]]];
  try {
    for (const [ph, names] of phases) {
      if (SECTIONS.length && !names.some((n) => SECTIONS.includes(n))) continue;
      const s = await R.open(copy, { teach: extra === "whatsnew" || extra === "welcome" });
      const p = s.page;
      await s.ctx.addInitScript(() => { try { localStorage.setItem("perfReportUrl", location.origin + "/api"); } catch (e) { /* ignore */ } });
      const vis = (sel) => (pg) => pg.locator(sel + ":visible").first();
      const has = async (sel) => (await p.locator(sel + ":visible").count()) > 0;
      const T = async (sel, label, opts) => { if (await has(sel)) return s.tap(vis(sel), label, opts); note("skipped (not visible): " + label + " [" + sel + "]"); return null; };
      const TT = null;
      const more = async () => {
        await closeSheets_(p);
        await s.tap(NAV("more"), "Tab bar: More"); await s.exitTutorial();
        for (let i = 0; i < 3 && !(await p.locator("#more-signout-btn:visible").count()); i++) {   // a sub-screen was remembered: its Back goes to the list
          if (!(await p.locator(".back-btn:visible").count())) break;
          await s.tap((pg) => pg.locator(".back-btn:visible").first(), "(back to the More list)");
        }
      };
      const run = async (name, fn) => {
        if (!names.includes(name) || (SECTIONS.length && !SECTIONS.includes(name))) return;
        try { await fn(); } catch (e) { note(`SECTION ${name} crashed: ${String(e.message).split("\n")[0]}`); }
        await closeSheets_(p).catch(() => {});
      };
      try {
        if (extra === "welcome") {
          await run("welcome-new", () => welcomeFlow(s, p, T, note));
        } else {
          await s.start(); await s.exitTutorial();
          if (ph === "a" || ph === "company") { await s.reload(); await s.exitTutorial(); }
          if (extra === "whatsnew") await run("whatsnew", () => whatsNew(s, p, T, note));
          else {
            await more();
            await run("changelog", () => changeLog(s, p, T, more, note));
            await run("more-tab", () => moreTab(s, p, T, TT, more, note, copyName));
            await run("currencies", () => currencies(s, p, T, TT, more, note));
            await run("bankmail", () => bankMail(s, p, T, TT, more, note));
            await run("profile", () => profile(s, p, T, TT, more, note));
            await run("perf", () => perf(s, p, T, TT, more, note));
            await run("tour", () => tourChoice(s, p, T, TT, more, note));
            await run("feedback", () => feedback(s, p, T, TT, more, note));
            await run("dates", () => dates(s, p, T, more, note));
            await run("language", () => language(s, p, T, more, note));
            await run("welcome-preview", () => welcomePreview(s, p, T, TT, more, note));
            await run("signout", () => signOut(s, p, T, TT, more, note));
            await run("maincurrency", () => mainCurrencyApply(s, p, T, TT, more, note));
            await run("erase", () => erase(s, p, T, TT, more, note));
          }
        }
      } finally {
        const rows = await s.done(`${tag}-${ph}`);
        for (const r of rows) console.log(`[${tag}-${ph}]`, r.label.padEnd(60), "react", r.reactionMs, "ready", r.readyMs, "phone~", r.phoneEstMs, "calls", r.calls.map((c) => `${c.action}${c.bg ? "(bg)" : ""}:${c.reads}r${c.repeated ? "!" + c.repeated : ""}`).join(" "), "long", r.longTasks, r.longestTaskMs, r.failed || "", r.errors || "", r.timedOut ? "TIMEOUT" : "");
      }
    }
  } finally {
    copy.stop();
  }
}
async function closeSheets_(p) { for (let i = 0; i < 4; i++) { const x = p.locator(".currency-modal-close:visible").last(); if (await x.count()) { await x.click({ timeout: 2000, force: true }).catch(() => {}); await R.sleep(300); } } }

// ---------------- sections ----------------
async function moreTab(s, p, T, TT, more, note, copyName) {
  await T("#more-recurring-btn", "More: open Programmed items");
  await more();
  await T("#more-trips-btn", "More: open Trips & events");
  await more();
  await T("#more-business-btn", "More: open Companies & projects");
  await more();
  await T("#more-accounts-btn", "More: open Accounts");
  await more();
  await T("#more-categories-btn", "More: open Categories & tags");
  await more();
  await T("#more-my-data-btn", "More: open My data");
  await more();
  // The update row shows only when the server is behind the app (real GitHub check); forced visible here to time its handlers.
  await p.evaluate(() => { document.getElementById("more-update-btn").hidden = false; });
  await T("#more-update-btn", "More: update row (forced visible)");
  await T("#update-copy-btn", "Update window: copy the link");
  await T("#update-open-btn", "Update window: open the update page");
  await p.evaluate(() => { document.getElementById("update-back-box").hidden = false; document.getElementById("update-close-btn").hidden = false; });
  await T("#update-back-btn", "Update window: I'm back (pull the new version)");
  await T("#more-update-btn", "More: update row again");
  await T("#update-close-btn", "Update window: Close");
  await p.evaluate(() => { const h = document.getElementById("pull-update-hint"); h.hidden = false; });
  await T("#pull-update-hint", "Update bar: 'Back from updating?' (pull the new version)");
  await p.evaluate(() => { document.getElementById("more-update-btn").hidden = true; });
}

async function info(s, p, sel, label) {
  // the info card re-places itself every frame, so the recorder never sees the screen as still: cap the wait
  if ((await p.locator(sel + ":visible").count()) === 0) return;
  await s.tap((pg) => pg.locator(sel + ":visible").first(), label, { maxMs: 2500 });
  await p.keyboard.press("Escape").catch(() => {});
  await R.sleep(300);
}
const backdropTap = (s, p, id, label) => s.step(label, async (pg) => { const box = await pg.locator("#" + id).boundingBox(); await pg.mouse.click(box.x + 3, box.y + 3); });

async function currencies(s, p, T, TT, more, note) {
  await T("#more-exchange-rates-btn", "More: open Currencies");
  await info(s, p, "#screen-exchange-rates .info-btn", "Currencies: info button");
  await T("#exchange-rates-list .rates-group-head", "Currencies: open a currency's history");
  await T("#exchange-rates-list .rates-group-head", "Currencies: close the history");
  await T("#exchange-rates-list .rates-group-head", "Currencies: open the history again");
  await T("#exchange-rates-list .rates-older-btn", "Currencies: show older months");
  // the rate window, from a month row
  const rateWindow = async (n, tag) => {
    if (!(await p.locator("#exchange-rates-list .rates-month-row:visible").count())) { note("no month rows"); return false; }
    await s.tap((pg) => pg.locator("#exchange-rates-list .rates-month-row:visible").nth(n), `Currencies: open a month's rate (${tag})`);
    return true;
  };
  if (await rateWindow(1, "1")) {
    await T("#rate-via-main-btn", "Rate window: 'via main currency' toggle");
    await T("#rate-invert-btn", "Rate window: swap direction");
    await T("#rate-invert-btn", "Rate window: swap direction back");
    await s.type("#rate-value-input", "3.81", "Rate window: type the rate");
    await T("#rate-modal-close", "Rate window: close with the cross");
    await rateWindow(1, "2");
    await T("#rate-cancel-btn", "Rate window: Cancel");
    await rateWindow(1, "3");
    await backdropTap(s, p, "rate-modal-backdrop", "Rate window: tap outside");
    await rateWindow(1, "4");
    await s.type("#rate-value-input", "", "Rate window: empty the rate");
    await T("#rate-save-btn", "Rate window: Save with no rate (refused)");
    await s.type("#rate-value-input", "3.77", "Rate window: type the rate again");
    await T("#rate-save-btn", "Rate window: Save");
  }
  // Add a rate (+): currency, month and the rate in one window
  await T("#rates-add-btn", "Currencies: add a rate (+)");
  await T("#rate-modal-close", "Add rate: close with the cross");
  await T("#rates-add-btn", "Currencies: add a rate (+) again");
  const opts = await p.locator("#rate-pick-currency option").count();
  if (opts > 1) await s.pick("#rate-pick-currency", { index: 1 }, "Add rate: pick another currency");
  await s.step("Add rate: pick a month", async (pg) => { await pg.locator("#rate-pick-month").tap(); await pg.locator("#period-picker-grid .period-picker-cell").first().tap(); });
  await T("#rate-via-main-btn", "Add rate: 'I know it against USD' toggle");
  await s.type("#rate-value-input", "900", "Add rate: type the rate");
  await T("#rate-save-btn", "Add rate: Save the rate");
  if (await p.locator("#app-confirm-backdrop:visible").count()) { await R.sleep(600); await T("#app-confirm-ok", "Add rate: confirm a far-off rate (Yes)"); }
  // preview what changes (owner copy only)
  if (await p.locator("#rates-usd-preview-btn:visible").count()) {
    await T("#rates-usd-preview-btn", "Currencies: 'See what changes' (rates against the dollar)");
    await T("#rates-usd-modal-close", "Rates vs dollar: close with the cross");
    await T("#rates-usd-preview-btn", "Currencies: 'See what changes' again");
    await T("#rates-usd-cancel", "Rates vs dollar: Cancel");
    await T("#rates-usd-preview-btn", "Currencies: 'See what changes' a third time");
    await T("#rates-usd-apply", "Rates vs dollar: store them against the dollar");
  } else note("no rates-usd preview button on this copy");
  // main currency: the card's change button -> the currency screen -> pick -> confirm window
  await T("#currencies-main-change-btn", "Currencies: 'Change main currency…'");
  await T("#currency-modal-backdrop .currency-modal-close", "Currency screen: close with the cross");
  await T("#currencies-main-change-btn", "Currencies: 'Change main currency…' again");
  await s.type("#currency-search", "eur", "Currency screen: search");
  await T("#currency-option-list .currency-option", "Currency screen: pick a currency (main-currency change)");
  await T("#main-currency-cancel-btn", "Main currency window: Cancel");
  await T("#main-currency-change-btn", "Main currency window: 'Change…'");
  await s.type("#currency-search", "usd", "Currency screen: search again");
  await T("#currency-option-list .currency-option", "Currency screen: pick USD");
  await T("#main-currency-close", "Main currency window: close with the cross");
  await T("#currencies-main-change-btn", "Currencies: 'Change main currency…' a third time");
  await T("#currency-option-list .currency-option", "Currency screen: pick a currency (third)");
  await backdropTap(s, p, "main-currency-backdrop", "Main currency window: tap outside");
  await T("#exchange-rates-back-btn", "Currencies: back");
}

// Taps every visible button / summary / role=button inside a container, one row each (the list is read once, then each is found again by
// its position and text, so a redraw in between does not break the walk).
async function tapAll(s, p, container, prefix, { skip = null, max = 10, only = null } = {}) {
  const SEL = `${container} button:visible, ${container} summary:visible, ${container} [role=button]:visible, ${container} .be-why-opt:visible`;
  const n = await p.locator(SEL).count();
  const items = [];
  for (let i = 0; i < Math.min(n, 40); i++) items.push((await p.locator(SEL).nth(i).innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 40));
  let done = 0;
  for (let i = 0; i < items.length && done < max; i++) {
    const text = items[i];
    if (skip && skip.test(text)) continue;
    if (only && !only.test(text)) continue;
    const loc = (pg) => pg.locator(SEL).nth(i);
    if (!(await p.locator(SEL).nth(i).isVisible().catch(() => false))) continue;
    await s.tap(loc, `${prefix}: ${text || "(icon " + (i + 1) + ")"}`, { maxMs: 12000, force: true });
    await closeSheets_(p);
    done++;
  }
  return done;
}
const confirmYes = async (s, p, T, label) => { if (await p.locator("#app-confirm-backdrop:visible").count()) { await R.sleep(600); await T("#app-confirm-ok", label); } };
const confirmNo = async (s, p, T, label) => { if (await p.locator("#app-confirm-backdrop:visible").count()) { await R.sleep(600); await T("#app-confirm-back", label); } };

async function bankMail(s, p, T, TT, more, note) {
  await more();
  await T("#more-bank-mail-btn", "More: open Bank emails & Apple Pay");
  await T("#be-check-btn", "Bank emails: Check now");
  await T("#be-copy-btn", "Bank emails: copy the address");
  await T("#be-tab-tx", "Bank emails: By transaction view");
  await tapAll(s, p, "#be-view-tx", "Bank emails (by transaction)", { skip: /delete|remove/i, max: 14 });
  await T("#be-unread-link", "Bank emails: unread e-mails link");
  await T("#be-tab-ap", "Bank emails: Apple Pay view");
  await T("#apple-pay-make-btn", "Apple Pay: make my shortcut link");
  await T("#apple-pay-copy-btn", "Apple Pay: copy the link");
  await T("#apple-pay-add-btn", "Apple Pay: add the shortcut");
  await T("#apple-pay-manual-fold summary", "Apple Pay: open the manual fold");
  await T("#apple-pay-replace-btn", "Apple Pay: replace my shortcut");
  await confirmYes(s, p, T, "Apple Pay: confirm replace");
  await T("#be-tab-bank", "Bank emails: By bank view");
  await tapAll(s, p, "#be-banks", "Bank emails (by bank)", { max: 8 });
  // forwarding addresses
  if (await p.locator("#be-fwd-input:visible").count()) {
    await s.type("#be-fwd-input", "forwarder@example.com", "Bank emails: type a forwarding address");
    await T("#be-fwd-add-btn", "Bank emails: add the forwarding address");
    await s.type("#be-fwd-input", "second@example.com", "Bank emails: type a second address");
    await s.press("Enter", "Bank emails: press Enter in the address box");
    await T("#be-fwd-list .be-fwd-remove", "Bank emails: remove a forwarding address");
  }
  // teach the app my bank (friend copies)
  if (await p.locator("#be-teach-btn:visible").count()) {
    await T("#be-teach-btn", "Bank emails: teach the app my bank");
    await s.type("#bs-sender", "alerts@bankexample.pe", "Bank sample: type the bank's address");
    await T("#bs-find", "Bank sample: find my e-mails");
    await T("#bs-list button", "Bank sample: pick an e-mail");
    await T("#bs-back-3", "Bank sample: back (preview)");
    await T("#bs-back-2", "Bank sample: back (pick)");
    await T("#bs-paste", "Bank sample: paste one instead");
    await T("#bs-paste-go", "Bank sample: continue with nothing pasted");
    await s.type("#bs-paste-text", "Purchase of S/ 10.00 at Example Store with your card ending 1234", "Bank sample: paste an e-mail");
    await T("#bs-paste-go", "Bank sample: continue with the pasted text");
    await T("#bs-back-3", "Bank sample: back to the paste box");
    await T("#bs-paste-go", "Bank sample: continue with the pasted text again");
    await T("#bs-send", "Bank sample: send");
    await T("#bs-kinds button", "Bank sample: pick another kind");
    await T("#bs-back-2", "Bank sample: back to the address");
    await T("#bs-paste", "Bank sample: paste one instead (second time)");
    await T("#bs-skip-kind", "Bank sample: skip this kind");
    await T("#bs-another", "Bank sample: send another later");
    await T("#be-teach-btn", "Bank emails: teach the app my bank (again)");
    await T("#bs-close", "Bank sample: close");
  }
  // "your bank is ready" window: shown by the app only after an update; forced open here to time its button
  await p.evaluate(() => { document.getElementById("bank-ready-backdrop").hidden = false; });
  await T("#bank-ready-ok", "Bank ready window: OK (window forced open)");
  await T("#be-back-btn", "Bank emails: back");
}

async function profile(s, p, T0, TT, more, note) {
  const T = (a, b, c) => T0(a, b, { force: true, ...c });
  await more();
  await T("#more-my-profile-btn", "More: open My profile");
  // My names
  await T("#owner-names-toggle", "My profile: open My names");
  await s.type("#owner-names-input", "Ana Lopez Rivera", "My names: type a name");
  await T("#owner-names-add-btn", "My names: add");
  await s.type("#owner-names-input", "x", "My names: type a bad name");
  await T("#owner-names-add-btn", "My names: add (refused)");
  await s.type("#owner-names-input", "", "My names: clear the box");
  await T("#owner-names-list [data-owner-name-remove]", "My names: remove a name");
  await T("#owner-names-toggle", "My profile: close My names");
  // What fits me
  await T("#fits-toggle", "My profile: open What fits me");
  await tapAll(s, p, "#fits-occupation", "What fits me (these days)", { max: 2 });
  await tapAll(s, p, "#fits-chips", "What fits me", { max: 3 });
  await T("#fits-add-btn", "What fits me: Add categories");
  if (await p.locator("#bf-toggle").count()) await s.check("#bf-toggle", "What fits me: Business pack checkbox").catch(() => {});
  await T("#fits-toggle", "My profile: close What fits me");
  // My tabs
  await T("#tabs-toggle", "My profile: open My tabs");
  const checks = p.locator("#tabs-list [data-tab-show]");
  const nChecks = await checks.count();
  if (nChecks) {
    await s.step("My tabs: tick a tab", (pg) => pg.locator("#tabs-list [data-tab-show]").first().setChecked(true, { timeout: 8000 }));
    await s.step("My tabs: untick a tab", (pg) => pg.locator("#tabs-list [data-tab-show]").first().setChecked(false, { timeout: 8000 }));
    for (let i = 0; i < nChecks; i++) await p.locator("#tabs-list [data-tab-show]").nth(i).setChecked(true).catch(() => {});   // fill the bar: the 6th is refused
    await s.step("My tabs: tick one more than fits (refused)", (pg) => pg.locator("#tabs-list [data-tab-show]:not(:checked)").last().evaluate((e) => { e.checked = true; e.dispatchEvent(new Event("change", { bubbles: true })); }));
  }
  await T("#tabs-list [data-tab-move]", "My tabs: move a tab one place", { force: true });
  await T("#tabs-list [data-tab-move][data-dir='1']", "My tabs: move a tab down", { force: true });
  // grip: keyboard and a drag
  if (await p.locator("#tabs-list [data-tab-grip]:visible").count()) {
    await s.step("My tabs: arrow key on a grip", async (pg) => { const g = pg.locator("#tabs-list [data-tab-grip]:visible").nth(1); await g.focus(); await pg.keyboard.press("ArrowDown"); });
    await s.step("My tabs: drag a tab by its grip", async (pg) => {
      const g = pg.locator("#tabs-list [data-tab-grip]:visible").nth(1);
      const box = await g.boundingBox();
      await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await pg.mouse.down();
      await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 30, { steps: 5 });
      await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 70, { steps: 5 });
      await pg.mouse.up();
    });
  }
  await T("#tabs-reset-btn", "My tabs: put back the usual tabs");
  await T("#tabs-toggle", "My profile: close My tabs");
  // WhatsApp bot
  if (await p.locator("#wa-toggle:visible").count()) {
    await T("#wa-toggle", "My profile: open WhatsApp bot");
    if (await p.locator("#wa-redeem:visible").count()) {
      await T("#wa-redeem-btn", "WhatsApp: use a code with nothing typed");
      await s.type("#wa-redeem-code", "WA-TEST1", "WhatsApp: type an invitation code");
      await s.type("#wa-redeem-number", "51987654321", "WhatsApp: type my number");
      await T("#wa-redeem-btn", "WhatsApp: use the code");
    }
    await T("#wa-on-btn", "WhatsApp: turn on with no number");
    await s.type("#wa-number", "51987654321", "WhatsApp: type my number (turn on)");
    await T("#wa-on-btn", "WhatsApp: turn on");
    await confirmYes(s, p, T, "WhatsApp: confirm turning on");
    await T("#wa-copy-btn", "WhatsApp: copy the code");
    await T("#wa-open-bot-btn", "WhatsApp: open the bot");
    await T("#wa-off-btn", "WhatsApp: turn off");
    await confirmYes(s, p, T, "WhatsApp: confirm turning off");
    if (await p.locator("#wa-invite:visible").count()) {
      await T("#wa-invite-btn", "WhatsApp: invite with no number");
      await s.type("#wa-invite-number", "51912345678", "WhatsApp: type a friend's number");
      await T("#wa-invite-btn", "WhatsApp: make an invitation code");
      await T("#wa-invite-copy-btn", "WhatsApp: copy the invitation");
    }
    await T("#wa-toggle", "My profile: close WhatsApp bot");
  } else note("WhatsApp bot row not visible on this copy");
  // Where I'm signed in
  await T("#devices-toggle", "My profile: open Where I'm signed in");
  await T("#devices-list button", "Where I'm signed in: end a device's session");
  await confirmNo(s, p, T, "Where I'm signed in: cancel ending the session");
  await T("#devices-signout-others-btn", "Where I'm signed in: sign out the other devices");
  await confirmYes(s, p, T, "Where I'm signed in: confirm signing out the others");
  await T("#devices-toggle", "My profile: close Where I'm signed in");
}

async function dates(s, p, T, more, note) {
  await more();
  await T("#more-my-profile-btn", "More: open My profile (dates)");
  await T("#dates-toggle", "My profile: open How I type dates");
  const orders = await p.locator("[data-profile-order]:visible").count();
  if (orders > 1) {
    await s.step("How I type dates: pick another order (the app reloads)", async (pg) => {
      const btns = pg.locator("[data-profile-order]:visible");
      const n = await btns.count();
      for (let i = 0; i < n; i++) { const b = btns.nth(i); if (!(await b.evaluate((e) => e.classList.contains("active") || e.getAttribute("aria-pressed") === "true"))) { await b.click(); break; } }
      await pg.waitForLoadState("load").catch(() => {});
      await pg.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }).catch(() => {});
    }, { maxMs: 60000, fromPageStart: true });
    await s.exitTutorial();
  }
}

async function perf(s, p, T, TT, more, note) {
  await more();
  await T("#more-perf-btn", "More: open Performance log");
  await T("#perf-applepay-check", "Performance log: check Apple Pay");
  await T("#perf-copy-btn", "Performance log: copy the report");
  await T("#perf-clear-btn", "Performance log: clear");
  await T("#perf-back-btn", "Performance log: back");
}

async function tourChoice(s, p, T, TT, more, note) {
  await more();
  await T("#more-tour-btn", "More: open How to use the app");
  await T("#tour-choice-close", "How to use the app: Close button");
  await T("#more-tour-btn", "More: open How to use the app again");
  await T("#tour-choice-backdrop .currency-modal-close", "How to use the app: close with the cross");
  await T("#more-tour-btn", "More: open How to use the app a third time");
  await s.step("How to use the app: tap outside", async (pg) => { const b = await pg.locator("#tour-choice-backdrop").boundingBox(); await pg.mouse.click(b.x + 3, b.y + 3); });
  await T("#more-tour-btn", "More: open How to use the app a fourth time");
  await T("#tour-choice-tips", "How to use the app: Show the tips again");
  await T("#more-tour-btn", "More: open How to use the app (basics)");
  await T("#tour-choice-basic", "How to use the app: The basics", { maxMs: 8000 });
  await tourWalk(s, p, T, 'basics');
  await T("#more-tour-btn", "More: open How to use the app (advanced)");
  await T("#tour-choice-pro", "How to use the app: Advanced features", { maxMs: 8000 });
  await tourWalk(s, p, T, 'advanced');
  await more();
}
// Walks a tour: dots, swipe by keyboard, a press-and-hold slide along the dots, skip, and the last card's buttons.
async function tourWalk(s, p, T, tag) {
  const O = { maxMs: 6000 };
  await s.step(`Tour (${tag}): wait for the first card`, async () => { await R.sleep(800); }, O);
  await s.step(`Tour (${tag}): next card with the arrow key`, (pg) => pg.keyboard.press("ArrowRight"), O);
  await s.step(`Tour (${tag}): previous card with the arrow key`, (pg) => pg.keyboard.press("ArrowLeft"), O);
  const dots = p.locator("#tour-dots [data-tour-dot]:visible");
  const n = await dots.count();
  if (n > 3) await s.tap((pg) => pg.locator("#tour-dots [data-tour-dot]:visible").nth(2), `Tour (${tag}): tap the third dot`, O);
  await s.step(`Tour (${tag}): press and slide along the dots`, async (pg) => {
    const bar = await pg.locator(".tour-foot-row").boundingBox();
    const y = bar.y + bar.height / 2;
    await pg.mouse.move(bar.x + 40, y);
    await pg.mouse.down();
    await R.sleep(350);
    await pg.mouse.move(bar.x + bar.width / 2, y, { steps: 6 });
    await pg.mouse.move(bar.x + bar.width - 40, y, { steps: 6 });
    await pg.mouse.up();
  }, O);
  if (n > 1) await s.tap((pg) => pg.locator("#tour-dots [data-tour-dot]:visible").last(), `Tour (${tag}): jump to the last card`, O);
  if (tag === "basics") await T(".tour-pro-btn", `Tour (${tag}): open advanced from the last card`, O);
  else await T(".tour-done-btn", `Tour (${tag}): Done`, O);
  if (await p.locator("#welcome-overlay:visible").count()) {
    // reopen on the second card and skip
    await T("#tour-skip-btn", `Tour (${tag}): Skip all`, O);
  }
  if (await p.locator("#welcome-overlay:visible").count()) { await T(".tour-done-btn", `Tour (${tag}): Done (second try)`, O); }
}

async function welcomePreview(s, p, T, TT, more, note) {
  await more();
  await T("#more-preview-welcome-btn", "More: Preview the welcome flow", { maxMs: 8000 });
  await welcomeWalk(s, p, T, note, true);
  if (await p.locator("#welcome-preview-exit:visible").count()) await T("#welcome-preview-exit", "Welcome preview: Exit (the app reloads)", { maxMs: 60000, fromPageStart: true });
  await s.exitTutorial();
}

// Walks the welcome screens, whichever is showing, until the tour ends or the app is back. Used on a brand-new copy and for the preview.
async function welcomeWalk(s, p, T, note, preview) {
  const O = { maxMs: 12000 };
  const lab = (x) => (preview ? "Welcome preview: " : "Welcome: ") + x;
  const seen = new Set();
  const vis = (id) => p.evaluate((i) => { const e = document.getElementById(i); return !!(e && !e.hidden && e.checkVisibility()); }, id).catch(() => false);
  let stuck = 0, lastWhich = "";
  for (let guard = 0; guard < 60; guard++) {
    const which = await p.evaluate(() => {
      const ids = ["welcome-questions", "welcome-company", "welcome-fits", "welcome-accounts", "welcome-platforms", "welcome-saving", "welcome-tour"];
      const ov = document.getElementById("welcome-overlay");
      if (!ov || ov.hidden) return "none";
      return ids.find((i) => { const e = document.getElementById(i); return e && !e.hidden && e.checkVisibility(); }) || "unknown";
    }).catch(() => "none");
    if (which === "none") break;
    stuck = which === lastWhich ? stuck + 1 : 0; lastWhich = which;
    if (stuck > 3) { note("welcome stuck on " + which); await p.screenshot({ path: "/tmp/sa/w-stuck-" + which + ".png" }).catch(() => {}); break; }
    const first = !seen.has(which); seen.add(which);
    if (which === "welcome-questions") {
      if (first) {
        const opts = await p.locator("#welcome-main-select option").count();
        if (opts > 1) await s.pick("#welcome-main-select", { index: 1 }, lab("pick another main currency"), O);
        await T("#welcome-currencies input[type=checkbox]", lab("tick another currency"), O);
        await T("#welcome-currencies .more, #welcome-currencies button.currency-chip.more", lab("More… currencies"), O);
        if (await p.locator("#currency-modal-backdrop:visible").count()) {
          await T("#currency-option-list .currency-option", lab("currency screen: tick a currency"), O);
          await T("#currency-screen-done", lab("currency screen: Done"), O);
        }
      }
      await T("#welcome-continue-btn", lab("Continue (questions)"), O);
    } else if (which === "welcome-company") {
      if (first) {
        await tapAll(s, p, "#wc-sectors", lab("company sector"), { max: 1 });
        await s.type("#wc-name", "Andina Builders", lab("type the company name"), O);
      }
      await T("#wc-next-btn", lab("Next (company)"), O);
    } else if (which === "welcome-fits") {
      if (first) {
        await tapAll(s, p, "#wf-chips", lab("pick a chip"), { max: 3 });
        await T("#wf-back-btn", lab("Back (fits)"), O);
        await T("#welcome-continue-btn", lab("Continue (questions, again)"), O);
      } else {
        if (await vis("welcome-fits")) { if (await p.locator("#wf-skip-btn:visible").count()) await T("#wf-skip-btn", lab("Skip (fits)"), O); else await T("#wf-next-btn", lab("Next (fits)"), O); }
      }
      if (await vis("welcome-fits") && await p.locator("#wf-next-btn:visible").count()) await T("#wf-next-btn", lab("Next (fits)"), O);
    } else if (which === "welcome-accounts") {
      if (first) await accountsWalk(s, p, T, lab, O);
      else if (await p.locator("#wa-name-block:visible").count()) { await s.type("#wa-name", "Ana Lopez Rivera", lab("type my name"), O); await T("#wa-next-btn", lab("Next (accounts)"), O); }
      else await T("#wa-next-btn", lab("Next (accounts)"), O);
    } else if (which === "welcome-platforms") {
      if (first) {
        await tapAll(s, p, "#wp-chips", lab("platform chip"), { max: 2 });
        await s.type("#wp-input", "Example Broker", lab("type a platform"), O);
        await s.press("Enter", lab("press Enter in the platform box"), O);
        await T("#wp-add-btn", lab("add the platform"), O);
        await T("#wp-back-btn", lab("Back (platforms)"), O);
        if (await vis("welcome-accounts")) await T("#wa-next-btn", lab("Next (accounts, again)"), O);
      }
      if (await vis("welcome-platforms")) await T("#wp-next-btn", lab("Next (platforms)"), O);
    } else if (which === "welcome-saving") {
      await s.step(lab("wait while it saves"), async () => { await R.sleep(1500); }, { maxMs: 60000 });
    } else if (which === "welcome-tour") {
      await tourWalk(s, p, T, preview ? "welcome preview" : "welcome");
      if (await p.locator("#welcome-overlay:visible").count()) { await s.step(lab("leave the tour"), async (pg) => { await pg.evaluate(() => { const d = document.querySelector(".tour-done-btn"); d && d.click(); }); }, O); }
      break;
    } else { await R.sleep(800); }
    await s.exitTutorial();
  }
}
async function accountsWalk(s, p, T, lab, O) {
  await tapAll(s, p, "#wa-wallet-q", lab("wallet question"), { max: 1 });
  await T("#wa-add-bank-btn", lab("+ Add bank"), O);
  await s.type("#name-ask-input", "Example Bank", lab("type a bank name"), O);
  await T("#name-ask-cancel", lab("name window: Cancel"), O);
  await T("#wa-add-bank-btn", lab("+ Add bank again"), O);
  await T("#name-ask-close", lab("name window: close with the cross"), O);
  await T("#wa-add-bank-btn", lab("+ Add bank a third time"), O);
  await T("#name-ask-ok", lab("name window: OK with no name (refused)"), O);
  await s.type("#name-ask-input", "Example Bank", lab("type a bank name again"), O);
  await s.press("Enter", lab("name window: press Enter"), O);
  await tapAll(s, p, "#wa-main-banks", lab("pick a bank"), { max: 1 });
  if (await p.locator("#wa-bank:visible").count()) {
    await T("#wa-add-account-btn", lab("Add an account"), O);
    if (await p.locator("#wa-type").count()) { const k = await p.locator("#wa-type option").count(); if (k > 1) await s.pick("#wa-type", { index: 1 }, lab("account type"), O); }
    if (await p.locator("#wa-cur:visible").count()) { const k = await p.locator("#wa-cur option").count(); if (k > 1) await s.pick("#wa-cur", { index: 1 }, lab("account currency"), O); }
    await T("#wa-cur-checks .more, #wa-cur-checks button.currency-chip.more, #wa-cur-checks button", lab("account currencies: More…"), O);
    if (await p.locator("#currency-modal-backdrop:visible").count()) {
      await T("#currency-option-list .currency-option", lab("account currency screen: tick a currency"), O);
      await T("#currency-screen-done", lab("account currency screen: Done"), O);
    }
    await T("#wa-cur-checks input[type=checkbox]", lab("tick an account currency"), O);
    await tapAll(s, p, "#wa-wallet-boxes", lab("wallet box"), { max: 1 });
    await s.type("#wa-alias", "Everyday", lab("type a nickname"), O);
    await s.type("#wa-last4", "1234", lab("type the last 4 digits"), O);
    if (await p.locator("#wa-show4:visible").count()) await s.check("#wa-show4", lab("show the last 4 in the name"), O);
    await T("#wa-save-account-btn", lab("Save the account"), O);
    await T("#wa-add-account-btn", lab("Add another account"), O);
    await T("#wa-cancel-account-btn", lab("Cancel the account form"), O);
    await T("#wa-bank-accounts button", lab("remove / edit a saved account"), O);
    await T("#wa-bank-back", lab("Back to the banks"), O);
  }
  await T("#wa-other-banks button", lab("pick another bank"), O);
  await T("#wa-bank-back", lab("Back to the banks (again)"), O);
  if (await p.locator("#wa-name-block:visible").count()) await s.type("#wa-name", "Ana Lopez Rivera", lab("type my name"), O);
  await T("#wa-next-btn", lab("Next (accounts)"), O);
}

async function language(s, p, T, more, note) {
  await more();
  await s.step("More: switch the language to Spanish (the app reloads)", async (pg) => {
    await pg.locator("#language-select").selectOption("es");
    await pg.waitForLoadState("load").catch(() => {});
    await pg.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }).catch(() => {});
  }, { maxMs: 60000, fromPageStart: true });
  await s.exitTutorial();
  await s.tap(NAV_MORE, "More (Spanish): open the tab");
  await s.step("More (Spanish): switch the language back to English (the app reloads)", async (pg) => {
    await pg.locator("#language-select").selectOption("en");
    await pg.waitForLoadState("load").catch(() => {});
    await pg.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }).catch(() => {});
  }, { maxMs: 60000, fromPageStart: true });
  await s.exitTutorial();
}
const NAV_MORE = '.nav-btn[data-screen="more"]';

async function feedback(s, p, T0, TT, more, note) {
  const T = (a, b, c) => T0(a, b, { force: true, ...c });
  if (!(await p.locator("#more-feedback-privacy-btn:visible").count())) { await more(); }
  if (!(await p.locator("#more-feedback-privacy-btn:visible").count())) { note("Feedback & privacy is not offered on this copy (owner's copy)"); return; }
  await T("#more-feedback-privacy-btn", "More: open Feedback & privacy");
  // Send feedback
  await T("#fp-feedback-btn", "Feedback & privacy: Send feedback");
  await s.pick("#fb-kind", { index: 1 }, "Feedback: pick the kind");
  await s.type("#fb-text", "When I tap the thing nothing happens", "Feedback: type the note");
  await s.type("#fb-name", "Ana", "Feedback: type my first name");
  await T("#fb-review", "Feedback: Review");
  await T("#fb-back", "Feedback: back");
  await T("#fb-review", "Feedback: Review again");
  await T("#fb-send", "Feedback: Send");
  await T("#fb-done", "Feedback: Done");
  await T("#fp-feedback-btn", "Feedback & privacy: Send feedback again");
  await T("#fb-close", "Feedback: close");
  // What I share with JP
  await T("#privacy-change-btn", "Feedback & privacy: change what I share");
  await s.type("#perf-share-name", "Ana", "Sharing window: type my first name");
  await T("#perf-share-no", "Sharing window: No, thanks");
  await T("#privacy-change-btn", "Feedback & privacy: change what I share again");
  await T("#perf-share-yes", "Sharing window: Yes, share");
  await T("#privacy-change-btn", "Feedback & privacy: change what I share a third time");
  await T("#perf-share-close", "Sharing window: close");
  // Extra features
  await T("#fp-extras-btn", "Feedback & privacy: Extra features");
  await s.step("Extra features: turn a switch off", async (pg) => { await pg.locator("#extras-list input[type=checkbox]:visible").first().setChecked(false, { timeout: 8000 }); });
  await s.step("Extra features: turn the switch on again", async (pg) => { await pg.locator("#extras-list input[type=checkbox]:visible").first().setChecked(true, { timeout: 8000 }); });
  await p.evaluate(() => { document.getElementById("extras-turn-on").hidden = false; });
  await T("#extras-open-btn", "Extra features: open the setup page (area forced visible)");
  await T("#extras-copy-btn", "Extra features: copy the setup link");
  await T("#extras-takeback-btn", "Extra features: take back permissions");
  await T("#extras-takeback-cancel", "Extra features: cancel taking back");
  await T("#extras-modal-close", "Extra features: close with the cross");
  await T("#fp-extras-btn", "Feedback & privacy: Extra features again");
  await s.step("Extra features: tap outside", async (pg) => { const b = await pg.locator("#extras-modal-backdrop").boundingBox(); await pg.mouse.click(b.x + 3, b.y + 3); });
  await T("#fp-extras-btn", "Feedback & privacy: Extra features a third time");
  await T("#extras-takeback-btn", "Extra features: take back permissions (again)");
  await T("#extras-takeback-go", "Extra features: confirm taking back");
  await T("#extras-modal-close", "Extra features: close (after taking back)");
  await T("#fp-back-btn", "Feedback & privacy: back");
}

async function signOut(s, p, T, TT, more, note) {
  await more();
  // pull a friend's list and the Friends screen on the way (its handlers belong to this tab's rows)
  await T("#more-friends-btn", "More: open Friends");
  await T("#friends-add-btn", "Friends: add (+)");
  await closeSheets_(p);
  if (await p.locator("#name-ask-backdrop:visible").count()) await T("#name-ask-cancel", "Friends: name window Cancel");
  await T("#friends-edit-btn", "Friends: Edit mode");
  await T("#friends-selectall-btn", "Friends: Select all");
  await T("#friends-delete-selected-btn", "Friends: Delete selected");
  await confirmNo(s, p, T, "Friends: cancel the delete question");
  await T("#friends-done-btn", "Friends: Done");
  await T("#friends-hidden-toggle", "Friends: show hidden people");
  await T("#friends-back-btn", "Friends: back");
  await more();
  await T("#more-signout-btn", "More: Sign out");
  await confirmNo(s, p, T, "Sign out: keep me signed in");
  await T("#more-signout-btn", "More: Sign out again");
  await confirmYes(s, p, T, "Sign out: confirm");
  await R.sleep(800);
  note("after sign out the page is at " + p.url());
  // sign in again for the sections that follow
  await p.goto(copyBaseRef.base + "/login");
  await p.waitForURL((u) => !/\/login/.test(u.pathname), { waitUntil: "commit", timeout: 20000 }).catch(() => {});
  await p.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }).catch(() => {});
  await R.sleep(2500);
  await s.exitTutorial();
}
const copyBaseRef = {};

async function mainCurrencyApply(s, p, T, TT, more, note) {
  await more();
  await T("#more-exchange-rates-btn", "More: open Currencies (main currency change)");
  await T("#currencies-main-change-btn", "Currencies: 'Change main currency…' (to apply)");
  await s.type("#currency-search", "usd", "Currency screen: search USD");
  await T("#currency-option-list .currency-option", "Currency screen: pick USD (main currency)");
  if (await p.locator("#main-currency-rate-row:visible").count()) await s.type("#main-currency-rate", "3.75", "Main currency window: type the rate");
  await T("#main-currency-apply-btn", "Main currency window: Switch (the app reloads)", { maxMs: 60000, fromPageStart: true });
  await p.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }).catch(() => {});
  await R.sleep(3000);
  await s.exitTutorial();
}

async function erase(s, p, T, TT, more, note) {
  await more();
  if (!(await p.locator("#more-feedback-privacy-btn:visible").count())) { note("Delete everything not offered on this copy"); return; }
  await T("#more-feedback-privacy-btn", "More: open Feedback & privacy (to delete everything)");
  await T("#fp-erase-btn", "Feedback & privacy: Delete everything");
  await s.type("#erase-confirm-input", "nope", "Delete everything: type a wrong word");
  await T("#erase-cancel-btn", "Delete everything: Cancel");
  await T("#fp-erase-btn", "Feedback & privacy: Delete everything again");
  await T("#erase-close", "Delete everything: close with the cross");
  await T("#fp-erase-btn", "Feedback & privacy: Delete everything a third time");
  await s.type("#erase-confirm-input", "DELETE", "Delete everything: type the word");
  await T("#erase-go-btn", "Delete everything: Delete", { maxMs: 60000 });
  await T("#erase-copy-btn", "Delete everything: copy the link");
  await T("#erase-finish-btn", "Delete everything: finish on the setup page");
  await T("#erase-later-btn", "Delete everything: Later");
}

async function changeLog(s, p, T, more, note) {
  if (!(await p.locator("#more-changelog-btn:visible").count())) return;
  await T("#more-changelog-btn", "More: open Change log");
  await T("#changelog-prev", "Change log: previous month");
  await T("#changelog-next", "Change log: next month");
  await T("#changelog-back-btn", "Change log: back");
  await T("#more-demo-reset", "More: company demo reset");
  await T("#more-demo-exit", "More: company demo exit");
}

async function whatsNew(s, p, T, note) {
  await s.tap('.nav-btn[data-screen="entries"]', "Tab bar: Home (What's new should open)");
  for (let i = 0; i < 40 && !(await p.locator("#whats-new-backdrop:visible").count()); i++) await R.sleep(500);
  if (!(await p.locator("#whats-new-backdrop:visible").count())) { note("What's new window never opened"); return; }
  await T("#whats-new-dots .whats-new-dot:not(.on)", "What's new: tap a dot");
  await s.step("What's new: swipe to the next feature", async (pg) => {
    const b = await pg.locator("#whats-new-slide").boundingBox();
    const cdp = await pg.context().newCDPSession(pg);
    const y = b.y + b.height / 2;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: b.x + b.width - 30, y }] });
    for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: b.x + b.width - 30 - i * 40, y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }, { maxMs: 8000 });
  await T("#whats-new-stage", "What's new: tap the animation (replay)", { maxMs: 6000 });
  await T("#whats-new-close", "What's new: close with the cross");
  await p.evaluate(() => { localStorage.removeItem("whatsNewSeen"); });
  await s.reload("Reopen the app (What's new again)");
  for (let i = 0; i < 40 && !(await p.locator("#whats-new-backdrop:visible").count()); i++) await R.sleep(500);
  if (await p.locator("#whats-new-go:visible").count()) await T("#whats-new-go", "What's new: Show me", { maxMs: 12000 });
  else if (await p.locator("#whats-new-backdrop:visible").count()) await T("#whats-new-close", "What's new: close (second time)");
  await s.exitTutorial();
}

async function welcomeFlow(s, p, T, note) {
  await s.step("Open the app on a brand-new copy (welcome shows)", async (pg) => {
    await pg.goto(copyBaseRef.base + "/login");
    await pg.waitForURL((u) => !/\/login/.test(u.pathname), { waitUntil: "commit", timeout: 20000 });
    await pg.waitForFunction(() => !!window.__audit, null, { timeout: 20000 });
  }, { maxMs: 60000, fromPageStart: true });
  await welcomeWalk(s, p, T, note, false);
}

(async () => {
  const which = process.env.COPY ? [process.env.COPY] : ["owner", "friend", "empty"];
  if (process.env.EXTRA) { await sweep(process.env.EXTRA === "welcome" ? "empty" : process.env.EXTRA === "company" ? "empty" : "friend", process.env.EXTRA); return; }
  for (const c of which) await sweep(c);
})();
