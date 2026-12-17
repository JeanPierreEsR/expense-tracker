// Speed guard (2026-12-17): no backend action may read more sheets than the numbers saved in speed-guard.json (tests/speed-guard.js).
// Each sheet read is a trip to Google on the real Sheet. If an action must read more on purpose, save the new numbers with
// `node tests/speed-guard.js --write` and say why in the commit.
const test = require("node:test");
const assert = require("node:assert/strict");
const { measure, baseline } = require("../speed-guard");

test("no action reads more sheets than before (speed guard)", () => {
  const now = measure(), was = baseline();
  const worse = Object.keys(now).filter((k) => was[k] !== undefined && now[k] > was[k]).map((k) => `${k}: ${was[k]} -> ${now[k]} reads`);
  assert.deepEqual(worse, [], "these now read more sheets:\n" + worse.join("\n") + "\n(on purpose? node tests/speed-guard.js --write)");
  const missing = Object.keys(now).filter((k) => was[k] === undefined);
  assert.deepEqual(missing, [], "new actions not in speed-guard.json yet: node tests/speed-guard.js --write");
});
