// Round 2: is "Continue" after the column check really stuck on a friend's / a brand-new copy? Shows the button's state and
// everything the column screen still asks, then tries each answer.
const R = require("../recorder");
const F = require("../areas/mydata-files");
(async () => {
  for (const copyName of (process.env.COPY || "friend,empty").split(",")) {
    const copy = await R.startCopy({ agent: "r2-confirm", copy: copyName, port: 4361 });
    const s = await R.open(copy, { cpu: 1, coverage: false });
    const p = s.page;
    try {
      await s.start(); await R.sleep(1500);
      await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())); await R.sleep(600);
      await p.locator('.nav-btn[data-screen="more"]').click(); await R.sleep(800);
      await p.locator("#more-my-data-btn").click(); await R.sleep(800);
      await p.locator("#data-import-btn").click(); await R.sleep(1200);
      await p.locator("#statement-file-input").setInputFiles(F.importCsv(80, "A")); await R.sleep(2500);
      const state = () => p.evaluate(() => {
        const b = [...document.querySelectorAll(".tm-use")].find((e) => e.checkVisibility());
        const cs = b && getComputedStyle(b);
        const r = b && b.getBoundingClientRect();
        const atPoint = r ? document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) : null;
        const asks = [...document.querySelectorAll(".tm-dord, .tm-vacct, .tm-account, .tm-sign, .tm-mode, select, .tm-hint, .tm-warn, .stmt-error")].filter((e) => e.checkVisibility()).map((e) => e.tagName + "." + e.className + " = " + (e.value || e.textContent || "").trim().slice(0, 80));
        return { found: !!b, disabled: b && b.disabled, text: b && b.textContent.trim(), pe: cs && cs.pointerEvents, rect: r && [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], vh: innerHeight,
          covered: atPoint && atPoint !== b && !b.contains(atPoint) ? (atPoint.tagName + "#" + atPoint.id + "." + atPoint.className) : null, asks };
      });
      console.log(copyName, "after upload:", JSON.stringify(await state(), null, 1));
      await p.screenshot({ path: `/tmp/r2/import-${copyName}.png`, fullPage: false });
      try { await p.locator(".tm-use").locator("visible=true").first().click({ timeout: 4000 }); console.log(copyName, "click OK"); }
      catch (e) { console.log(copyName, "click failed:", e.message.split("\n").slice(0, 14).join(" | ")); }
    } finally { await s.done("r2-confirm-import-" + copyName).catch(() => {}); copy.stop(); }
  }
})();
