// Round 2, lane LT, part D: the welcome flow on a brand-new copy (empty, SKIP_WELCOME="").
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const ONLY = process.env.ONLY ? process.env.ONLY.split(",") : null;
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-d", copy: "empty", port: 4384, env: { SKIP_WELCOME: "" } });
  const s = await R.open(copy, { teach: true });
  const h = make(s, "D");
  const { p, T, TI, TY, PK, X, look, sleep, vis } = h;
  const O = { maxMs: 12000 };
  const which = () => p.evaluate(() => { const ids = ["welcome-questions", "welcome-company", "welcome-fits", "welcome-accounts", "welcome-platforms", "welcome-saving", "welcome-tour"]; const ov = document.getElementById("welcome-overlay"); if (!ov || ov.hidden) return "none"; return ids.find((i) => { const e = document.getElementById(i); return e && !e.hidden && e.checkVisibility(); }) || "unknown"; });
  try {
    await s.start();
    await sleep(2000);
    console.log("WELCOME at", await which());
    await look("step1", "#welcome-overlay");
    // a tap on empty welcome area right after a step opens (the guard)
    await X("r2 Welcome: tap the empty area at once after a step opens", async (pg) => { await pg.touchscreen.tap(195, 20); });
    await sleep(800);
    if (process.env.LANGONLY) {
      await T("[data-welcome-lang]:has-text('Español')", "r2 Welcome 1: tap a language (Español)");
      await T("[data-welcome-lang]:has-text('English')", "r2 Welcome 1: tap a language (English)");
      await T("[data-welcome-order]:not(.active) >> nth=0", "r2 Welcome 1: tap a date order");
      await T("[data-welcome-order]:has-text('Day first')", "r2 Welcome 1: tap a date order (Day first)");
      return;
    }
    // a real, trusted tap on the welcome overlay right after a step opens (its guard ignores it)
    await sleep(900);
    await T("#welcome-continue-btn", "r2 Welcome 1: Next (to step 2)");
    await sleep(1200);
    await X("r2 Welcome 2: Skip this step, then a second tap on the top Skip right after step 3 opens (guard)", async (pg) => {
      // the page tells us the moment step 3 is open: the second tap follows at once (inside the 0.4 s guard)
      const ready = pg.evaluate(() => new Promise((res) => { const t0 = Date.now(); const f = () => { const e = document.getElementById("wa-skip-btn"); if (e && e.checkVisibility()) { const r = e.getBoundingClientRect(); res({ x: r.x + r.width / 2, y: r.y + r.height / 2, ms: Date.now() - welcomeStepAt_ }); } else if (Date.now() - t0 > 6000) res(null); else requestAnimationFrame(f); }; f(); }));
      await pg.locator("#wf-skip-btn").tap({ timeout: 5000 });
      const k = await ready; if (!k) throw new Error("step 3 never showed its Skip");
      console.log("guard: ms since step 3 opened when its Skip was found:", k.ms);
      await pg.touchscreen.tap(k.x, k.y);
      await pg.touchscreen.tap(195, 8);   // and a tap on an empty spot, also inside the guard
    });
    await sleep(1500);
    console.log("after guard tap, at:", await which());
    await T("#wa-back-btn", "r2 Welcome 3: Back (to step 2)");
    await sleep(900);
    await T("#wf-back-btn", "r2 Welcome 2: Back (to step 1)");
    await sleep(900);
    await T("#welcome-questions .welcome-choice:has-text('ARS')", "r2 Welcome 1: tap a currency chip");
    await T("#welcome-questions button.welcome-choice:has-text('More…'), #welcome-questions button.welcome-choice:has-text('Más…')", "r2 Welcome 1: More… currencies");
    await sleep(700);
    await h.closeAll("entries").catch(() => {});
    if (process.env.EARLYSTOP) return;
    await T("#welcome-continue-btn", "r2 Welcome 1: Next");
    await sleep(1500);
    console.log("WELCOME at", await which());
    // step 2: Self-employed -> the kind chips
    await T("#welcome-fits button.welcome-choice:has-text('on my own'), #welcome-fits button.welcome-choice:has-text('Self-employed'), #welcome-fits button.welcome-choice >> nth=1", "r2 Welcome 2: tap Self-employed");
    await sleep(600);
    await look("step2 self", "#welcome-overlay");
    await T("#wpay-box .pay-kinds button >> nth=0", "r2 Welcome 2: tap a pay-kind chip");
    await T("#wpay-box .pay-kinds button >> nth=1", "r2 Welcome 2: tap another pay-kind chip");
    await T("#welcome-fits button.welcome-choice >> nth=1", "r2 Welcome 2: untap Self-employed");
    await sleep(400);
    await TI("#wf-skip-btn", "r2 Welcome 2: Skip this step");
    await sleep(1200);
    console.log("WELCOME at", await which());
    await T("#wa-back-btn", "r2 Welcome 3: Back");
    await sleep(1000);
    console.log("WELCOME at", await which());
    await TI("#wf-skip-btn", "r2 Welcome 2: Skip this step (again)");
    await sleep(1200);
    await T("#welcome-accounts button.welcome-choice:has-text('Plin')", "r2 Welcome 3: tap Plin");
    await sleep(500);
    const o = await h.optI("#welcome-accounts .wa-wallet-row ~ select", 0);
    if (o) await PK("#welcome-accounts .wa-wallet-row ~ select", o, "r2 Welcome 3: Plin, pick a bank");
    await sleep(600);
    await T("#welcome-accounts button.wa-bank >> nth=0", "r2 Welcome 3: open a bank");
    await sleep(500);
    await T("#wa-bank-accounts .wa-account > div:first-child >> nth=0", "r2 Welcome 3: tap a saved account's name");
    await sleep(500);
    await look("account form", "#welcome-overlay");
    await T("#wa-cancel-account-btn", "r2 Welcome 3: account form Cancel");
    await T("#wa-bank-accounts .wa-link >> nth=0", "r2 Welcome 3: Remove a saved account");
    await sleep(500);
    await look("after remove", "#welcome-overlay");
    await TI("#wa-add-account-btn", "r2 Welcome 3: Add an account");
    await TI("#wa-cancel-account-btn", "r2 Welcome 3: account form Cancel (2)");
    await T("#wa-bank-back", "r2 Welcome 3: bank screen back");
    await sleep(600);
    await look("step3 again", "#welcome-overlay");
    for (let g = 0; g < 14; g++) {
      const w = await which();
      console.log("WELCOME at", w);
      if (w === "welcome-accounts") { if (await vis("#wa-name-block:visible, #wa-name")) await TY("#wa-name", "Ana Lopez Rivera", "r2 Welcome 3: type my name"); await T("#wa-next-btn", "r2 Welcome 3: Next"); }
      else if (w === "welcome-platforms") await T("#wp-next-btn", "r2 Welcome 4: Next");
      else if (w === "unknown" && (await vis("#perf-share-no"))) await T("#perf-share-no", "r2 Welcome 5: Help me improve, No thanks");
      else if (w === "unknown" && g > 5) { await p.screenshot({ path: "/tmp/lt-d-stuck.png" }); console.log(await p.evaluate(() => { const o = document.getElementById("welcome-overlay"); const t = document.getElementById("welcome-tour"); return JSON.stringify({ ovHidden: o.hidden, disp: getComputedStyle(o).display, tourHidden: t && t.hidden, tourCv: t && t.checkVisibility(), tourParentCv: t && t.parentElement.checkVisibility(), url: location.pathname, tab: (document.querySelector(".screen:not([hidden])") || {}).id }); })); console.log(JSON.stringify(s.rows.slice(-1)[0].calls), s.rows.slice(-1)[0].errors); console.log(await p.evaluate(() => document.getElementById("welcome-overlay").innerText.slice(0, 300) + " || " + [...document.getElementById("welcome-overlay").children].map((c) => c.id + ":" + c.hidden).join(",") + " || " + [...document.querySelectorAll("#welcome-overlay button")].filter((b) => b.checkVisibility()).map((b) => b.id + "." + b.className).join(" , "))); break; }
      else if (w === "welcome-saving" || w === "unknown") await sleep(1500);
      else if (w === "welcome-tour") break;
      else if (w === "none") break;
      else await sleep(800);
      await s.exitTutorial(); await sleep(700);
    }
    await sleep(2500);
    if (await vis("#app-confirm-ok:visible")) await T("#app-confirm-ok", "r2 Welcome: 'Want a 1-minute tour?' Show me");
    await sleep(1500);
    if ((await which()) === "welcome-tour") {
      await T("#welcome-tour .tour-slide:first-child .ts-stage", "r2 Welcome tour: tap the first card's picture");
      await T("#welcome-tour .ts-stage >> nth=0", "r2 Welcome tour: tap a card's picture again");
      await X("r2 Welcome tour: press down on Skip all", async (pg) => { const b = await pg.locator("#tour-skip-btn").boundingBox(); if (!b) throw new Error("no skip"); await pg.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await pg.mouse.down(); await sleep(150); await pg.mouse.up(); });
      await sleep(1200);
      if (await vis(".tour-done-btn")) await T(".tour-done-btn", "r2 Welcome tour: Done");
    }
    // the tour cards, from More -> How to use the app -> The basics
    await h.closeAll("entries");
    await T(h.nav("more"), "r2 Tab: More"); await s.exitTutorial();
    await T("#more-tour-btn", "r2 More: How to use the app");
    await T("#tour-choice-basic", "r2 How to use: The basics");
    await sleep(1200);
    await T("#welcome-tour .tour-slide:first-child .ts-stage", "r2 Tour: tap the first card's picture");
    await T("#welcome-tour .ts-stage >> nth=0", "r2 Tour: tap a card's picture again");
    await X("r2 Tour: press down on Skip all (then release)", async (pg) => { const b = await pg.locator("#tour-skip-btn").boundingBox(); if (!b) throw new Error("no skip"); await pg.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await pg.mouse.down(); await sleep(150); await pg.mouse.up(); });
    await sleep(1000);
  } finally {
    await s.done("r2-LT-d-empty-" + (process.env.TAG || "1") + (process.env.LANGONLY ? "lang" : "") + (process.env.EARLYSTOP ? "early" : "")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
