// Lane H helper: opens a copy (owner, AUDIT_STATES) with the round-1 form helpers (makeCtx) and runs sections one by one.
const R = require("../recorder");
const { makeCtx } = require("../areas/form");
const sleep = R.sleep;
async function run({ port, tag, copyName = "owner", env = {}, open = {}, sections, after }) {
  const copy = await R.startCopy({ agent: "r2-H", copy: copyName, port, env: { AUDIT_STATES: "1", ...env } });
  const s = await R.open(copy, open);
  const c = makeCtx(s, copyName);
  c.copy = copy;
  c.nav = (n, label) => c.T(`.nav-btn[data-screen="${n}"]`, label);
  c.shot = (n) => Promise.race([s.page.screenshot({ path: `/tmp/r2H-${tag}-${n}.png` }).catch(() => {}), sleep(4000)]);
  const only = (process.env.ONLY || "").split(",").filter(Boolean);
  try {
    await s.start();
    await s.exitTutorial();
    await sleep(1500);
    if (after) { try { await after(c); } catch (e) { console.log("after ERR", e.message.split("\n")[0]); } }
    else await s.page.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click())).catch(() => {});
    for (const [name, fn] of Object.entries(sections)) {
      if (only.length && !only.includes(name)) continue;
      const n0 = s.rows.length;
      let timedOut = false;
      try { await Promise.race([fn(c), new Promise((_, rej) => setTimeout(() => { timedOut = true; rej(new Error("SECTION TIMEOUT")); }, Number(process.env.SECTION_MS || 150000)))]); } catch (e) { console.log(`[${tag}] SECTION ERR ${name}:`, e.stack.split("\n").slice(0, 3).join(" | ")); await c.shot("err-" + name); }
      if (timedOut) { console.log(`[${tag}] ${name}: timed out, stopping`); break; }
      try { await c.closeAll(); } catch (e) { console.log("closeAll ERR", e.message); }
      const rs = s.rows.slice(n0);
      console.log(`[${tag}] ${name}: ${rs.length} rows, failed ${rs.filter((r) => r.failed).length}: ${rs.filter((r) => r.failed).map((r) => r.label).join(" ; ")}`);
    }
  } finally {
    await s.done(`r2-H-${tag}-${Date.now()}`.slice(0, 80));
    copy.stop();
  }
}
module.exports = { run, sleep };
