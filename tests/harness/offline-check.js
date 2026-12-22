// The app opens without internet, checked in a real browser (docs/sw.js; owner, 2026-12-21).
//   node tests/harness/offline-check.js        (needs Playwright, like the screen-fit check: tests/README.md)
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
  const banner = (page) => page.evaluate(() => !document.getElementById("update-banner").hidden);

  try {
    let page = await ctx.newPage();
    await page.goto(site + "/login"); await page.waitForTimeout(3000); await page.close();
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
    await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, "onLine", { get: () => localStorage.getItem("etTestNoLine") !== "yes" }));
    const airplane = (page, on) => {
      wire.mode = on ? "cut" : "on";
      return page.evaluate((o) => { localStorage.setItem("etTestNoLine", o ? "yes" : "no"); window.dispatchEvent(new Event(o ? "offline" : "online")); }, on);
    };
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
