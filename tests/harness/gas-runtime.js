// Loads the REAL backend (../../backend/*.gs) into one shared script context,
// the way Apps Script does (all files share one global scope), on top of the
// fake Google services. No backend logic is reimplemented here.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { buildServices, stats, resetStats } = require("./fake-google");

// BACKEND_DIR lets a test run be pointed at an older copy of the backend (to prove a test fails on old code).
const BACKEND = process.env.BACKEND_DIR || path.join(__dirname, "..", "..", "backend");
const ACCESS_CODE = "test-access-code"; // a made-up value, only ever used against the fake

function createRuntime(opts = {}) {
  const state = { fetchHandler: null, verbose: !!opts.verbose };
  const svc = buildServices(state);
  const sandbox = {
    console, Date, JSON, Math, Number, String, Object, Array, Error, RegExp, parseInt, parseFloat, isNaN,
    ...svc
  };
  const ctx = vm.createContext(sandbox);
  fs.readdirSync(BACKEND).filter((f) => f.endsWith(".gs")).sort().forEach((f) => {
    vm.runInContext(fs.readFileSync(path.join(BACKEND, f), "utf8"), ctx, { filename: f });
  });

  // The stale-memory alarm (fake-google.js _memoCheck): a write to a tab whose rows the backend still remembers.
  svc.SpreadsheetApp.getActiveSpreadsheet().memoProbe = (name, what) => {
    if (ctx.MEMO_CHECK_OFF_) return;   // a test that writes behind the memory on purpose (another call's write)
    const m = ctx.ROWS_MEMO_, sm = ctx.SAVE_MEMO_;
    const held = (m && m[name]) ? "ROWS_MEMO_" : (sm && sm.rows && sm.rows[name]) ? "SAVE_MEMO_" : "";
    if (!held) return;
    const where = new Error().stack.split("\n").filter((l) => /\.gs:/.test(l)).slice(0, 5).map((l) => l.trim().replace(/^at /, "")).join(" < ");
    const msg = `stale memory: ${what} to '${name}' while ${held} still holds its rows (${where})`;
    if (process.env.MEMO_CHECK === "log") { (stats.memoStale = stats.memoStale || []).push(msg); return; }
    throw new Error(msg);
  };
  svc.props.set("ACCESS_CODE", ACCESS_CODE);
  // Run the whole suite either way: GMAIL_READER=readonly node --test tests/backend/ (deploy.sh does both).
  if (process.env.GMAIL_READER) svc.props.set("GMAIL_READER", process.env.GMAIL_READER);
  // opts.installerStart: the Sheet is built the way the installer builds a new person's copy (FEATURES set while seeding: the short
  // starter categories and the bank catalogue). FEATURES is removed again afterwards unless the caller keeps it (FRIEND_COPY).
  if (opts.installerStart) svc.props.set("FEATURES", "gmail,keepawake");
  vm.runInContext("setupSpreadsheet(); seedStarterData();", ctx);
  if (opts.installerStart && !opts.keepFeatures) svc.props.delete("FEATURES");

  // The change counter (backend DataVersion.gs, 2026-11-28): a request that wrote to the Sheet must move DATA_CHANGE_VERSION, or a
  // ready answer would show old data. Every test request is checked; a write path that bypasses getSheet fails here.
  const changeChecked = (what, fn) => {
    stats.writeStacks = [];
    stats.requestSeq = (stats.requestSeq || 0) + 1;
    stats.changeIgnored = vm.runInContext("DATA_CHANGE_IGNORED_TABS_", ctx);
    const w0 = stats.dataWrites || 0, v0 = svc.props.get("DATA_CHANGE_VERSION");
    const out = fn();
    // A copy wiped by "Delete everything" has no settings left at all, the counter included: that is a change too.
    if ((stats.dataWrites || 0) !== w0 && svc.props.get("DATA_CHANGE_VERSION") === v0 && svc.props.size > 0 && !process.env.NO_CHANGE_CHECK) {
      if (process.env.CHANGE_DEBUG) console.error("CHG " + what + " :: " + [...new Set(stats.writeStacks || [])].join("\n   "));
      throw new Error("change counter: '" + what + "' wrote to the Sheet without moving DATA_CHANGE_VERSION (DataVersion.gs)");
    }
    return out;
  };
  const rt = {
    ctx, svc, state, ACCESS_CODE, stats, resetStats,
    sheet: (name) => svc.ss.getSheetByName(name),
    // Call the real doPost exactly as the web app would, return the decoded reply.
    api(action, payload = {}) {
      ctx.__body = JSON.stringify({ accessCode: ACCESS_CODE, action, payload });
      const out = changeChecked(action, () => vm.runInContext("doPost({ postData: { contents: __body } }).getContent()", ctx));
      const res = JSON.parse(out);
      if (!res.ok) throw new Error(res.error);
      return res.data;
    },
    // params = the link's query (?k=… for the Apple Pay shortcut's door), as Apps Script hands it over in e.parameter.
    rawPost(bodyText, params) {
      ctx.__body = bodyText;
      ctx.__params = params || {};
      return JSON.parse(changeChecked("rawPost", () => vm.runInContext("doPost({ postData: { contents: __body }, parameter: __params }).getContent()", ctx)));
    },
    // Rows of a sheet as plain objects (by header), straight from the fake sheet.
    rows(name) { return vm.runInContext(`getAllRows(${JSON.stringify(name)})`, ctx); },
    // A timer run is checked like a request: if it wrote to the Sheet, the change counter must have moved (DataVersion.gs).
    run(code) {
      if (/\brunAutomation\(\)/.test(code)) return changeChecked("runAutomation", () => vm.runInContext(code, ctx));
      return vm.runInContext(code, ctx);
    }
  };
  return rt;
}

module.exports = { createRuntime, ACCESS_CODE };
