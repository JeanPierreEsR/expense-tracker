// The setup page (docs/setup/) takes the backend code from our own site (backend.json) and asks GitHub's API, limited per internet connection,
// only when that copy cannot be used. A friend's "Update my app" stopped with "HTTP 403" on 2026-12-27.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SETUP = path.join(__dirname, "..", "..", "docs", "setup");
const html = fs.readFileSync(path.join(SETUP, "index.html"), "utf8");
const from = html.indexOf("let rawBackend = null;"), to = html.indexOf("const prefetched = fetchRawBackend()");
assert.ok(from > 0 && to > from);
const CODE = html.slice(from, to);
const READ_PIN = html.slice(html.indexOf("const readPin = async"), html.indexOf("const pinReady = readPin()"));
assert.ok(READ_PIN.length > 100);
const PIN = "a".repeat(40);
const GOOD = { ref: PIN, count: 2, files: [{ name: "A", source: "a" }, { name: "B", source: "b" }] };

// github: a status (403…) or "ok"; site: the backend.json object, or a status, or "offline".
// pinFile: what pin.json answers when the early read failed ("offline", a status, or the object).
async function run({ pin = PIN, site = GOOD, github = 403, pinFile } = {}) {
  const asked = [];
  const ok = (v) => ({ ok: true, status: 200, json: async () => v, text: async () => v });
  const fetch = async (url) => {
    asked.push(url);
    if (url === "pin.json") { if (pinFile === "offline") throw new Error("Failed to fetch"); return typeof pinFile === "number" ? { ok: false, status: pinFile } : ok(pinFile); }
    if (url === "Install.gs") return ok("// install");
    if (url === "backend.json") { if (site === "offline") throw new Error("Failed to fetch"); return typeof site === "number" ? { ok: false, status: site } : ok(site); }
    if (github !== "ok") return { ok: false, status: github };
    if (/\/commits\?/.test(url)) return ok([{ sha: pin || "f".repeat(40) }]);
    if (/\/contents\//.test(url)) return ok([{ type: "file", name: "G.gs", download_url: "raw/G.gs" }, { type: "file", name: "x.json", download_url: "raw/x" }]);
    return ok("from github");
  };
  const ctx = vm.createContext({ fetch, log: () => {}, pinReady: Promise.resolve(), REPO_API: "https://api.github.com/repos/x/y", T: { codeFail: "friendly" }, encodeURIComponent });
  vm.runInContext(`let pinned = ${JSON.stringify(pinFile === undefined ? pin : "")}, pinKnown = ${pinFile === undefined};` + READ_PIN + CODE, ctx);
  try { return { got: JSON.parse(JSON.stringify(await vm.runInContext("fetchRawBackend()", ctx))), asked }; } catch (e) { return { error: e.message, asked }; }
}

test("the code comes from our own site and GitHub is never asked", async () => {
  const { got, asked } = await run();
  assert.equal(got.stamp, PIN);
  assert.deepEqual(got.files, [{ name: "A", type: "SERVER_JS", source: "a" }, { name: "B", type: "SERVER_JS", source: "b" }]);
  assert.ok(!asked.some((u) => /github/.test(u)));
});

test("a copy that is missing, unreachable, of another pin or incomplete is never installed: GitHub is asked instead", async () => {
  for (const site of [404, "offline", { ...GOOD, ref: "b".repeat(40) }, { ...GOOD, count: 3 }, { ref: PIN, count: 0, files: [] }, { ref: PIN, count: 1, files: [{ name: "A" }] }]) {
    const { got } = await run({ site, github: "ok" });
    assert.deepEqual(got.files, [{ name: "G", type: "SERVER_JS", source: "from github" }], JSON.stringify(site));
    assert.equal(got.stamp, PIN);
  }
});

test("not pinned: the newest backend is asked from GitHub, as before", async () => {
  const { got, asked } = await run({ pin: "", github: "ok" });
  assert.equal(got.stamp, "f".repeat(40));
  assert.ok(!asked.includes("backend.json"));
});

test("when both fail the person reads a plain message, in both languages, not 'HTTP 403'", async () => {
  assert.equal((await run({ site: 404 })).error, "friendly");
  assert.equal((html.match(/^ {4}codeFail: '/gm) || []).length, 2);
});

test("the published copy is whole and belongs to the pin friends are held at", () => {
  const pin = JSON.parse(fs.readFileSync(path.join(SETUP, "pin.json"), "utf8")).pin;
  const b = JSON.parse(fs.readFileSync(path.join(SETUP, "backend.json"), "utf8"));
  assert.equal(b.ref, pin);
  assert.equal(b.files.length, b.count);
  assert.ok(b.files.some((f) => f.name === "Api") && b.files.every((f) => f.name && f.source));
});

test("a version file that cannot be read never means 'install the newest': it is asked again, and if it still fails nothing is installed", async () => {
  for (const pinFile of ["offline", 503, {}]) {
    const { error, asked } = await run({ pinFile, github: "ok" });
    assert.equal(error, "friendly", JSON.stringify(pinFile));
    assert.ok(!asked.some((u) => /github/.test(u)), "the newest code is never asked for");
  }
  assert.equal((await run({ pinFile: { pin: PIN } })).got.stamp, PIN, "read the second time: goes on");
  assert.equal((await run({ pin: "", pinFile: { pin: "" }, github: "ok" })).got.stamp, "f".repeat(40), "an empty pin on purpose still means the newest");
});
