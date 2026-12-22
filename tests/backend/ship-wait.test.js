// ship.sh waits its turn when another chat is shipping, and leaves a "blocked" note only when another chat was in the way
// (the owner's permission hook reads that note). Runs the real ship.sh in a throwaway repository with its own fake GitHub.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");

const SHIP = path.join(__dirname, "..", "..", "ship.sh");
const ENV = { ...process.env, SHIP_WAIT_STEP: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
delete ENV.NODE_TEST_CONTEXT;

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ship-wait-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "repo");
  const git = (...a) => execFileSync("git", a, { cwd: repo, env: ENV, stdio: "pipe" }).toString().trim();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", path.join(root, "hub.git")], { env: ENV });
  fs.mkdirSync(path.join(repo, "tests", "backend"), { recursive: true });
  git("init", "-q", "-b", "main");
  fs.copyFileSync(SHIP, path.join(repo, "ship.sh"));
  fs.writeFileSync(path.join(repo, "tests", "backend", "ok.test.js"), 'require("node:test")("ok", () => {});\n');
  fs.writeFileSync(path.join(repo, "note.txt"), "one\n");
  git("add", "-A"); git("commit", "-qm", "start");
  git("remote", "add", "origin", path.join(root, "hub.git")); git("push", "-q", "origin", "main");
  git("switch", "-qc", "chat/one"); fs.writeFileSync(path.join(repo, "note.txt"), "chat\n"); git("commit", "-qam", "chat"); git("switch", "-q", "main");
  const lock = path.join(repo, ".git", "ship.lock");
  return {
    repo, git, lock, note: path.join(repo, ".git", "ship-blocked", "chat_one"),
    hold(pid) { fs.mkdirSync(lock); fs.writeFileSync(path.join(lock, "pid"), String(pid)); },
    ship(env) {
      const p = spawn("bash", ["ship.sh", "chat/one", "msg"], { cwd: repo, env: { ...ENV, ...env } });
      const r = { out: "" };
      p.stdout.on("data", (d) => (r.out += d)); p.stderr.on("data", (d) => (r.out += d));
      r.done = new Promise((ok) => p.on("close", (code) => ok(code)));
      return r;
    },
  };
}
const until = async (fn) => { for (let i = 0; i < 200 && !fn(); i++) await new Promise((r) => setTimeout(r, 100)); assert.ok(fn()); };

test("a ship waits for another chat's ship, then goes on by itself", async (t) => {
  const s = setup(t);
  s.hold(process.pid);
  fs.writeFileSync(path.join(s.repo, "note.txt"), "half done by the other ship\n"); // must not read as loose changes
  const r = s.ship();
  await until(() => r.out.includes("Waiting for my turn"));
  assert.ok(fs.existsSync(s.note));
  s.git("checkout", "-q", "--", "note.txt");
  fs.rmSync(s.lock, { recursive: true });
  assert.equal(await r.done, 0, r.out);
  assert.match(r.out, /My turn[\s\S]*DONE/);
  assert.equal(s.git("rev-parse", "main"), s.git("rev-parse", "origin/main"));
  assert.ok(!fs.existsSync(s.note) && !fs.existsSync(s.lock));
});

test("too long a wait stops with nothing changed, keeps the note and the other ship's lock", async (t) => {
  const s = setup(t);
  s.hold(process.pid);
  const before = s.git("rev-parse", "main");
  const r = s.ship({ SHIP_WAIT_MAX: "1" });
  assert.equal(await r.done, 1, r.out);
  assert.ok(fs.existsSync(s.note) && fs.existsSync(s.lock));
  assert.equal(s.git("rev-parse", "main"), before);
});

test("a crashed ship's lock is taken over", async (t) => {
  const s = setup(t);
  s.hold(99999999);
  const r = s.ship();
  assert.equal(await r.done, 0, r.out);
});

test("a conflict with another chat's work leaves the note; failing tests do not", async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.repo, "note.txt"), "other chat\n"); s.git("commit", "-qam", "other"); s.git("push", "-q", "origin", "main");
  const r = s.ship();
  assert.equal(await r.done, 1);
  assert.match(r.out, /conflicts with newer work/);
  assert.ok(fs.existsSync(s.note));

  const f = setup(t);
  f.git("switch", "-q", "chat/one");
  fs.writeFileSync(path.join(f.repo, "tests", "backend", "ok.test.js"), 'require("node:test")("bad", () => { throw new Error("no"); });\n');
  f.git("commit", "-qam", "bad"); f.git("switch", "-q", "main");
  const q = f.ship();
  assert.equal(await q.done, 1);
  assert.match(q.out, /Tests FAILED/);
  assert.ok(!fs.existsSync(f.note));
});
