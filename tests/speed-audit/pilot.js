// Speed audit pilot: a handful of taps, to check the recorder against the 21 Nov numbers.
const R = require("./recorder");
(async () => {
  const copy = await R.startCopy({ agent: "pilot", copy: process.env.COPY || "owner", port: 4339 });
  const s = await R.open(copy);
  try {
    await s.start();
    await s.reload();
    await s.tap('.nav-btn[data-screen="overview"]', "Tab: Overview");
    await s.tap('.nav-btn[data-screen="loans"]', "Tab: Loans");
    await s.tap('.nav-btn[data-screen="budgets"]', "Tab: Budgets");
    await s.tap('.nav-btn[data-screen="entries"]', "Tab: Home");
    await s.tap("#fab-new-entry", "Home: open the + form");
  } finally {
    const rows = await s.done();
    copy.stop();
    for (const r of rows) console.log(r.label.padEnd(26), "react", r.reactionMs, "ready", r.readyMs, "phone≈", r.phoneEstMs, "calls", r.calls.map((c) => `${c.action}${c.bg ? "(bg)" : ""}:${c.reads}r${c.repeated ? "!" + c.repeated : ""}`).join(" "), "long", r.longTasks, r.longestTaskMs, r.failed || "", r.errors || "", r.timedOut ? "TIMEOUT" : "");
  }
})();
