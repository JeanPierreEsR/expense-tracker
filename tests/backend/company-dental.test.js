// The dental practice sector of the company copy (owner, 2026-12-23): its categories, its own words ("<key>.dental"), what it does not
// start with, and its made-up practice (docs/company-demo/seed-dental.js). A construction copy must read exactly as before.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { freshApp } = require("./helpers");

const ROOT = path.join(__dirname, "..", "..");
const STRINGS = require(path.join(ROOT, "docs", "strings.js"));
const app = fs.readFileSync(path.join(ROOT, "docs", "app.js"), "utf8");
const core = require(path.join(ROOT, "docs", "company-demo", "engine-core.js"));
const { seed } = require(path.join(ROOT, "docs", "company-demo", "seed-dental.js"));
const run = (rt, js) => JSON.parse(rt.run(`JSON.stringify(${js})`));

function copy(sector, name = "Acme Demo", projects = ["Sede Uno"]) {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  rt.run("ROWS_MEMO_ = null; seedCategories(); setSetting_('company_copy', 'yes')");
  if (sector) rt.api("saveCompanySetup", { sector, name, projects });
  return rt;
}
const visible = (rt, type) => rt.rows("Categories").filter((c) => c.type === type && c.hidden !== "yes").map((c) => c.name);
const say = (rt, key, lang = "en") => run(rt, `tr_(${JSON.stringify(key)}, {}, "${lang}")`);

test("a dental practice gets its categories, in both languages, and no Cheques account", () => {
  const rt = copy("dental");
  for (const n of ["Dental materials", "Laboratory", "Assistants & staff", "Rent", "Services & utilities", "Equipment & maintenance", "Courses & association fees", "Loan interest", "Bank fees", "Other"]) assert.ok(visible(rt, "expense").includes(n), n);
  for (const n of ["Consultations", "Treatments", "Payments from clinics", "Other"]) assert.ok(visible(rt, "income").includes(n), n);
  assert.ok(!visible(rt, "expense").some((n) => ["Land", "Materials", "Labor", "Groceries"].includes(n)));
  for (const c of rt.rows("Categories").filter((x) => ["dental_materials", "laboratory", "consultations", "treatments"].includes(x.key))) {
    assert.notEqual(run(rt, `CATEGORY_TRANSLATIONS_[${JSON.stringify(c.key)}].es`), c.name, c.key);
  }
  assert.equal(rt.rows("Payment Methods").filter((p) => p.type === "cheque").length, 0);
});

test("the Cheques heal leaves a practice, and a copy whose welcome has not run, alone; a construction company still gets it", () => {
  const heal = "HEALS_.find(function (h) { return h.id === 'company-cheque-account'; }).run()";
  const cheques = (rt) => rt.rows("Payment Methods").filter((p) => p.type === "cheque").length;
  const dental = copy("dental"); dental.run(heal); assert.equal(cheques(dental), 0);
  const fresh = copy(""); fresh.run(heal); assert.equal(cheques(fresh), 0);
  fresh.api("saveCompanySetup", { sector: "dental", name: "Acme Demo", projects: [] }); assert.equal(cheques(fresh), 0);
  const build = copy("construction"); assert.equal(cheques(build), 1);
  build.run("deleteRowsWhere_('Payment Methods', function (p) { return p.type === 'cheque'; }); deleteRowsWhere_('Settings', function (r) { return r.key === CHEQUE_ACCOUNT_SETTING_; }); ROWS_MEMO_ = null; bumpStructureVersion_();");
  build.run(heal); assert.equal(cheques(build), 1);
});

test("the server speaks the practice's words only on a dental copy", () => {
  const dental = copy("dental"), build = copy("construction"), other = copy("other");
  const { rt: plain } = freshApp({ small: true });
  assert.equal(say(dental, "sales.unitGone"), "That treatment no longer exists.");
  assert.equal(say(dental, "sales.status.available", "es"), "Presupuestado");
  assert.equal(say(dental, "export.h.project", "es"), "Lugar de trabajo");
  const keys = run(build, "Object.keys(BACKEND_STRINGS_).filter(function (k) { return /\\.dental$/.test(k); })");
  assert.ok(keys.length > 30);
  for (const k of keys) for (const lang of ["en", "es"]) for (const rt of [build, other, plain]) {
    const base = k.replace(/\.dental$/, "");
    const mine = run(rt, `BACKEND_STRINGS_[${JSON.stringify(rt !== plain ? base + ".co" : base)}] || BACKEND_STRINGS_[${JSON.stringify(base)}]`)[lang];
    if (typeof mine === "string" && !mine.includes("{")) assert.equal(say(rt, base, lang), mine, `${base} ${lang}`);
  }
});

test("two companies of different sectors: today's company words; one with no sector typed does not count", () => {
  const rt = copy("dental");
  rt.api("addCompany", { name: "Otra Demo", emoji: "" });
  assert.equal(run(rt, "copySector_()"), "dental");
  rt.api("saveCompanySetup", { sector: "construction", name: "Obras Demo", projects: [] });
  assert.equal(run(rt, "copySector_()"), "");
  assert.match(say(rt, "sales.unitGone"), /unit/i);
});

test("the companies list carries the sector: opening the practice's screen must not bring the hidden parts back", () => {
  assert.equal(copy("dental").api("listCompaniesAndProjects", {})[0].sector, "dental");
  assert.match(app, /meta\.companies = companies\.map\([^\n]*sector: sectorOf\(c\) \}\)\);/);
});

test("every dental text has its base text, both languages and the same {values}", () => {
  const holes = (x) => [...new Set(JSON.stringify(x).match(/\{\w+\}/g) || [])].sort().join();
  const { rt } = freshApp({ small: true });
  const server = run(rt, "BACKEND_STRINGS_");
  for (const [name, all] of [["app", STRINGS], ["server", server]]) {
    for (const k of Object.keys(all).filter((x) => /\.dental$/.test(x) && x !== "sector.dental")) {
      const base = all[k.replace(/\.dental$/, "")];
      assert.ok(base, `${name}: ${k} has no base text`);
      assert.ok(all[k].en && all[k].es, k);
      for (const lang of ["en", "es"]) assert.equal(holes(all[k][lang]), holes(base[lang]), `${name}: ${k} ${lang}`);
      assert.doesNotMatch(JSON.stringify(all[k].es).replace(/\{\w+\}/g, ""), /proyecto|unidad|comprador|empresa/i, `${name}: ${k}`);
      assert.doesNotMatch(JSON.stringify(all[k].en).replace(/\{\w+\}/g, ""), /\bprojects?\b|\bunits?\b|buyer|company/i, `${name}: ${k}`);
    }
  }
});

test("the phone's layers: dental, then company, then the ordinary text; a construction copy never sees a dental one", () => {
  const I18n = require(path.join(ROOT, "docs", "i18n.js"));
  const api = I18n && I18n.tr ? I18n : globalThis.I18n;
  if (!globalThis.STRINGS && typeof window === "undefined") globalThis.STRINGS = STRINGS;
  const both = Object.keys(STRINGS).find((k) => STRINGS[k + ".co"] && STRINGS[k + ".dental"]);
  const onlyCo = Object.keys(STRINGS).find((k) => STRINGS[k + ".co"] && !STRINGS[k + ".dental"] && typeof STRINGS[k + ".co"].en === "string" && !STRINGS[k + ".co"].en.includes("{"));
  api.setLang("en");
  api.setVariant("dental co");
  assert.equal(api.tr("sales.cardTitle"), "Treatments");
  assert.equal(api.tr(both), STRINGS[both + ".dental"].en);
  assert.equal(api.tr(onlyCo), STRINGS[onlyCo + ".co"].en);
  api.setVariant("co");
  assert.equal(api.tr("sales.cardTitle"), STRINGS["sales.cardTitle"].en);
  assert.equal(api.tr(both), STRINGS[both + ".co"].en);
  api.setVariant("");
  assert.equal(api.tr(both), STRINGS[both].en);
});

test("the welcome offers the sectors the server knows, in its order", () => {
  const rt = copy("");
  const list = JSON.parse(/const COMPANY_SECTORS_ = (\[[^\]]*\]);/.exec(app)[1]);
  assert.deepEqual(list, run(rt, "SECTOR_ORDER_"));
  assert.deepEqual([...list].sort(), run(rt, "Object.keys(SECTOR_PACKS_)").sort());
  list.forEach((s) => assert.ok(STRINGS["sector." + s], s));
});

test("the made-up practice: treatments paid in parts, one overdue, the chair's loan, four waiting, no Cheques, no partners", () => {
  const e = core.create({
    fakeGoogle: fs.readFileSync(path.join(ROOT, "tests", "harness", "fake-google.js"), "utf8"),
    files: fs.readdirSync(path.join(ROOT, "backend")).filter((f) => f.endsWith(".gs")).map((f) => ({ name: f, source: fs.readFileSync(path.join(ROOT, "backend", f), "utf8") }))
  });
  seed(e);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date());
  assert.equal(e.api("getMeta", {}).capabilities.onboarding, false);
  assert.equal(e.rows("Units").length, 6);
  assert.equal(e.rows("Projects").length, 2);
  const co = e.api("getPeriodSummary", { startDate: today.slice(0, 8) + "01", endDate: today }).company;
  assert.deepEqual(co.owed.map((p) => p.name), ["Financiera Demo"]);
  assert.equal(co.partners.length, 0);
  assert.equal(co.partnersPending.length, 0);
  const rows = JSON.parse(e.run(`JSON.stringify(expectedViews_(getExpectedRows_(), "${today}"))`));
  assert.equal(rows.filter((x) => x.state === "open" && x.due_date < today).length, 1, "one installment past its date");
  assert.equal(e.rows("Entries").filter((x) => x.status === "pending").length, 4);
  // some personal money (piece 2): spending marked Personal, transfers for personal use, once some put in
  const all = e.api("getPeriodSummary", {});
  assert.ok(all.personal.out > 2000 && all.personal.in === 400, JSON.stringify(all.personal));
  assert.equal(e.rows("Entries").filter((x) => String(x.personal_use) === "1").length, 3);
  assert.equal(e.rows("Payment Methods").filter((p) => p.type === "cheque").length, 0);
  e.rows("Friends").forEach((f) => assert.match(f.name, /Demo$/, f.name));
  // What is still to come from treatments is projected under Treatments (the stages have no categories of their own here).
  const treat = e.rows("Categories").find((c) => c.key === "treatments").id;
  const year = JSON.parse(e.run(`JSON.stringify(saleStagesExpectedByCategory_({ startDate: "${today}", endDate: "2099-12-31" }, "${today}", getAllRows('Categories')))`));
  assert.deepEqual(Object.keys(year), [treat]);
  // Every balance stays above zero: a practice that lives within its means.
  e.api("listPaymentMethodBalances", {}).forEach((p) => p.balances.forEach((b) => assert.ok(b.amount > 0, `${p.nickname} ${b.amount}`)));
});
