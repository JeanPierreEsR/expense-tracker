const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "setupx", copy: "empty", port: 4326 });
  const s = await R.open(copy, { coverage: false });
  const p = s.page;
  try {
    await s.start(); await s.exitTutorial();
    await s.tap('.nav-btn[data-screen="more"]', "more"); await s.exitTutorial();
    await s.tap("#more-accounts-btn", "accounts"); await s.exitTutorial();
    await s.tap("#accounts-add-btn", "add");
    for (const t of ["credit", "debit", "cash", "wallet", "investment", "debit"]) await s.pick("#pm-type", t, "t" + t);
    console.log(await p.evaluate(() => ({ open: [...document.querySelectorAll(".currency-modal-backdrop")].filter(b => !b.hidden).map(b => b.id), cur: document.getElementById("pm-cur-checks").innerHTML.slice(0, 300), shown: !document.getElementById("pm-cur-box").hidden })));
    const r = await s.tap((pg) => pg.locator("#pm-cur-checks input[type=checkbox]:visible").first().locator("xpath=.."), "toggle");
    console.log(r.failed, await p.evaluate(() => [...document.querySelectorAll(".currency-modal-backdrop")].filter(b => !b.hidden).map(b => b.id)));
  } finally { await s.done("setupx"); copy.stop(); }
})();
