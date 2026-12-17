// Speed audit, area "form": the new-entry form ("+") and the same form when editing an entry.
//   COPY=owner|friend|empty (default all three)  STAGES=a,b (default all)  node tests/speed-audit/areas/form.js
const R = require("../recorder");
const sleep = R.sleep;
const COPIES = process.env.COPY ? process.env.COPY.split(",") : ["owner", "friend", "empty"];
const STAGES = process.env.STAGES ? process.env.STAGES.split(",") : null;
const PORT = 4321;
// a 1x1 made-up PNG for the receipt / bill photo inputs
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const TAB = (t) => `#entry-type-tabs .type-tab[data-type="${t}"]`;

function makeCtx(s, copyName) {
  const p = s.page;
  const log = (...a) => console.log(`[${copyName}]`, ...a);
  // timed taps that never stop the run: a failure is kept in the row (failed) and printed
  const T = async (target, label, opts) => { try { const r = await s.tap(target, label, opts); if (r.failed) log("FAILED", label, r.failed); return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const X = async (label, fn, opts) => { try { const r = await s.step(label, fn, opts); if (r.failed) log("FAILED", label, r.failed); return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const TY = async (target, text, label) => { try { const r = await s.type(target, text, label); if (r.failed) log("FAILED", label, r.failed); return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const PK = async (target, value, label) => { await sleep(500); try { const r = await s.pick(target, value, label); if (r.failed) { log("FAILED", label, r.failed); s.rows.pop(); await p.evaluate(([t, v]) => { const e = document.querySelector(t); if (e) { e.value = v; e.dispatchEvent(new Event("change", { bubbles: true })); } }, [target.split(" >>")[0], value]).catch(() => {}); } return r; } catch (e) { log("ERR", label, e.message.split("\n")[0]); } };
  const vis = (sel) => p.locator(sel).first().isVisible().catch(() => false);
  const cnt = (sel) => p.locator(sel).count();
  // quiet (not timed) set-up helpers
  const fill = async (sel, v) => { await p.locator(sel).first().fill(v); await p.locator(sel).first().dispatchEvent("change").catch(() => {}); };
  const optVal = (sel, i) => p.evaluate(([sel, i]) => { const o = [...document.querySelectorAll(sel + " option")].filter((x) => x.value && !x.value.startsWith("__")); return o[i] ? o[i].value : ""; }, [sel, i]);
  const optByText = (sel, re) => p.evaluate(([sel, re]) => { const o = [...document.querySelectorAll(sel + " option")].find((x) => new RegExp(re, "i").test(x.textContent)); return o ? o.value : ""; }, [sel, re]);
  const today = () => p.evaluate(() => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); });
  const anyOpen = () => p.evaluate(() => [...document.querySelectorAll(".currency-modal-backdrop")].filter((b) => !b.hidden && b.checkVisibility()).map((b) => b.id));
  const settleQuiet = async () => { await sleep(900); for (let i = 0; i < 40; i++) { const n = await p.evaluate(() => window.__audit.calls.filter((c) => c.end === null).length); if (!n) break; await sleep(300); } };

  // not timed: whatever is open goes away, back on Home
  const closeAll = async () => {
    for (let i = 0; i < 8; i++) {
      const open = await anyOpen();
      if (!open.length) break;
      if (await vis("#app-confirm-backdrop:not([hidden])")) { await p.evaluate(() => { const b = document.getElementById("app-confirm-back"); if (b) b.click(); }); await sleep(500); continue; }
      await p.evaluate(() => {
        const bs = [...document.querySelectorAll(".currency-modal-backdrop")].filter((b) => !b.hidden && b.checkVisibility());
        bs.sort((a, b) => (Number(getComputedStyle(a).zIndex) || 0) - (Number(getComputedStyle(b).zIndex) || 0));
        const top = bs[bs.length - 1], x = top && (top.querySelector(".currency-modal-close") || top.querySelector("[id$=close]"));
        if (x) x.click(); else if (top) top.hidden = true;
      });
      await sleep(500);
    }
    await p.evaluate(() => { [...document.querySelectorAll(".currency-modal-backdrop")].filter((b) => !b.hidden && b.id !== "app-confirm-backdrop").forEach((b) => { b.hidden = true; }); });
    await s.exitTutorial();
    await p.evaluate(() => document.querySelector('.nav-btn[data-screen="entries"]').click());
    await sleep(500);
  };
  // not timed: drop the draft so the next "+" opens clean
  const stage = async (name, fn) => {
    if (STAGES && !STAGES.includes(name)) return;
    const n0 = s.rows.length;
    try { await fn(); } catch (e) { log("STAGE ERR", name, e.stack.split("\n").slice(0, 3).join(" | ")); }
    try { await closeAll(); } catch (e) { log("closeAll ERR", e.message); }
    const rs = s.rows.slice(n0);
    log(`stage ${name}: ${rs.length} rows, failed ${rs.filter((r) => r.failed).length}, errors ${rs.filter((r) => r.errors).length}`);
  };

  const openPlus = async (label = "Home: open the + form") => {
    await closeAll();
    const r = await T("#fab-new-entry", label);
    await s.exitTutorial();
    // a draft comes back when "+" opens: start over (not timed here; the stage "draft" times it once)
    if (await vis("#draft-banner:not([hidden])")) { await p.evaluate(() => document.getElementById("draft-start-over-btn").click()); await sleep(500); }
    return r;
  };
  const pickCat = async (name, label) => { if (!(await vis("#category-picker:not([hidden])")) && (await vis("#change-category-btn"))) await p.evaluate(() => document.getElementById("change-category-btn").click()); await sleep(300); return T(`#category-picker .category-tile:has-text("${name}")`, label || `+ form: pick the ${name} category`); };
  const cancelPlus = async (label = "+ form: Cancel") => {
    await T("#cancel-new-entry-btn", label);
    await sleep(300);
    // "keep the draft?" style questions: answer with the first button, untimed
    if (await vis("#app-confirm-backdrop:not([hidden])")) { await T("#app-confirm-ok", label + " (discard the typed entry)"); }
  };
  const saveForm = async (label, sel = "#submit-btn") => {
    let r = await T(sel, label);
    // a question after Save (the trip's group, a repeated entry, a far-off rate…): answer yes (timed as its own row)
    for (let i = 0; i < 3; i++) {
      await sleep(250);
      if (!(await vis("#app-confirm-backdrop:not([hidden])"))) break;
      const q = await T("#app-confirm-ok", label + " — answer its question");
      r = q || r;
    }
    const msg = await p.evaluate(() => ["form-error", "split-error"].map((id) => { const e = document.getElementById(id); return e && e.checkVisibility() ? e.textContent.trim() : ""; }).filter(Boolean).join(" | ") + " " + (document.querySelector(".field-error:not([hidden])") ? document.querySelector(".field-error:not([hidden])").textContent : "")).catch(() => "");
    if (msg.trim() && r) { r.note = "save refused: " + msg.trim(); log("SAVE REFUSED", label, msg.trim()); }
    return r;
  };
  const waitIdle = settleQuiet;

  // the Refund window, wherever it was opened from (a shared purchase, or Refund… on an entry being edited): every control, then Save
  const refundSheet = async () => {
    await sleep(400);
    await T("#refund-when-tabs .type-tab[data-when=waiting]", "Refund: Not received yet tab");
    await X("Refund: type the expected-by date", async (pg) => { await pg.locator("#refund-expected-by").fill("2027-01-25"); await pg.locator("#refund-expected-by").dispatchEvent("input"); });
    await T("#refund-when-tabs .type-tab[data-when=received]", "Refund: Already received tab");
    await TY("#refund-amount", "1", "Refund: type the amount");
    await X("Refund: type the date", async (pg) => { await pg.locator("#refund-date").fill(await today()); await pg.locator("#refund-date").dispatchEvent("input"); });
    const to = await optVal("#refund-to", 0); if (to) await PK("#refund-to", to, "Refund: pick the account");
    if (await vis("#refund-divided:not([hidden])")) {
      await T("#refund-split-tabs .type-tab[data-mode=equal]", "Refund: split Equal");
      await T("#refund-split-tabs .type-tab[data-mode=percent]", "Refund: split %");
      await T("#refund-split-tabs .type-tab[data-mode=custom]", "Refund: split Custom");
      if (await cnt("#refund-split-rows input")) await TY("#refund-split-rows input >> nth=0", "1", "Refund: type a person's part");
      await T("#refund-split-tabs .type-tab[data-mode=like]", "Refund: split As bought");
    }
    await T("#refund-save", "Refund: Save");
    await sleep(500);
    await saveAnswer("Refund: Save");
  };
  const saveAnswer = async (label) => { for (let i = 0; i < 2; i++) { await sleep(250); if (!(await vis("#app-confirm-backdrop:not([hidden])"))) break; await T("#app-confirm-ok", label + " — answer its question"); } };
  return { refundSheet, saveAnswer, s, p, T, X, TY, PK, vis, cnt, fill, optVal, optByText, today, anyOpen, closeAll, stage, openPlus, pickCat, cancelPlus, saveForm, log, PNG, TAB, sleep, copyName, waitIdle };
}

async function sweep(copyName) {
  const copy = await R.startCopy({ agent: "form", copy: copyName, port: PORT });
  const s = await R.open(copy);
  const ctx = makeCtx(s, copyName);
  const { stage } = ctx;
  try {
    await s.start();
    await s.exitTutorial();
    await sleep(1500);
    const stages = require("./form-stages");
    for (const st of stages) await stage(st.name, () => st.run(ctx));
  } finally {
    const rows = await s.done("form-" + copyName);
    copy.stop();
    return rows;
  }
}

module.exports = { makeCtx };
if (require.main === module) (async () => {
  for (const c of COPIES) { try { await sweep(c); } catch (e) { console.log("SWEEP ERR", c, e.stack); } }
})();
