// Shared helpers of the overview sweep (guards: a tap is made only where the thing is on screen; what was missing is listed).
const R = require("../recorder");
function lib(s, copy) {
  const page = s.page;
  const skipped = [];
  const vis = async (sel) => (await page.locator(sel).filter({ visible: true }).count()) > 0;
  const L = (sel, n = 0) => (p) => p.locator(sel).filter({ visible: true }).nth(n);
  // taps only if visible, else remembers why not
  async function tap(sel, label, opts = {}) {
    if (!(await vis(sel))) { skipped.push(`${label} (${sel} not on screen)`); return null; }
    const row = await s.tap(L(sel, opts.nth || 0), label, opts);
    if (row && row.failed) { const f = `/tmp/ov-fail-${label.replace(/[^a-z0-9]+/gi, "_").slice(0, 40)}.png`; await page.screenshot({ path: f }).catch(() => {}); skipped.push(`FAILED ${label}: screenshot ${f}; covering: ` + await page.evaluate(() => [...document.querySelectorAll(".currency-modal-backdrop:not([hidden])")].map((e) => e.id).join(",") || "none")); }
    return row;
  }
  async function tab(name, label) {
    // what sits on top of the bottom bar? (a window left open would make every tab tap fail)
    const blocker = await page.evaluate(() => { const b = document.querySelector(".nav-btn"); const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return e && !e.closest(".nav-btn") && e.closest(".currency-modal-backdrop, #info-card") ? (e.id || e.className || e.tagName) + " in " + ((e.closest("[id]") || {}).id || "?") : ""; });
    if (blocker) { skipped.push(`before ${label}: bottom bar covered by ${blocker}; closed it`); const x = page.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").filter({ visible: true }).last(); if (await x.count()) await x.click({ timeout: 3000 }).catch(() => {}); else await page.touchscreen.tap(8, 8); await new Promise((r) => setTimeout(r, 500)); }
    return s.tap(`.nav-btn[data-screen="${name}"]`, label || `Tab: ${name}`);
  }
  const closeDrill = async (label = "Drill-down: close with ✕") => tap("#drilldown-modal-close", label);
  async function swipe(sel, dx, label) {
    return s.step(label, (p) => p.evaluate(({ sel, dx }) => {
      const el = document.querySelector(sel);
      const mk = (type, x) => { const t = new Touch({ identifier: 1, target: el, clientX: x, clientY: 300 }); return new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [t], changedTouches: [t], targetTouches: type === "touchend" ? [] : [t] }); };
      el.dispatchEvent(mk("touchstart", 200)); el.dispatchEvent(mk("touchend", 200 + dx));
    }, { sel, dx }));
  }
  // untimed housekeeping between flows: close any window left open
  async function clearSheets() {
    for (let i = 0; i < 4; i++) {
      const x = page.locator(".currency-modal-backdrop:not([hidden]) .currency-modal-close").filter({ visible: true }).last();
      if (!(await x.count())) return;
      skipped.push("(housekeeping: closed a window left open)");
      await x.click({ timeout: 3000 }).catch(() => {}); await new Promise((r) => setTimeout(r, 400));
    }
  }
  // untimed set-up between parts: the shared period goes back to this month (an earlier part may have left it on All time)
  const resetPeriod = () => page.evaluate(() => { periodType = "month"; periodAnchor = new Date(); renderPeriodSelector(); });
  return { resetPeriod, clearSheets, page, vis, L, tap, tab, closeDrill, swipe, skipped };
}
module.exports = { lib, R };
