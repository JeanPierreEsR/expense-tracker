// Speed audit: which agent owns each handler of the inventory (by file, the function it sits in and what it listens on).
// First matching rule wins; what matches nothing goes to "misc" (shared by the follow-up round).
const RULES = [
  ["mydata", /^statement|statements\.js|stmt|tidy|deleted|import|export|mydata|myData|noAcct|NoAccount|annualClean|Annual(Clean)?/i],
  ["review", /review|pending|conv(ert)?|confirm(Many|All)?|reassign|inproc|Inproc/i],
  ["loans", /loan|friend|repay|settle|forgiv|bankLoan|Bank ?loan|installment|owed|money(Queue|Action)/i],
  ["budgets", /budget/i],
  ["overview", /overview|projection|period|month(ly)?Hist|pace|chart|proj[A-Z]|override/i],
  ["form", /entry(Form|Sheet)|newEntry|fab|submit|split|bill|tag|currency(Pick|Screen|Modal)|amount|category(Pick|Grid)|receipt|parts|transfer|exchange|guidedEntry|purchase|catModal|catPicker|payor|payer|refund/i],
  ["more1", /recurring|programmed|trip|compan|project|business|account|paymentMethod|pm[A-Z]|Pm[A-Z]|balance|invest|platform|categor|igv/i],
  ["more2", /rate|currenc|bankMail|bank(Email|Rule)|email|mail|profile|myTabs|navTab|whatsapp|wa[A-Z]|telegram|feedback|privacy|perf|signout|signOut|session|device|language|lang|howTo|tour|welcome|onboard|whatsNew|deleteEverything|share|applePay/i],
  ["home", /home|search|filter|glance|entr(y|ies)|editMode|editbar|select|day|row|card|nudge/i],
  ["tutorials", /spot|tip|tutorial|practice|guide|pop[A-Z]|idle|teach|bubble|help/i]
];
// 1) a handler on an element written in index.html belongs to the screen or sheet around that element
const fs = require("fs");
const path = require("path");
const html = fs.readFileSync(path.join(__dirname, "..", "..", "docs", "index.html"), "utf8");
const CONTAINER_AREA = [
  [/screen-(my-data|tidy|deleted|export|statements)|statement|stmt|entries-bulk|cat-bulk|move-modal/, "mydata"],
  [/screen-(recurring|accounts|categories|trips|trip-detail|business)|recurring|trip|company|igv|opening|accountant|person-modal|expected|project|pm-modal|pmsplit|psplit|cat-modal|tag-modal|units|unit-modal|contract|pkg|partner|co-funding|constancia|close-modal|share-modal|payor|paused|balance-modal|history-modal/, "more1"],
  [/screen-(exchange-rates|perf|change-log|bank-emails|my-profile|feedback-privacy|friends|more)|rate|main-currency|extras|perf-share|erase|bank-ready|fb-modal|bank-sample|bank-mail|tour-choice|whats-new|update-modal|name-ask/, "more2"],
  [/screen-loans|loan|friend-screen|repay|settlement|nothing-owed|forgive|bank-(loan|schedule|early|record)|reassign|remind|paid-picker/, "loans"],
  [/screen-budgets|budget/, "budgets"],
  [/screen-(overview|projections)|pace|drilldown|period-picker|projection/, "overview"],
  [/review|inproc|xpair|xsugg|xlink|exchange-modal/, "review"],
  [/currency-modal|part-share|bill-modal|charges|refund|amount-ask|edit-entry|entry-log/, "form"],
  [/screen-entries|search-filters|not-saved|app-confirm/, "home"]
];
const containers = [...html.matchAll(/id="((?:screen-[a-z-]+)|[a-z0-9-]+-backdrop(?:-method)?)"/g)].map((m) => ({ id: m[1], at: m.index }));
const idArea = {};
for (const m of html.matchAll(/id="([A-Za-z0-9_-]+)"/g)) {
  let c = null;
  for (const k of containers) { if (k.at <= m.index) c = k; else break; }
  if (!c) continue;
  const hit = CONTAINER_AREA.find(([re]) => re.test(c.id));
  idArea[m[1]] = hit ? hit[1] : null;
}
const idContainer = {};
for (const m of html.matchAll(/id="([A-Za-z0-9_-]+)"/g)) { let c = null; for (const k of containers) { if (k.at <= m.index) c = k; else break; } if (c) idContainer[m[1]] = c.id; }
function byElementContainer(h) {
  const m = String(h.target).match(/getElementById\(\s*"([^"]+)"\s*\)|\$\(\s*"#([A-Za-z0-9_-]+)"|querySelector\(\s*"#([A-Za-z0-9_-]+)"/);
  const id = m && (m[1] || m[2] || m[3]);
  return id ? idContainer[id] || "" : "";
}
function byElement(h) {
  const m = String(h.target).match(/getElementById\(\s*"([^"]+)"\s*\)|\$\(\s*"#([A-Za-z0-9_-]+)"|querySelector\(\s*"#([A-Za-z0-9_-]+)"/);
  const id = m && (m[1] || m[2] || m[3]);
  return id ? idArea[id] || null : null;
}
function areaOfRaw(h) {
  const el = byElement(h);
  if (el) return el;
  const hay = `${h.file} ${h.in} ${h.target} ${h.from || ""}`;
  if (h.file === "statements.js" || h.file === "statement-table.js") return "mydata";
  if (h.file === "spotlight.js" || h.file === "tour-scenes.js") return "tutorials";
  for (const [a, re] of RULES) if (re.test(hay)) return a;
  return "misc";
}
// 3) what is still unknown takes the area of the nearest known handler in the same file (the code is grouped by feature)
let cache = null;
function areaOf(h) {
  if (!cache) cache = new Map();
  if (cache.has(h.id)) return cache.get(h.id);
  const a = areaOfRaw(h);
  cache.set(h.id, a);
  return a;
}
function assignAll(handlers) {
  const first = handlers.map((h) => ({ h, a: areaOfRaw(h) }));
  for (const x of first) {
    if (x.a !== "misc" || /^document$/.test(String(x.h.target).trim())) continue;
    let best = null;
    for (const y of first) if (y.a !== "misc" && y.h.file === x.h.file && (!best || Math.abs(y.h.line - x.h.line) < Math.abs(best.h.line - x.h.line))) best = y;
    if (best && Math.abs(best.h.line - x.h.line) < 400) x.a = best.a;
  }
  for (const x of first) {
    if (x.a === "misc" || x.a === "tutorials") x.a = "shared";
    if (x.a === "budgets") x.a = "overview";
    if (x.a === "more1") x.a = /recurring|programmed|trip|skip|expected|occurrence/i.test(`${x.h.in} ${x.h.target}`) || /screen-(recurring|trips|trip-detail)|recurring|trip/.test(String(byElementContainer(x.h))) ? "plans" : "setup";
    if (x.a === "more2") x.a = "settings";
    if (x.a === "setup" && (/busine|compan|project|igv|unit|contract|pkg|partner|accountant|constancia|funding|co[A-Z]|Igv|Biz|biz/i.test(`${x.h.in} ${x.h.target}`) || /business|company|igv|accountant|person-modal|project|units|unit-modal|contract|pkg|partner|co-funding|constancia|close-modal|share-modal|expected/.test(String(byElementContainer(x.h))))) x.a = "business";
  }
  return first.map((x) => ({ ...x.h, area: x.a }));
}
module.exports = { assignAll };
if (require.main === module) {
  const inv = require("./out/inventory.json");
  const all = assignAll(inv.handlers);
  const c = {}; all.forEach((h) => { c[h.area] = (c[h.area] || 0) + 1; });
  console.log(c);
  all.filter((h) => h.area === "shared").forEach((h) => console.log(h.id, h.in, "|", h.target, "| branches", h.branches.length));
}
