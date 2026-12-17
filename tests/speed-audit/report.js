// Speed audit: merges every sweep's rows and server log into one picture.
//   node tests/speed-audit/report.js            → summary on screen + out/all-rows.csv + out/report.json
// Rows: out/rows-*.json (one per tap). Server: out/server-*.jsonl (one per call). Server actions the app can call: every
// callApi("x") in docs/*.js; those never seen in a sweep are listed, so the server pass covers them too.
const fs = require("fs");
const path = require("path");
const OUT = process.env.AUDIT_OUT || path.join(__dirname, "out");
const DOCS = path.join(__dirname, "..", "..", "docs");
const rows = [];
const { phoneCallMs } = require("./recorder");
// The app fetches the period BEFORE the one shown in the background (Overview and Budgets, owner 2026-11-07), so ‹ is instant.
// That call (the same action again, after the first) is not something the person waits for: take it out of the phone estimate.
const PRELOADED = new Set(["getPeriodSummary", "listBudgets"]);
function waitOnly(r) {
  const fg = (r.calls || []).filter((c) => !c.bg);
  const seen = new Set(), preload = [];
  for (const c of fg) { if (PRELOADED.has(c.action) && seen.has(c.action)) preload.push(c); seen.add(c.action); }
  if (!preload.length || !r.waves || r.waves < 2) return r;
  const est = Math.max(0, r.phoneEstMs - preload.reduce((t, c) => t + phoneCallMs(c), 0));
  return { ...r, phoneEstMs: Math.round(est), waves: r.waves - 1, preloaded: preload.length };
}
for (const f of fs.readdirSync(OUT).filter((f) => /^rows-.*\.json$/.test(f))) {
  if (/probe|test|pilot|explore|cov|x\.json$/.test(f)) continue;   // agents' exploration runs, not the sweep
  let list; try { list = JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8")); } catch (e) { continue; }
  if (!Array.isArray(list)) continue;
  for (const r of list) rows.push({ ...waitOnly(r), run: f.slice(5, -5) });
}
const calls = [];
for (const f of fs.readdirSync(OUT).filter((f) => /^server-.*\.jsonl$/.test(f))) {
  for (const l of fs.readFileSync(path.join(OUT, f), "utf8").split("\n").filter(Boolean)) { try { calls.push({ ...JSON.parse(l), run: f }); } catch (e) { /* cut line */ } }
}
// server actions: worst seen per action
const byAction = {};
for (const c of calls) {
  const a = (byAction[c.action] = byAction[c.action] || { action: c.action, n: 0, maxReads: 0, maxCells: 0, maxWrites: 0, repeated: new Set(), cpuMax: 0 });
  a.n++; a.maxReads = Math.max(a.maxReads, c.reads); a.maxCells = Math.max(a.maxCells, c.cells); a.maxWrites = Math.max(a.maxWrites, c.writes || 0); a.cpuMax = Math.max(a.cpuMax, c.cpuMs || 0);
  for (const [k, n] of Object.entries(c.bySheet || {})) if (n > 1 && !/\(1 row\)$/.test(k)) a.repeated.add(`${k}×${n}`);
}
const appActions = new Set();
for (const f of fs.readdirSync(DOCS).filter((f) => f.endsWith(".js"))) {
  for (const m of fs.readFileSync(path.join(DOCS, f), "utf8").matchAll(/callApi(?:Once_)?\(\s*"([A-Za-z]+)"/g)) appActions.add(m[1]);
}
const neverSeen = [...appActions].filter((a) => !byAction[a]).sort();
const flags = (r) => [
  r.phoneEstMs > 8000 && "phone>8s",
  r.waves >= 2 && `${r.waves} waves`,
  r.longestTaskMs > 200 && `frozen ${r.longestTaskMs}ms`,
  r.reactionMs > 150 && `reaction ${r.reactionMs}ms`,
  (r.calls || []).some((c) => c.repeated) && "sheet read twice",
  r.loadingSeen && "loading seen",
  r.timedOut && "timed out",
  r.errors && "errors",
  r.failed && "tap failed"
].filter(Boolean);
const csv = ["run,area,copy,label,reactionMs,readyMs,phoneEstMs,fgCalls,waves,longestTaskMs,calls,flags"];
for (const r of rows) {
  const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
  csv.push([r.run, r.area, r.copy, q(r.label), r.reactionMs, r.readyMs, r.phoneEstMs, r.fgCalls, r.waves, r.longestTaskMs,
    q((r.calls || []).filter((c) => !c.bg).map((c) => `${c.action}:${c.reads}r`).join(" ")), q(flags(r).join("; "))].join(","));
}
fs.writeFileSync(path.join(OUT, "all-rows.csv"), csv.join("\n"));
const report = {
  at: new Date().toISOString(), taps: rows.length, uniqueLabels: new Set(rows.map((r) => r.label)).size, serverCalls: calls.length,
  actionsSeen: Object.keys(byAction).length, appActions: appActions.size, neverSeen,
  slowest: rows.filter((r) => !r.failed).sort((a, b) => b.phoneEstMs - a.phoneEstMs).slice(0, 60).map((r) => ({ label: r.label, copy: r.copy, phoneEstMs: r.phoneEstMs, readyMs: r.readyMs, waves: r.waves, calls: (r.calls || []).filter((c) => !c.bg).map((c) => `${c.action}:${c.reads}r`).join(" "), flags: flags(r) })),
  actions: Object.values(byAction).map((a) => ({ ...a, repeated: [...a.repeated] })).sort((a, b) => b.maxReads - a.maxReads),
  flagged: rows.filter((r) => flags(r).length).map((r) => ({ label: r.label, copy: r.copy, flags: flags(r) }))
};
fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 1));
console.log(`taps ${report.taps} (${report.uniqueLabels} different), server calls ${report.serverCalls}, server actions seen ${report.actionsSeen} of ${report.appActions} the app can call`);
console.log("never seen:", neverSeen.length, neverSeen.join(" "));
console.log("\nslowest (phone estimate):");
for (const s of report.slowest.slice(0, 25)) console.log(`  ${String(s.phoneEstMs).padStart(6)}  ${s.copy.padEnd(6)} ${s.label}  [${s.calls}] ${s.flags.join("; ")}`);
console.log("\nheaviest server actions (max reads):");
for (const a of report.actions.slice(0, 25)) console.log(`  ${String(a.maxReads).padStart(4)}r ${String(a.maxCells).padStart(8)}c ${String(a.maxWrites).padStart(4)}w  ${a.action.padEnd(32)} ${a.repeated.join(", ")}`);
