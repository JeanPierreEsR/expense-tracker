// helpers shared by the gap-b scripts (gap agent B)
const R = require("../recorder");
const sleep = R.sleep;
const NAV = (n) => `.nav-btn[data-screen="${n}"]`;
function tools(s, note) {
  const p = s.page;
  const has = async (sel) => (await p.locator(sel + ":visible").count()) > 0;
  // tap the first visible match; skip with a note when nothing is on screen
  const T = async (sel, label, opts) => { if (await has(sel)) return s.tap((pg) => pg.locator(sel + ":visible").first(), label, opts); note("skipped (not visible): " + label + " [" + sel + "]"); return null; };
  const TF = (sel, label, opts) => T(sel, label, { force: true, ...opts });
  const closeSheets = async () => { for (let i = 0; i < 5; i++) { const x = p.locator(".currency-modal-close:visible").last(); if (await x.count()) { await x.click({ timeout: 2000, force: true }).catch(() => {}); await sleep(300); } else break; } };
  const yes = async (label) => { if (await has("#app-confirm-backdrop")) { await sleep(600); return s.tap((pg) => pg.locator("#app-confirm-ok:visible").first(), label, { force: true }); } note("no confirm window for " + label); return null; };
  const no = async (label) => { if (await has("#app-confirm-backdrop")) { await sleep(600); return s.tap((pg) => pg.locator("#app-confirm-back:visible").first(), label, { force: true }); } note("no confirm window for " + label); return null; };
  const more = async () => {
    await closeSheets();
    await s.tap(NAV("more"), "Tab bar: More"); await s.exitTutorial();
    for (let i = 0; i < 3 && !(await p.locator("#more-signout-btn:visible").count()); i++) {
      if (!(await p.locator(".back-btn:visible").count())) break;
      await s.tap((pg) => pg.locator(".back-btn:visible").first(), "(back to the More list)");
    }
  };
  const section = async (name, fn) => { try { await fn(); } catch (e) { note(`SECTION ${name} crashed: ${String(e.message).split("\n")[0]}`); } await closeSheets().catch(() => {}); };
  // the page is about to reload: hold every navigation so the old page (and its coverage) stays until s.done()
  const holdNavigation = async () => { await p.route("**/*", (r) => (r.request().isNavigationRequest() ? r.abort("aborted") : r.continue())); };
  return { p, has, T, TF, closeSheets, yes, no, more, section, holdNavigation };
}
module.exports = { R, sleep, NAV, tools };
