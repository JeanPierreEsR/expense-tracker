// The review copies (owner, 2027-01-01): the owner goes through the app as a new person, inside his phone, with a to-do menu.
// In a real browser: both starting points open from More, nothing reaches the real copy's server, ticks and comments survive starting
// over, changing the starting point and leaving, and Exit gives the real copy back. Skipped where Playwright is not installed.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const net = require("node:net");
const { spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..");
const core = require(path.join(ROOT, "docs", "company-demo", "engine-core.js"));
const { seed, week, nextMail } = require(path.join(ROOT, "docs", "company-demo", "seed-review.js"));
const { shift } = require(path.join(ROOT, "docs", "company-demo", "clock.js"));
const sources = () => ({
  fakeGoogle: fs.readFileSync(path.join(ROOT, "tests", "harness", "fake-google.js"), "utf8"),
  files: fs.readdirSync(path.join(ROOT, "backend")).filter((f) => f.endsWith(".gs")).map((f) => ({ name: f, source: fs.readFileSync(path.join(ROOT, "backend", f), "utf8") }))
});
let chromium = null;
try { ({ chromium } = require(require.resolve("playwright", { paths: [__dirname, process.env.SCREEN_FIT_DIR || path.join(os.homedir(), ".expense-tracker-tools")] }))); }
catch (e) { /* not installed here */ }
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("brand new: a person's copy (not a company's) whose welcome is still to come, with no friends and no entries", () => {
  const e = core.create(sources(), null, true);
  const caps = e.api("getMeta", {}).capabilities;
  assert.equal(!!caps.companyCopy, false);
  assert.equal(caps.onboarding, true);
  assert.equal(caps.perfLog, false, "a friend's copy, not the owner's");
  assert.equal(e.rows("Friends").length, 0);
  assert.equal(e.rows("Entries").length, 0);
});

test("just set up: the welcome is answered, two BCP accounts with Yape, no entries", () => {
  const e = core.create(sources(), null, true);
  seed(e);
  const meta = e.api("getMeta", {});
  assert.equal(meta.capabilities.onboarding, false);
  const mine = meta.paymentMethods.filter((p) => p.bank_id);
  assert.deepEqual(mine.map((p) => p.last_4).map(String).sort(), ["1234", "4321"]);
  assert.equal(String(meta.settings.yape_pen), String(mine.find((p) => String(p.last_4) === "1234").id));
  assert.ok(meta.categories.some((c) => c.key === "pets"), "the picks added their categories");
  assert.equal(e.rows("Entries").length, 0);
});

test("first week: entries on each of eight days, five bank e-mails waiting, one of them a copy of a hand-made entry; the clock is put back", () => {
  const realDate = Date;
  const e = week(() => core.create(sources(), null, true), shift);
  assert.equal(Date, realDate, "the real clock is back");
  const all = e.rows("Entries"), waiting = all.filter((x) => x.status === "pending"), mine = all.filter((x) => x.status === "confirmed");
  assert.equal(waiting.length, 5);
  assert.ok(waiting.every((x) => x.source === "email"));
  assert.equal(mine.length, 24);
  assert.ok(mine.every((x) => x.source !== "email"), "no e-mail confirmed yet: Needs review's tutorial is still to come");
  assert.equal(new Set(mine.map((x) => String(x.created_at).slice(0, 10))).size, 8, "recorded day by day");
  const first = e.api("getMeta", {}).firstUseDate;
  assert.ok(mine.every((x) => String(x.date).slice(0, 10) >= first), "nothing before the day she started");
  const copy = waiting.find((x) => Number(x.amount) === 28);
  assert.ok(mine.some((x) => Number(x.amount) === 28 && x.type === "expense" && String(x.date).slice(0, 10) === String(copy.date).slice(0, 10)));
});

test("first week opened just after midnight: each e-mail keeps its own day (found at 00:08 on 2027-01-02)", () => {
  const lima = (Date.now() - 5 * 3600000) % 86400000;   // time of day in Lima, ms
  const toMidnight = (3 * 60000 - lima) / 86400000;     // days to add so the clock reads 00:03
  let e;
  try { e = week(() => core.create(sources(), null, true), (d) => shift(d + toMidnight)); } finally { shift(0); }
  const all = e.rows("Entries"), day = (x) => String(x.date).slice(0, 10);
  const copy = all.find((x) => x.status === "pending" && Number(x.amount) === 28);
  assert.ok(all.some((x) => x.status === "confirmed" && x.type === "expense" && Number(x.amount) === 28 && day(x) === day(copy)));
});

test("first week: each bank e-mail brought in becomes one waiting entry, also after the copy is opened again and on a moved clock", () => {
  let e = week(() => core.create(sources(), null, true), shift);
  const waiting = () => e.rows("Entries").filter((x) => x.status === "pending").length;
  for (let i = 1; i <= 5; i++) { assert.equal(nextMail(e), 1); assert.equal(waiting(), 5 + i); }
  e = core.create(sources(), e.snapshot());   // opened again: an empty mailbox, the same Sheet
  try {
    shift(1);
    assert.equal(nextMail(e), 1);
    assert.equal(waiting(), 11);
    assert.ok(new Date() instanceof Date);
  } finally { shift(0); }
});

test("the to-do menu: the starting points, comments that stay, and the real copy back on Exit", { skip: !chromium && "Playwright not installed", timeout: 240000 }, async () => {
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(ROOT, "tests", "harness", "server.js")], { env: { ...process.env, PORT: String(port), SLOW: "" }, stdio: "ignore" });
  const base = `http://localhost:${port}`;
  const browser = await chromium.launch();
  try {
    for (let i = 0; i < 100; i++) { try { await fetch(base + "/login"); break; } catch (e) { await new Promise((r) => setTimeout(r, 200)); } }
    const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
    const errors = [], calls = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("request", (r) => calls.push(r.url()));
    const metaReady = () => page.waitForFunction(() => typeof meta !== "undefined" && meta && meta.capabilities, null, { timeout: 60000 });
    const keys = ["apiUrl", "accessCode", "sessionToken"];
    const signIn = () => page.evaluate((ks) => ks.map((k) => localStorage.getItem(k)), keys);
    const openMenu = async () => { await page.click("#review-bar"); await page.waitForSelector("#review-panel", { state: "visible" }); };
    const menuButton = (key, params) => page.evaluate(([k, p]) => tr(k, p), [key, params]).then((t) => page.locator("#review-panel button", { hasText: t }).first());

    await page.goto(base + "/login");
    await metaReady();
    const before = await signIn();
    await page.waitForFunction(() => !document.getElementById("more-review-btn").hidden);
    await page.evaluate(() => { reviewCopyEnter_(); });   // not awaited: it waits for the answer to its question
    await page.waitForSelector("#app-confirm-ok", { state: "visible" });
    await page.waitForTimeout(600);
    await Promise.all([page.waitForNavigation(), page.click("#app-confirm-ok")]);
    calls.length = 0;   // from here on: the review copy

    // Brand new: the welcome is on screen, under the bar; the accounts step fills itself in, keeping what was typed.
    await page.waitForSelector("#welcome-questions", { state: "visible", timeout: 60000 });
    await page.waitForSelector("#review-bar");
    assert.ok(await page.evaluate(() => document.getElementById("welcome-overlay").getBoundingClientRect().top >= document.getElementById("review-bar").getBoundingClientRect().bottom));
    await page.evaluate(() => { showWelcomeStep_(3); });
    await openMenu();
    await (await menuButton("review.fill", { n: 3 })).click();
    assert.equal(await page.evaluate(() => welcome_.accounts.length), 3);
    assert.ok(await page.evaluate(() => !!welcome_.links.yape_pen));
    // A tick and a comment, which says where it was written.
    await openMenu();
    await page.locator(".review-tasks li").first().locator("button").nth(1).click();
    await page.locator(".review-tasks li").nth(2).locator("button").nth(2).click();
    await page.fill("#review-comment", "El botón no se ve");
    await (await menuButton("review.save")).click();
    assert.match(await page.textContent(".review-said"), /El botón no se ve.*paso 3/);

    // It shows under its own to-do when the menu is opened again, and can be changed there without making a second one.
    await page.click("#review-bar");
    await openMenu();
    const third = page.locator(".review-tasks li").nth(2);
    assert.match(await third.textContent(), /El botón no se ve/);
    await third.locator(".review-said button").first().click();
    assert.equal(await page.inputValue("#review-comment"), "El botón no se ve");
    await page.fill("#review-comment", "El botón no se ve bien");
    await (await menuButton("review.save")).click();
    assert.equal(await page.locator(".review-said").count(), 1);
    assert.match(await third.textContent(), /El botón no se ve bien/);
    // A half-written comment stays in its own box, not in another to-do's.
    await third.locator(".review-row button").nth(2).click();
    await page.fill("#review-comment", "a medias");
    await page.locator(".review-tasks li").nth(1).locator("button").nth(2).click();
    assert.equal(await page.inputValue("#review-comment"), "");

    // The other starting point: no welcome, and the comment is still there.
    await Promise.all([page.waitForNavigation(), (await menuButton("review.switch", { point: "Recién configurada" })).click()]);
    await metaReady();
    await page.waitForSelector("#review-bar");
    assert.equal(await page.isVisible("#welcome-overlay"), false);
    assert.equal(await page.evaluate(() => meta.paymentMethods.filter((p) => p.bank_id).length), 2);
    await openMenu();
    assert.match(await page.textContent(".review-said"), /El botón no se ve/);
    assert.equal(await page.evaluate(() => document.querySelectorAll(".review-tasks li").length), 8);

    // First week: five waiting; a bank e-mail brings one more; the next day is the next day on the phone and on its server.
    await Promise.all([page.waitForNavigation(), (await menuButton("review.switch", { point: "Primera semana" })).click()]);
    await metaReady();
    await page.waitForSelector("#review-bar");
    const waiting = (n) => page.waitForFunction((k) => document.getElementById("review-toggle").textContent.includes("(" + k + ")"), n, { timeout: 60000 });
    await waiting(5);
    await openMenu();
    await (await menuButton("review.mail")).click();
    await waiting(6);
    const day = () => page.evaluate(() => todayLocalISO());
    const today = await day();
    await Promise.all([page.waitForNavigation(), (await menuButton("review.nextDay")).click()]);
    await metaReady();
    assert.equal(Date.parse(await day()) - Date.parse(today), 86400000);
    await waiting(6);
    await page.waitForSelector("#review-bar");
    await openMenu();
    await page.waitForTimeout(1500);
    assert.deepEqual(calls.filter((u) => /\/api\b|script\.google|googleapis|workers\.dev/.test(u)), [], "no request left the phone for a server");

    await Promise.all([page.waitForNavigation(), (await menuButton("review.exit")).click()]);
    await metaReady();
    assert.deepEqual(await signIn(), before, "the real copy's sign-in is back as it was");
    assert.equal(await page.evaluate(() => localStorage.getItem("etCompanyDemo")), null);
    assert.equal(await page.locator("#review-bar").count(), 0);
    assert.equal(await page.evaluate(() => companyDemoSwap_("review").then((r) => r.comments.length)), 1, "the comments wait for the next time");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.kill();
  }
});
