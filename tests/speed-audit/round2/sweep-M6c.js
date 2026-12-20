// Lane M follow-up C (friend copy): the send-sample sheet for real, then the Bank statements / Import real tutorial followed to the saved message.
const { begin, sleep } = require("./sweep-M-lib");
const F = require("../areas/mydata-files");
const J = require("../../journey/files");
(async () => {
  const t = await begin("M6-c", "friend", 4378);
  const { s, p, V, vis, tap, maybe, dump, shot, guard, home, openMyData, confirm, upload, unblock, copy } = t;
  const exitTut = async () => { await s.exitTutorial(); };
  const fresh = async () => { await p.reload({ waitUntil: "commit" }); await p.waitForFunction(() => !!window.__audit, null, { timeout: 20000 }); await sleep(2500); await p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").first().click({ timeout: 1500 }).catch(() => {}); await exitTut(); };
  const junk = { name: "audit-unreadable.pdf", mimeType: "application/pdf", buffer: J.pdf([[{ x: 40, str: "Hello nothing to read here" }]]) };
  try {
    await s.start(); await p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").first().click().catch(() => {}); await s.reload(); await p.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").first().click().catch(() => {});
    await guard("send", async () => {
      await p.evaluate(() => localStorage.setItem("perfReportUrl", location.origin + "/api")); await openMyData(); await tap("#data-statements-btn", "My data: open Bank statements (unreadable PDF, friend)"); await sleep(1000);
      await upload(junk, "Bank statements: choose an unreadable PDF"); await sleep(2500); await exitTut();
      const offer = "#statement-results .stmt-result-body button.add-inline:not(.stmt-see-btn)";
      await maybe(offer, "Result card: 'Send this statement to JP'"); await sleep(800);
      await s.step("Send sheet: type the bank", async (pg) => { await pg.locator("#ss-bank").fill("Audit Bank"); });
      await maybe("#ss-send", "Send sheet: Send"); await sleep(2500); await shot("ss2"); await dump("#statement-sample-backdrop");
      await shot("sssent"); console.log("SSTEXT", await p.evaluate(() => (document.getElementById("statement-sample-backdrop") || {}).innerText && document.getElementById("statement-sample-backdrop").innerText.slice(0, 300).replace(/\n/g, " | "))); console.log("SAMPLES", (await (await fetch(copy.base + "/__statementsamples")).text()).slice(0, 300));
      await maybe("#ss-done", "Send sheet: Done"); await sleep(800); await shot("ss3");
      await maybe(offer, "Result card: 'Send the full version'"); await sleep(800);
      if (await vis("#ss-bank")) { await s.step("Send sheet: type the bank (full)", async (pg) => { await pg.locator("#ss-bank").fill("Audit Bank"); }); await p.locator("#ss-consent").check().catch(() => {}); await maybe("#ss-send", "Send sheet: Send the full version"); await sleep(2500); await maybe("#ss-done", "Send sheet: Done (full)"); }
    });
    await guard("tutorial", async () => {
      await fresh(); await openMyData(); await tap("#data-import-btn", "My data: open Import (real tutorial)"); await sleep(1200);
      await upload(F.importCsv(10, "T"), "Import: choose a file (real tutorial starts)"); await sleep(2000);
      for (let i = 0; i < 30; i++) {
        const info = await p.evaluate(() => { const r = document.querySelector(".spot-root"); if (!r) return null; const h = r.querySelector(".spot-hole"); const b = h && h.getBoundingClientRect(); return { text: (r.querySelector(".spot-text") || {}).textContent || "", go: !!r.querySelector(".spot-go"), hole: b ? [b.x + b.width / 2, b.y + b.height / 2, b.width, b.height] : null }; });
        if (!info) break;
        console.log("STEP", i, info.text.slice(0, 80), info.go ? "[go]" : "", info.hole ? info.hole.map(Math.round).join(",") : "");
        if (info.go && (!(info.hole && info.hole[2] > 0) || info.hole[3] > 300 || !/^Tap|^Pick|^Type/.test(info.text))) { await s.tap(".spot-go", "Tutorial: " + (info.text.slice(0, 40) || "go button")); }
        else if (info.hole && info.hole[2] > 0) {
          const tag = await p.evaluate(([x, y]) => { const e = document.elementsFromPoint(x, y).find((e) => !e.closest(".spot-root")); return e ? e.tagName + "#" + e.id + "." + e.className : ""; }, info.hole);
          console.log("  target", tag);
          if (/^SELECT/.test(tag)) { await s.pick((pg) => pg.locator("select:focus, select").locator("visible=true").first(), { index: 1 }, "Tutorial: pick in a lit select"); }
          else if (/^INPUT/.test(tag)) { await p.touchscreen.tap(info.hole[0], info.hole[1]); await p.keyboard.type("5"); await p.touchscreen.tap(20, 20); }
          else await s.step("Tutorial: tap the lit button (" + tag.slice(0, 30) + ")", async (pg) => { await pg.touchscreen.tap(info.hole[0], info.hole[1]); });
        } else await sleep(800);
        await sleep(900);
      }
      await shot("tut"); await dump("#statement-review-status");
      await maybe("#statement-review-status button", "Saved message: tap its button (tutorial capture)"); await sleep(1500); await confirm("Saved message: confirm");
    });
  } finally { await t.fin(); }
})();
