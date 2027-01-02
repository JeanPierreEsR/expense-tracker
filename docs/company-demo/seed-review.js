// The review copy "Just set up" (owner, 2027-01-01; docs/company-demo/review.js): a made-up person who has answered the welcome and has
// no entries yet. Recorded with the welcome's own save, as the app sends it. Made-up data only.
// And "First week" (phase 3): the same person seven days later, recorded day by day on a moved clock (clock.js), with bank e-mails waiting.
(function (root) {
  "use strict";
  function seed(engine) {
    engine.api("finishOnboarding", {
      accounts: { batch: "review-accounts", lang: "es", links: { yape_pen: "a1" }, accounts: [
        { cid: "a1", bank: "BCP", kind: "debit_pen", alias: "", last4: "1234", showLast4: false },
        { cid: "a2", bank: "BCP", kind: "debit_usd", alias: "", last4: "4321", showLast4: false }
      ] },
      platforms: null,
      ownerNames: { names: ["Ana Torres Demo"] },
      profile: { answers: ["pets"], occupation: { list: ["full_time"], kinds: [] } },
      onboarding: { language: "es", dateOrder: "dmy", homeCurrency: "PEN", currencies: ["USD", "EUR"] }
    });
  }

  // ---- First week ----
  const dayOf = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  // What she recorded by hand, by days ago: [type, category, amount, description, account (soles / dollars / cash)].
  const BY_HAND = {
    7: [["expense", "food", 24, "Almuerzo"], ["expense", "transport", 11.5, "Taxi a la oficina"], ["expense", "food", 92.3, "Compras de la semana"]],
    6: [["expense", "food", 9.5, "Café y sándwich"], ["expense", "health", 46.9, "Farmacia"], ["expense", "transport", 3, "Bus", "cash"]],
    5: [["expense", "subscriptions", 7.99, "Música", "dollars"], ["expense", "food", 26, "Almuerzo"], ["expense", "home", 84.6, "Recibo de luz"]],
    4: [["expense", "going_out_entertainment", 38, "Cine"], ["expense", "food", 54.8, "Pizza"], ["expense", "transport", 14, "Taxi"]],
    3: [["expense", "pets", 65, "Baño de Toby"], ["expense", "food", 31.2, "Mercado", "cash"], ["expense", "transport", 3, "Bus", "cash"]],
    2: [["expense", "food", 22, "Almuerzo"], ["expense", "shopping", 79.9, "Polo"], ["expense", "personal_care", 35, "Corte de pelo", "cash"]],
    1: [["income", "salary", 3500, "Sueldo"], ["expense", "food", 28, "Almuerzo"], ["expense", "home", 60, "Internet"], ["expense", "food", 12.5, "Postre", "cash"]],
    0: [["expense", "food", 8.5, "Desayuno", "cash"], ["expense", "transport", 3, "Bus", "cash"]]
  };
  const op = () => String(Math.floor(10000000 + Math.random() * 89999999));
  const purchase = (shop, amount) => ({
    from: "notificaciones@notificacionesbcp.com.pe", subject: "Realizaste un consumo con tu tarjeta de débito BCP",
    body: "Total del consumo: S/ " + amount.toFixed(2) + "\nEmpresa: " + shop + "\nNúmero de Tarjeta de Débito: ****1234\nNúmero de operación: " + op()
  });
  const yape = (who, amount) => ({
    from: "notificaciones@yape.pe", subject: "Constancia de yapeo",
    body: "Acabas de yapear\nMonto de yapeo: S/ " + amount.toFixed(2) + "\nNombre del Beneficiario: " + who + "\nN° de operación: " + op()
  });
  // The e-mails she has not looked at yet, by days ago. The S/ 28.00 one is yesterday's lunch, which she had already recorded by hand.
  const MAILS = {
    1: [purchase("PLAZA VEA", 86.4), purchase("MENU DONA JULIA", 28), yape("Carlos M*", 18)],
    0: [purchase("INKAFARMA", 32.9), purchase("INVERSIONES PATITAS", 45)]
  };
  // "A bank email arrives" in the to-do menu: one at a time, then round again.
  const NEXT = [() => purchase("TAMBO", 13.7), () => yape("Rosa P*", 25), () => purchase("UBER", 16.8), () => purchase("CINEPLANET", 42)];

  function readMail(engine) {
    return engine.run("(function () { PropertiesService.getScriptProperties().deleteProperty(EMAIL_SCAN_LAST_KEY_); var s = scanEmailsGuarded_('timer'); return s.ran ? s.results.created : 0; })()");
  }
  function nextMail(engine) {
    const n = Number(engine.run("PropertiesService.getScriptProperties().getProperty('REVIEW_MAILS') || 0"));
    engine.run("PropertiesService.getScriptProperties().setProperty('REVIEW_MAILS', '" + (n + 1) + "')");
    engine.mail(Object.assign({ sentAt: Date.now() }, NEXT[n % NEXT.length]()));
    return readMail(engine);
  }
  // create() = a new copy's engine; shift(days) = the clock (clock.js). Gives the engine back, on today's date.
  function week(create, shift) {
    try {
      shift(-7);
      const engine = create();
      seed(engine);
      const cats = engine.rows("Categories"), pms = engine.api("getMeta", {}).paymentMethods;   // getMeta makes the built-in Cash
      const cat = (type, key) => cats.find((c) => c.type === type && c.key === key).id;
      const account = { soles: pms.find((p) => String(p.last_4) === "1234").id, dollars: pms.find((p) => String(p.last_4) === "4321").id, cash: pms.find((p) => p.type === "cash").id };
      for (let ago = 7; ago >= 0; ago--) {
        shift(-ago);
        engine.api("setExchangeRate", { currency: "USD", month: dayOf().slice(0, 7), rate: 3.7 });   // the "+" form asks for it with the first dollars
        BY_HAND[ago].forEach(([type, key, amount, description, where]) => engine.api("createEntry", {
          type, date: dayOf(), amount, currency: where === "dollars" ? "USD" : "PEN", category_id: cat(type, key), description,
          payment_method_id: account[where || "soles"], paid_by: "me", status: "confirmed"
        }));
        // A few minutes ago, but never on the day before (a copy opened just after midnight).
        (MAILS[ago] || []).forEach((m, i) => engine.mail(Object.assign({ sentAt: Math.max(Date.now() - (9 - i) * 60000, Date.parse(dayOf() + "T00:00:00-05:00")) }, m)));
        if (MAILS[ago]) readMail(engine);
      }
      return engine;
    } finally { shift(0); }
  }
  const api = { seed, week, nextMail };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DemoSeedReview = api;
})(typeof self !== "undefined" ? self : globalThis);
