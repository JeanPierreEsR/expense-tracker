// The app opens without internet, checked in a real browser (docs/sw.js; owner, 2026-12-21).
//   node tests/harness/offline-check.js        (ONLY=figures runs just the last known figures; needs Playwright, like the screen-fit check: tests/README.md)
// A small "internet" stands between the browser and the test server: it can be cut, made silent, or given a newer version of the app,
// and it serves a pretend friends' copy at /stable/. Made-up data only.
const http = require("http");
const os = require("os");
const net = require("net");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

const TOOLS = process.env.SCREEN_FIT_DIR || path.join(os.homedir(), ".expense-tracker-tools");
const { chromium } = require(require.resolve("playwright", { paths: [__dirname, TOOLS] }));
const REAL = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "docs", "version.json"), "utf8")).version;
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const wire = { mode: "on", version: REAL, off: false, held: [] };
function internet(port, back) {
  return http.createServer((req, res) => {
    if (wire.mode === "cut") { req.socket.destroy(); return; }
    if (wire.mode === "weak" && req.method === "POST") { req.socket.destroy(); return; }   // our site answers, the server's calls get lost
    if (wire.mode === "silent") { wire.held.push(req.socket); return; }
    const stable = req.url.startsWith("/stable/");
    const url = stable ? req.url.slice("/stable".length) : req.url;
    const headers = { ...req.headers }; delete headers["accept-encoding"];
    const out = http.request({ port: back, path: url, method: req.method, headers }, (r) => {
      const parts = [];
      r.on("data", (c) => parts.push(c));
      r.on("end", () => {
        let body = Buffer.concat(parts);
        const p = url.split("?")[0];
        if (p === "/" || p === "/index.html" || p === "/version.json") body = Buffer.from(body.toString().split(REAL).join(wire.version));
        if (stable && (p === "/" || p === "/index.html")) body = Buffer.from(body.toString().replace('name="app-channel" content="live"', 'name="app-channel" content="stable"'));
        // The friends' switch leaves localhost alone; here it must act as on the real site.
        if (p === "/" || p === "/index.html") body = Buffer.from(body.toString().replace("var local = ", "var local = false && "));
        if (p === "/sw.js" && wire.off) body = Buffer.from(body.toString().replace("const OFF = false;", "const OFF = true;"));
        const h = { ...r.headers }; delete h["content-length"]; delete h["transfer-encoding"];
        res.writeHead(r.statusCode, h); res.end(body);
      });
    });
    out.on("error", () => req.socket.destroy());
    req.pipe(out);
  }).listen(port);
}

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "✔" : "✖"} ${what}`); if (!ok) failed++; };

(async () => {
  const back = await freePort(), port = await freePort();
  const server = spawn(process.execPath, [path.join(__dirname, "server.js")], { env: { ...process.env, PORT: String(back) }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { await fetch(`http://localhost:${back}/__info`); break; } catch (e) { await sleep(200); } }
  const front = internet(port, back);
  const site = `http://localhost:${port}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "offline-check-"));
  const ctx = await chromium.launchPersistentContext(profile, { viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => localStorage.setItem("etOfflineCopy", "on"));   // on a test copy the helper is off unless asked
  // The phone's ordinary temporary copy must not help: only the kept copy counts.
  const forget = async (page) => { const c = await ctx.newCDPSession(page); await c.send("Network.clearBrowserCache"); };
  const open = async (url, wait = 20000) => {
    const page = await ctx.newPage();
    page.errors = [];
    page.on("pageerror", (e) => page.errors.push(e.message));
    await forget(page);
    const t = Date.now();
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: wait });
      await page.waitForFunction(() => { const a = document.getElementById("app"); return a && !a.hidden && document.querySelector("#entry-list")?.children.length > 0; }, null, { timeout: wait });
      page.opened = true;
    } catch (e) { page.opened = false; page.why = e.message.split("\n")[0]; }
    page.ms = Date.now() - t;
    page.version = await page.evaluate(() => document.querySelector('script[src^="app.js"]')?.getAttribute("src").split("?v=")[1] || "").catch(() => "");
    return page;
  };
  const copies = (page) => page.evaluate(async () => {
    const out = [];
    for (const n of await caches.keys()) if (n.includes(" copy ")) { const k = await (await caches.open(n)).keys(); if (k.some((r) => r.url.endsWith("__complete"))) out.push(n.split(" copy ")[1].trim() + " · " + k.length); }
    return out;
  });
  const waitCopy = async (page, version) => { for (let i = 0; i < 60; i++) { if ((await copies(page)).some((c) => c.includes(version))) return true; await sleep(500); } return false; };
  await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => localStorage.getItem("etTestNoLine") !== "yes" }));
  const airplane = (page, on) => {
    wire.mode = on ? "cut" : "on";
    return page.evaluate((o) => { localStorage.setItem("etTestNoLine", o ? "yes" : "no"); window.dispatchEvent(new Event(o ? "offline" : "online")); }, on);
  };

  // The last known figures in Overview, Budgets, Projections and Loans (owner, 2026-12-22).
  const TABS = ["overview", "budgets", "projections", "loans"];
  const BOX = { overview: ".ov-sum-tile, .ov-sum-net", budgets: "#budgets-list", projections: "#projections-categories-list", loans: "#loans-owed-to-me-list" };
  async function figures() {
    const go = (page, tab) => page.evaluate((t) => showScreen(t), tab);
    const quiet = async (page) => { await page.waitForFunction(() => { window.__q = perfInflight_ === 0 ? (window.__q || Date.now()) : 0; return window.__q && Date.now() - window.__q > 700; }, null, { timeout: 90000, polling: 100 }); await page.evaluate(() => { window.__q = 0; }); };
    const line = (page, tab) => page.evaluate((t) => document.querySelector(`#screen-${t} > .screen-old-figures`)?.innerText.replace(/\s+/g, " ").trim() || "", tab);
    const box = (page, tab) => page.evaluate(([t, q]) => Array.from(document.querySelectorAll(`#screen-${t}`)).map((x) => Array.from(x.querySelectorAll(q)).map((y) => y.innerText).join("|")).join().replace(/\s+/g, " ").trim(), [tab, BOX[tab]]);
    const visible = (page, q) => page.evaluate((x) => { const e = document.querySelector(x); return e && e.offsetParent !== null ? e.innerText.replace(/\s+/g, " ").trim() : ""; }, q);
    const shot = async (page, name) => { if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.SHOTS, `figures-${name}.png`), fullPage: true, scale: "css" }); } };
    for (const lang of ["en", "es"]) {
      const T = lang === "en"
        ? { off: /No internet\. Figures as of \w{3} \d+, \d+:\d\d.[AP]M\.$/, weak: /Couldn't update\. Figures as of .*Try again$/, net: "can only be seen with a connection", never: "not on this phone yet", wait: "Changes not sent yet are not included." }
        : { off: /Sin internet\. Cifras al \d+ \w{3}, \d\d:\d\d\.$/, weak: /No se pudo actualizar\. Cifras al .*Volver a intentar|No se pudo actualizar\. Cifras al .*ntentar/, net: "solo se ve", never: "aún no están en este celular", wait: "No incluyen los cambios que faltan enviar." };
      wire.mode = "on";
      let page = await open(site + "/");
      await page.evaluate((l) => { localStorage.setItem("lang", l); localStorage.setItem("etTestNoLine", "no"); clearKeptFigures_(); }, lang);
      await page.close();
      // Kept once a day without opening the tabs, in one call.
      page = await open(site + "/");
      const calls = [];
      page.on("request", (q) => { try { calls.push(q.postData() || ""); } catch (e) { /* not a call */ } });
      const kept = await page.waitForFunction(() => localStorage.getItem("budgetsKept_v1") && localStorage.getItem("loansKept_v1"), null, { timeout: 60000 }).then(() => true, () => false);
      const daily = calls.filter((c) => /listBudgets|listLoanBalances/.test(c));
      check(kept && daily.length === 1 && daily[0].includes("getMany"), `[${lang}] Budgets and Loans are kept without opening them, in ${daily.length} call`);
      await page.close();
      page = await open(site + "/"); calls.length = 0;
      page.on("request", (q) => { try { calls.push(q.postData() || ""); } catch (e) { /* not a call */ } });
      await page.waitForTimeout(9000);
      check(!calls.some((c) => /listBudgets|listLoanBalances/.test(c)), `[${lang}] and not asked again the same day`);
      const live = {};
      for (const tab of TABS) { await go(page, tab); await page.waitForTimeout(300); await quiet(page); live[tab] = await box(page, tab); check(live[tab].length > 10 && !(await line(page, tab)), `[${lang}] ${tab} online: figures, no line`); }
      await airplane(page, true);
      check(T.off.test(await line(page, "loans")), `[${lang}] connection lost with Loans open: ${await line(page, "loans")}`);
      // (the made-up copy follows no balance: one is put in what the phone kept)
      await page.evaluate(() => { const c = JSON.parse(localStorage.getItem(BALANCES_CACHE_KEY)); c.rows = [{ id: "x", nickname: "Test account", balances: [{ currency: "PEN", amount: 1234.5 }], openings: [] }]; localStorage.setItem(BALANCES_CACHE_KEY, JSON.stringify(c)); });
      await page.close();

      page = await open(site + "/");
      for (const tab of TABS) {
        await go(page, tab); await page.waitForTimeout(700);
        const said = await line(page, tab), now = await box(page, tab);
        check(T.off.test(said) && now === live[tab], `[${lang}] ${tab} with no internet: the same figures, "${said}"${now === live[tab] ? "" : `\n   was ${live[tab].slice(0, 200)}\n   now ${now.slice(0, 200)}`}`);
        await shot(page, `${tab}-${lang}`);
      }
      await go(page, "overview"); await page.waitForTimeout(500);
      check((await visible(page, "#overview-entries-list")).includes(T.net), `[${lang}] Overview's list says it needs a connection`);
      check((await visible(page, "#months-needs-net")).length > 10, `[${lang}] so do the months`);
      check((await visible(page, "#balances-totals")).includes("1,234.50") && /\d:\d\d/.test(await visible(page, "#balances-hint")), `[${lang}] balances with their time`);
      await page.evaluate(() => movePeriod(-1)); await page.evaluate(() => movePeriod(-1)); await page.waitForTimeout(700);
      check((await visible(page, "#screen-overview > .screen-load-failed")).includes(T.never) && !(await line(page, "overview")), `[${lang}] a month never opened says so, no figures`);
      await shot(page, `never-${lang}`);
      await go(page, "budgets"); await page.waitForTimeout(500);
      check((await visible(page, "#screen-budgets > .screen-load-failed")).includes(T.never), `[${lang}] Budgets too`);
      await page.evaluate(() => movePeriod(1)); await page.evaluate(() => movePeriod(1)); await page.waitForTimeout(500);
      check(T.off.test(await line(page, "budgets")) && (await box(page, "budgets")) === live.budgets, `[${lang}] back to this month: its figures and the line`);
      await page.click("#budgets-list .budget-row"); await page.waitForTimeout(500);
      check((await page.evaluate(() => document.body.innerText)).includes(T.net), `[${lang}] a budget's expenses say they need a connection`);
      await page.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click()));
      await go(page, "loans"); await page.waitForTimeout(500);
      await page.click("#loans-owed-to-me-list > *"); await page.waitForTimeout(500);
      check((await visible(page, "#loan-detail-list")).includes(T.net) && !(await page.evaluate(() => Array.from(document.querySelectorAll("#loan-detail-modal-backdrop .loan-detail-actions, #loan-constancia-btn")).some((e) => e.offsetParent))), `[${lang}] a person's loans say they need a connection, nothing to record`);
      await shot(page, `person-${lang}`);
      await page.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click()));
      await page.evaluate(() => { window.__w = waitingSaves_; waitingSaves_ = () => ({ ...window.__w(), n: 1 }); redrawOldFigures_(); });
      check((await line(page, "loans")).includes(T.wait), `[${lang}] with a save waiting: ${await line(page, "loans")}`);
      await page.evaluate(() => { waitingSaves_ = window.__w; });
      for (const tab of TABS) {
        await go(page, tab); await page.waitForTimeout(400);
        if (tab !== TABS[0]) await airplane(page, true).then(() => go(page, tab)).then(() => page.waitForTimeout(400));
        const before = await line(page, tab);
        await airplane(page, false); await page.waitForTimeout(300); await quiet(page);
        const after = await line(page, tab), now = await box(page, tab);
        check(before && !after && now === live[tab], `[${lang}] ${tab}: connection back, the line goes by itself${before && !after && now === live[tab] ? "" : `\n   before "${before}" after "${after}"\n   was ${live[tab].slice(0, 200)}\n   now ${now.slice(0, 200)}`}`);
      }
      await go(page, "overview"); await quiet(page);
      check(!(await visible(page, "#months-needs-net")) && !(await visible(page, "#overview-entries-list")).includes(T.net), `[${lang}] and the rest of Overview is there again`);
      check(page.errors.length === 0, `[${lang}] no errors ${page.errors.join(" | ")}`);

      // An answer that lands just after the connection was lost does not take the line away.
      await go(page, "projections"); await quiet(page);
      await page.evaluate(() => { const real = callApi; callApi = (a, p) => real(a, p).then((d) => { localStorage.setItem("etTestNoLine", "yes"); return d; }); return refreshProjectionsScreen().finally(() => { callApi = real; }); });
      check(T.off.test(await line(page, "projections")), `[${lang}] a late answer keeps the line: ${await line(page, "projections")}`);
      await airplane(page, false); await page.waitForTimeout(300); await quiet(page);
      check(!(await line(page, "projections")), `[${lang}] and it goes with the connection back`);

      // A weak signal: the same figures, other words, and a button.
      wire.mode = "weak";
      await go(page, "budgets"); await quiet(page);
      check(T.weak.test(await line(page, "budgets")), `[${lang}] weak signal: ${await line(page, "budgets")}`);
      await shot(page, `weak-${lang}`);
      wire.mode = "on";
      await page.click("#screen-budgets .screen-old-figures button"); await page.waitForTimeout(100); await quiet(page);
      check(!(await line(page, "budgets")), `[${lang}] the button updates them`);
      // Another main currency or language: the copy is not used. Signing out: nothing is left.
      check(await page.evaluate(() => { const k = JSON.stringify(projectionPeriodPayload_()); const was = !!keptFigures_("budgetsKept_v1", k); const c = JSON.parse(localStorage.getItem("budgetsKept_v1")); c.cur = "XXX"; localStorage.setItem("budgetsKept_v1", JSON.stringify(c)); return was && !keptFigures_("budgetsKept_v1", k); }), `[${lang}] a copy in another main currency is not used`);
      const left = await page.evaluate(() => { const keep = { ...localStorage }; clearLocalSignIn_({ keep: true }); const l = Object.keys(localStorage).filter((k) => /Kept|projectionsCache|overviewSummary|alances|monthsCardSeen/.test(k)); Object.assign(localStorage, keep); return l.join(); });
      check(!left, `[${lang}] signing out leaves no figures ${left}`);
      check(page.errors.length === 0, `[${lang}] no errors ${page.errors.join(" | ")}`);
      await page.close();
    }
  }
  const banner = (page) => page.evaluate(() => !document.getElementById("update-banner").hidden);

  try {
    let page = await ctx.newPage();
    await page.goto(site + "/login"); await page.waitForTimeout(3000); await page.close();
    if (process.env.ONLY === "figures") { await figures(); return; }
    for (const lang of ["en", "es"]) {
      wire.mode = "on";
      page = await open(site + "/");
      check(page.opened, `[${lang}] opens online ${page.why || ""}`);
      await page.evaluate((l) => localStorage.setItem("lang", l), lang);
      await page.close(); page = await open(site + "/");
      check(await waitCopy(page, wire.version), `[${lang}] the copy is complete: ${await copies(page)}`);
      check(!(await banner(page)), `[${lang}] no update banner when nothing is new`);
      await page.close();
      wire.mode = "cut";
      page = await open(site + "/");
      check(page.opened && page.errors.length === 0, `[${lang}] opens with NO internet in ${page.ms} ms ${page.why || ""} ${page.errors.join(" | ")}`);
      await page.waitForTimeout(1500);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `offline-${lang}.png`), scale: "css" });
      for (const tab of ["overview", "budgets", "loans", "more", "entries"]) await page.evaluate((t) => document.querySelector(`#bottom-nav [data-tab="${t}"], #bottom-nav [data-screen="${t}"]`)?.click(), tab);
      await page.waitForTimeout(1000);
      check(page.errors.length === 0, `[${lang}] every tab can be tapped with no internet ${page.errors.join(" | ")}`);
      await page.close();
    }

    // The phone knows it has no connection (airplane mode): Home says so once, at once, and catches up by itself (owner, 2026-12-22).
    // The browser's own offline switch is lost on a page the helper opens (navigator.onLine says true there), so the check says it itself.
    const lines = (page) => page.evaluate(() => ["offline", "review", "entries", "meta", "recurring"]
      .filter((n) => !document.getElementById(n + "-status")?.hidden && !document.getElementById(n + "-check-status")?.hidden));
    const said = async (page, want, ms) => {
      const t = Date.now();
      for (;;) { const now = (await lines(page)).join(); if (now === want) return Date.now() - t; if (Date.now() - t > ms) { console.log(`  (shows: ${now || "nothing"})`); return -1; } await sleep(50); }
    };
    for (const lang of ["en", "es"]) {
      wire.mode = "on";
      page = await open(site + "/"); await page.evaluate((l) => localStorage.setItem("lang", l), lang);
      await page.close(); page = await open(site + "/");   // the lists kept on the phone are in the new language only now
      await page.waitForFunction((l) => Object.values(localStorage).some((v) => v.startsWith('{"meta"') && v.endsWith(`"lang":"${l}"}`)), lang);
      await airplane(page, true); await page.close();
      page = await open(site + "/");
      const ms = await said(page, "offline", 2000);
      check(page.opened && ms >= 0, `[${lang}] airplane mode: one line and no "Checking…" ${ms} ms after opening ${page.why || ""}`);
      const text = await page.evaluate(() => document.getElementById("offline-status").innerText.trim());
      check(text.includes(lang === "en" ? "No internet. Showing what was loaded last time." : "Sin internet. Se muestra lo que se cargó la última vez."), `[${lang}] it says: ${text}`);
      await page.waitForTimeout(3000);
      check((await lines(page)).join() === "offline", `[${lang}] and it stays the only one`);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `airplane-${lang}.png`), scale: "css" });
      const asked = [];
      page.on("request", (r) => { try { asked.push(JSON.parse(r.postData()).action); } catch (e) { /* not a call */ } });
      await airplane(page, false);
      const back = await said(page, "", 15000);
      await page.waitForTimeout(1500);
      check(back >= 0 && asked.includes("listPendingEntries") && asked.includes("getHomeGlance"), `[${lang}] connection back: Home caught up by itself, line gone in ${back} ms (${[...new Set(asked)].join(", ")})`);
      check(page.errors.length === 0, `[${lang}] no errors ${page.errors.join(" | ")}`);
      // Lost and found while the app is open: a pull down says it, and it goes by itself.
      await airplane(page, true);
      await page.evaluate(() => pullRefreshNow_());
      check((await lines(page)).join() === "offline", `[${lang}] a pull down with no connection shows the same one line`);
      await airplane(page, false);
      check((await said(page, "", 15000)) >= 0, `[${lang}] and it goes when the connection returns`);
      await page.close();
    }
    // An iPhone in airplane mode that tells the app it is online (owner's phone, 2026-12-22): found out all the same, both ways.
    wire.mode = "cut";
    page = await open(site + "/");
    const found = await said(page, "offline", 4000);
    check(found >= 0, `no connection though the phone says it is online: one line ${found} ms after opening`);
    await page.waitForTimeout(8000);
    check((await lines(page)).join() === "offline", "and it stays the only one, no flashing");
    wire.mode = "on";
    const again = await said(page, "", 15000);
    check(again >= 0, `connection back without the phone saying so: Home caught up in ${again} ms`);
    check(page.errors.length === 0, `no errors ${page.errors.join(" | ")}`);
    await page.close();
    await figures();
    // A weak signal keeps trying as before, with its own lines.
    wire.mode = "weak";
    page = await open(site + "/"); await page.waitForTimeout(1500);
    check((await lines(page)).includes("entries") && !(await lines(page)).includes("offline") && !(await page.evaluate(() => noConnection_())), `weak signal: still trying (${await lines(page)})`);
    await page.close();

    wire.mode = "silent";
    page = await open(site + "/");
    check(page.opened && page.ms < 12000, `a connection that says nothing: opens from the copy in ${page.ms} ms ${page.why || ""}`);
    // Back to a good connection with a newer version out: this page is old, and must say so.
    wire.mode = "on"; wire.version = "2099-01-01T00:00:00Z";
    wire.held.forEach((s) => s.destroy());
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.waitForTimeout(2500);
    check(await banner(page), "opened from the copy while a newer version was out: 'tap to reload' shows");
    await page.click("#update-banner");
    await page.waitForLoadState("domcontentloaded"); await page.waitForTimeout(3000);
    check(await page.evaluate(() => document.querySelector('script[src^="app.js"]').getAttribute("src")).then((s) => s.includes("2099-01-01")), "tapping it opens the new version");
    check(!(await banner(page)), "and the banner is gone");
    check(await waitCopy(page, "2099-01-01") && (await copies(page)).length === 1, `the new version replaces the copy: ${await copies(page)}`);
    await page.close();
    wire.version = "2099-02-02T00:00:00Z";
    page = await open(site + "/");
    check(page.opened && page.version.includes("2099-02-02"), "online, the next version opens by itself at once");
    await waitCopy(page, "2099-02-02"); await page.close();
    wire.mode = "cut";
    page = await open(site + "/");
    check(page.opened && page.version.includes("2099-02-02"), "and it is the one that opens with no internet");
    await page.close();

    // A friend: the site root sends them to stable/.
    wire.mode = "on";
    page = await open(site + "/");
    await page.evaluate(() => localStorage.removeItem("etChannel")); await page.close();
    page = await open(site + "/");
    check(page.opened && page.url().includes("/stable/"), `friend online: ${page.url()}`);
    for (let i = 0; i < 40 && !(await copies(page)).some((c) => c.startsWith("stable/")); i++) await sleep(500);
    await sleep(1000); await page.close();
    wire.mode = "cut";
    page = await open(site + "/");
    check(page.opened && page.url().includes("/stable/"), `friend, no internet, from the site root: ${page.url()} ${page.why || ""}`);
    await page.close();

    // The off switch.
    wire.mode = "on"; wire.off = true;
    page = await open(site + "/"); await page.waitForTimeout(8000); await page.close();
    wire.mode = "cut";
    page = await open(site + "/", 4000);
    check(!page.opened, "off switch: the copy is gone from the phone");
    wire.mode = "on";
    await page.close(); page = await open(site + "/");
    check(page.opened, "off switch: the app still opens online");
  } finally {
    await ctx.close(); server.kill(); front.close(); front.closeAllConnections(); fs.rmSync(profile, { recursive: true, force: true });
  }
  console.log(failed ? `\n${failed} FAILED` : "\nAll good");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
