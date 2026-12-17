// Round 2: the made-up locked statement really asks for its password in the app, and opens with "audit123".
const R = require("../recorder");
const F = require("./files");
(async () => {
  const copy = await R.startCopy({ agent: "r2-prove", copy: "owner", port: 4364, env: { AUDIT_STATES: "1" } });
  const s = await R.open(copy, { cpu: 1, coverage: false });
  const p = s.page;
  try {
    await s.start(); await R.sleep(1500);
    await p.evaluate(() => document.querySelectorAll(".currency-modal-backdrop:not([hidden]) .currency-modal-close").forEach((b) => b.click()));
    await p.locator('.nav-btn[data-screen="more"]').click(); await R.sleep(700);
    await p.locator("#more-my-data-btn").click(); await R.sleep(700);
    await p.locator("#data-statements-btn, #data-bank-btn").first().click().catch(async () => { await p.locator("#data-import-btn").click(); await R.sleep(800); await p.locator("#stmt-mode-bank").click(); });
    await R.sleep(1500);
    const locked = F.lockedPdf([[{ x: 40, str: "AUDIT BANK STATEMENT" }]], "audit123");
    await p.locator("#statement-file-input").setInputFiles({ name: "audit-locked.pdf", mimeType: "application/pdf", buffer: locked });
    await p.waitForSelector("#statement-password-backdrop:not([hidden])", { timeout: 15000 });
    console.log("password sheet: shown");
    await p.locator("#statement-password-input").fill("wrong");
    await p.locator("#statement-password-ok").click(); await R.sleep(1500);
    console.log("after a wrong password:", await p.locator("#statement-password-msg").textContent().catch(() => "(closed)"), "| still open:", await p.locator("#statement-password-backdrop").isVisible());
    await p.locator("#statement-password-input").fill("audit123");
    await p.locator("#statement-password-ok").click(); await R.sleep(2500);
    console.log("after audit123: sheet open =", await p.locator("#statement-password-backdrop").isVisible(), "| errors:", s.errors.join(" / ").slice(0, 300));
  } catch (e) { console.log("FAILED:", e.message.split("\n")[0]); await p.screenshot({ path: "/tmp/r2/locked.png" }); }
  finally { await s.done("r2-prove-locked").catch(() => {}); copy.stop(); }
})();
