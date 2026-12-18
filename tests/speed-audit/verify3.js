// Speed audit, coordinator's re-check: Home Edit mode "Select all" and opening the delete sheet, alone on the machine.
const R = require("./recorder");
(async () => {
  const copy = await R.startCopy({ agent: "verify3", copy: "owner", port: 4335 });
  const s = await R.open(copy);
  try {
    await s.start();
    await R.sleep(3000);
    await s.tap("#entries-edit-btn", "Home: Edit mode on");
    await s.tap("#entries-selectall-btn", "Home Edit: Select all");
    const n = await s.page.locator("#entries-delete-selected-btn").textContent().catch(() => "");
    console.log("delete button says:", n);
    await s.tap("#entries-delete-selected-btn", "Home Edit: Delete (n) — open the sheet");
    await s.tap("#entries-bulk-close", "Delete sheet: close");
    await s.tap("#entries-selectall-btn", "Home Edit: Select none");
    await s.tap("#entries-selectall-btn", "Home Edit: Select all (again)");
  } finally { const rows = await s.done("verify3"); copy.stop(); rows.forEach((r) => console.log(r.label.padEnd(40), "react", r.reactionMs, "ready", r.readyMs, "longest", r.longestTaskMs, "total frozen", r.longTotalMs, "calls", r.calls.filter(c=>!c.bg).map((c) => c.action + ":" + c.reads).join(","), r.failed || "")); }
})();
