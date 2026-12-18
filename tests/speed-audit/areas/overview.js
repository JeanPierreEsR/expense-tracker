// Speed audit sweep: AREA = overview (Overview tab, Projections tab, Budgets tab). COPY=owner|friend|empty (default: all three in turn).
const { lib, R } = require("./overview-lib");
(async () => {
  const copies = process.env.COPY ? [process.env.COPY] : ["owner", "friend", "empty"];
  const only = (process.env.PARTS || "ov,proj,bud").split(",");
  for (const name of copies) {
    const copy = await R.startCopy({ agent: "overview", copy: name, port: 4323 });
    const s = await R.open(copy);
    const h = lib(s, copy);
    try {
      await s.start();
      await s.reload();
      await s.exitTutorial();
      if (only.includes("ov")) await require("./overview-ov")(s, h, copy);
      if (only.includes("proj")) await require("./overview-proj")(s, h, copy);
      if (only.includes("bud")) await require("./overview-bud")(s, h, copy);
    } catch (e) { console.error("SWEEP ERROR", name, e); }
    finally {
      const rows = await s.done("overview-" + name);
      copy.stop();
      console.log(`${name}: ${rows.length} rows; skipped:\n  ` + h.skipped.join("\n  "));
      for (const r of rows) if (r.failed || r.errors || r.timedOut) console.log("  PROBLEM", r.label, r.failed || "", JSON.stringify(r.errors || ""), r.timedOut ? "TIMEOUT " + JSON.stringify(r.timedOut) : "");
    }
  }
})();
