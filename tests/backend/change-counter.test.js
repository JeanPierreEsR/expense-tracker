// The change counter (DataVersion.gs, 2026-11-28, faster start step C part 1). Every test request is already checked by the harness:
// one that writes to the Sheet must move DATA_CHANGE_VERSION. Here: a plain start does NOT move it (or ready answers could never be
// used), saves and timer runs do, and the start's answers never read the log tabs whose writes are not counted.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp } = require("./helpers");
const fg = require("../harness/fake-google");

const START = [["getStartupBundle", {}], ["getHomeGlance", {}], ["listPendingEntries", {}], ["getMeta", {}],
  ["listExpectedPayments", { scope: "home", today: "2026-11-28" }], ["checkAlertsNow", {}], ["checkEmailsNow", {}]];
const version = (rt) => rt.svc.props.get("DATA_CHANGE_VERSION");

function warmCopy() {
  const { rt } = freshApp();
  rt.run("setSetting_('business_features', 'yes')");
  START.forEach(([a, p]) => rt.api(a, p));   // first start: one-time set-up (tabs, columns, heals) may write
  START.forEach(([a, p]) => rt.api(a, p));
  return rt;
}

test("a plain start does not move the counter", () => {
  const rt = warmCopy();
  const v = version(rt);
  assert.ok(v, "the counter exists");
  START.forEach(([a, p]) => rt.api(a, p));
  assert.equal(version(rt), v);
});

test("a save moves it", () => {
  const rt = warmCopy();
  const v = version(rt);
  const cat = rt.rows("Categories").find((c) => c.type === "expense");
  rt.api("createEntry", { type: "expense", date: "2026-11-20", amount: 12.5, currency: "PEN", category_id: cat.id, description: "Prueba contador" });
  assert.notEqual(version(rt), v);
});

test("a timer run that adds something moves it; a quiet one leaves it (ready answers stay usable between e-mails)", () => {
  const rt = warmCopy();
  rt.run("runAutomation()");   // the first run sets up its own bits
  const v = version(rt);
  rt.run("runAutomation()");
  assert.equal(version(rt), v, "nothing new: unchanged");
  rt.svc.gmail.addEmail({ from: "servicioalcliente@netinterbank.com.pe", subject: "Constancia de Pago Plin",
    body: "Monto y moneda: S/ 12.00\nDestinatario: Ana Prueba\nCuenta cargo\nCuenta Simple\nSoles\n000 0000000123\nCódigo de operación: CC1234" });
  rt.svc.props.delete("EMAIL_SCAN_LAST_AT");   // the timer skips a scan made a moment ago
  rt.run("runAutomation()");
  assert.ok(rt.rows("Entries").some((e) => e.source === "email" && Number(e.amount) === 12), "the e-mail became an entry");
  assert.notEqual(version(rt), v, "a new bank e-mail entry moves it");
});

test("outside a request every call moves it; inside one it is written once", () => {
  const rt = warmCopy();
  const v1 = version(rt);
  rt.run("noteDataChange_()");
  const v2 = version(rt);
  assert.notEqual(v2, v1);
  rt.run("dataChangeRequestStart_(); noteDataChange_();");
  const v3 = version(rt);
  rt.run("noteDataChange_(); dataChangeRequestEnd_();");
  assert.notEqual(v3, v2);
  assert.equal(version(rt), v3, "a second change in the same request writes nothing");
});

test("the start's answers never read the log tabs whose writes are not counted", () => {
  const rt = warmCopy();
  const ignored = JSON.parse(JSON.stringify(rt.run("DATA_CHANGE_IGNORED_TABS_")));
  fg.stats.bySheet = {};
  START.forEach(([a, p]) => rt.api(a, p));
  const read = Object.keys(fg.stats.bySheet).map((k) => k.replace(/ \(1 row\)$/, ""));
  fg.stats.bySheet = null;
  assert.deepEqual(read.filter((n) => ignored.includes(n)), []);
});
