// The dental test copy's made-up practice (owner, 2026-12-23): a dentist with an own office who also works at a clinic that pays a
// share. Invented names and amounts only (every person ends in "Demo", patients by initials). Everything is recorded through the
// backend's own actions, as a person would, like seed.js. About 3 months, in soles.
(function (root) {
  "use strict";

  // Today and other days in Lima (the copy's time zone), as yyyy-MM-dd.
  const ymd = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const at = (n) => new Date(Date.now() - n * 86400000);
  const daysAgo = (n) => ymd(at(n));
  const isSunday = (n) => new Date(daysAgo(n) + "T12:00:00Z").getUTCDay() === 0;

  function seed(engine) {
    // A small fixed random series, so every new test copy has the same data.
    let seedN = 11;
    const rnd = () => { seedN = (seedN * 16807) % 2147483647; return seedN / 2147483647; };
    const pick = (list) => list[Math.floor(rnd() * list.length)];
    const between = (lo, hi) => Math.round((lo + rnd() * (hi - lo)) * 100) / 100;

    const api = engine.api;
    api("saveOnboarding", { language: "es", dateOrder: "dmy", homeCurrency: "PEN", currencies: ["USD"] });
    const setup = api("saveCompanySetup", { sector: "dental", name: "Consultorio Dental Demo", projects: ["Consultorio propio", "Clínica Sonrisas Demo"] });
    const practice = setup.company;
    const [office, clinic] = setup.projects;
    const waiting_ = (row) => engine.run("appendRowObject('Entries', " + JSON.stringify(row) + "); ROWS_MEMO_ = null;");
    const where = (p) => ({ company_id: practice.id, project_id: p.id });

    // Accounts: the bank account (transfers and the card reader pay into it), Yape and the built-in Cash.
    const bank = (engine.rows("Banks").find((b) => b.name === "BCP") || {}).id || "";
    const account = api("addPaymentMethod", { nickname: "Cuenta del consultorio", type: "debit", bank_id: bank, last_4: "3003" });
    const yape = api("addPaymentMethod", { nickname: "Yape del consultorio", type: "wallet" });
    const cash = engine.rows("Payment Methods").find((p) => p.type === "cash") || api("addPaymentMethod", { nickname: "Efectivo", type: "cash" });
    const opening = (id, amount) => api("setPaymentMethodOpeningBalance", { id, balances: [{ currency: "PEN", amount, date: daysAgo(100) }] });
    opening(account.id, 14000);
    opening(yape.id, 600);
    opening(cash.id, 400);

    const cats = engine.rows("Categories").filter((c) => c.hidden !== "yes");
    const cat = (type, key) => cats.find((c) => c.type === type && c.key === key).id;
    const entry = (type, p, ago, amount, key, description, method, extra) => api("createEntry", Object.assign({ type, date: daysAgo(ago), amount,
      currency: "PEN", category_id: cat(type, key), description, payment_method_id: method, paid_by: "me" }, where(p), extra || {}));

    // Everyday consultations at the own office, paid by Yape, card, transfer or cash.
    const visits = [["Consulta", 80, 80], ["Limpieza dental", 120, 160], ["Curación", 130, 220], ["Extracción", 150, 250], ["Blanqueamiento", 350, 450]];
    for (let day = 89; day >= 1; day--) {
      if (isSunday(day) || rnd() < 0.1) continue;
      const [what, lo, hi] = pick(visits);
      entry("income", office, day, Math.round((lo + rnd() * (hi - lo)) / 10) * 10, "consultations", what, pick([yape.id, yape.id, account.id, account.id, cash.id]));
    }

    // The clinic pays the dentist's share of each month; the last one is still expected.
    [[70, 2150], [40, 2480]].forEach(([ago, amount]) => entry("income", clinic, ago, amount, "payments_from_clinics", "Mi parte del mes", account.id));
    const payer = api("addFriend", { name: "Clínica Sonrisas Demo", role: "client" });
    api("addExpectedPayment", { project_id: clinic.id, client_id: payer.id, amount: 2300, currency: "PEN", due_date: daysAgo(-6), invoice_no: "", note: "Mi parte del mes" });

    // Six treatments: some finished, some paid in parts, one only quoted, one with an installment past its date.
    api("addProjectUnits", { project_id: office.id, names: ["Brackets A.R.", "Implante L.M.", "Coronas J.P.", "Brackets S.T.", "Endodoncia C.V."] });
    api("addProjectUnits", { project_id: clinic.id, names: ["Prótesis M.Q."] });
    const unitsOf = [office, clinic].flatMap((p) => api("listProjectUnits", { project_id: p.id }).units.map((u) => Object.assign({ p }, u)));
    const names = { reservation: "Pago inicial", down_payment: "Cuota", balance: "Pago final" };
    // [stage, amount, due (days ago; negative = to come), paid?]
    const treatments = [
      { unit: "Brackets A.R.", patient: "A.R. Demo", price: 3600, status: "En curso", stages: [["reservation", 900, 75, true], ["down_payment", 300, 45, true], ["down_payment", 300, 15, true], ["down_payment", 300, -15], ["down_payment", 300, -45], ["balance", 1500, -180]] },
      { unit: "Implante L.M.", patient: "L.M. Demo", price: 4200, status: "En curso", stages: [["reservation", 2000, 50, true], ["down_payment", 1100, 8], ["balance", 1100, -40]] },
      { unit: "Coronas J.P.", patient: "J.P. Demo", price: 1800, status: "Terminado", stages: [["reservation", 900, 60, true], ["balance", 900, 35, true]] },
      { unit: "Brackets S.T.", patient: "S.T. Demo", price: 3400, status: "Presupuestado", stages: [] },
      { unit: "Endodoncia C.V.", patient: "C.V. Demo", price: 650, status: "Terminado", stages: [["balance", 650, 22, true]] },
      { unit: "Prótesis M.Q.", patient: "M.Q. Demo", price: 1500, status: "En curso", stages: [["reservation", 750, 12, true], ["balance", 750, -18]] }
    ];
    treatments.forEach((t) => {
      const u = unitsOf.find((x) => x.name === t.unit);
      api("saveUnit", { id: u.id, buyer_name: t.patient, price: t.price, currency: "PEN", status: t.status });
      t.stages.forEach(([stage, amount, due, paid]) => {
        api("saveUnitStage", { unit_id: u.id, stage, amount, due_date: daysAgo(due) });
        if (paid) entry("income", u.p, due, amount, "treatments", names[stage] + " " + t.unit, pick([account.id, yape.id]), { unit_id: u.id });
      });
    });

    // The loan for the dental chair: 12 installments, two already paid.
    const loan = api("saveBankLoan", Object.assign({ friend_name: "Financiera Demo", amount: 9600, currency: "PEN", date: daysAgo(80), payment_method_id: account.id,
      description: "Préstamo sillón dental", lender: true,
      installments: Array.from({ length: 12 }, (_, i) => ({ due_date: daysAgo(50 - i * 30), principal: 800, interest: Math.round(9600 * 0.014 * (12 - i) / 12 * 100) / 100, fees: 0 })) }, where(office)));
    loan.installments.slice(0, 2).forEach((inst) => api("recordInstallment", { id: inst.id, date: inst.due_date, payment_method_id: account.id, category_id: cat("expense", "loan_interest") }));
    entry("expense", office, 78, 9400, "equipment_maintenance", "Sillón dental", account.id);

    // The costs of the practice: rent, assistant and services every month; materials and laboratory along the way.
    for (let m = 0; m < 3; m++) {
      entry("expense", office, 4 + 30 * m, 1400, "rent", "Alquiler del consultorio", account.id);
      entry("expense", office, 3 + 30 * m, 1200, "assistants_staff", "Asistente dental", account.id);
      entry("expense", office, 7 + 30 * m, between(160, 230), "services_utilities", "Luz, agua e internet", yape.id);
      entry("expense", office, 10 + 30 * m, between(280, 620), "dental_materials", "Depósito Dental Demo", account.id);
      entry("expense", office, 21 + 30 * m, between(90, 260), "dental_materials", "Guantes y anestesia", yape.id);
      entry("expense", m === 0 ? clinic : office, 16 + 30 * m, between(250, 480), "laboratory", "Laboratorio Dental Demo", yape.id);
      entry("expense", office, 5 + 30 * m, 15, "bank_fees", "Mantenimiento de cuenta", account.id);
    }
    entry("expense", office, 33, 350, "courses_association_fees", "Curso de ortodoncia", account.id);

    // The dentist's own money, apart from the practice's (piece 2): paid from its accounts and marked Personal, what they moved to
    // an account of their own that is not in the app, and once some of their own money put in.
    const personal = { company_id: "", project_id: "" };
    for (let m = 0; m < 3; m++) {
      entry("expense", office, 6 + 30 * m, 480, "other", "Colegio de los niños", account.id, personal);
      entry("expense", office, 12 + 30 * m, [142.5, 168.9, 121.3][m], "other", "Supermercado", yape.id, personal);
      api("createEntry", { type: "transfer", date: daysAgo(2 + 30 * m), amount: 500, currency: "PEN", category_id: "", description: "Para uso personal",
        payment_method_id: account.id, paid_by: "me", personal_use: "1" });
    }
    entry("income", office, 64, 400, "other", "Aporte de mis ahorros", account.id, personal);

    // Needs review: what the bank e-mails would have left waiting.
    [["expense", "Depósito Dental Demo", 215.5, "dental_materials", account.id, 1], ["expense", "Laboratorio Dental Demo", 320, "laboratory", yape.id, 0],
      ["income", "Yape de paciente", 150, "consultations", yape.id, 0], ["expense", "Recibo de luz", 96.4, "services_utilities", account.id, 2]]
      .forEach(([type, description, amount, key, method, ago], i) => waiting_({ id: "demo-review-" + i, type, date: daysAgo(ago), amount, currency: "PEN",
        category_id: cat(type, key), description, payment_method_id: method, paid_by: "me", status: "pending", source: "email" }));
    return { company: practice.id };
  }

  const out = { seed };
  if (typeof module === "object" && module.exports) module.exports = out;
  else root.DemoSeedDental = out;
})(typeof self !== "undefined" ? self : globalThis);
