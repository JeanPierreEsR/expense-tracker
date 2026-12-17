// Speed audit (2026-12-16): which tap / pick handlers ran in ANY sweep so far. Reads out/coverage-*.json and the inventory made from
// the files as served (out/served), prints the covered share, and writes out/uncovered.json (what the next round must reach).
//   node tests/speed-audit/coverage.js [--area-of <file:line>]
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const OUT = process.env.AUDIT_OUT || path.join(__dirname, "..", "out");
const inv = path.join(require("os").tmpdir(), `speed-audit-inv-${process.pid}.json`);   // per run: several agents check at once
execFileSync(process.execPath, [path.join(__dirname, "..", "inventory.js")], { env: { ...process.env, INVENTORY_SRC: path.join(OUT, "served"), INVENTORY_OUT: inv }, stdio: "ignore" });
const { assignAll } = require("../areas");
const parsedInv = JSON.parse(fs.readFileSync(inv, "utf8"));
fs.rmSync(inv, { force: true });
const handlers = assignAll(parsedInv.handlers), unresolved = parsedInv.unresolved;
const onlyArea = (process.argv.find((a) => a.startsWith("--area=")) || "").slice(7);
// per file: every block range seen, with the count of each run; an offset counts as run when the innermost range around it ran in any run
const byFile = {};
for (const f of fs.readdirSync(OUT).filter((f) => /^coverage-(?!summary).*\.json$/.test(f))) {
  for (const script of JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8"))) {
    // one run of one script = all its ranges together (a function never called shows only as a count-0 range inside its parent)
    (byFile[script.file] = byFile[script.file] || []).push(script.functions.flatMap((fn) => fn.ranges));
  }
}
function ran(file, off) {
  const fns = byFile[file];
  if (!fns) return false;
  for (const ranges of fns) {   // any run where the innermost range around the offset ran
    let best = null;
    for (const r of ranges) if (r.startOffset <= off && off < r.endOffset && (!best || r.endOffset - r.startOffset <= best.endOffset - best.startOffset)) best = r;
    if (best && best.count > 0) return true;
  }
  return false;
}
const units = [];
for (const h of handlers) {
  units.push({ id: h.id, area: h.area, kind: "handler", event: h.event, target: h.target, in: h.in, from: h.from, ran: ran(h.file, h.bodyStart) });
  for (const b of h.branches) units.push({ id: `${h.file}:${b.line}`, area: h.area, kind: "branch", of: h.id, test: b.test, ran: ran(h.file, b.start) });
}
const done = units.filter((u) => u.ran).length;
const hs = units.filter((u) => u.kind === "handler"), bs = units.filter((u) => u.kind === "branch");
console.log(`handlers run: ${hs.filter((u) => u.ran).length}/${hs.length}   branches run: ${bs.filter((u) => u.ran).length}/${bs.length}   total ${(100 * done / units.length).toFixed(1)}%   (+${unresolved.length} handlers made by other code, checked by hand)`);
const areas = [...new Set(units.map((u) => u.area))].sort();
for (const a of areas) { const us = units.filter((u) => u.area === a); console.log(`  ${a.padEnd(10)} ${us.filter((u) => u.ran).length}/${us.length}`); }
const left = units.filter((u) => !u.ran);
if (onlyArea) {
  console.log(`\nNot run yet in "${onlyArea}" (file:line — event — on what — inside which function):`);
  for (const u of left.filter((u) => u.area === onlyArea)) console.log(u.kind === "branch" ? `  ${u.id} — branch of ${u.of}: if (${u.test})` : `  ${u.id} — ${u.event} — ${u.target} — in ${u.in}${u.from ? " (wired at " + u.from + ")" : ""}`);
}
fs.writeFileSync(path.join(OUT, "uncovered.json"), JSON.stringify(left, null, 1));
fs.writeFileSync(path.join(OUT, "summary-coverage.json"), JSON.stringify({ at: new Date().toISOString(), handlers: hs.length, handlersRun: hs.filter((u) => u.ran).length, branches: bs.length, branchesRun: bs.filter((u) => u.ran).length }, null, 1));
