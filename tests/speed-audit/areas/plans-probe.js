const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "plansprobe", copy: "owner", port: 4325 });
  const s = await R.open(copy);
  try {
    await s.start(); await R.sleep(1500);
    const info = await s.page.evaluate(() => { const c = document.getElementById("expected-recurring-card"); const sm = document.querySelector("#expected-recurring-groups .expected-recurring-summary"); const r = sm && sm.getBoundingClientRect(); return { hidden: c.hidden, vis: c.checkVisibility(), r: r && [r.x, r.y, r.width, r.height], parentVis: c.parentElement.id+" "+c.parentElement.className, anc: (()=>{let a=[],e=c;while(e&&e!==document.body){a.push(e.id+"."+e.className+":"+getComputedStyle(e).display);e=e.parentElement}return a})() }; });
    console.log(JSON.stringify(info));
    console.log(await s.page.evaluate(() => [...document.querySelectorAll("#screen-trips input, #trips-search-box")].map(e=>e.id+" "+e.hidden).join(",")));
  } finally { await s.done("plansprobe"); copy.stop(); }
})();
