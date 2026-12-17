const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "loansprobe", copy: "owner", port: 4324 });
  const s = await R.open(copy); const p = s.page;
  try {
    await s.start();
    await s.tap('.nav-btn[data-screen="loans"]', "Tab: Loans");
    for (let i = 0; i < 6; i++) {
      await p.evaluate((i) => document.querySelectorAll("#loans-owed-to-me-list .loan-row")[i].click(), i);
      await p.waitForTimeout(1500);
      await p.evaluate(() => document.getElementById("record-repayment-btn").click());
      await p.waitForTimeout(1500);
      console.log(i, await p.evaluate(() => document.querySelectorAll("#settlement-list .loan-detail-row").length + " " + document.getElementById("settlement-list-empty-note").hidden + " " + document.getElementById("settlement-list").parentElement.hidden));
      await p.evaluate(() => { document.getElementById("settlement-modal-close").click(); document.getElementById("loan-detail-modal-close").click(); });
      await p.waitForTimeout(800);
    }
  } finally { await s.done("loansprobe-owner"); copy.stop(); }
})();
