// Round 2, step 2a: proves on the server side that every AUDIT_STATES situation is really there (fast: no browser).
// Boots the same test copy as the server (owner style, demo data, AUDIT_STATES=1) through its own HTTP API on a scratch port.
const { spawn } = require("child_process");
const path = require("path");
const PORT = Number(process.env.PORT || 4363);
const base = `http://localhost:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const child = spawn(process.execPath, [path.join(__dirname, "../../harness/server.js")], { env: { ...process.env, PORT: String(PORT), AUDIT_STATES: "1", SKIP_WELCOME: "1", SLOW: "", SLOW_FIXED: "" }, stdio: ["ignore", "ignore", "pipe"] });
  let err = ""; child.stderr.on("data", (d) => (err += d));
  try {
    for (let i = 0; i < 150; i++) { try { await fetch(base + "/login"); break; } catch (e) { await sleep(300); } }
    const api = async (action, payload = {}) => {
      const r = await (await fetch(base + "/api", { method: "POST", body: JSON.stringify({ accessCode: "test-access-code", action, payload, lang: "en" }) })).json();
      if (r && r.ok === false) throw new Error(action + ": " + (r.error || JSON.stringify(r)).slice(0, 200));
      return r && r.data !== undefined ? r.data : r;
    };
    const checks = [];
    const check = async (name, fn) => { try { const v = await fn(); const [ok, info] = Array.isArray(v) ? v : [!!v, ""]; checks.push([ok ? "OK " : "NO ", name, info || ""]); } catch (e) { checks.push(["ERR", name, e.message.slice(0, 160)]); } };
    const meta = await api("getMeta");
    const entries = (await api("listEntries", { q: "Audit", limit: 200 }).catch(() => null));
    await check("payors merge question asked", () => (meta.payorMergeAsk || []).length > 0);
    await check("account with currency list PEN (Main debit)", () => (meta.paymentMethods || []).some((p) => p.nickname === "Main debit" && /PEN/.test(String(p.currencies || ""))));
    await check("no-digit card, broker, join pair, move pair", () => ["Audit card no digits", "Audit Broker", "Audit BCP soles", "Audit BCP dollars", "Audit old savings", "Audit new savings"].every((n) => (meta.paymentMethods || []).some((p) => p.nickname === n)));
    const glance = await api("getHomeGlance");
    await check("Home red card: a rate missing (JPY)", () => [JSON.stringify(glance).includes("JPY"), JSON.stringify(Object.keys(glance)).slice(0, 150)]);
    await check("exchange halves can be linked", async () => { for (let n = 1; n < 40; n++) { const c = await api("listExchangeLinkCandidates", { id: "audit-xout-" + n }).catch(() => null); if (c) return [c.length > 0, "audit-xout-" + n + ": " + c.length]; } return false; });
    await check("Tidy: person group + suggestion group", async () => { const t = await api("listTidyGroups", {}); const g = t.groups || t; const s = JSON.stringify(g); return [/MARIA PEREZ/i.test(s) && /DEMO MARKET/i.test(s) && /suggestion/.test(s), "groups " + g.length]; });
    await check("move preview offers balance choice", async () => { const p = await api("previewAccountMove", { from: "audit-move-a", to: "audit-move-b", fromId: "audit-move-a", toId: "audit-move-b" }); return [!!(p.balanceChoices || p.balance_choices), JSON.stringify(p).slice(0, 200)]; });
    await check("join offer for the BCP pair", async () => { const p = await api("previewAccountMove", { from: "audit-join-pen", to: "audit-join-usd", fromId: "audit-join-pen", toId: "audit-join-usd" }); return [!!p.merge, JSON.stringify(p).slice(0, 200)]; });
    await check("open balance difference", async () => { const g = await api("listStatementGaps"); return JSON.stringify(g).includes("open"); });
    await check("statement inbox scan finds the 3 mails", async () => { await api("admin_scanStatementInbox").catch(() => null); const i = await api("listStatementInbox"); const s = JSON.stringify(i); return [/audit-locked/.test(s) && /audit-statement/.test(s), s.slice(0, 200)]; });
    const trips = await api("listTrips").catch(() => []);
    const beach = (trips.trips || trips).find((t) => t.name === "Demo Beach weekend");
    await check("trip: missing rate + unlinked payment + 2 currencies", async () => { const d = await api("getTripDetail", { id: beach.id }); const s = JSON.stringify(d); const got = [/JPY/.test(s) && "JPY", /Audit estimate paid outside/.test(s) && "unlinked", /USD/.test(s) && "USD"].filter(Boolean); return [got.length === 3, got.join(",") + " " + Object.keys(d).join(",")]; });
    const bal = await api("listLoanBalances", { withUnreadable: true });
    await check("Loans: sheet check flags the typed repayment", () => [JSON.stringify(bal.sheet_check || {}).includes("Audit Typed"), JSON.stringify(bal.sheet_check || {}).slice(0, 150)]);
    const bs = JSON.stringify(bal.balances || bal);
    await check("Loans: Demo Owes me in PEN and USD", () => { const b = (bal.balances || []).filter((x) => /Demo Owes me/.test(x.friend_name || x.name || "")); return [new Set(b.map((x) => x.currency)).size > 1 || /USD/.test(JSON.stringify(b)), JSON.stringify(b).slice(0, 200)]; });
    await check("Loans: bank loan, small rest, many loans", () => [/Audit Bank/.test(bs) && /Audit Small rest/.test(bs) && /Audit Many loans/.test(bs), ""]);
    await check("Project loan", async () => { const s = JSON.stringify(await api("listLoans", {}).catch(() => bal)); return [/Audit Project debtor/.test(bs) || /Audit project advance/.test(s), ""]; });
    await check("Recently deleted: 2 batches + 2 moves", async () => { const d = JSON.stringify(await api("listDeletedEntries", {})); const m = await api("listAccountMoves", {}).catch((e) => ({ err: e.message })); return [/Audit deleted 1/.test(d) && /Audit deleted 2/.test(d) && (m.moves || []).length >= 2, "moves " + JSON.stringify(m).slice(0, 160)]; });
    await check("card known from its statement", async () => { const b = JSON.stringify(await api("listPaymentMethodBalances", {})); return [/statement_closed":"20/.test(b), ""]; });
    checks.forEach((c) => console.log(c.join("  ")));
  } finally {
    child.kill();
    if (err.trim()) console.log("--- server stderr\n" + err.slice(0, 3000));
  }
})();
