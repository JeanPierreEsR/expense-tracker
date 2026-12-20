// Round 2 sweep, lane LT: shared helpers (own file; copies ideas from areas/loans.js and areas/form.js).
const R = require("../recorder");
const sleep = R.sleep;
module.exports = function make(s, name) {
  const p = s.page;
  const log = (...a) => console.log(`[${name}]`, ...a);
  const vis = (sel) => p.locator(sel).first().isVisible().catch(() => false);
  const T = async (target, label, o) => { try { const r = await s.tap(target, label, o); if (r.failed) log("FAILED", label, r.failed); return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const TI = async (sel, label, o) => { if (await vis(sel)) return T(sel, label, o); log("skip (not on screen):", label); };
  const TY = async (t, text, label) => { try { const r = await s.type(t, text, label); if (r.failed) log("FAILED", label, r.failed); return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const PK = async (t, v, label) => { try { const r = await s.pick(t, v, label); if (r.failed) log("FAILED", label, r.failed); return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const X = async (label, fn, o) => { try { const r = await s.step(label, fn, o); if (r.failed) log("FAILED", label, r.failed); return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const opt = (sel, re) => p.evaluate(([sel, re]) => { const o = [...document.querySelectorAll(sel + " option")].find((x) => new RegExp(re, "i").test(x.textContent)); return o ? o.value : ""; }, [sel, re]);
  const optI = (sel, i) => p.evaluate(([sel, i]) => { const o = [...document.querySelectorAll(sel + " option")].filter((x) => x.value && !x.value.startsWith("__")); return o[i] ? o[i].value : ""; }, [sel, i]);
  const open = () => p.evaluate(() => [...document.querySelectorAll(".currency-modal-backdrop")].filter((b) => !b.hidden && b.checkVisibility()).map((b) => b.id));
  const nav = (n) => `.nav-btn[data-screen="${n}"]`;
  const look = async (label, root) => {
    if (!process.env.LOOK) return;
    const out = await p.evaluate((root) => {
      const v = (e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden";
      const bds = [...document.querySelectorAll(".currency-modal-backdrop")].filter((e) => !e.hidden && getComputedStyle(e).display !== "none");
      const top = bds[bds.length - 1];
      const scr = (root && document.querySelector(root)) || top || document.querySelector(".screen.active");
      return { open: bds.map((e) => e.id), rows: scr ? [...scr.querySelectorAll("button, select, input, textarea, [role=button], .loan-row, .loan-detail-row-main, .recurring-row, .balance-row")].filter(v).map((e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + "." + String(e.className).trim().split(/\s+/).slice(0, 2).join(".") + " :: " + String(e.innerText || e.value || "").slice(0, 40).replace(/\n/g, " ")) : [] };
    }, root || null);
    console.log("### " + label + " open=" + out.open.join(",")); console.log(out.rows.join("\n"));
  };
  // untimed: close everything open, back on a tab
  const closeAll = async (tab = "entries") => {
    for (let i = 0; i < 10; i++) {
      await s.exitTutorial();
      const o = await open();
      if (!o.length) break;
      await p.evaluate(() => {
        const ok = document.getElementById("app-confirm-backdrop");
        if (ok && !ok.hidden && ok.checkVisibility()) { const b = document.getElementById("app-confirm-back") || document.querySelector("#app-confirm-ok"); if (b) b.click(); return; }
        const bs = [...document.querySelectorAll(".currency-modal-backdrop")].filter((b) => !b.hidden && b.checkVisibility());
        bs.sort((a, b) => (Number(getComputedStyle(a).zIndex) || 0) - (Number(getComputedStyle(b).zIndex) || 0));
        const top = bs[bs.length - 1], x = top && (top.querySelector(".currency-modal-close") || top.querySelector("[id$=close],[id$=cancel],[id$=back]"));
        if (x) x.click(); else if (top) top.hidden = true;
      });
      await sleep(500);
    }
    await p.evaluate((t) => { const b = document.querySelector(`.nav-btn[data-screen="${t}"]`); if (b) b.click(); }, tab);
    await sleep(1800);
  };
  const stage = async (nm, tab, fn, only) => {
    if (only && !only.includes(nm)) return;
    const n0 = s.rows.length;
    try { await fn(); } catch (e) { log("STAGE ERR", nm, String(e.stack).split("\n").slice(0, 3).join(" | ")); }
    try { await closeAll(tab); } catch (e) { log("closeAll ERR", e.message); }
    const rs = s.rows.slice(n0);
    log(`stage ${nm}: ${rs.length} rows, failed ${rs.filter((r) => r.failed).length}`);
  };
  const byName = (n) => (pg) => pg.locator("#loans-owed-to-me-list .loan-row, #loans-i-owe-list .loan-row, #loans-settled-list .balance-row", { hasText: n }).first();
  const fill = async (sel, v) => { await p.locator(sel).first().fill(v); await p.locator(sel).first().dispatchEvent("change").catch(() => {}); };
  return { p, log, vis, T, TI, TY, PK, X, opt, optI, open, nav, look, closeAll, stage, byName, fill, sleep };
};
