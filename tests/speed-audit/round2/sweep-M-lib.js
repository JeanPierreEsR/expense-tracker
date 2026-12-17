// Lane M helpers (round 2 sweep): a copy with the audit situations, and the small helpers the mydata area script uses.
const R = require("../recorder");
const sleep = R.sleep;
async function begin(tag, copyName, port, env = {}) {
  const copy = await R.startCopy({ agent: "r2-M", copy: copyName, port, env: Object.assign({ AUDIT_STATES: "1" }, env) });
  const s = await R.open(copy);
  const p = s.page;
  const V = (sel) => (pg) => pg.locator(sel).locator("visible=true").first();
  const vis = async (sel) => (await p.locator(sel).locator("visible=true").count()) > 0;
  const missing = [];
  const maybe = async (sel, label, opts) => { if (await vis(sel)) return s.tap(V(sel), label, opts); missing.push(label + " [" + sel + "]"); return null; };
  const tap = (sel, label, opts) => s.tap(V(sel), label, opts);
  const confirm = async (label) => { await sleep(700); if (await vis("#app-confirm-ok")) return s.tap(V("#app-confirm-ok"), label); missing.push(label); return null; };
  const upload = (file, label) => s.step(label, async (pg) => { await pg.locator("#statement-file-input").setInputFiles(file); });
  const goMore = async () => { await tap('.nav-btn[data-screen="more"]', "Tab: More"); };
  const home = async () => { await p.evaluate(() => { document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click()); }); await p.locator('.nav-btn[data-screen="entries"]').click().catch(() => {}); await sleep(900); };
  const openMyData = async () => { if (await vis("#screen-my-data")) return; await goMore(); for (let i = 0; i < 5 && !(await vis("#screen-my-data")) && !(await vis("#more-my-data-btn")); i++) { await p.locator(".screen:not([hidden]) .back-btn").first().click({ timeout: 3000 }).catch(() => {}); await sleep(500); } if (!(await vis("#screen-my-data"))) await tap("#more-my-data-btn", "More: open My data"); };
  const dump = async (scope) => { if (!process.env.DUMP) return; console.log("--- DUMP", scope, "\n" + (await p.evaluate((sel) => [...document.querySelectorAll(sel + " button, " + sel + " select, " + sel + " input, " + sel + " summary, " + sel + " [role=button], " + sel + " a")].filter((e) => e.checkVisibility && e.checkVisibility()).map((e) => e.tagName + "#" + e.id + "." + (typeof e.className === "string" ? e.className : "") + " " + (e.textContent || e.value || "").trim().replace(/\s+/g, " ").slice(0, 50)).join("\n"), scope))); };
  const shot = (n) => p.screenshot({ path: "/tmp/m-" + n + ".png", fullPage: false });
  const guard = async (name, fn) => { if (process.env.SECTIONS && !process.env.SECTIONS.split(",").includes(name)) return; try { await fn(); } catch (e) { console.error(`[M ${tag}] section ${name} stopped: ${String(e.message).split("\n")[0]}`); } };
  const unblock = async () => {
    for (let i = 0; i < 3 && (await vis(".tm-use[disabled]")); i++) {
      if (await vis(".tm-dord")) await s.tap(V(".tm-dord"), "Columns: say how dates are written");
      else if (await vis(".tm-vacct")) await s.pick(V(".tm-vacct"), { index: 1 }, "Columns: pick what to do with the account column");
      else if (await vis(".tm-account")) await s.pick(V(".tm-account"), { index: 1 }, "Columns: pick the account");
      else break;
      await sleep(400);
    }
  };
  const jobs = () => fetch(copy.base + "/__jobs", { method: "POST" }).then((r) => r.text());
  const fin = async () => {
    const rows = await s.done("r2-M-" + tag + "-" + (Date.now() % 100000));
    copy.stop();
    for (const r of rows) console.log(r.label.slice(0, 70).padEnd(70), "react", String(r.reactionMs).padStart(5), "ready", String(r.readyMs).padStart(6), "phone", String(r.phoneEstMs).padStart(6), "fg", r.fgCalls, "w", r.waves, "long", r.longestTaskMs, r.loadingSeen ? "L" : "", r.failed ? "FAILED " + r.failed : "", r.errors ? "ERR " + r.errors : "", r.timedOut ? "TIMEOUT" : "", r.calls.some(c => c.repeated) ? "REPEAT" : "");
    if (missing.length) console.log("NOT FOUND:\n  " + missing.join("\n  "));
  };
  return { copy, s, p, V, vis, maybe, tap, confirm, upload, goMore, home, openMyData, dump, shot, guard, unblock, jobs, fin, missing };
}
module.exports = { begin, R, sleep };
