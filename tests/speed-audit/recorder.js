// Speed audit (2026-12-16): the one shared way to time a tap. Every area script uses it, so every row means the same thing.
//
//   const R = require("./recorder");
//   const copy = await R.startCopy({ agent: "home", copy: "owner", port: 4320 });   // its own test server, its own log
//   const s = await R.open(copy);                                                     // a phone-sized, 4x-slowed browser on it
//   await s.tap("#add-btn", "Home: open the + form");                                 // one row per tap
//   await s.tap(page => page.locator(".entry-row").first(), "Home: open an entry");  // or a function returning a locator
//   await s.pick("#cat-select", "Groceries", "+ form: pick a category");             // a <select>
//   await s.type("#amount", "12.50", "+ form: type an amount");                       // typing (times the input handlers)
//   await s.done();                                                                   // saves the rows and the code-coverage file
//
// Copies: "owner" (≈7,000 entries, Business on), "friend" (FRIEND_COPY=1, same data), "empty" (EMPTY=1 FRIEND_COPY=1 SKIP_WELCOME=1).
// Every server call waits SLOW_FIXED (300 ms) so calls made one after the other show as separate "waves"; the phone estimate
// replaces each wave with what that call costs on the owner's phone (fitted to his Performance log of 2026-12-16).
const fs = require("fs");
const path = require("path");
const os = require("os");
const net = require("net");
const { spawn } = require("child_process");
const req = (m) => { try { return require(m); } catch (e) { return require(path.join(os.homedir(), ".expense-tracker-tools/node_modules", m)); } };
const { chromium } = req("playwright");

const ROOT = path.join(__dirname, "..", "..");
const OUT = process.env.AUDIT_OUT || path.join(__dirname, "out");   // AUDIT_OUT: another folder (a trial run)
const FIXED_MS = 300;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Calls the app makes on its own timers: reported, but not blamed on the tap they happen to fall into.
const BACKGROUND = new Set(["checkAlertsNow", "checkEmailsNow", "syncEntrySearchIndex", "reportPerf", "reportBankSample", "pingSession", "getVersion"]);

// Owner's phone, 2026-12-16 log: every call is a cold start; total minus server time is 2.8–5 s (median ≈ 3.5 s). A whole-sheet
// read costs ≈ 0.2 s plus its size (Entries, ≈ 250,000 cells: ≈ 1.2 s read + 0.6 s turning rows into objects).
function phoneCallMs(c) {
  if (!c) return 3500;
  return 3500 + 200 * (c.reads || 0) + 0.007 * (c.cells || 0) + 30 * (c.writes || 0);
}

function freePort(want) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once("error", () => resolve(freePort(0)));
    s.listen(want || 0, () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

// Several agents sweep at once on one Mac (10 cores, 16 GB): at most SLOTS test copies + browsers run together, or the timings
// of each would be skewed by the others. A slot is a folder in the temp dir holding the owner's pid; a dead owner's slot is taken over.
const SLOTS = Number(process.env.AUDIT_SLOTS || 4);
const SLOT_DIR = path.join(os.tmpdir(), "speed-audit-slots");
let mySlot = null;
async function takeSlot(agent) {
  fs.mkdirSync(SLOT_DIR, { recursive: true });
  for (let waited = 0; ; waited++) {
    for (let i = 0; i < SLOTS; i++) {
      const d = path.join(SLOT_DIR, "slot" + i);
      try { fs.mkdirSync(d); fs.writeFileSync(path.join(d, "pid"), `${process.pid} ${agent}`); return d; } catch (e) { /* taken */ }
      try { const pid = Number(fs.readFileSync(path.join(d, "pid"), "utf8").split(" ")[0]); process.kill(pid, 0); } catch (e) {
        if (e.code === "ESRCH") { fs.rmSync(d, { recursive: true, force: true }); i--; }
      }
    }
    if (waited % 20 === 0) console.error(`[speed-audit] ${agent}: waiting for a free slot (${SLOTS} copies already running)…`);
    await sleep(3000);
  }
}
function freeSlot() { if (mySlot) { fs.rmSync(mySlot, { recursive: true, force: true }); mySlot = null; } }
process.on("exit", freeSlot);
process.on("SIGINT", () => { freeSlot(); process.exit(130); });
process.on("SIGTERM", () => { freeSlot(); process.exit(143); });

async function startCopy({ agent, copy = "owner", port, env = {} }) {
  if (!mySlot) mySlot = await takeSlot(agent);
  if (port && (port === 4310 || port === 4311)) throw new Error("4310/4311 are the owner's phone test copies — never use them");
  port = await freePort(port);
  fs.mkdirSync(OUT, { recursive: true });
  const log = path.join(OUT, `server-${agent}-${copy}.jsonl`);
  fs.writeFileSync(log, "");
  const copyEnv = copy === "empty" ? { EMPTY: "1", FRIEND_COPY: "1", SKIP_WELCOME: "1" } : copy === "friend" ? { FRIEND_COPY: "1", SKIP_WELCOME: "1" } : { SKIP_WELCOME: "1" };
  const child = spawn(process.execPath, [path.join(ROOT, "tests/harness/server.js")], {
    env: { ...process.env, SLOW: "", PORT: String(port), SLOW_FIXED: String(FIXED_MS), AUDIT_LOG: log, LIVE_VERSION: "", ...copyEnv, ...env },
    stdio: ["ignore", "ignore", "pipe"]
  });
  let stderr = "";
  child.stderr.on("data", (d) => { stderr += d; if (stderr.length > 20000) stderr = stderr.slice(-10000); });
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 150; i++) { try { await fetch(base + "/login", { redirect: "manual" }); break; } catch (e) { await sleep(200); } }
  return { agent, copy, port, base, log, child, stop: () => { child.kill(); freeSlot(); }, reset: () => fetch(base + "/__reset", { method: "POST" }), stderr: () => stderr };
}

// Runs in the page before the app: counts calls, long tasks and DOM changes, without reading any layout.
const PAGE_PROBE = () => {
  const A = (window.__audit = { calls: [], seq: 0, inflight: 0, lastMut: 0, firstMutAfter: null, mark: 0, long: [] });
  const of = window.fetch;
  window.fetch = function (url, opts) {
    const u = String(url && url.url ? url.url : url);
    let action = null;
    if (opts && typeof opts.body === "string" && opts.body[0] === "{") { try { action = JSON.parse(opts.body).action; } catch (e) { /* ignore */ } }
    if (!action) return of.apply(this, arguments);
    const c = { action, start: performance.now(), end: null, n: ++A.seq };
    A.calls.push(c); A.inflight++;
    const p = of.apply(this, arguments);
    p.then(() => {}, () => {}).finally(() => { c.end = performance.now(); A.inflight--; });
    return p;
  };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) A.long.push([e.startTime, e.duration]); }).observe({ type: "longtask", buffered: true });
  } catch (e) { /* not supported */ }
  const desc = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return e ? e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "") : "?"; };
  // bubbles that follow their field, the tutorial overlay and toasts change all the time: they never mean "still drawing"
  const MOVING = ".pop-tip, .spot-root, #app-toast, #info-card, svg animate, .tour-scene";
  const mo = new MutationObserver((all) => {
    const recs = all.filter((r) => { const e = r.target.nodeType === 1 ? r.target : r.target.parentElement; return !(e && e.closest && e.closest(MOVING)); });
    if (!recs.length) return;
    const t = performance.now(); A.lastMut = t; A.lastMutWhat = desc(recs[recs.length - 1].target); if (A.firstMutAfter === null && t >= A.mark) A.firstMutAfter = t;
  });
  const start = () => mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  if (document.documentElement) start(); else document.addEventListener("DOMContentLoaded", start);
};

async function open(copy, { lang = "en", width = 390, height = 844, cpu = 4, coverage = true, headless = true, teach = false } = {}) {
  const browser = await chromium.launch({ headless });
  const ctx = await browser.newContext({ viewport: { width, height }, screen: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    locale: lang === "es" ? "es-PE" : "en-US" });
  await ctx.addInitScript(PAGE_PROBE);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { errors.push("phone dialog: " + d.message().slice(0, 80)); d.dismiss().catch(() => {}); });
  const cdp = await ctx.newCDPSession(page);
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  // Code coverage straight from V8, taken after EVERY row: a page load (the app reloading itself, s.reload) throws away the counts of
  // the earlier load (found in round 2: whole screens tapped before a reload read as never run), so each snapshot is kept as it comes.
  // takePreciseCoverage resets the counters, so the snapshots add up to the whole run.
  const covSnaps = [];
  const takeCoverage = async () => {
    if (!coverage) return;
    try {
      const r = await cdp.send("Profiler.takePreciseCoverage");
      const keep = r.result.filter((c) => /\/[a-z\-]+\.js(\?|$)/.test(c.url) && !/playwright/.test(c.url))
        .map((c) => ({ file: c.url.split("/").pop().split("?")[0], url: c.url, functions: c.functions.map((fn) => ({ name: fn.functionName, ranges: fn.ranges })) }))   // all of them: an uncalled one's count-0 range is what says "not run"
        .filter((c) => c.functions.some((fn) => fn.ranges.some((x) => x.count > 0)));   // a snapshot where nothing of the file ran adds nothing
      covSnaps.push(...keep);
    } catch (e) { /* the page is between loads: the next snapshot gets it */ }
  };
  if (coverage) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true }); }
  // teach: false (default) = the day's teaching budget is already spent, so no unasked bubble, card or offer appears mid-sweep
  // (the tutorials agent runs with teach: true). Real tutorials that start by themselves still can: close them with s.exitTutorial().
  if (!teach) await ctx.addInitScript(() => {
    try {
      const n = new Date(), day = n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0");
      localStorage.setItem("teachToday", JSON.stringify({ day, keys: ["audit1", "audit2", "audit3"], last: Date.now(), visit: -1, open: false }));
      localStorage.setItem("tipCardsToday", JSON.stringify({ day, keys: ["audit1", "audit2"], open: false }));
    } catch (e) { /* ignore */ }
  });
  if (lang === "es") await ctx.addInitScript(() => { try { localStorage.setItem("lang", "es"); } catch (e) {} });
  const rows = [];
  const s = { page, ctx, browser, copy, rows, errors, lang };

  // Waits until the screen is settled: no call on its way, no DOM change for 600 ms, no "Loading…" showing. Max 45 s.
  async function settle(t0, maxMs = 45000) {
    const deadline = Date.now() + maxMs;
    let loadingSeen = false, why = "";
    while (Date.now() < deadline) {
      await sleep(150);
      const st = await page.evaluate(() => ({ now: performance.now(), inflight: window.__audit ? window.__audit.calls.filter((c) => c.end === null).map((c) => c.action) : [], lastMut: window.__audit ? window.__audit.lastMut : 0, what: window.__audit && window.__audit.lastMutWhat })).catch(() => null);
      if (!st) continue;
      if (st.inflight.length) { why = "waiting for " + st.inflight.join(","); continue; }
      if (st.now - st.lastMut < 600) { why = "screen keeps changing: " + st.what; continue; }
      const loading = await page.evaluate(() => {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => /Loading…|Cargando…|One moment…|Un momento…/.test(n.data) ? 1 : 3 });
        for (let n = w.nextNode(); n; n = w.nextNode()) { const el = n.parentElement; if (el && el.checkVisibility && el.checkVisibility()) return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + "." + el.className; }
        return "";
      }).catch(() => "");
      if (loading) { loadingSeen = true; why = "Loading… still showing in " + loading; continue; }
      return { timedOut: false, loadingSeen };
    }
    return { timedOut: true, loadingSeen, why };
  }

  async function measure(label, action, opts = {}) {
    const errBefore = errors.length;
    const t0 = opts.fromPageStart ? { now: 0, n: 0, long: 0 } : await page.evaluate(() => { const A = window.__audit; A.mark = performance.now(); A.firstMutAfter = null; return { now: A.mark, n: A.seq, long: A.long.length }; });
    const logLines0 = fs.readFileSync(copy.log, "utf8").split("\n").filter(Boolean).length;
    let failed = null;
    try { await action(); } catch (e) { failed = String(e.message).split("\n")[0].slice(0, 160); }
    const st = failed ? { timedOut: false } : await settle(t0.now, opts.maxMs);
    const res = await page.evaluate((t0) => {
      const A = window.__audit;
      return { now: A.lastMut, first: A.firstMutAfter, calls: A.calls.filter((c) => c.n > t0.n).map((c) => ({ action: c.action, start: c.start - t0.now, end: c.end === null ? null : c.end - t0.now })),
        long: A.long.slice(t0.long).map(([s, d]) => d) };
    }, t0).catch(() => ({ now: 0, first: null, calls: [], long: [] }));
    const server = fs.readFileSync(copy.log, "utf8").split("\n").filter(Boolean).slice(logLines0).map((l) => JSON.parse(l));
    // match each call to its server line, in order, by action name
    const pool = server.slice();
    const calls = res.calls.map((c) => {
      const i = pool.findIndex((x) => x.action === c.action);
      const sv = i >= 0 ? pool.splice(i, 1)[0] : null;
      const rep = sv ? Object.entries(sv.bySheet || {}).filter(([k, n]) => n > 1 && !/\(1 row\)$/.test(k)).map(([k, n]) => `${k}×${n}`) : [];
      return { ...c, background: BACKGROUND.has(c.action), reads: sv ? sv.reads : null, cells: sv ? sv.cells : null, writes: sv ? sv.writes : null, repeated: rep, ok: sv ? sv.ok : null };
    });
    // waves: calls of the tap (not background) that ran one after the other
    const fg = calls.filter((c) => !c.background).sort((a, b) => a.start - b.start);
    const waves = [];
    for (const c of fg) { const w = waves[waves.length - 1]; if (w && c.start < w.end) { w.calls.push(c); w.end = Math.max(w.end, c.end || w.end); } else waves.push({ start: c.start, end: c.end || c.start, calls: [c] }); }
    const readyMs = Math.max(0, (res.now || 0) - t0.now);
    const wavesMeasured = waves.reduce((s, w) => s + (w.end - w.start), 0);
    const wavesPhone = waves.reduce((s, w) => s + Math.max(...w.calls.map(phoneCallMs)), 0);
    const row = {
      label, area: opts.area || copy.agent, copy: copy.copy, lang,
      reactionMs: res.first === null ? null : Math.round(res.first - t0.now),
      readyMs: Math.round(readyMs),
      phoneEstMs: Math.round(Math.max(0, readyMs - wavesMeasured) + wavesPhone),
      calls: calls.map((c) => ({ action: c.action, bg: c.background || undefined, reads: c.reads, cells: c.cells, writes: c.writes, repeated: c.repeated.length ? c.repeated : undefined, ok: c.ok === false ? false : undefined })),
      fgCalls: fg.length, waves: waves.length,
      longTasks: res.long.length, longestTaskMs: Math.round(Math.max(0, ...res.long)), longTotalMs: Math.round(res.long.reduce((a, b) => a + b, 0)),
      loadingSeen: st.loadingSeen || undefined, timedOut: st.timedOut ? (st.why || true) : undefined, failed: failed || undefined,
      errors: errors.length > errBefore ? errors.slice(errBefore) : undefined,
      note: opts.note
    };
    rows.push(row);
    await takeCoverage();
    if (process.env.AUDIT_VERBOSE) console.log(JSON.stringify(row));
    return row;
  }

  const loc = (target) => typeof target === "function" ? target(page) : page.locator(target).first();
  // A real tap where it can be (touch): Playwright's tap needs the thing visible; falls back to a click.
  s.tap = (target, label, opts = {}) => measure(label, async () => {
    const l = loc(target);
    await l.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
    try { await l.tap({ timeout: opts.timeout || 8000 }); } catch (e) { await l.click({ timeout: 4000, force: !!opts.force }); }
  }, opts);
  s.pick = (target, value, label, opts = {}) => measure(label, () => loc(target).selectOption(value, { timeout: 8000 }), opts);
  s.type = (target, text, label, opts = {}) => measure(label, async () => { const l = loc(target); await l.fill("", { timeout: 8000 }); await l.pressSequentially(text, { delay: 30 }); }, opts);
  s.check = (target, label, opts = {}) => measure(label, () => loc(target).setChecked(opts.value !== false, { timeout: 8000 }), opts);
  s.press = (key, label, opts = {}) => measure(label, () => page.keyboard.press(key), opts);
  // A tutorial that started by itself: press its Exit (not timed). Returns true if there was one.
  s.exitTutorial = async () => { const x = page.locator(".spot-exit:visible").first(); if (await x.count()) { await x.click({ timeout: 3000 }).catch(() => {}); await sleep(400); return true; } return false; };
  s.step = (label, fn, opts = {}) => measure(label, () => fn(page), opts);   // anything else (a swipe, a file upload…)
  // A tap that reloads the app (sign out, language, main currency, date order) would lose the page's record and its coverage:
  // holdReload() makes every page load fail quietly, so the tap is timed up to the moment it asks for the reload (round 2).
  const blockNav = (r) => (r.request().isNavigationRequest() ? r.abort("aborted") : r.continue());
  s.holdReload = () => page.route("**/*", blockNav);
  s.releaseReload = () => page.unroute("**/*", blockNav);
  // Opens the app (sign-in page, then Home) and times it as its own row.
  // Opens the app (sign-in page, then the app) and times it from the app page's own start.
  s.start = async (label = "Open the app (first time on this phone)") => {
    await page.goto(copy.base + "/login");
    await page.waitForURL((u) => !/\/login/.test(u.pathname), { waitUntil: "commit", timeout: 20000 });
    await page.waitForFunction(() => !!window.__audit, null, { timeout: 20000 });
    return measure(label, async () => {}, { maxMs: 60000, fromPageStart: true });
  };
  s.reload = async (label = "Reopen the app (saved copy on the phone)") => {
    await page.reload({ waitUntil: "commit" });
    await page.waitForFunction(() => !!window.__audit, null, { timeout: 20000 });
    return measure(label, async () => {}, { maxMs: 60000, fromPageStart: true });
  };
  s.done = async (name) => {
    const tag = name || `${copy.agent}-${copy.copy}-${lang}`;
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `rows-${tag}.json`), JSON.stringify(rows, null, 1));
    if (coverage) {
      await takeCoverage();
      // one file per run: a partial re-run must never erase the coverage of an earlier, fuller one
      fs.writeFileSync(path.join(OUT, `coverage-${tag}-${Date.now()}.json`), JSON.stringify(covSnaps.map(({ file, functions }) => ({ file, functions }))));
      // the files as served (offsets in the coverage are on these)
      fs.mkdirSync(path.join(OUT, "served"), { recursive: true });
      const urls = new Map(covSnaps.map((c) => [c.file, c.url]));
      for (const [f, url] of urls) {
        if (!/^[a-z\-]+\.js$/.test(f) || fs.existsSync(path.join(OUT, "served", f))) continue;
        try { fs.writeFileSync(path.join(OUT, "served", f), await (await fetch(url)).text()); } catch (e) { /* next run */ }
      }
    }
    await browser.close().catch(() => {});
    return rows;
  };
  return s;
}

module.exports = { startCopy, open, phoneCallMs, OUT, sleep, BACKGROUND };
