// Round 2, lane LT, part K: the tour cards from More -> How to use the app (empty copy): picture tap, press on Skip all.
const R = require("../recorder");
const make = require("./sweep-LT-lib");
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-k", copy: "empty", port: 4381 });
  const s = await R.open(copy, { teach: true });
  const h = make(s, "K");
  const { p, T, X, sleep } = h;
  try {
    await s.start(); await sleep(2000); await h.closeAll("entries");
    await T(h.nav("more"), "r2 Tab: More"); await s.exitTutorial();
    await T("#more-tour-btn", "r2 More: How to use the app");
    await T("#tour-choice-basic", "r2 How to use: The basics");
    await sleep(1200);
    await T("#welcome-tour .tour-slide:first-child .ts-stage", "r2 Tour: tap the first card's picture");
    await T("#welcome-tour .ts-stage >> nth=0", "r2 Tour: tap a card's picture again");
    await X("r2 Tour: press down on Skip all, then release", async (pg) => { const b = await pg.locator("#tour-skip-btn").boundingBox(); if (!b) throw new Error("no skip"); await pg.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await pg.mouse.down(); await sleep(150); await pg.mouse.up(); });
    await sleep(800);
  } finally { await s.done("r2-LT-k-empty-" + (process.env.TAG || "1")); copy.stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
