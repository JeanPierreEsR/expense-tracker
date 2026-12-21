// The app opens without internet (docs/sw.js): the helper runs here against a pretend site and a pretend phone storage.
// The same in a real browser: node tests/harness/offline-check.js
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DOCS = path.join(__dirname, "..", "..", "docs");
const SW = fs.readFileSync(path.join(DOCS, "sw.js"), "utf8");
const SITE = "https://someone.example/expense-tracker/";
const page = (v) => `<link rel="stylesheet" href="style.css?v=${v}"><script src="strings.js?v=${v}"></script><script src="app.js?v=${v}"></script>`;

function makePhone({ off = false } = {}) {
  const site = { versions: { "": "A" }, online: true, status: 200, asked: [], onAsk: null, never: false };
  const stores = new Map();
  const key = (r) => (typeof r === "string" ? r : r.url);
  const caches = {
    keys: async () => [...stores.keys()],
    has: async (n) => stores.has(n),
    delete: async (n) => stores.delete(n),
    open: async (n) => {
      if (!stores.has(n)) stores.set(n, new Map());
      const m = stores.get(n);
      return { match: async (r) => (m.has(key(r)) ? m.get(key(r)).clone() : undefined), put: async (r, res) => { m.set(key(r), res); } };
    },
  };
  const fetchFake = async (r, opts = {}) => {
    const url = new URL(key(r));
    site.asked.push(url.href);
    if (site.onAsk) site.onAsk(url);
    if (site.never) return new Promise((ok, no) => { if (opts.signal) opts.signal.addEventListener("abort", () => no(new Error("aborted"))); });
    if (!site.online) throw new TypeError("offline");
    if (site.status !== 200) return new Response("broken", { status: site.status });
    const m = /^((?:stable[^/]*\/)?)(.*)$/.exec(url.pathname.slice("/expense-tracker/".length));
    const v = site.versions[m[1]];
    if (!v) return new Response("", { status: 404 });
    const body = !m[2] || m[2] === "index.html" ? page(v) : `${m[2]} of ${m[1]}${v}`;
    return new Response(body, { headers: { date: new Date().toUTCString() } });
  };
  const on = {};
  const out = { site, stores, unregistered: false };
  const self = { location: { href: SITE + "sw.js" }, addEventListener: (n, f) => { on[n] = f; }, skipWaiting() {}, clients: { claim: async () => {} },
    registration: { unregister: async () => { out.unregistered = true; } } };
  let code = SW;
  if (off) code = code.replace("const OFF = false;", "const OFF = true;");
  code = code.replace("const WAIT_MS = 5000;", "const WAIT_MS = 30;").replace("const FILE_MAX_MS = 60000;", "const FILE_MAX_MS = 60;");
  vm.runInNewContext(code, { self, caches, fetch: fetchFake, URL, Response, Date, Promise, setTimeout, clearTimeout, Error, AbortController });
  out.listens = Object.keys(on);
  out.activate = async () => { let p; on.activate({ waitUntil: (x) => { p = x; } }); await p; };
  // What the page gets: null = the helper leaves the request to the browser.
  out.ask = async (href, mode = "no-cors", method = "GET") => {
    let p = null;
    on.fetch({ request: { url: new URL(href, SITE).href, mode, method }, respondWith: (x) => { p = x; } });
    return p === null ? null : (await p).text();
  };
  out.open = (href) => out.ask(href, "navigate");
  out.keep = async (from, version) => { let p; on.message({ data: { type: "keep", version }, source: { url: new URL(from, SITE).href }, waitUntil: (x) => { p = x; } }); await p; };
  out.copies = () => [...stores.keys()].filter((n) => n.includes(" copy "));
  return out;
}

test("with no internet the kept page and every file it names open, whatever the ?query", async () => {
  const p = makePhone();
  await p.keep("", "A");
  p.site.online = false;
  assert.equal(await p.open(""), page("A"));
  assert.equal(await p.open("index.html?cb=123"), page("A"));
  assert.equal(await p.ask("app.js?v=A"), "app.js of A");
  assert.equal(await p.ask("style.css?v=A"), "style.css of A");
});

test("online the site always wins: a new version opens at once, and then replaces the copy", async () => {
  const p = makePhone();
  await p.keep("", "A");
  p.site.versions[""] = "B";
  assert.equal(await p.open(""), page("B"));
  assert.equal(await p.ask("app.js?v=B"), "app.js of B");
  await p.keep("", "B");
  assert.equal(p.copies().length, 1);
  p.site.online = false;
  assert.equal(await p.open(""), page("B"));
  assert.equal(await p.ask("app.js?v=B"), "app.js of B");
});

test("a new version arriving in the middle is never mixed in: the old copy stays whole", async () => {
  const p = makePhone();
  await p.keep("", "A");
  p.site.versions[""] = "B";
  p.site.onAsk = (u) => { if (u.pathname.endsWith("strings.js")) p.site.versions[""] = "C"; };
  await p.keep("", "B");
  p.site.onAsk = null;
  await p.keep("", "B");   // the page still says B, the site is at C: nothing to keep
  p.site.online = false;
  assert.equal(await p.open(""), page("A"));
  assert.equal(await p.ask("app.js?v=A"), "app.js of A");
});

test("an interrupted download is not used, and the next opening finishes it", async () => {
  const p = makePhone();
  p.site.onAsk = (u) => { if (u.pathname.endsWith("app.js")) p.site.online = false; };
  await p.keep("", "A");
  assert.equal(p.copies().length, 0);
  await assert.rejects(p.open(""));
  p.site.onAsk = null; p.site.online = true;
  await p.keep("", "A");
  p.site.online = false;
  assert.equal(await p.open(""), page("A"));
});

test("a silent connection or a broken site opens the copy; 'tap to reload' keeps waiting for the site", async () => {
  const p = makePhone();
  await p.keep("", "A");
  p.site.status = 503;
  assert.equal(await p.open(""), page("A"));
  p.site.status = 200; p.site.never = true;
  assert.equal(await p.open(""), page("A"));
  assert.equal(await p.ask("app.js?v=A"), "app.js of A");
  const winner = await Promise.race([p.open("?cb=1"), new Promise((ok) => setTimeout(() => ok("still waiting"), 120))]);
  assert.equal(winner, "still waiting");
});

test("a download stuck on a silent connection is given up, and does not hold up the next one", async () => {
  const p = makePhone();
  p.site.never = true;
  await p.keep("", "A");
  p.site.never = false;
  await p.keep("", "A");
  assert.equal(p.copies().length, 1);
});

test("friends: the pages that send them on are kept too, so the icon works offline from any of them", async () => {
  const p = makePhone();
  Object.assign(p.site.versions, { "": "L", "stable/": "S", "stable-abc1234/": "K" });
  await p.keep("stable-abc1234/", "K");
  p.site.online = false;
  assert.equal(await p.open(""), page("L"));
  assert.equal(await p.open("stable/"), page("S"));
  assert.equal(await p.open("stable-abc1234/"), page("K"));
  assert.equal(await p.ask("stable-abc1234/app.js?v=K"), "app.js of stable-abc1234/K");
});

test("everything else is left alone: version.json, setup, vendor, other sites, sending data", async () => {
  const p = makePhone();
  assert.equal(await p.ask("version.json?cb=1"), null);
  assert.equal(await p.ask("vendor/pdfjs/pdf.min.js?v=A"), null);
  assert.equal(await p.open("setup/"), null);
  assert.equal(await p.open("privacy.html"), null);
  assert.equal(await p.ask("https://script.google.com/macros/s/x/exec"), null);
  assert.equal(await p.ask("app.js?v=A", "cors", "POST"), null);
});

test("the off switch deletes our copies (nobody else's) and removes the helper", async () => {
  const p = makePhone({ off: true });
  p.stores.set("et-app /expense-tracker/ copy  A", new Map());
  p.stores.set("another site", new Map());
  await p.activate();
  assert.deepEqual([...p.stores.keys()], ["another site"]);
  assert.ok(p.unregistered);
  assert.ok(!p.listens.includes("fetch"));
});

test("the real index.html: every app file it loads carries ?v= in the shape the helper looks for", () => {
  const html = fs.readFileSync(path.join(DOCS, "index.html"), "utf8");
  const all = [...html.matchAll(/<script\b[^>]*\bsrc=|<link\b[^>]*rel="stylesheet"/g)].length;
  const kept = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="([\w-]+\.(?:js|css)\?v=[^"]+)"/g)].length;
  assert.ok(kept > 5);
  assert.equal(kept, all, "a file written another way would be missing offline");
});

test("promote leaves sw.js out of the friends' copy, and the app registers the one at the site root", () => {
  assert.match(fs.readFileSync(path.join(DOCS, "..", "promote.sh"), "utf8"), /--exclude='\/sw\.js'/);
  const app = fs.readFileSync(path.join(DOCS, "app.js"), "utf8");
  assert.match(app, /serviceWorker\.register\(siteUrl_\("sw\.js"\), \{ updateViaCache: "none" \}\)/);
  assert.match(app, /let knownVersion = pageVersion_\(\) \|\| null;/);
});

test("in every copy of the app the page's ?v= is its version file's version: a difference would show 'tap to reload' for ever", () => {
  const folders = [".", ...fs.readdirSync(DOCS).filter((n) => /^stable(-[0-9a-f]{7})?$/.test(n))];
  for (const f of folders) {
    const html = fs.readFileSync(path.join(DOCS, f, "index.html"), "utf8");
    const { version } = JSON.parse(fs.readFileSync(path.join(DOCS, f, "version.json"), "utf8"));
    assert.equal(/<script src="app\.js\?v=([^"]+)"/.exec(html)[1], version, f);
  }
});
