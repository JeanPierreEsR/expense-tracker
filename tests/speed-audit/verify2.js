// Speed audit, coordinator's re-check: the screen freeze when ✓ is tapped on several waiting cards in a row.
const R = require("./recorder");
(async () => {
  const copy = await R.startCopy({ agent: "verify2", copy: "owner", port: 4336 });
  for (let i = 1; i <= 7; i++) await fetch(copy.base + "/__pending", { method: "POST", body: JSON.stringify({ description: "VQ rapid " + i, amount: 10 + i, category: "Groceries" }) });
  const s = await R.open(copy);
  const p = s.page;
  try {
    await s.start();
    await R.sleep(3000);
    await s.tap("#review-toggle", "Home: open Needs review");
    for (let i = 1; i <= 7; i++) {
      const card = p.locator("#review-list > *", { hasText: "VQ rapid " + i }).first();
      await s.tap(() => card.locator(".review-quick-confirm"), "Needs review: ✓ on card " + i);
    }
  } finally { const rows = await s.done("verify2"); copy.stop(); rows.forEach((r) => console.log(r.label.padEnd(36), "react", r.reactionMs, "ready", r.readyMs, "longest", r.longestTaskMs, "calls", r.calls.filter(c=>!c.bg).map((c) => c.action + ":" + c.reads).join(","), r.failed || "")); }
})();
