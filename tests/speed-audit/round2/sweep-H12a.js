// Lane H follow-up A: friend copy (teach false): update bar, update banner, language, bank emails, WhatsApp, feedback
const { run, sleep } = require("./sweep-H-lib");
const closeSheets = (p) => p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]):not(#app-confirm-backdrop) .currency-modal-close").forEach((b) => b.click())).catch(() => {});
const SAFE = (c, name, fn) => async () => { try { await fn(); } catch (e) { c.log("ERR", name, e.message.split("\n")[0]); } };
run({ port: 4370, tag: "H12-friend", copyName: "friend", env: {}, open: { teach: false },
  after: async (c) => {
    const { T, vis, p } = c;
    await sleep(1500);
    await c.shot("start");
    await closeSheets(p); await sleep(700);
    if (await vis("#backend-update-close")) await T("#backend-update-close", "r2 Backend update bar: ✕");
  },
  sections: {
  clip: async (c) => { await c.s.ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: c.copy.base }).catch(() => {}); },
  bankScreen: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await T("#more-bank-mail-btn", "r2 More: open Bank emails"); await sleep(1500); await c.shot("fbe");
    c.log("copy btn", await vis("#be-copy-btn"), "unread", await vis("#be-unread-link"));
    if (await vis("#be-copy-btn")) await T("#be-copy-btn", "r2 Bank emails: Copy this address");
    const sums = await p.locator("#be-banks .be-bank summary").count();
    c.log("bank rows", sums);
    for (let i = 0; i < sums; i++) { await T(`#be-banks .be-bank summary >> nth=${i}`, "r2 Bank emails: open a bank row"); await sleep(300); if (await vis("#be-banks .be-bank[open] button.add-inline")) break; }
    c.log("teach btns", await p.locator("#be-banks .be-bank button.add-inline").count());
    if (await vis("#be-banks .be-bank[open] button.add-inline")) {
      await T("#be-banks .be-bank[open] button.add-inline >> nth=0", "r2 Bank emails: By bank Teach"); await sleep(800); await c.shot("fteach");
      await TY("#bs-sender", "alerts@audit-bank.example", "r2 Bank sample: sender");
      await T("#bs-find", "r2 Bank sample: Find"); await sleep(1200);
      await T("#bs-list .more-list-item >> nth=0", "r2 Bank sample: pick an e-mail"); await sleep(1200);
      await T("#bs-back-2", "r2 Bank sample: Back"); await sleep(600);
      await T("#bs-list .more-list-item >> nth=0", "r2 Bank sample: pick an e-mail (2)"); await sleep(1200);
      await T("#bs-skip-kind", "r2 Bank sample: I don't have one of these"); await sleep(600);
    }
    await closeSheets(p);
    await p.evaluate(() => { const b = document.getElementById("be-back-btn"); if (b && b.checkVisibility()) b.click(); }); await sleep(500);
  },
  whatsapp: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await T("#more-my-profile-btn", "r2 More: open My profile"); await sleep(900);
    await T("#wa-toggle", "r2 My profile: open WhatsApp bot"); await sleep(700); await c.shot("wa");
    c.log("redeem", await vis("#wa-redeem-btn"), "open", await vis("#wa-open-bot-btn"), "on", await vis("#wa-on-btn"));
    if (await vis("#wa-redeem-btn")) { await TY("#wa-redeem-code", "WA-TEST1", "r2 WhatsApp: code"); await TY("#wa-redeem-number", "51987654321", "r2 WhatsApp: number"); await T("#wa-redeem-btn", "r2 WhatsApp: Use code"); await sleep(1500); }
    if (await vis("#wa-open-bot-btn")) await T("#wa-open-bot-btn", "r2 WhatsApp: Open the bot");
    await c.shot("wa2");
  },
  feedback: async (c) => {
    const { T, TY, vis, p } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    c.log("more rows", await p.evaluate(() => [...document.querySelectorAll("#screen-more button")].filter((b) => b.checkVisibility() && /feed|priv/i.test(b.id + b.textContent)).map((b) => b.id).join(",")));
    await p.evaluate(() => { for (const id of ["my-profile-back-btn", "profile-back-btn"]) { const b = document.getElementById(id); if (b && b.checkVisibility()) b.click(); } }); await sleep(500);
    await T("#more-feedback-privacy-btn", "r2 More: open Feedback & privacy"); await sleep(900);
    await T("#fp-feedback-btn", "r2 Feedback: Send feedback to JP"); await sleep(700);
    await TY("#fb-text", "The totals look wrong on my phone", "r2 Feedback: type");
    await T("#fb-review", "r2 Feedback: review"); await sleep(700); await c.shot("fb2");
    const send = p.locator("#fb-send, #fb-send-btn, #fb-modal-backdrop .primary:visible").first();
    c.log("send btns", await p.evaluate(() => [...document.querySelectorAll("#fb-modal-backdrop button")].filter((b) => b.checkVisibility()).map((b) => b.id).join(",")));
    if (await send.count()) { await T((pg) => send, "r2 Feedback: send"); await sleep(2000); }
    if (await vis("#fb-done")) await T("#fb-done", "r2 Feedback: Done");
    await closeSheets(p);
  },
  banner: async (c) => {
    const { T, vis, p, s } = c;
    await c.nav("entries", "r2 tab: Home"); await sleep(500);
    await p.route("**/version.json*", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ version: "9999-audit", release: "9.9.9" }) }));
    await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await sleep(2500); await c.shot("banner");
    c.log("banner", await vis("#update-banner"));
    if (await vis("#update-banner")) { await s.holdReload(); await T("#update-banner", "r2 Update banner: tap to reload"); await s.releaseReload(); }
    await p.unroute("**/version.json*");
  },
  language: async (c) => {
    const { PK, s } = c;
    await c.nav("more", "r2 tab: More"); await sleep(500);
    await s.holdReload();
    await PK("#language-select", "es", "r2 More: language picker to Spanish");
    await s.releaseReload();
  },
}});
