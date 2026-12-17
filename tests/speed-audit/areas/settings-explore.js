const R = require("../recorder");
(async () => {
  const copy = await R.startCopy({ agent: "settingsx", copy: process.env.COPY || "owner", port: 4329 });
  const s = await R.open(copy, { coverage: false });
  const p = s.page;
  try {
    await s.start(); await s.exitTutorial();
    await s.tap('.nav-btn[data-screen="more"]', "more");
    for (const id of (process.env.IDS || "").split(",").filter(Boolean)) {
      if (id.startsWith("#")) { await s.tap(id, id); }
      const list = await p.evaluate(() => [...document.querySelectorAll("button,input,select,textarea,[role=button],.more-list-item,summary")].filter(e => e.checkVisibility && e.checkVisibility()).map(e => e.tagName[0] + (e.id ? "#" + e.id : "") + (e.dataset && e.dataset.click ? "[dc=" + e.dataset.click + "]" : "") + "." + (typeof e.className === "string" ? e.className.split(" ")[0] : "") + ":" + (e.textContent || e.value || "").replace(/\s+/g," ").trim().slice(0, 25)));
      console.log("== after", id, "\n" + list.join("\n"));
    }
  } finally { await s.done("settingsx"); copy.stop(); }
})();
