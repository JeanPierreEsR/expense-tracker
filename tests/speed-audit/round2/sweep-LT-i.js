// Round 2, lane LT, part I: install screen and sign-in screen (signed out). The recorder's browser is made to look like iPhone Safari
// with an init script (navigator.userAgent), storage is emptied by script (not timed), and the real buttons are tapped.
const R = require("../recorder");
const make = require("./sweep-LT-lib");
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
(async () => {
  const copy = await R.startCopy({ agent: "r2-LT-i", copy: "friend", port: 4383 });
  const s = await R.open(copy, { teach: false });
  const h = make(s, "I");
  const { p, T, TI, TY, X, look, sleep, vis } = h;
  const API = copy.base + "/api";
  await s.ctx.addInitScript((ua) => { try { Object.defineProperty(navigator, "userAgent", { get: () => ua }); } catch (e) {} }, UA);
  await s.ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: copy.base }).catch((e) => console.log("perm", e.message));
  const fresh = async (opts = {}) => {
    await p.goto(copy.base + "/login"); await p.waitForURL((u) => !/\/login/.test(u.pathname), { waitUntil: "commit", timeout: 20000 }).catch(() => {});
    await p.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }).catch(() => {});
    await s.ctx.clearCookies();
    await p.addInitScript ? 0 : 0;
    if (opts.handoff) await p.evaluate((t) => localStorage.setItem("etSigninHandoff", t), opts.handoff);
    if (opts.apiUrl) await p.evaluate((u) => localStorage.setItem("apiUrl", u), opts.apiUrl);
    await p.goto(copy.base + "/");
    await p.waitForFunction(() => !!window.__audit, null, { timeout: 20000 });
    await sleep(2500);
  };
  try {
    // the sign-in text the setup page would leave in Safari
    await p.goto(copy.base + "/login"); await p.waitForURL((u) => !/\/login/.test(u.pathname), { waitUntil: "commit", timeout: 20000 }).catch(() => {});
    await sleep(1500);
    const text = await p.evaluate((api) => SigninLink.make(api, "test-access-code"), API);
    console.log("signin text:", text.slice(0, 30));

    const on = (n) => !process.env.PHASE || process.env.PHASE === n;
    // (a page that loads again loses the code-coverage of the one before: each phase is run on its own, PHASE=1..4)
    // 1. install screen
    if (on("1")) {
    await fresh({ handoff: text });
    console.log("install visible:", await vis("#install-block"));
    await look("install", "#setup-screen");
    await T("#install-copy-btn", "r2 Install screen: Copy my sign-in");
    await T("#a2hs-anim", "r2 Install screen: tap the little picture");
    await T("#a2hs-anim", "r2 Install screen: tap the little picture (again)");
    await T("#use-safari-link", "r2 Install screen: Use it in Safari only");
    await sleep(800);
    }
    // 2. paste button (clipboard holds the text)
    if (on("2")) {
    await fresh({});
    await TI("#use-safari-link", "r2 Install screen: Use it in Safari only (to reach the paste button)");
    await sleep(600);
    await p.evaluate((t) => navigator.clipboard.writeText(t), text);
    await T("#paste-btn", "r2 Sign-in: Paste my sign-in");
    await sleep(3000);
    console.log("signed in:", await p.evaluate(() => !!localStorage.getItem("sessionToken") || !!localStorage.getItem("accessCode")));

    }
    // 3. manual paste box
    if (on("3")) {
    await fresh({});
    await TI("#use-safari-link", "r2 Install screen: Use it in Safari only (2)");
    await sleep(600);
    await p.evaluate(() => { const d = document.getElementById("paste-manual"); if (d) d.open = true; });
    await TY("#paste-input", "garbage", "r2 Sign-in: type text in the manual box");
    await T("#paste-manual-btn", "r2 Sign-in: Use this text (garbage, refused)");
    await TY("#paste-input", text, "r2 Sign-in: type the sign-in text in the manual box");
    await T("#paste-manual-btn", "r2 Sign-in: Use this text (valid)");
    await sleep(3000);

    }
    // 4. the access-code form
    if (on("4")) {
    await fresh({ apiUrl: "/api" });
    console.log("code block:", await vis("#setup-code-input"));
    await look("code", "#setup-screen");
    await TY("#setup-code-input", "wrong-code-123", "r2 Sign-in: type a wrong access code");
    await X("r2 Sign-in: submit the access code form (wrong)", async (pg) => { await pg.locator("#setup-code-input").press("Enter"); });
    await sleep(1500);
    await TY("#setup-code-input", "test-access-code", "r2 Sign-in: type the access code");
    await X("r2 Sign-in: submit the access code form", async (pg) => { await pg.locator("#setup-code-input").press("Enter"); });
    await sleep(3000);
    }
  } finally {
    await s.done("r2-LT-i-friend-" + (process.env.TAG || "1") + (process.env.PHASE ? "p" + process.env.PHASE : "")); copy.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
