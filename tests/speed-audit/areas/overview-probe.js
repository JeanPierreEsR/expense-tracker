const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "ovprobe", copy: process.env.COPY || "owner", port: 4323 });
  const s = await R.open(copy);
  try {
    await s.start();
    const p = s.page;
    for (const tab of (process.env.TABS || "overview,projections,budgets").split(",")) {
      await p.locator(`.nav-btn[data-screen="${tab}"]`).tap();
      await new Promise(r=>setTimeout(r,4000));
      const ids = await p.evaluate((tab) => [...document.querySelectorAll("#screen-"+tab+" [id], #screen-"+tab+" button, #screen-"+tab+" select, #screen-"+tab+" input,#screen-"+tab+" [data-click], #screen-"+tab+" [role=button]")].filter(e=>e.checkVisibility&&e.checkVisibility()).map(e => e.tagName+"#"+e.id+"."+e.className+" ["+(e.dataset&&Object.keys(e.dataset).map(k=>k+"="+e.dataset[k]).join(","))+"] "+(e.textContent||"").trim().replace(/\s+/g," ").slice(0,40)), tab);
      console.log("=== "+tab+"\n"+ids.join("\n"));
    }
  } finally { await s.done("ovprobe"); copy.stop(); }
})();
