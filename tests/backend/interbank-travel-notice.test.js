// Interbank's "Constancia de aviso de viaje" (the person told the bank they are travelling): no money moves, so it is ignored
// on purpose (pack rule interbank-aviso-de-viaje-ignorado; owner, 2026-12-02) — never an entry, never "couldn't read".
// Made-up text; no real name or number.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { freshApp } = require("./helpers");

const SENDER = "servicioalcliente@netinterbank.com.pe";

test("Interbank's travel notice is neither an entry nor an unreadable e-mail", () => {
  const { rt } = freshApp({ entries: 300 });
  rt.api("setRulePack", { text: fs.readFileSync(path.join(__dirname, "..", "..", "docs", "rules", "email-rules.json"), "utf8") });
  const before = rt.rows("Entries").length;
  rt.svc.gmail.addEmail({ from: SENDER, subject: "Constancia de aviso de viaje",
    body: "Hola Ana,\n\nRegistramos tu aviso de viaje.\nDestino: Francia\nDesde: 01/12/2026\nHasta: 20/12/2026\nTarjeta: ****1234\n" });
  const res = JSON.parse(JSON.stringify(rt.run("processEmails()")));
  assert.equal(res.created || 0, 0);
  assert.equal(rt.rows("Entries").length, before);
  let unread = [];
  try { unread = rt.rows("Unread Emails").filter((r) => r.sender === SENDER); } catch (e) { /* no tab: nothing unread */ }
  assert.equal(unread.length, 0, "not listed as unreadable");
});
