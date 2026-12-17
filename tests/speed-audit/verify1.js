// Speed audit, coordinator's re-check of client-side findings (no server call, slow reaction).
const R = require("./recorder");
(async () => {
  const copy = await R.startCopy({ agent: "verify1", copy: "owner", port: 4337 });
  const s = await R.open(copy);
  const p = s.page;
  try {
    await s.start();
    await R.sleep(4000);
    for (let i = 0; i < 2; i++) {
      await s.tap("#entries-edit-btn", "Home: Edit mode on");
      await s.tap("#entries-done-btn", "Home: Edit mode Done");
    }
    await s.tap("#review-toggle", "Home: open Needs review");
    const cards = await p.locator("#review-list > *").count();
    console.log("waiting cards:", cards);
    await s.tap(() => p.locator("#review-list .review-item, #review-list > div").first(), "Needs review: tap first card");
    await s.tap(() => p.locator("#review-list .review-item, #review-list > div").nth(2), "Needs review: tap third card");
    // a CPU profile of one card tap
    const cdp = await s.ctx.newCDPSession(p);
    await cdp.send("Profiler.enable"); await cdp.send("Profiler.start");
    await s.tap(() => p.locator("#review-list .review-item, #review-list > div").nth(3), "Needs review: tap fourth card (profiled)");
    const { profile } = await cdp.send("Profiler.stop");
    const self = {};
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    const dt = profile.timeDeltas; const samples = profile.samples;
    samples.forEach((id, i) => { const n = byId.get(id); const k = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop().split("?")[0]}:${n.callFrame.lineNumber + 1}`; self[k] = (self[k] || 0) + (dt[i] || 0) / 1000; });
    Object.entries(self).sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, ms]) => console.log("  self", ms.toFixed(0).padStart(5), "ms", k));
  } finally { const rows = await s.done("verify1"); copy.stop(); rows.forEach((r) => console.log(r.label.padEnd(42), "react", r.reactionMs, "ready", r.readyMs, "long", r.longTasks, r.longestTaskMs, "calls", r.calls.filter(c=>!c.bg).map((c) => c.action).join(","))); }
})();
