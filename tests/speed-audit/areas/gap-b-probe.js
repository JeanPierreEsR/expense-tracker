const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "gapbp", copy: process.env.COPY || "owner", port: 4332, env: JSON.parse(process.env.ENVJ || "{}") });
  const s = await R.open(copy, { coverage: false, teach: !!process.env.TEACH });
  const p = s.page;
  try {
    await s.start(); await s.exitTutorial();
    await new Promise(r => setTimeout(r, 2000));
    for (const step of (process.env.STEPS || "").split("|").filter(Boolean)) {
      if (step.startsWith("js:")) console.log(step.slice(0,40), "=>", await p.evaluate(step.slice(3)));
      else { await p.evaluate((q) => { const e = document.querySelector(q); if (e) e.click(); else console.log("none " + q); }, step); await new Promise(r => setTimeout(r, 2500)); }
    }
  } finally { await s.browser.close(); copy.stop(); }
})();
