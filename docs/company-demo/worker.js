// The company test copy's background worker (plan "Empresa de prueba en el teléfono", 2026-11-27). It holds the in-memory backend
// (engine-core.js), answers the app's requests one at a time, and keeps the test copy's Sheet in this phone's IndexedDB between two
// openings. The backend code comes from GitHub (the newest commit on main, the same files the installer uses) and is kept on the
// phone, so later openings are fast and work offline. It never calls Google: the "Google" in here is the in-memory fake.
// Since 2027-01-01 it also runs the two review copies (a PERSON's copy, not a company's; docs/company-demo/review.js).
/* global importScripts, DemoEngineCore, DemoSeed, DemoSeedDental, DemoSeedReview, DemoClock */
const V = self.location.search;   // the app's version (?v=…), so a new deploy never runs with an old engine kept by the browser
importScripts("clock.js" + V, "engine-core.js" + V, "seed.js" + V, "seed-dental.js" + V, "seed-review.js" + V);

const REPO = "JeanPierreEsR/expense-tracker";
const DB_NAME = "company-test-copy", STORE = "kv";
let engine = null;
// Which test copy, each with its own Sheet on the phone: "construction", "dental" (owner, 2026-12-23), "review-new" (a person who has
// never opened the app), "review-setup" (the welcome done, no entries yet) or "review-week" (a week of use, bank e-mails waiting).
const KINDS = ["construction", "dental", "review-new", "review-setup", "review-week"];
let kind = "construction";
const kind_ = (k) => (KINDS.includes(k) ? k : "construction");
const personal_ = () => /^review-/.test(kind);
const snapKey_ = () => (kind === "construction" ? "snapshot" : "snapshot-" + kind);
let sourcesUrl = "";   // the test server gives its own local files instead of GitHub's (see tests/harness/server.js)

function db_() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function get_(key) {
  const d = await db_();
  return new Promise((resolve, reject) => {
    const r = d.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function put_(key, value) {
  const d = await db_();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, "readwrite");
    if (value === undefined) tx.objectStore(STORE).delete(key); else tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// The newest backend on GitHub, or the copy kept on the phone when it is still the newest (or GitHub cannot be reached).
async function sources_() {
  if (sourcesUrl) {
    const r = await fetch(sourcesUrl, { cache: "no-store" });
    if (!r.ok) throw new Error("test server sources: HTTP " + r.status);
    return r.json();
  }
  const kept = await get_("sources");
  let sha = "";
  try {
    const r = await fetch("https://api.github.com/repos/" + REPO + "/commits?sha=main&per_page=1", { cache: "no-store" });
    if (r.ok) sha = ((await r.json())[0] || {}).sha || "";
  } catch (e) { /* offline: the kept copy is used */ }
  if (kept && (!sha || kept.sha === sha)) return kept;
  if (!sha) throw new Error("offline");
  const list = await fetch("https://api.github.com/repos/" + REPO + "/contents/backend?ref=" + sha);
  if (!list.ok) throw new Error("GitHub file list: HTTP " + list.status);
  const gs = (await list.json()).filter((f) => f.type === "file" && /\.gs$/.test(f.name));
  const raw = (p) => fetch("https://raw.githubusercontent.com/" + REPO + "/" + sha + "/" + p).then((r) => {
    if (!r.ok) throw new Error("GitHub " + p + ": HTTP " + r.status);
    return r.text();
  });
  const [files, fakeGoogle] = await Promise.all([
    Promise.all(gs.map(async (f) => ({ name: f.name, source: await raw("backend/" + f.name) }))),
    raw("tests/harness/fake-google.js")
  ]);
  const out = { sha, files, fakeGoogle };
  await put_("sources", out);
  return out;
}

let saving = Promise.resolve();
function persist_() {
  const snap = engine.snapshot(), key = snapKey_();
  saving = saving.then(() => put_(key, snap)).catch(() => { /* a full phone: the next save tries again */ });
  return saving;
}

// A new test copy: "empty" = a brand-new company copy (its welcome by sector runs); "data" = the made-up company of seed.js (or the practice of seed-dental.js).
async function fresh_(start) {
  const src = await sources_();
  if (kind === "review-week") engine = DemoSeedReview.week(() => DemoEngineCore.create(src, null, true), DemoClock.shift);
  else engine = DemoEngineCore.create(src, null, personal_());
  if (kind === "review-setup") DemoSeedReview.seed(engine);
  else if (start === "data" && !personal_()) (kind === "dental" ? DemoSeedDental : DemoSeed).seed(engine);
  await persist_();
  return src.sha || "";
}

const handlers = {
  async boot(m) {
    sourcesUrl = m.sourcesUrl || "";
    kind = kind_(m.kind);
    DemoClock.shift(personal_() ? m.days : 0);   // "Go to the next day" (review.js)
    const t0 = Date.now();
    const snap = await get_(snapKey_());
    if (snap) {
      const src = await sources_();
      engine = DemoEngineCore.create(src, snap);
      return { fresh: false, ms: Date.now() - t0, sha: src.sha || "" };
    }
    const sha = await fresh_(m.start || "data");
    return { fresh: true, ms: Date.now() - t0, sha };
  },
  async call(m) {
    if (!engine) throw new Error("not started");
    const before = engine.work();
    const text = engine.post(m.body);
    const after = engine.work();
    if (!/^(get|list)/.test(String(m.action || ""))) persist_();
    return { text, reads: after.reads - before.reads, cells: after.cells - before.cells };
  },
  async reset(m) {
    await saving;
    if (m.sourcesUrl !== undefined) sourcesUrl = m.sourcesUrl;
    kind = kind_(m.kind);
    DemoClock.shift(0);
    await put_(snapKey_(), undefined);
    const sha = await fresh_(m.start || "data");
    return { fresh: true, sha };
  },
  // A review copy's "A bank email arrives" (review.js): the next made-up e-mail, read by the backend's own check as the 15-minute one does.
  async mail() {
    if (!engine || !personal_()) throw new Error("not started");
    const created = DemoSeedReview.nextMail(engine);
    await persist_();
    return { created };
  },
  // "Remove the test copy": its Sheet goes; the downloaded backend stays (it is only code, and saves the next download).
  async wipe() {
    await saving;
    await put_(snapKey_(), undefined);
    engine = null;
    return {};
  }
};

// One request at a time, in order (the real web app runs them one at a time per copy too).
let queue = Promise.resolve();
self.onmessage = (ev) => {
  const m = ev.data || {};
  queue = queue.then(async () => {
    try { self.postMessage({ id: m.id, ok: true, data: await handlers[m.type](m) }); }
    catch (e) { self.postMessage({ id: m.id, ok: false, error: String((e && e.message) || e) }); }
  });
};
