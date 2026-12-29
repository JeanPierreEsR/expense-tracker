// Bank e-mails read straight from a connected Outlook mailbox (OutlookMail.gs, 2026-12-23), against a made-up Microsoft.
// Made-up addresses, amounts, shops and operation numbers only.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, BCP_SENDER } = require("./helpers");

const SUBJECT = "Realizaste un consumo con tu tarjeta de débito BCP";
const plain = (x) => JSON.parse(JSON.stringify(x));
const http = (code, data) => ({ http: code, bytes: [...Buffer.from(JSON.stringify(data))] });
const html = (amount, op) => "<table><tr><td>Total del consumo:</td><td>S/ " + amount + "</td></tr><tr><td>Empresa:</td><td>Tienda Prueba</td></tr>" +
  "<tr><td>N&uacute;mero de Tarjeta de D&eacute;bito:</td><td>****1234</td></tr>" + (op ? "<tr><td>Número de operación:</td><td>" + op + "</td></tr>" : "") + "</table>";

function setup() {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "gmail");
  rt.svc.props.set("OUTLOOK_CLIENT_ID", "test-client");
  const ms = { login: "pending", renew: "ok", mails: [], urls: [], n: 0 };
  rt.state.fetchHandler = (url, options = {}) => {
    ms.urls.push(url);
    if (/devicecode$/.test(url)) return http(200, { device_code: "dev-1", user_code: "ABCD1234", verification_uri: "https://www.microsoft.com/link", expires_in: 900, interval: 5 });
    if (/\/token$/.test(url)) {
      const p = options.payload;
      if (p.grant_type === "refresh_token") return ms.renew === "ok" ? http(200, { access_token: "a" + ++ms.n, refresh_token: "r" + ms.n, expires_in: 3600 }) : http(400, { error: ms.renew });
      return ms.login === "ok" ? http(200, { access_token: "a0", refresh_token: "r0", expires_in: 3600 }) : http(400, { error: ms.login === "pending" ? "authorization_pending" : ms.login });
    }
    if (ms.down) return http(503, {});
    if (/\/me\?/.test(url)) return http(200, { mail: "Ana@Outlook.com" });
    const one = /\/messages\/([^?]+)\?/.exec(url);
    const row = (m) => ({ id: m.id, subject: SUBJECT, from: { emailAddress: { name: "BCP", address: m.from || BCP_SENDER } }, toRecipients: [{ emailAddress: { address: "ana@outlook.com" } }], receivedDateTime: m.at || new Date(Date.now() - 60000).toISOString() });
    if (one) { const m = ms.mails.find((x) => x.id === decodeURIComponent(one[1])); return http(200, Object.assign(row(m), { body: { contentType: "html", content: m.html } })); }
    const filter = decodeURIComponent(url);
    return http(200, { value: ms.mails.filter((m) => filter.includes("'" + (m.from || BCP_SENDER) + "'")).map(row) });
  };
  const scan = () => { rt.svc.props.delete("EMAIL_SCAN_LAST_AT"); return plain(rt.run("scanEmailsGuarded_('timer')")); };
  const connect = () => { rt.api("outlookConnectStart", {}); ms.login = "ok"; return plain(rt.api("outlookConnectCheck", {})); };
  return { rt, ms, scan, connect, state: () => plain(rt.run("getEmailInfo_()")).outlook };
}
const byOp = (rt, op) => rt.rows("Entries").filter((e) => String(e.external_id) === op);
const mailEntries = (rt, amount) => rt.rows("Entries").filter((e) => e.source === "email" && Number(e.amount) === amount);

test("hidden until the app is registered with Microsoft", () => {
  const { rt } = setup();
  assert.equal(rt.run("getCapabilities_()").outlookMail, true);
  rt.svc.props.delete("OUTLOOK_CLIENT_ID");
  if (!rt.run("OUTLOOK_CLIENT_ID_")) {
    assert.equal(rt.run("getCapabilities_()").outlookMail, false);
    assert.throws(() => rt.api("outlookConnectStart", {}));
  }
});

test("connecting: a code to type, waiting, then connected; the key never reaches the app or the Sheet", () => {
  const { rt, ms, state } = setup();
  const start = plain(rt.api("outlookConnectStart", {}));
  assert.deepEqual(start, { code: "ABCD1234", url: "https://www.microsoft.com/link", seconds: 900, wait: 5 });
  assert.equal(rt.api("outlookConnectCheck", {}).state, "waiting");
  ms.login = "ok";
  const done = plain(rt.api("outlookConnectCheck", {}));
  assert.equal(done.state, "connected");
  assert.equal(done.outlook.address, "ana@outlook.com");
  assert.doesNotMatch(JSON.stringify([start, done, state(), rt.rows("Settings")]), /"r0"|"a0"|dev-1/);
});

test("declined and expired say so, and nothing is kept", () => {
  for (const [error, want] of [["authorization_declined", "declined"], ["expired_token", "expired"]]) {
    const { rt, ms, state } = setup();
    rt.api("outlookConnectStart", {});
    ms.login = error;
    assert.equal(rt.api("outlookConnectCheck", {}).state, want);
    assert.equal(state(), null);
  }
});

test("a purchase in Outlook waits in Needs review, once; only the banks' e-mails are asked for", () => {
  const { rt, ms, scan, connect, state } = setup();
  connect();
  ms.mails.push({ id: "AAA=", html: html("45.10", "880001") }, { id: "BBB=", from: "friend@example.org", html: "private" });
  ms.urls.length = 0;
  scan();
  assert.equal(byOp(rt, "880001").length, 1);
  assert.equal(byOp(rt, "880001")[0].status, "pending");
  assert.equal(Number(byOp(rt, "880001")[0].amount), 45.1);
  const lists = ms.urls.filter((u) => /\/messages\?/.test(u));
  assert.ok(lists.length && lists.every((u) => /from\/emailAddress\/address eq/.test(decodeURIComponent(u))), "every list names its senders");
  assert.ok(!ms.urls.some((u) => /BBB/.test(u)), "someone else's e-mail is never opened");
  assert.ok(state().lastOk > 0);
  ms.urls.length = 0;
  scan();
  assert.equal(byOp(rt, "880001").length, 1);
  assert.ok(!ms.urls.some((u) => /\/messages\/AAA/.test(u)), "not downloaded again");
});

test("the same e-mail in Gmail too makes one entry, with an operation number or without; two equal purchases stay two", () => {
  const { rt, ms, scan, connect } = setup();
  connect();
  const body = (amount, op) => ["Total del consumo: S/ " + amount, "Empresa: Tienda Prueba", "Número de Tarjeta de Débito: ****1234", op ? "Número de operación: " + op : ""].join("\n");
  rt.svc.gmail.addEmail({ from: BCP_SENDER, subject: SUBJECT, body: body("12.30", "880002") });
  ms.mails.push({ id: "C1", html: html("12.30", "880002") });
  for (const i of [1, 2]) {
    rt.svc.gmail.addEmail({ from: BCP_SENDER, subject: SUBJECT, body: body("77.70") });
    ms.mails.push({ id: "D" + i, html: html("77.70") });
  }
  scan();
  assert.equal(byOp(rt, "880002").length, 1);
  assert.equal(mailEntries(rt, 77.7).length, 2);
});

test("a key Microsoft no longer accepts asks to connect again and stops trying; Gmail's check stays healthy", () => {
  const { rt, ms, scan, connect, state } = setup();
  connect();
  ms.renew = "invalid_grant";
  const key = JSON.parse(rt.svc.props.get("OUTLOOK_KEY"));
  rt.svc.props.set("OUTLOOK_KEY", JSON.stringify(Object.assign(key, { until: 0 })));
  scan();
  assert.equal(state().problem, "reconnect");
  assert.equal(plain(rt.run("getEmailInfo_()")).health.problem, null);
  ms.urls.length = 0;
  scan();
  assert.equal(ms.urls.length, 0);
  ms.renew = "ok"; ms.login = "pending";
  assert.equal(connect().outlook.problem, "");
});

test("the renewed key replaces the old one; an outage is remembered and heals by itself", () => {
  const { rt, ms, scan, connect, state } = setup();
  connect();
  rt.svc.props.set("OUTLOOK_KEY", JSON.stringify({ refresh: "r0", access: "a0", until: 0 }));
  scan();
  assert.equal(JSON.parse(rt.svc.props.get("OUTLOOK_KEY")).refresh, "r1");
  ms.down = true;
  scan();
  assert.equal(state().problem, "failed");
  ms.down = false;
  ms.mails.push({ id: "E1", html: html("5.50", "880005") });
  scan();
  assert.equal(state().problem, "");
  assert.equal(byOp(rt, "880005").length, 1);
});

test("Disconnect and 'Take back all permissions' forget the key", () => {
  for (const go of ["outlookDisconnect", "takeBackPermissions"]) {
    const { rt, connect, state } = setup();
    connect();
    rt.api(go, { confirm: true });
    assert.equal(state(), null);
    assert.ok(![...rt.svc.props.keys()].some((k) => /^OUTLOOK_(KEY|STATE|PENDING)$/.test(k)));
  }
});

test("Google not letting this copy contact Microsoft is told apart", () => {
  const { rt } = setup();
  rt.state.fetchHandler = () => { throw new Error("You do not have permission to call UrlFetchApp.fetch"); };
  assert.equal(rt.api("outlookConnectStart", {}).needsApproval, true);
});

test("a reload while the code waits: the app is told there is one and gets the same code back, never Microsoft's own key", () => {
  const { rt, ms, state } = setup();
  assert.equal(plain(rt.run("getEmailInfo_()")).outlookPending, false);
  rt.api("outlookConnectStart", {});
  assert.equal(plain(rt.run("getEmailInfo_()")).outlookPending, true);
  const again = plain(rt.api("outlookConnectCheck", {}));
  assert.equal(again.pending.code, "ABCD1234");
  assert.ok(again.pending.seconds > 800);
  assert.doesNotMatch(JSON.stringify(again), /dev-1/);
  ms.login = "ok";
  assert.equal(rt.api("outlookConnectCheck", {}).state, "connected");
  assert.equal(plain(rt.run("getEmailInfo_()")).outlookPending, false);
  assert.equal(state().address, "ana@outlook.com");
});

test("opening the app shows Outlook's latest state, even from the ready-made start-up answer; Check now brings it too", () => {
  const { rt, ms, scan, connect } = setup();
  connect();
  scan();
  const open = () => plain(rt.api("getStartupBundle", {})).meta.emailInfo.outlook;
  open(); open(); open();   // the first opens set things up; the answer is kept from then on
  const state = JSON.parse(rt.svc.props.get("OUTLOOK_STATE"));
  rt.svc.props.set("OUTLOOK_STATE", JSON.stringify(Object.assign(state, { lastOk: 1234567, problem: "reconnect" })));   // nothing in the Sheet changed
  assert.deepEqual(open(), { address: "ana@outlook.com", lastOk: 1234567, problem: "reconnect" });
  assert.equal(plain(rt.api("checkEmailsNow", {})).outlook.address, "ana@outlook.com");
  rt.api("outlookDisconnect", {});
  assert.equal(open(), null);
});
