// A company copy recognises a unit or treatment whose name has dots or dashes ("Brackets A.R.", the bot help's own example): it used to
// be missed, and "Brackets A.R." was added as a new person (2026-12-25; CompanyBot.gs companyReadLine_). Made-up names.
const test = require("node:test");
const assert = require("node:assert/strict");
const { freshApp, linkTelegram } = require("./helpers");

function app(sector, units, clients = []) {
  const { rt } = freshApp({ small: true });
  rt.svc.props.set("FEATURES", "base,gmail");
  rt.sheet("Categories").rows.length = 1;
  rt.run("ROWS_MEMO_ = null; seedCategories();");
  rt.run("setSetting_('company_copy', 'yes')");
  rt.run("setSetting_('language', 'es')");
  rt.api("saveCompanySetup", { sector, name: "Empresa Andina", projects: ["Obra Norte"] });
  rt.api("addProjectUnits", { project_id: rt.rows("Projects")[0].id, names: units });
  clients.forEach((name) => rt.api("addFriend", { name, role: "client" }));
  const chat = linkTelegram(rt);
  let n = 0;
  const people = rt.rows("Friends").length;
  return {
    say(text) {
      const before = rt.rows("Entries").length;
      rt.rawPost(JSON.stringify({ update_id: 7000 + (++n), message: { chat: { id: chat }, message_id: 800 + n, date: Math.floor(Date.now() / 1000), text } }));
      const rows = rt.rows("Entries");
      const e = rows.length > before ? rows[rows.length - 1] : null;
      const u = e && rt.rows("Units").find((x) => x.id === e.unit_id);
      return e && { type: e.type, amount: Number(e.amount), unit: u ? u.name : "", words: e.description };
    },
    newPeople: () => rt.rows("Friends").slice(people).map((f) => f.name),
  };
}

test("a treatment with dots in its name is recognised however its dots are typed, and adds nobody", () => {
  const a = app("dental", ["Brackets A.R.", "Brackets Ana"]);
  for (const text of ["ingreso 200 tratamientos Brackets A.R.", "ingreso 200 brackets a.r.", "ingreso 200 Brackets A.R", "ingreso 200 brackets a r",
    "ingreso 200 Brackets AR", "ingreso Brackets A.R. 200", "ingreso Brackets A.R., 200"]) {
    const e = a.say(text);
    assert.deepEqual([e.type, e.amount, e.unit], ["income", 200, "Brackets A.R."], text);
  }
  assert.equal(a.say("60 brackets A.R. resina").words, "Resina · Brackets A.R.");
  assert.equal(a.say("ingreso 200 Brackets Ana").unit, "Brackets Ana");
  assert.deepEqual(a.newPeople(), []);
});

test("a treatment with dots and no amount gets the question, and the number completes it", () => {
  const a = app("dental", ["Brackets A.R."]);
  assert.equal(a.say("ingreso Brackets A.R."), null);
  const e = a.say("200");
  assert.deepEqual([e.amount, e.unit], [200, "Brackets A.R."]);
  assert.deepEqual(a.newPeople(), []);
});

test("dashes and numbers inside a unit's name; a longer number is never taken for a shorter name", () => {
  const a = app("construction", ["Torre-B 12", "Local - Norte", "12-A", "Tienda 1"]);
  for (const [text, amount, unit] of [["50 torre-b 12 cemento", 50, "Torre-B 12"], ["50 local norte pintura", 50, "Local - Norte"],
    ["50 local - norte pintura", 50, "Local - Norte"], ["50 12-A cemento", 50, "12-A"], ["tienda 1 80 pintura", 80, "Tienda 1"],
    ["tienda 1,500 pintura", 1500, ""], ["50 torre cemento", 50, ""]]) {
    const e = a.say(text);
    assert.deepEqual([e.amount, e.unit], [amount, unit], text);
  }
});

test("a client with dots in the name is not written twice", () => {
  const a = app("dental", ["Brackets A.R."], ["J.R. Pérez"]);
  const e = a.say("ingreso 200 tratamientos Brackets A.R. J.R. Pérez");
  assert.equal(e.unit, "Brackets A.R.");
  assert.match(e.words, /J\.R\. Pérez$/);
  assert.equal(e.words.split("J.R.").length, 2, e.words);
  assert.deepEqual(a.newPeople(), []);
});

test("a unit is named and the other numbers are units too: it asks which one is the amount (it used to crash)", () => {
  const a = app("construction", ["Depa 805", "Depa 300", "Bloque A.R."]);
  for (const text of ["bloque A.R. 805 300 cemento", "depa 805 300 805 cemento"]) {
    assert.equal(a.say(text), null, text);
    const e = a.say("300");
    assert.deepEqual([e.amount, e.unit], [300, text.startsWith("bloque") ? "Bloque A.R." : "Depa 805"], text);
  }
  const twice = a.say("depa 805 300 300 cemento");
  assert.deepEqual([twice.amount, twice.unit], [300, "Depa 805"]);
});
