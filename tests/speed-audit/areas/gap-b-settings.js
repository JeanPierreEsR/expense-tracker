// Gap agent B, settings leftovers. PHASE=owner|friend|dates|signout|maincur (default: all in turn). Port 4332.
const { R, sleep, NAV, tools } = require("./gap-b-lib");
const PORT = 4332;
const PHASES = (process.env.PHASE || "owner,friend,dates,signout,maincur").split(",");
const note = (m) => console.log("[gap-b-settings] " + m);

async function withCopy(copyName, env, phase, fn, teach) {
  const copy = await R.startCopy({ agent: "gapbs", copy: copyName, port: PORT, env });
  try {
    const s = await R.open(copy, { teach: !!teach });
    await s.ctx.addInitScript(() => { try { localStorage.setItem("perfReportUrl", location.origin + "/api"); } catch (e) { /* ignore */ } });
    const t = tools(s, note);
    try { await s.start(); await s.exitTutorial(); await fn(s, t, copy); }
    finally { await s.done("gap-b-" + phase); }
  } finally { copy.stop(); }
}

async function ownerPhase(s, t) {
  const { p, T, TF, more, section, closeSheets } = t;
  await section("whatsnew", async () => {
    for (let i = 0; i < 30 && !(await p.locator("#whats-new-backdrop:visible").count()); i++) await sleep(500);
    if (!(await p.locator("#whats-new-backdrop:visible").count())) { note("What's new did not open"); return; }
    await T("#whats-new-dots .whats-new-dot:not(.on)", "What's new: tap a dot");
    await T("#whats-new-close", "What's new: close with the cross");
    await p.evaluate(() => { localStorage.removeItem("whatsNewSeen"); });
    await s.reload("Reopen the app (What's new again)");
    for (let i = 0; i < 30 && !(await p.locator("#whats-new-backdrop:visible").count()); i++) await sleep(500);
    for (let k = 0; k < 6; k++) {
      if (await p.locator("#whats-new-go:visible").count() && (await p.locator("#whats-new-go").evaluate((e) => e.style.visibility !== "hidden"))) { await T("#whats-new-go", "What's new: Show me", { maxMs: 12000 }); break; }
      if (!(await p.locator("#whats-new-dots .whats-new-dot:not(.on)").count())) break;
      await T("#whats-new-dots .whats-new-dot:not(.on)", "What's new: next feature (dot)"); await sleep(700);
    }
    await s.exitTutorial(); await closeSheets();
  });
  await section("bankmail", async () => {
    await more();
    await T("#more-bank-mail-btn", "More: open Bank emails & Apple Pay");
    await sleep(3000);
    await T("#be-unread-link", "Bank emails: unread e-mails link (By bank view)");
    await T("#be-tab-bank", "Bank emails: By bank view");
    await T(".be-mail-foot details.bm-more summary", "Bank emails: open 'another address?' fold");
    await T("#be-route [data-route=outlook]", "Bank emails: my bank emails arrive at Outlook");
    await s.type("#be-fwd-input", "bad", "Bank emails: type a bad address");
    await T("#be-fwd-add-btn", "Bank emails: add a bad address (refused)");
    await s.type("#be-fwd-input", "forwarder@example.com", "Bank emails: type a forwarding address");
    await T("#be-fwd-add-btn", "Bank emails: add the forwarding address");
    await s.type("#be-fwd-input", "second@example.com", "Bank emails: type a second address");
    await s.press("Enter", "Bank emails: Enter in the address box");
    await T("#be-fwd-list .be-fwd-remove", "Bank emails: remove a forwarding address");
    await T("#bm-check-btn", "Bank mail modal: check now");
    // renderBeBanks_ 'teach my bank' buttons
    await T("#be-banks .add-inline", "Bank emails: a bank row button");
  });
  await section("profile", async () => {
    await more();
    await TF("#more-my-profile-btn", "More: open My profile");
    await TF("#dates-toggle", "My profile: open How I type dates");
    await TF("#dates-toggle", "My profile: close How I type dates");
    await TF("#tabs-toggle", "My profile: open My tabs");
    await s.step("My tabs: untick a tab", (pg) => pg.locator("#tabs-list [data-tab-show]:checked").last().setChecked(false, { timeout: 8000 }));
    await TF("#tabs-reset-btn", "My tabs: put back the usual tabs");
    await TF("#fits-toggle", "My profile: open What fits me");
    if (await p.locator("#bf-toggle").count()) { await p.locator("#bf-toggle").scrollIntoViewIfNeeded().catch(() => {}); await s.step("What fits me: Business pack checkbox on", (pg) => pg.locator("#bf-toggle").setChecked(true, { timeout: 8000, force: true })); await s.step("What fits me: Business pack checkbox off", (pg) => pg.locator("#bf-toggle").setChecked(false, { timeout: 8000, force: true })); }
    await TF("#wa-toggle", "My profile: open WhatsApp bot");
    await s.type("#wa-invite-number", "51912345678", "WhatsApp: type a friend's number");
    await TF("#wa-invite-btn", "WhatsApp: make an invitation code");
    const code = await p.locator("#wa-invite-code").innerText().catch(() => "");
    note("invite code: " + code);
    require("fs").writeFileSync("/tmp/gapb-invite.txt", code);
  });
}

async function friendPhase(s, t) {
  const { p, T, TF, more, section, yes, no } = t;
  const code = (() => { try { return require("fs").readFileSync("/tmp/gapb-invite.txt", "utf8").trim(); } catch (e) { return "WA-TEST-0001"; } })();
  // a friend's bank samples go to the OWNER copy: run one more copy as the collector
  const collector = await R.startCopy({ agent: "gapbc", copy: "owner", port: 4333 });
  s.ctx.on("close", () => collector.stop());
  await p.evaluate((u) => localStorage.setItem("perfReportUrl", u), collector.base + "/api");
  await section("bankteach", async () => {
    await more();
    await T("#more-bank-mail-btn", "More: open Bank emails & Apple Pay");
    await T("#be-teach-btn", "Bank emails: teach the app my bank");
    await s.type("#bs-sender", "alerts@bankexample.pe", "Bank sample: type the bank's address");
    await T("#bs-paste", "Bank sample: paste one instead");
    await s.type("#bs-paste-text", "Purchase of S/ 10.00 at Example Store with your card ending 1234", "Bank sample: paste an e-mail");
    await T("#bs-paste-go", "Bank sample: continue with the pasted text");
    await T("#bs-send", "Bank sample: send");
    await T("#bs-kinds button", "Bank sample: pick a kind from the checklist");
    await T("#bs-back-2", "Bank sample: back to the address");
    await T("#bs-paste", "Bank sample: paste one instead (2)");
    await T("#bs-skip-kind", "Bank sample: skip this kind");
    await T("#bs-kinds button:nth-child(2)", "Bank sample: pick the second kind");
    await T("#bs-another", "Bank sample: I'm done / send another later");
    if (!(await p.locator("#bank-sample-modal-backdrop:visible").count())) { await T("#be-teach-btn", "Bank emails: teach the app my bank (again)"); }
    await T("#bs-find", "Bank sample: find my e-mails");
    await T("#bs-list button", "Bank sample: pick an e-mail");
    await T("#bs-send", "Bank sample: send (picked e-mail)");
    await T("#bs-another", "Bank sample: I'm done (2)");
    await T(".be-mail-foot details.bm-more summary", "Bank emails: open 'another address?' fold", { force: true });
    await T("#be-banks .add-inline", "Bank emails: a bank row button");
  });
  await section("wa", async () => {
    await more();
    await TF("#more-my-profile-btn", "More: open My profile");
    await TF("#wa-toggle", "My profile: open WhatsApp bot");
    await s.type("#wa-redeem-code", code, "WhatsApp: type the invitation code");
    await s.type("#wa-redeem-number", "51987654321", "WhatsApp: type my number");
    await TF("#wa-redeem-btn", "WhatsApp: use the code");
    console.log("redeem error text: " + (await p.locator("#wa-redeem-error").innerText().catch(() => "")));
    await TF("#wa-open-bot-btn", "WhatsApp: open the bot");
  });
  collector.stop();
}

async function datesPhase(s, t) {
  const { p, more, TF, holdNavigation } = t;
  await more();
  await TF("#more-my-profile-btn", "More: open My profile");
  await TF("#dates-toggle", "My profile: open How I type dates");
  await holdNavigation();
  await s.step("How I type dates: pick another order (the app reloads)", async (pg) => {
    const btns = pg.locator("[data-profile-order]:visible");
    const n = await btns.count();
    for (let i = 0; i < n; i++) { const b = btns.nth(i); if (!(await b.evaluate((e) => e.classList.contains("active") || e.getAttribute("aria-pressed") === "true"))) { await b.evaluate((e) => e.click()); break; } }
  }, { maxMs: 4000 });
}
async function signoutPhase(s, t) {
  const { p, more, TF, yes, no, holdNavigation } = t;
  await more();
  await TF("#more-signout-btn", "More: Sign out");
  await no("Sign out: keep me signed in");
  await TF("#more-signout-btn", "More: Sign out (2)");
  await holdNavigation();
  await sleep(600);
  await s.step("Sign out: confirm", (pg) => pg.locator("#app-confirm-ok:visible").first().evaluate((e) => e.click()), { maxMs: 4000 });
  await sleep(1500);
}
async function maincurPhase(s, t) {
  const { p, more, T, TF, holdNavigation } = t;
  await more();
  await T("#more-exchange-rates-btn", "More: open Currencies");
  await T("#currencies-main-change-btn", "Currencies: 'Change main currency…'");
  await s.type("#currency-search", "usd", "Currency screen: search USD");
  await T("#currency-option-list .currency-option", "Currency screen: pick USD");
  if (await p.locator("#main-currency-rate:visible").count()) await s.type("#main-currency-rate", "3.75", "Main currency window: type the rate");
  await holdNavigation();
  await s.step("Main currency window: Switch (the app reloads)", (pg) => pg.locator("#main-currency-apply-btn").evaluate((e) => e.click()), { maxMs: 6000 });
}

(async () => {
  for (const ph of PHASES) {
    if (ph === "owner") await withCopy("owner", { WHATS_NEW: "1" }, "owner", ownerPhase, true);
    if (ph === "friend") await withCopy("friend", {}, "friend", friendPhase);
    if (ph === "dates") await withCopy("friend", {}, "dates", datesPhase);
    if (ph === "signout") await withCopy("friend", {}, "signout", signoutPhase);
    if (ph === "maincur") await withCopy("friend", {}, "maincur", maincurPhase);
  }
})().catch((e) => { console.error(e); process.exit(1); });
