// The Mac helper puts back Yape's small raised "S/" when Tesseract read it as a digit glued to the amount (2026-12-23: a
// received Yape came in with an extra leading 1). Positions mirror a real reading; the amounts are made up.
const test = require("node:test");
const assert = require("node:assert");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");

function fix(text, boxes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ocr-helper-"));
  try {
    fs.copyFileSync(path.join(__dirname, "../../mac-helper/ocr_worker.py"), path.join(dir, "ocr_worker.py"));
    fs.writeFileSync(path.join(dir, "config.json"), "{}");
    const code = "import sys,json; sys.path.insert(0, sys.argv[1]); import ocr_worker as o; a=json.load(sys.stdin); print(json.dumps(o.fix_raised_prefix(a[0], a[1])))";
    return JSON.parse(execFileSync("python3", ["-B", "-c", code, dir], { input: JSON.stringify([text, boxes]) }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// Raised characters stand at 256, real digits at 249, all with their top at 274-275.
const boxes = (raised, rest) => [...raised].map((c, i) => `${c} ${10 + i * 20} 256 ${26 + i * 20} 275 0`)
  .concat([...rest].map((c, i) => `${c} ${60 + i * 20} 249 ${76 + i * 20} ${c === "." ? 253 : 274} 0`)).join("\n");

test("a raised leading 1 is the S/, not a digit", () => {
  assert.equal(fix("¡Te Yapearon!\n1123.40\nAna Lo*", boxes("1", "123.40")), "¡Te Yapearon!\nS/ 123.40\nAna Lo*");
});
test("a raised '51' is the S/ too", () => {
  assert.equal(fix("5170\n", boxes("51", "70")), "S/ 70\n");
});
test("a real amount of the same digits is left alone", () => {
  assert.equal(fix("1123.40\n", boxes("", "1123.40")), "1123.40\n");
});
test("no positions: the text is unchanged", () => {
  assert.equal(fix("1123.40\n", ""), "1123.40\n");
});
