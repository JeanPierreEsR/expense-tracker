const { begin, sleep } = require("./sweep-M-lib");
(async () => {
  const t = await begin("probe", "owner", 4379, { ANNUAL_DEMO: "1" });
  const { s, p, tap, maybe, vis, goMore, openMyData, home, dump } = t;
  try {
    await s.start(); await s.reload();
    await goMore(); await tap("#more-accounts-btn", "acc"); await sleep(500);
    await s.tap((pg) => pg.locator("#accounts-list .recurring-row", { hasText: "Audit BCP soles" }).first(), "open"); await sleep(400);
    await tap("#pm-move-btn", "move"); await sleep(500);
    console.log("OPTS", JSON.stringify(await p.locator("#move-to option").evaluateAll((x) => x.map((y) => y.value + "=" + y.textContent))));
    await home(); await tap('.nav-btn[data-screen="entries"]', "home");
    await maybe("#entries-edit-btn", "edit"); await sleep(500);
    process.env.DUMP = "1";
    console.log(await p.evaluate(() => [...document.querySelectorAll("#screen-entries input, #entries-list input, .entry-row")].slice(0, 6).map((e) => e.tagName + "." + e.className + "|" + e.type + "|" + e.outerHTML.slice(0, 160)).join("\n")));
    await home(); await openMyData(); await tap("#data-tidy-btn", "tidy"); await sleep(1500);
    console.log(await p.evaluate(() => { const e = document.getElementById("annualcu-card") || document.querySelector("[id^=annualcu]"); return [...document.querySelectorAll("[id^=annualcu]")].map((x) => x.id + " hidden=" + x.hidden + " " + x.innerText.slice(0, 120).replace(/\n/g, " ")).join("\n"); }));
    await p.screenshot({ path: "/tmp/m-annual2.png", fullPage: true });
  } finally { await t.fin(); }
})();
