// Loading-status sweep: sorts the rows of out-loading/ (made with loading-probe.js) into the kinds of miss of the plan
// ("Loading-status sweep - plan", 2026-12-18). Only taps whose own server calls the screen waited for are judged.
//   node tests/speed-audit/loading-report.js [dir] [--json]
// Times are on the test copy (each call waits 300 ms, processor slowed 4x); on the owner's phone a call is ≈3.5 s.
const fs = require("fs");
const path = require("path");
const dir = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : path.join(__dirname, "out-loading");
const rows = [];
for (const f of fs.readdirSync(dir)) if (/^rows-.*\.json$/.test(f)) {
  try { JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).forEach((r) => rows.push(Object.assign({ file: f }, r))); } catch (e) { /* half-written */ }
}
const LATE = 300;   // a status later than this after the tap (the test copy's slowed processor makes 0.1 s too tight to read)
const kinds = { none: [], late: [], early: [], quiet: [] };
for (const r of rows) {
  if (r.failed || r.fgLastEndMs == null || !isFinite(r.fgLastEndMs) || r.fgLastEndMs < 250) continue;   // no own call, or answered at once
  const changedAfter = r.lastChangeMs > r.fgLastEndMs - 50;   // the screen changed when the answer came: it was waiting for it
  if (r.statusFirstMs == null) {
    if (!changedAfter) continue;   // the call changed nothing on screen (a background save already shown)
    if (r.fgLastEndMs - (r.reactionMs || 0) < 400) continue;   // the answer came right after the screen reacted: nothing to see
    (r.reactionMs == null || r.reactionMs > LATE ? kinds.none : kinds.quiet).push(r);
    continue;
  }
  if (r.statusFirstMs > 600 && r.reactionMs != null && r.reactionMs + 400 < r.statusFirstMs) kinds.late.push(r);
  if (r.statusGoneMs != null && r.statusGoneMs < r.fgLastEndMs - 300 && r.statusGoneMs < r.lastChangeMs - 300) kinds.early.push(r);
}
const byLabel = (list) => {
  const m = new Map();
  for (const r of list) { const k = r.label; const e = m.get(k) || { label: k, copies: new Set(), worst: r, n: 0 }; e.copies.add(r.copy); e.n++; if ((r.fgLastEndMs || 0) > (e.worst.fgLastEndMs || 0)) e.worst = r; m.set(k, e); }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
};
const titles = {
  none: "Nothing changes on screen while it waits (no status)",
  quiet: "Screen changes at once, then again when the answer comes, with no status in between",
  late: "Status shows, but late",
  early: "Status goes before the screen is done"
};
const out = {};
for (const k of Object.keys(kinds)) out[k] = byLabel(kinds[k]).map((e) => ({ label: e.label, copies: [...e.copies].join(","), area: e.worst.area,
  reactionMs: e.worst.reactionMs, statusFirstMs: e.worst.statusFirstMs, statusGoneMs: e.worst.statusGoneMs, statusWhat: e.worst.statusWhat,
  callsAnsweredMs: e.worst.fgLastEndMs, lastChangeMs: e.worst.lastChangeMs, lastWhere: e.worst.lastWhere, calls: (e.worst.calls || []).filter((c) => !c.bg).map((c) => c.action).join(",") }));
if (process.argv.includes("--json")) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
console.log(`${rows.length} rows read from ${dir}`);
for (const k of Object.keys(out)) {
  console.log(`\n## ${titles[k]} — ${out[k].length}`);
  for (const e of out[k]) console.log(`- [${e.area}] ${e.label} (${e.copies}) react ${e.reactionMs} · status ${e.statusFirstMs ?? "-"}→${e.statusGoneMs ?? "-"} ${e.statusWhat || ""} · answered ${e.callsAnsweredMs} · last change ${e.lastChangeMs} in ${e.lastWhere || "?"} · ${e.calls}`);
}
