// The app's kept copy (owner, 2026-12-21): a full copy of the app's own files stays on the phone, so the app opens with no internet.
// Rules and why: specs/review-telegram-email.md § Opens without internet.
//
// ONE file for everyone: it sits at the site root and also serves the friends' screens (stable/, stable-<pin>/), which are frozen while this
// file is not. So a change here reaches friends at the next ship, with no promote: keep it general, and test it with stable/ too.
//
// - The internet always goes first. The copy is used only when there is none, the site answers with an error, or nothing comes in WAIT_MS.
// - A copy is one whole version (index.html + every file it names with ?v=), never a mix; the older one goes only once the new one is complete.
// - It holds the app's public files only: never an entry, never an answer from the person's own server (another site, not touched here).
//
// OFF SWITCH: OFF = true + one quick ship. Every phone then deletes its copy and this helper removes itself the next time the app opens online.
const OFF = false;

const WAIT_MS = 5000;               // how long the internet gets before the copy is used
const COPY_FIRST_MS = 30000;        // after a page came from the copy, its own files do too
const FILE_MAX_MS = 60000;
const DOORS_MAX_AGE_MS = 24 * 3600 * 1000;

const BASE = new URL("./", self.location.href);
const PREFIX = "et-app " + BASE.pathname + " ";   // other sites on this address share the storage: only ours are ever deleted
const DOORS = PREFIX + "doors";
const COPY = PREFIX + "copy ";                    // + folder + version
const DONE = "__complete";                        // written last: without it the copy is not used

let copyFirstUntil = 0;
let keeping = null;

// The app folder an address belongs to ("", "stable/", "stable-abc1234/"), or null: setup/, vendor/, version.json… are not ours to keep.
function folderOf(url) {
  if (url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname)) return null;
  const m = /^((?:stable(?:-[0-9a-f]{7})?\/)?)(index\.html)?$/.exec(url.pathname.slice(BASE.pathname.length));
  return m ? m[1] : null;
}
function isAppFile(url) {
  if (url.origin !== BASE.origin || !url.pathname.startsWith(BASE.pathname) || !url.searchParams.has("v")) return false;
  return /^(?:stable(?:-[0-9a-f]{7})?\/)?[\w-]+\.(?:js|css)$/.test(url.pathname.slice(BASE.pathname.length));
}
const folderUrl = (folder) => new URL(folder, BASE).href;

async function completeCopies() {
  const out = [];
  for (const name of await caches.keys()) {
    if (!name.startsWith(COPY)) continue;
    const cache = await caches.open(name);
    if (await cache.match(folderUrl("") + DONE)) out.push(cache);
  }
  return out;
}
async function keptPage(folder) {
  for (const cache of await completeCopies()) {
    const hit = await cache.match(folderUrl(folder));
    if (hit) return hit;
  }
  return (await caches.open(DOORS)).match(folderUrl(folder));
}
async function keptFile(href) {
  for (const cache of await completeCopies()) {
    const hit = await cache.match(href);
    if (hit) return hit;
  }
  return undefined;
}

// The internet first; `kept` when it fails, answers with a server error, or (waitMs) says nothing in time.
async function netFirst(request, kept, waitMs, onKept) {
  const use = (hit) => { if (onKept) onKept(); return hit; };
  let timer;
  const net = fetch(request);
  net.catch(() => {});   // when the copy won the race, a later failure is nobody's news
  try {
    const late = new Promise((ok) => { if (waitMs) timer = setTimeout(() => ok(null), waitMs); });
    const res = await Promise.race([net, late]);
    if (res && res.status < 500) return res;
    const hit = await kept();
    if (hit) return use(hit);
    return res || await net;
  } catch (err) {
    const hit = await kept();
    if (hit) return use(hit);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function versionIn(html) {
  const m = /<script src="app\.js\?v=([^"]+)"/.exec(html);
  return m ? m[1] : "";
}
// One file for the copy, read to its end; given up after a minute, so a connection that went silent never holds up the next try.
async function fresh(href) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), FILE_MAX_MS);
  try {
    const res = await fetch(href, { cache: "no-cache", signal: stop.signal });
    if (!res.ok || res.redirected) throw new Error("not kept: " + href + " " + res.status);
    return new Response(await res.arrayBuffer(), { headers: res.headers });
  } finally {
    clearTimeout(timer);
  }
}

// Keeps the whole version the page is running. A ship in the middle would mix two versions: index.html is read before AND after the
// files, and both must be that version, else nothing is kept (the next opening tries again).
async function keep(folder, version) {
  const name = COPY + folder + " " + version;
  const page = folderUrl(folder), mark = folderUrl("") + DONE;
  const done = (await caches.has(name)) && (await (await caches.open(name)).match(mark));
  if (!done) {
    const html = await (await fresh(page)).text();
    if (versionIn(html) !== version) return;
    await caches.delete(name);
    const cache = await caches.open(name);
    try {
      const files = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="([\w-]+\.(?:js|css)\?v=[^"]+)"/g)].map((m) => new URL(m[1], page).href);
      await Promise.all(files.map(async (href) => cache.put(href, await fresh(href))));
      const last = await fresh(page);
      if (versionIn(await last.clone().text()) !== version) throw new Error("a new version arrived meanwhile");
      await cache.put(page, last);
      await cache.put(mark, new Response(version));
    } catch (err) {
      await caches.delete(name);
      throw err;
    }
  }
  for (const other of await caches.keys()) if (other.startsWith(COPY) && other !== name) await caches.delete(other);
  await keepDoors(folder);
}

// A friend's icon may open the site root, which only sends them on to stable/ (and that to stable-<pin>/): those pages are kept too, as "doors".
async function keepDoors(folder) {
  const cache = await caches.open(DOORS);
  for (const door of folder === "" ? [] : folder === "stable/" ? [""] : ["", "stable/"]) {
    const had = await cache.match(folderUrl(door));
    if (had && Date.now() - Date.parse(had.headers.get("date") || 0) < DOORS_MAX_AGE_MS) continue;
    await cache.put(folderUrl(door), await fresh(folderUrl(door)));
  }
}

async function removeAll() {
  for (const name of await caches.keys()) if (name.startsWith(PREFIX)) await caches.delete(name);
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(OFF ? removeAll().then(() => self.registration.unregister()) : self.clients.claim());
});

if (!OFF) {
  self.addEventListener("fetch", (event) => {
    const req = event.request;
    if (req.method !== "GET") return;
    const url = new URL(req.url);
    if (req.mode === "navigate") {
      const folder = folderOf(url);
      if (folder === null) return;
      // "?cb=" = the person asked for the new version (tap to reload): wait for it as long as it takes.
      event.respondWith(netFirst(req, () => keptPage(folder), url.searchParams.has("cb") ? 0 : WAIT_MS, () => { copyFirstUntil = Date.now() + COPY_FIRST_MS; }));
    } else if (isAppFile(url)) {
      event.respondWith((async () => {
        if (Date.now() < copyFirstUntil) { const hit = await keptFile(req.url); if (hit) return hit; }
        return netFirst(req, () => keptFile(req.url), WAIT_MS);
      })());
    }
  });

  // From app.js, once the app has started: keep the version this page is running.
  self.addEventListener("message", (event) => {
    const msg = event.data || {};
    if (msg.type !== "keep" || !msg.version || !event.source || !event.source.url) return;
    const folder = folderOf(new URL(event.source.url));
    if (folder === null) return;
    keeping = (keeping || Promise.resolve()).then(() => keep(folder, String(msg.version))).catch(() => { /* the next opening tries again */ });
    event.waitUntil(keeping);
  });
}
