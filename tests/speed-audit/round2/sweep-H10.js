// Lane H part 10: friend copy: Home suggestion, bank e-mail pop-up, bank sample, WhatsApp, update bars, feedback, language
const { run, sleep } = require("./sweep-H-lib");
run({ port: 4374, tag: "friend", copyName: "friend", open: { teach: true }, sections: {
  suggest: async (c) => {
    const { T, vis, p } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(1500);
    await p.evaluate(() => { try { localStorage.removeItem("suggestSeen"); } catch (e) {} });
    await p.evaluate(() => refreshHomeGlance_ && refreshHomeGlance_(true)).catch(() => {});
    await sleep(2000); await c.shot("suggest");
    c.log("suggest", await vis("#home-suggest"), await p.evaluate(() => (document.getElementById("home-suggest") || {}).textContent));
    if (await vis("#home-suggest .tip-invite-alt")) { await T("#home-suggest .tip-invite-alt", "r2 Home: tip suggestion alt button"); await sleep(1200); await c.nav("entries", "r2 tab: Home (back)"); await sleep(1500); }
    if (await vis("#home-suggest .tip-invite-go")) { await T("#home-suggest .tip-invite-go", "r2 Home: tip suggestion Go"); await sleep(1200); await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(600); await c.nav("entries", "r2 tab: Home (back 2)"); await sleep(1500); }
    if (await vis("#home-suggest .home-suggest-x")) await T("#home-suggest .home-suggest-x", "r2 Home: close the tip suggestion");
  },
  bankPopup: async (c) => {
    const { T, vis, p } = c;
    await p.evaluate(() => { try { document.getElementById("bank-mail-modal-backdrop").hidden = false; } catch (e) {} });
    await sleep(600); await c.shot("bmpop");
    c.log("bm popup visible", await vis("#bank-mail-modal-backdrop:not([hidden])"), await vis("#bm-check-btn"));
    if (await vis("#bm-check-btn")) { await T("#bm-check-btn", "r2 Bank emails pop-up: Check now (opened by script)"); await sleep(900); }
    if (await p.locator("#bm-alerts .bm-bank summary").count()) { await T("#bm-alerts .bm-bank summary >> nth=0", "r2 Bank emails pop-up: expand a bank row"); await sleep(400); }
    c.log("teach in popup", await p.locator("#bm-alerts .bm-bank button.add-inline").count());
    if (await vis("#bm-alerts .bm-bank button.add-inline")) { await T("#bm-alerts .bm-bank button.add-inline >> nth=0", "r2 Bank emails pop-up: Teach the app my bank"); await sleep(700); await p.evaluate(() => { const b = document.getElementById("bs-close"); if (b) b.click(); }); await sleep(500); }
    if (await vis("#bank-mail-close")) await T("#bank-mail-close", "r2 Bank emails pop-up: close with ✕");
  },
  bankScreen: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await T("#more-bank-mail-btn", "r2 More: open Bank emails"); await sleep(1500); await c.shot("fbe");
    c.log("copy btn", await vis("#be-copy-btn"));
    if (await vis("#be-copy-btn")) await T("#be-copy-btn", "r2 Bank emails: Copy this address");
    c.log("banks teach", await p.locator("#be-banks .be-bank button.add-inline").count());
    const sums = await p.locator("#be-banks .be-bank summary").count();
    for (let i = 0; i < sums; i++) { await T(`#be-banks .be-bank summary >> nth=${i}`, "r2 Bank emails: open a bank row"); await sleep(300); if (await vis("#be-banks .be-bank[open] button.add-inline")) break; }
    if (await vis("#be-banks .be-bank button.add-inline")) {
      await T("#be-banks .be-bank button.add-inline >> nth=0", "r2 Bank emails: By bank Teach"); await sleep(700); await c.shot("fteach");
      await TY("#bs-sender", "alerts@audit-bank.example", "r2 Bank sample: sender");
      await T("#bs-find", "r2 Bank sample: Find"); await sleep(1000);
      await T("#bs-list .more-list-item >> nth=0", "r2 Bank sample: pick an e-mail"); await sleep(1000);
      await T("#bs-back-2", "r2 Bank sample: Back"); await sleep(500);
      await T("#bs-list .more-list-item >> nth=0", "r2 Bank sample: pick an e-mail (2)"); await sleep(1000);
      await T("#bs-skip-kind", "r2 Bank sample: I don't have one of these"); await sleep(600);
    }
  },
  whatsapp: async (c) => {
    const { T, TY, vis, p } = c;
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(500);
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await p.evaluate(() => { const b = document.getElementById("be-back-btn"); if (b && b.checkVisibility()) b.click(); }); await sleep(500);
    await T("#more-profile-btn", "r2 More: open My profile"); await sleep(900);
    await T("#wa-toggle", "r2 My profile: open WhatsApp bot"); await sleep(600); await c.shot("wa");
    c.log("redeem", await vis("#wa-redeem"), "onbtn", await vis("#wa-on-btn"), "open", await vis("#wa-open-bot-btn"));
    if (await vis("#wa-redeem-btn")) { await TY("#wa-redeem-code", "WA-TEST1", "r2 WhatsApp: code"); await TY("#wa-redeem-number", "51987654321", "r2 WhatsApp: number"); await T("#wa-redeem-btn", "r2 WhatsApp: Use code"); await sleep(1200); }
    if (await vis("#wa-open-bot-btn")) await T("#wa-open-bot-btn", "r2 WhatsApp: Open the bot");
  },
  bars: async (c) => {
    const { T, vis, p, s } = c;
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(500);
    await c.nav("entries", "r2 tab: Home"); await sleep(500);
    await p.evaluate(() => { backendUrgent_ = false; setUpdateAvailable_(true); }); await sleep(600); await c.shot("bar");
    if (await vis("#backend-update-close")) await T("#backend-update-close", "r2 Backend update bar: ✕ (bar shown by script)");
    // the "tap to reload" banner: serve a newer version.json
    await p.route("**/version.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ version: "9999-01-01T00:00:00Z", release: "9.9.9" }) }));
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await sleep(1500); await c.shot("banner");
    c.log("banner", await vis("#update-banner"));
    if (await vis("#update-banner")) { await s.holdReload(); await T("#update-banner", "r2 Update banner: tap to reload"); await s.releaseReload(); }
    await p.unroute("**/version.json");
  },
  feedback: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await p.evaluate(() => { for (const id of ["my-profile-back-btn", "profile-back-btn"]) { const b = document.getElementById(id); if (b && b.checkVisibility()) b.click(); } }); await sleep(400);
    await T("#more-feedback-btn", "r2 More: open Feedback & privacy").catch(() => {}); await sleep(800);
    await T("#fp-feedback-btn", "r2 Feedback: Send feedback to JP"); await sleep(600);
    await TY("#fb-text", "The totals look wrong on my phone", "r2 Feedback: type"); 
    await T("#fb-review", "r2 Feedback: review"); await sleep(600); await c.shot("fb2");
    const send = p.locator("#fb-send, #fb-send-btn").first();
    if (await send.count()) { await T((pg) => send, "r2 Feedback: send"); await sleep(1500); }
    if (await vis("#fb-done")) await T("#fb-done", "r2 Feedback: Done");
  },
  language: async (c) => {
    const { T, PK, vis, p, s } = c;
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await sleep(500);
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await s.holdReload();
    await PK("#language-select", "es", "r2 More: language picker to Spanish").catch(() => {});
    await s.releaseReload();
  },
}});
