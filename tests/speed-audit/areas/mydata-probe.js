const R = require("../recorder");
const F = require("./mydata-files");
const dump = async (p, sel) => console.log("---", sel, "\n" + (await p.evaluate((sel) => [...document.querySelectorAll(sel + " button, " + sel + " select, " + sel + " input, " + sel + " [role=button]")].filter(e=>e.checkVisibility&&e.checkVisibility()).map(e => e.tagName+"#"+e.id+"."+(typeof e.className==="string"?e.className:"")+" "+(e.textContent||e.value||"").trim().replace(/\s+/g," ").slice(0,40)).join("\n"), sel)));
(async () => {
  const copy = await R.startCopy({ agent: "mydataprobe", copy: process.env.COPY || "owner", port: 4328 });
  const s = await R.open(copy);
  try {
    await s.start();
    const p = s.page;
    await s.tap('.nav-btn[data-screen="more"]', "More");
    await s.tap("#more-my-data-btn", "My data");
    await s.tap("#data-import-btn", "Import");
    await dump(p, "#screen-statements");
    await s.step("upload", async (p) => { await p.locator("#statement-file-input").setInputFiles(F.importCsv(80)); });
    await p.screenshot({ path: "/tmp/md/imp1.png" });
    await dump(p, "#screen-statements");
    await s.tap(".tm-use", "Continue");
    await s.tap("#stmt-next-2", "Next");
    await p.screenshot({ path: "/tmp/md/imp3.png", fullPage: true });
    await dump(p, "#stmt-step-3");
    await s.tap("#statement-history-save", "Add");
    await R.sleep(700);
    await s.tap("#app-confirm-ok", "Confirm add");
    console.log(JSON.stringify(s.rows.slice(-1)));
    await p.screenshot({ path: "/tmp/md/imp4.png", fullPage: true });
    await dump(p, "#stmt-step-4");
    console.log(await p.evaluate(()=>document.getElementById("stmt-step-4").innerText.slice(0,1500)));
    await p.screenshot({ path: "/tmp/md/imp2.png" });
    await dump(p, "#screen-statements");
    console.log(await p.evaluate(()=>document.getElementById("screen-statements").innerText.slice(0,1500)));
    console.log(JSON.stringify(s.rows.slice(-3).map(r=>[r.label,r.readyMs,r.phoneEstMs,r.calls.map(c=>c.action)])));
  } finally { await s.done("mydataprobe"); copy.stop(); }
})();
