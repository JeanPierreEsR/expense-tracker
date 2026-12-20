// Loading-status sweep (owner, 2026-12-18): adds to every recorder row WHEN a loading status showed and went, so a tap that waits
// for the server with nothing on screen (or whose "Saving…" goes before the screen is done) can be listed.
// The audit's recorder.js is left untouched: this file is preloaded and wraps recorder.open, so the area scripts run as they are:
//   AUDIT_OUT=tests/speed-audit/out-loading node -r ./tests/speed-audit/loading-probe.js tests/speed-audit/areas/home.js
// Row fields added: statusFirstMs (tap → first status on screen), statusGoneMs (tap → last status gone), statusWhat (its words),
// fgLastEndMs (tap → the tap's own last server call answered), lastChangeMs (tap → last change on screen outside the statuses).
const R = require("./recorder");

// What counts as a loading status: words of progress ending in "…", the amber "waiting" bar, and the app's loading looks.
const PAGE_STATUS = () => {
  if (window.__ls) return;
  const WORDS = /(Loading|Saving|Updating|Checking|Deleting|Removing|Undoing|Turning it (on|off)|Switching|Signing in|Setting up|Sending|Searching|Reading|Preparing|Reopening|Reloading|Working out|Showing again|Adding|One moment|Starting|Confirming|Discarding|Moving|Joining|Applying|Recording|Calculating|Waiting for (the )?connection|Changing|Restoring|Linking|Looking up|Stopping|Revisando|Buscando)[^…]{0,40}…|waiting for the connection/i;
  const LOOKS = ".stmt-spinner, .stmt-loading, .overview-stale, .ov-loading, .overview-loading, .first-loading, .sheet-loading, .reassign-loading, .entry-loading, .stmt-opening, .is-loading, [aria-busy=true], #save-waiting-banner:not([hidden])";
  const L = (window.__ls = { mark: 0, first: null, gone: null, on: false, what: "", lastChange: 0, lastWhere: "" });
  const vis = (el) => !!el && (!el.checkVisibility || el.checkVisibility());
  const statusNow = () => {
    for (const el of document.querySelectorAll(LOOKS)) if (vis(el)) return "look:" + (el.id || el.className.split(" ")[0]);
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => WORDS.test(n.data) ? 1 : 3 });
    for (let n = w.nextNode(); n; n = w.nextNode()) if (vis(n.parentElement)) return n.data.trim().slice(0, 40);
    for (const b of document.querySelectorAll("button:disabled")) if (WORDS.test(b.textContent) && vis(b)) return b.textContent.trim().slice(0, 40);
    return "";
  };
  let queued = false;
  const check = () => {
    queued = false;
    if (!L.mark) return;
    const t = performance.now() - L.mark, s = statusNow();
    if (s && !L.on) { L.on = true; if (L.first === null) { L.first = t; L.what = s; } }
    if (!s && L.on) { L.on = false; L.gone = t; }
  };
  const IGNORE = ".pop-tip, .spot-root, #info-card, svg animate, .tour-scene";
  const mo = new MutationObserver((recs) => {
    if (!L.mark) return;
    // only what the person can see: a screen or list redrawn while hidden behind another is not "the screen changing"
    let where = "";
    const real = recs.some((r) => {
      const e = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (!e || !e.closest || e.closest(IGNORE) || WORDS.test(e.textContent ? e.textContent.slice(0, 200) : "")) return false;
      const shown = vis(e) || (r.type === "attributes" && e.parentElement && vis(e.parentElement)) || [...r.removedNodes].length && vis(e);
      if (shown) { const h = e.closest("[id]"); where = h ? h.id : e.tagName; }
      return shown;
    });
    if (real) { L.lastChange = performance.now() - L.mark; L.lastWhere = where; }
    if (!queued) { queued = true; requestAnimationFrame(check); }
  });
  const go = () => mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  if (document.documentElement) go(); else document.addEventListener("DOMContentLoaded", go);
  // a status that only ever shows between two DOM changes is still caught: a light timer looks too while a tap is being followed
  setInterval(() => { if (L.mark && !queued) check(); }, 50);
};

const realOpen = R.open;
R.open = async function (copy, opts) {
  const s = await realOpen(copy, opts);
  await s.ctx.addInitScript(PAGE_STATUS);
  await s.page.evaluate(PAGE_STATUS).catch(() => {});
  const wrap = (name) => {
    const fn = s[name];
    if (typeof fn !== "function") return;
    s[name] = async (...args) => {
      const mark = await s.page.evaluate(() => {
        const L = window.__ls; if (!L) return null;
        L.mark = performance.now(); L.first = null; L.gone = null; L.what = ""; L.lastChange = 0; L.lastWhere = "";
        L.on = false;
        return { seq: window.__audit ? window.__audit.seq : 0, at: L.mark };
      }).catch(() => null);
      const row = await fn(...args);
      if (row && mark) {
        const st = await s.page.evaluate((m) => {
          const L = window.__ls, A = window.__audit;
          if (!L || L.mark !== m.at) return null;   // the page reloaded: nothing to say
          const bg = new Set(["checkAlertsNow", "checkEmailsNow", "syncEntrySearchIndex", "reportPerf", "reportBankSample", "pingSession", "getVersion"]);
          const own = A ? A.calls.filter((c) => c.n > m.seq && !bg.has(c.action)) : [];
          const ends = own.map((c) => (c.end === null ? Infinity : c.end - m.at));
          return { first: L.first, gone: L.on ? null : L.gone, stillOn: L.on, what: L.what, lastChange: L.lastChange, lastWhere: L.lastWhere, fgLastEnd: ends.length ? Math.max(...ends) : null };
        }, mark).catch(() => null);
        if (st) Object.assign(row, {
          statusFirstMs: st.first === null ? null : Math.round(st.first), statusGoneMs: st.gone === null ? null : Math.round(st.gone),
          statusStillOn: st.stillOn || undefined, statusWhat: st.what || undefined,
          lastChangeMs: Math.round(st.lastChange), lastWhere: st.lastWhere || undefined, fgLastEndMs: st.fgLastEnd === null ? null : Math.round(st.fgLastEnd)
        });
      }
      return row;
    };
  };
  ["tap", "pick", "type", "check", "press", "step"].forEach(wrap);
  return s;
};
module.exports = R;
