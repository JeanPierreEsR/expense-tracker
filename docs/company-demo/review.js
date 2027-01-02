// The review copies' bar and to-do menu (owner, 2027-01-01): the owner goes through the app as a made-up person, with the tasks, the
// links and his comments in the app itself. Loaded by app.js only inside a review copy (reviewCopyOn_), after app.js, whose functions it
// uses. Ticks and comments live in the swap database (key "review"), outside the copy's own data: starting over, changing the starting
// point or leaving never loses them, and nothing is ever sent: "Copy my comments" puts them on the clipboard.
// A new phase = a new kind in app.js and worker.js (its data in seed-review.js) plus its list in TASKS below.
(function () {
  "use strict";
  Object.assign(window.STRINGS, {
    "review.bar": { en: "Review: {n} of {total} done", es: "Revisión: {n} de {total} hechas" },
    "review.title": { en: "What to review", es: "Qué revisar" },
    "review.p.review-new": { en: "Brand new", es: "Alguien nuevo" },
    "review.p.review-setup": { en: "Just set up", es: "Recién configurada" },
    "review.p.review-week": { en: "First week", es: "Primera semana" },
    "review.who.review-new": { en: "You are Ana. You work full-time, have a dog, and have never opened this app.", es: "Eres Ana. Trabajas a tiempo completo, tienes un perro y nunca abriste esta app." },
    "review.who.review-setup": { en: "You are Ana. You finished the welcome a minute ago. You have two BCP accounts, and you pay with Yape.", es: "Eres Ana. Terminaste la bienvenida hace un minuto. Tienes dos cuentas BCP y pagas con Yape." },
    "review.who.review-week": { en: "You are Ana. You have used the app for a week and recorded most things by hand. Since yesterday, it also reads your bank's emails.", es: "Eres Ana. Usas la app hace una semana y casi todo lo registraste a mano. Desde ayer, también lee los correos de tu banco." },
    "review.mail": { en: "A bank email arrives", es: "Llega un correo del banco" },
    "review.mailIn": { en: "It arrived, and the app has read it. Close this menu and look at Home.", es: "Ya llegó y la app lo leyó. Cierra este menú y mira Inicio." },
    "review.mailNot": { en: "The email could not be brought in. Try again.", es: "No se pudo traer el correo. Inténtalo de nuevo." },
    "review.nextDay": { en: "Go to the next day", es: "Pasar al día siguiente" },
    "review.day": { en: "In this copy, today is {date}.", es: "En esta copia, hoy es {date}." },
    "review.go": { en: "Take me there", es: "Llévame ahí" },
    "review.cantFind": { en: "I can't find it", es: "No lo encuentro" },
    "review.done": { en: "Done", es: "Hecho" },
    "review.off": { en: "Something's off", es: "Algo no va bien" },
    "review.asked": { en: "You asked where this is.", es: "Preguntaste dónde está." },
    "review.onlyWelcome": { en: "This happens during the welcome. Tap Start again to go back to it.", es: "Esto pasa durante la bienvenida. Toca Empezar de nuevo para volver a ella." },
    "review.closeFirst": { en: "Close the tutorial or window that is open first.", es: "Primero cierra el tutorial o la ventana que está abierta." },
    "review.fill": { en: "Fill in step {n} for me", es: "Llena el paso {n} por mí" },
    "review.fillOnly": { en: "Only this step of the welcome. What you already filled in stays.", es: "Solo este paso de la bienvenida. Lo que ya llenaste se queda." },
    "review.fill2": { en: "Picks: full-time work and pets.", es: "Marca: trabajo a tiempo completo y mascotas." },
    "review.fill3": { en: "Adds three accounts: BCP in soles (1234, with Yape), BCP in dollars (4321) and an Interbank credit card (5678). Also the name Ana Torres Demo.", es: "Agrega tres cuentas: BCP en soles (1234, con Yape), BCP en dólares (4321) y una tarjeta de crédito Interbank (5678). También el nombre Ana Torres Demo." },
    "review.fill4": { en: "Picks two platforms: Hapi and Fintual.", es: "Marca dos plataformas: Hapi y Fintual." },
    "review.here": { en: "Comment on this screen", es: "Comentar esta pantalla" },
    "review.comment": { en: "Your comment", es: "Tu comentario" },
    "review.commentAt": { en: "Screen: {where}", es: "Pantalla: {where}" },
    "review.save": { en: "Save comment", es: "Guardar comentario" },
    "review.edit": { en: "Edit", es: "Editar" },
    "review.otherPoint": { en: "Comments from \"{point}\"", es: "Comentarios de \"{point}\"" },
    "review.delete": { en: "Delete", es: "Eliminar" },
    "review.copy": { en: "Copy my comments ({n})", es: "Copiar mis comentarios ({n})" },
    "review.copied": { en: "Copied. Paste them in the chat with Claude.", es: "Copiados. Pégalos en el chat con Claude." },
    "review.copyByHand": { en: "Select the text and copy it.", es: "Selecciona el texto y cópialo." },
    "review.notSaved": { en: "This could not be saved on this phone. Copy your comments before you leave.", es: "No se pudo guardar en este celular. Copia tus comentarios antes de salir." },
    "review.speed": { en: "Real-life speed", es: "Velocidad real" },
    "review.speedHint": { en: "Saves and lists take as long as on a real phone.", es: "Guardar y cargar demora como en un celular real." },
    "review.again": { en: "Start again", es: "Empezar de nuevo" },
    "review.againAsk": { en: "Start again from \"{point}\"? What you recorded here is deleted. Your ticks and comments stay.", es: "¿Empezar de nuevo desde \"{point}\"? Lo que registraste aquí se borra. Tus marcas y comentarios se quedan." },
    "review.switch": { en: "Go to: {point}", es: "Ir a: {point}" },
    "review.exit": { en: "Exit the review", es: "Salir de la revisión" },
    "review.welcome": { en: "Welcome, step {n}", es: "Bienvenida, paso {n}" },
    "review.tour": { en: "Tour", es: "Recorrido" },
    "review.a1": { en: "Look at the first screen. Is it clear what it asks and why?", es: "Mira la primera pantalla. ¿Se entiende qué pide y para qué?" },
    "review.a2": { en: "Tell the app about your life: you work full-time and have a dog.", es: "Cuéntale a la app cómo es tu vida: trabajas a tiempo completo y tienes un perro." },
    "review.a3": { en: "Add one account by hand: BCP savings in soles, ending in 1234. You use it with Yape.", es: "Agrega una cuenta a mano: ahorros BCP en soles, termina en 1234. La usas con Yape." },
    "review.a4": { en: "For the other accounts, open this menu on that step and tap \"Fill in step 3 for me\". Check the result, then finish the welcome.", es: "Para las demás cuentas, abre este menú en ese paso y toca \"Llena el paso 3 por mí\". Revisa cómo quedó y termina la bienvenida." },
    "review.a5": { en: "The last question is about sharing. Is it clear what is shared and with whom?", es: "La última pregunta es sobre compartir. ¿Queda claro qué se comparte y con quién?" },
    "review.a6": { en: "Take the tour. Which cards would you drop?", es: "Haz el recorrido. ¿Qué tarjetas quitarías?" },
    "review.a7": { en: "Tap Start again and skip everything you can. Does Home still make sense?", es: "Toca Empezar de nuevo y salta todo lo que puedas. ¿Inicio se sigue entendiendo?" },
    "review.c1": { en: "You have used the app for a week. Look at Home. Is it clear what is waiting for you?", es: "Ya usaste la app una semana. Mira Inicio. ¿Queda claro qué tienes pendiente?" },
    "review.c2": { en: "Your bank's emails brought some purchases. Find them and accept the supermarket and the pharmacy.", es: "Los correos del banco trajeron algunas compras. Encuéntralas y acepta la del supermercado y la de la farmacia." },
    "review.c3": { en: "The S/ 45 purchase was your dog's food. Put it in the right category and accept it.", es: "La compra de S/ 45 era la comida de tu perro. Ponla en la categoría correcta y acéptala." },
    "review.c4": { en: "You paid Carlos S/ 18 with Yape for a taxi. Accept it so that you will understand it in a month.", es: "Le pagaste a Carlos S/ 18 con Yape por un taxi. Acéptalo de modo que lo entiendas dentro de un mes." },
    "review.c5": { en: "You had already recorded yesterday's lunch, S/ 28, and the bank's email brought it again. Leave only one.", es: "Ya habías registrado el almuerzo de ayer, S/ 28, y el correo del banco lo trajo otra vez. Deja solo uno." },
    "review.c6": { en: "How much was the electricity bill this week? Find it without scrolling through the whole list.", es: "¿Cuánto fue el recibo de luz de esta semana? Encuéntralo sin recorrer toda la lista." },
    "review.c7": { en: "Find out what you spent the most on since you started.", es: "Averigua en qué gastaste más desde que empezaste." },
    "review.c8": { en: "Tap \"A bank email arrives\" at the bottom of this menu. Is it clear that something new came in?", es: "Toca \"Llega un correo del banco\" al final de este menú. ¿Queda claro que llegó algo nuevo?" },
    "review.c9": { en: "Tap \"Go to the next day\" and use the app as you like, two or three times. Are the tips that appear useful, or too many?", es: "Toca \"Pasar al día siguiente\" y usa la app como quieras, dos o tres veces. ¿Los consejos que aparecen ayudan, o son demasiados?" },
    "review.b1": { en: "Look at Home for a minute. Is it clear what to do first?", es: "Mira Inicio un minuto. ¿Queda claro qué hacer primero?" },
    "review.b2": { en: "You paid S/ 25 for lunch from your BCP account in soles. Record it.", es: "Pagaste S/ 25 por el almuerzo desde tu cuenta BCP en soles. Regístralo." },
    "review.b3": { en: "You got it wrong: lunch was S/ 28. Fix it.", es: "Te equivocaste: el almuerzo costó S/ 28. Corrígelo." },
    "review.b4": { en: "Your salary arrived: S/ 3,500, in the same account. Record it.", es: "Llegó tu sueldo: S/ 3,500, a la misma cuenta. Regístralo." },
    "review.b5": { en: "You forgot your Interbank credit card, ending in 5678. Add it.", es: "Te olvidaste de tu tarjeta de crédito Interbank, termina en 5678. Agrégala." },
    "review.b6": { en: "Find out how much you have left this month.", es: "Averigua cuánto te queda este mes." },
    "review.b7": { en: "Your bank emails you after each purchase. Find out how the app reads those emails.", es: "Tu banco te manda un correo por cada compra. Averigua cómo la app lee esos correos." },
    "review.b8": { en: "You prefer the app in English. Change it, then put it back.", es: "Prefieres la app en inglés. Cámbiala y luego déjala como estaba." }
  });

  const welcomeOpen = () => !document.getElementById("welcome-overlay").hidden;
  const openSheets = () => [...document.querySelectorAll(".currency-modal-backdrop")].filter((b) => !b.hidden);
  // find = finding the place is part of the task: the button reads "I can't find it", and that it was needed is noted.
  // step = a step of the welcome: reachable only while the welcome is open.
  const TASKS = {
    "review-new": [
      { id: "a1", step: 1 }, { id: "a2", step: 2 }, { id: "a3", step: 3 }, { id: "a4", step: 3 }, { id: "a5" }, { id: "a6" }, { id: "a7" }
    ],
    "review-setup": [
      { id: "b1", go: () => showScreen("entries") },
      { id: "b2", find: true, go: () => { showScreen("entries"); openNewEntrySheet_(); } },
      { id: "b3", find: true, go: () => { showScreen("entries"); document.getElementById("entries-edit-btn").closest(".card").scrollIntoView({ block: "center" }); } },
      { id: "b4", find: true, go: () => { showScreen("entries"); openNewEntrySheet_(); } },
      { id: "b5", find: true, go: () => { showScreen("more"); document.getElementById("more-accounts-btn").click(); } },
      { id: "b6", find: true, go: () => showScreen("overview") },
      { id: "b7", find: true, go: () => { showScreen("more"); showBankEmailsScreen(); } },
      { id: "b8", find: true, go: () => { showScreen("more"); document.getElementById("language-select").scrollIntoView({ block: "center" }); } }
    ],
    "review-week": [
      { id: "c1", go: () => showScreen("entries") },
      ...["c2", "c3", "c4", "c5"].map((id) => ({ id, find: true, go: () => { showScreen("entries"); document.getElementById("review-queue-card").scrollIntoView({ block: "start" }); } })),
      { id: "c6", find: true, go: () => { showScreen("entries"); document.getElementById("entry-search").scrollIntoView({ block: "center" }); } },
      { id: "c7", find: true, go: () => showScreen("overview") },
      { id: "c8" }, { id: "c9" }
    ]
  };
  const kind = companyDemoKind_();
  const tasks = TASKS[kind] || [];
  let state = { ticks: {}, comments: [], fast: false };
  let where = "", writing = null, note = "", byHand = "";
  const drafts = {};   // what is typed and not saved yet, per box (a to-do, "here", or a comment being edited)

  let saving = Promise.resolve();
  function save() {
    const copy = JSON.parse(JSON.stringify(state));
    saving = saving.then(() => companyDemoSwap_("review", copy)).catch(() => { note = tr("review.notSaved"); draw(); });
    return saving;
  }

  // The screen the person is looking at, in the app's own words: the welcome's step, the window on top, or the tab's title.
  function whereNow() {
    const sheets = openSheets().sort((a, b) => (Number(getComputedStyle(b).zIndex) || 0) - (Number(getComputedStyle(a).zIndex) || 0));
    const sheetTitle = sheets.length ? (sheets[0].querySelector(".currency-modal-header span, h2, h3, p") || {}).textContent || "" : "";
    let base;
    if (welcomeOpen()) base = document.getElementById("welcome-tour").hidden ? tr("review.welcome", { n: welcome_ ? welcome_.step : 1 }) : tr("review.tour");
    else {
      const screen = [...document.querySelectorAll(".screen")].find((s) => !s.hidden);
      const id = screen ? screen.id.replace("screen-", "") : "";
      const title = screen && MORE_SUBSCREENS.includes(id) && screen.querySelector("h2");
      base = title ? title.textContent.trim() : NAV_NAMES_[id] ? tr(NAV_NAMES_[id]) : id;
    }
    const tutorial = document.querySelector(".spot-root .spot-text");
    return [base, sheetTitle.trim().slice(0, 60), tutorial ? "“" + tutorial.textContent.trim().slice(0, 80) + "”" : ""].filter(Boolean).join(" › ");
  }

  // ---- "Fill in step n for me" (the button says what it adds: keep review.fill2-4 in step with this): the welcome's step on screen, with Ana's made-up answers. What was typed by hand stays. ----
  const canFill = () => welcomeOpen() && welcome_ && !welcome_.done && welcome_.step >= 2 && welcome_.step <= 4 &&
    document.getElementById("welcome-saving").hidden && document.getElementById("welcome-tour").hidden;
  function fill() {
    const add = (list, more) => [...new Set(list.concat(more))];
    if (welcome_.step === 2) {
      const occ = welcome_.occ || { list: [], kinds: [] };
      welcome_.occ = { ...occ, list: add(occ.list, ["full_time"]) };
      welcome_.fits = add(welcome_.fits, ["pets"]);
    } else if (welcome_.step === 3) {
      const has = (bank, k) => welcome_.accounts.find((a) => a.bank === bank && a.kind === k);
      [["BCP", "debit_pen", "1234"], ["BCP", "debit_usd", "4321"], ["Interbank", "credit", "5678"]].forEach(([bank, k, last4], i) => {
        if (!has(bank, k)) welcome_.accounts.push({ cid: "review" + i, bank, kind: k, alias: "", last4, showLast4: false });
      });
      if (!welcome_.links.yape_pen) welcome_.links.yape_pen = has("BCP", "debit_pen").cid;
      if (!welcome_.ownName) welcome_.ownName = "Ana Torres Demo";
    } else welcome_.platforms = add(welcome_.platforms, ["Hapi", "Fintual"]);
    showWelcomeStep_(welcome_.step);
    close();
  }

  function goTo(t) {
    if (document.querySelector(".spot-root") || openSheets().length) { note = tr("review.closeFirst"); draw(); return; }
    if (t.step && !welcomeOpen()) { note = tr("review.onlyWelcome"); draw(); return; }
    if (t.find) { (state.ticks[t.id] = state.ticks[t.id] || {}).asked = true; save(); }
    close();
    if (t.step) showWelcomeStep_(t.step); else t.go();
  }

  // ---- Changing what is open. The ticks and comments are on the phone before the app reloads. ----
  async function leave(work) {
    if (pendingSaveCount_()) { note = tr("demo.waitSaves"); draw(); return; }
    await saving;
    await work();
  }
  async function startAgain() {
    close();
    const point = tr("review.p." + kind);
    if (await askConfirmApp_(tr("review.againAsk", { point }), tr("review.again"))) { await saving; await companyDemoResetTo_("empty"); }
  }
  async function switchTo(other) {
    const mine = companyDemoDump_();
    await companyDemoSwap_(companyDemoName_("demo"), mine);
    companyDemoLoad_(await companyDemoSwap_(companyDemoName_("demo", other)) || companyDemoStart_(other));
    companyDemoReload_();
  }

  // ---- Time and the bank, on request ----
  // The e-mail is read by the copy's server as its 15-minute check does; the screen behind then shows it as on coming back to the app.
  let mailBusy = false;
  async function mailArrives() {
    if (mailBusy) return;
    mailBusy = true; draw();
    try {
      await companyDemoAsk_("mail");
      if (!Spotlight.isRunning()) await refreshReviewQueue();
      note = tr("review.mailIn");
    } catch (e) { note = tr("review.mailNot"); }
    mailBusy = false; draw(); panel.scrollTop = 0;
  }
  async function nextDay() {
    await saving;
    localStorage.setItem("etReviewDays", String((Number(localStorage.getItem("etReviewDays")) || 0) + 1));
    companyDemoReload_();
  }

  function commentsText() {
    const v = document.querySelector("meta[name=app-release]");
    const lines = ["App review · version " + ((v && v.content) || "dev")];
    Object.keys(TASKS).forEach((k) => {
      const mine = state.comments.filter((c) => c.kind === k);
      const ticks = TASKS[k].map((t) => ({ t, s: state.ticks[t.id] || {} })).filter((x) => x.s.done || x.s.asked);
      if (!mine.length && !ticks.length) return;
      lines.push("", "== " + STRINGS["review.p." + k].en + " ==");
      ticks.forEach(({ t, s }) => lines.push(t.id.toUpperCase() + ": " + [s.done && "done", s.asked && "could not find it"].filter(Boolean).join(", ")));
      mine.forEach((c) => lines.push("- " + (c.task ? c.task.toUpperCase() + " " : "") + "[" + c.where + "] " + c.text));
    });
    return lines.join("\n");
  }
  async function copyAll() {
    const text = commentsText();
    try { await navigator.clipboard.writeText(text); note = tr("review.copied"); byHand = ""; }
    catch (e) { note = tr("review.copyByHand"); byHand = text; }
    draw();
  }

  // ---- The bar and the menu ----
  const bar = document.createElement("button");
  bar.type = "button"; bar.id = "review-bar";
  const panel = document.createElement("div");
  panel.id = "review-panel"; panel.hidden = true;
  panel.setAttribute("role", "dialog");
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const button = (cls, text, fn) => { const b = el("button", cls, text); b.type = "button"; b.addEventListener("click", fn); return b; };

  // One box to write in: for a to-do, for the screen ("here"), or for a comment already made (c), which keeps the screen it was about.
  function writeBox(key, c) {
    const box = el("div", "review-write");
    box.appendChild(el("p", "hint", tr("review.commentAt", { where: c ? c.where : where })));
    const ta = el("textarea"); ta.rows = 3; ta.id = "review-comment";
    ta.value = drafts[key] !== undefined ? drafts[key] : c ? c.text : "";
    ta.setAttribute("aria-label", tr("review.comment")); ta.placeholder = tr("review.comment");
    ta.addEventListener("input", () => { drafts[key] = ta.value; });
    box.appendChild(ta);
    box.appendChild(button("primary", tr("review.save"), () => {
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      if (c) c.text = text; else state.comments.push({ id: newId(), kind, task: key === "here" ? "" : key, where, text });
      delete drafts[key]; writing = null; save(); draw();
    }));
    return box;
  }
  const newId = () => "c" + Date.now() + Math.floor(Math.random() * 1000);
  const write = (key) => { writing = writing === key ? null : key; draw(); const ta = document.getElementById("review-comment"); if (ta) ta.focus(); };
  // The comments already made, in the place they were made (owner, 2027-01-01: they were only at the bottom of the menu).
  function said(box, list) {
    list.forEach((c) => {
      if (writing === c.id) { box.appendChild(writeBox(c.id, c)); return; }
      const r = el("div", "review-said");
      const txt = el("div", "");
      txt.appendChild(el("p", "", c.text));
      txt.appendChild(el("p", "hint", c.where));
      r.appendChild(txt);
      const row = el("div", "review-row");
      row.appendChild(button("add-inline", tr("review.edit"), () => write(c.id)));
      row.appendChild(button("add-inline", tr("review.delete"), () => { state.comments = state.comments.filter((x) => x !== c); save(); draw(); }));
      r.appendChild(row);
      box.appendChild(r);
    });
  }

  function draw() {
    bar.textContent = tr("review.bar", { n: tasks.filter((t) => (state.ticks[t.id] || {}).done).length, total: tasks.length }) + (panel.hidden ? " ▾" : " ▴");
    bar.setAttribute("aria-expanded", String(!panel.hidden));
    if (panel.hidden) return;
    const at = panel.scrollTop;
    panel.textContent = "";
    panel.setAttribute("aria-label", tr("review.title"));
    const head = el("div", "currency-modal-header");
    head.appendChild(el("span", "", tr("review.title") + " · " + tr("review.p." + kind)));
    const x = button("currency-modal-close", "✕", close); x.setAttribute("aria-label", tr("common.close"));
    head.appendChild(x);
    panel.appendChild(head);
    if (note) { const n = el("p", "review-note", note); n.setAttribute("role", "status"); panel.appendChild(n); }
    if (byHand) { const t = el("textarea"); t.rows = 6; t.readOnly = true; t.value = byHand; panel.appendChild(t); }
    panel.appendChild(el("p", "hint", tr("review.who." + kind)));
    if (canFill()) {
      panel.appendChild(button("primary", tr("review.fill", { n: welcome_.step }), fill));
      panel.appendChild(el("p", "hint", tr("review.fill" + welcome_.step) + " " + tr("review.fillOnly")));
    }
    panel.appendChild(button("add-inline review-here", tr("review.here"), () => write("here")));
    if (writing === "here") panel.appendChild(writeBox("here"));
    // About a screen, not a to-do: the ones about the screen on show first.
    const loose = state.comments.filter((c) => c.kind === kind && !c.task);
    said(panel, loose.filter((c) => c.where === where).concat(loose.filter((c) => c.where !== where)));
    const list = el("ol", "review-tasks");
    tasks.forEach((t) => {
      const s = state.ticks[t.id] || {};
      const li = el("li", s.done ? "done" : "");
      li.appendChild(el("p", "", tr("review." + t.id)));
      if (s.asked) li.appendChild(el("p", "hint", tr("review.asked")));
      const row = el("div", "review-row");
      if (t.step || t.go) row.appendChild(button("add-inline", tr(t.find ? "review.cantFind" : "review.go"), () => goTo(t)));
      const d = button("add-inline", (s.done ? "✓ " : "") + tr("review.done"), () => { (state.ticks[t.id] = s).done = !s.done; save(); draw(); });
      d.setAttribute("aria-pressed", String(!!s.done));
      row.appendChild(d);
      row.appendChild(button("add-inline", tr("review.off"), () => write(t.id)));
      li.appendChild(row);
      said(li, state.comments.filter((c) => c.kind === kind && c.task === t.id));
      if (writing === t.id) li.appendChild(writeBox(t.id));
      list.appendChild(li);
    });
    panel.appendChild(list);
    Object.keys(TASKS).filter((k) => k !== kind).forEach((k) => {
      const theirs = state.comments.filter((c) => c.kind === k);
      if (!theirs.length) return;
      panel.appendChild(el("h3", "", tr("review.otherPoint", { point: tr("review.p." + k) })));
      said(panel, theirs);
    });
    panel.appendChild(button("primary", tr("review.copy", { n: state.comments.length }), copyAll));
    if (!welcomeOpen()) {
      const time = el("div", "review-row");
      const b = button("add-inline", tr("review.mail"), mailArrives); b.disabled = mailBusy;
      time.append(b, button("add-inline", tr("review.nextDay"), () => leave(nextDay)));
      panel.appendChild(time);
      panel.appendChild(el("p", "hint", tr("review.day", { date: listDate_(todayLocalISO()) })));
    }
    const speed = el("label", "checkbox-row");
    const box = el("input"); box.type = "checkbox"; box.checked = !state.fast;
    box.addEventListener("change", () => { state.fast = !box.checked; applySpeed(); save(); });
    speed.append(box, el("span", "", tr("review.speed")));
    panel.appendChild(speed);
    panel.appendChild(el("p", "hint", tr("review.speedHint")));
    const end = el("div", "review-row");
    end.appendChild(button("add-inline", tr("review.again"), startAgain));
    Object.keys(TASKS).filter((k) => k !== kind).forEach((k) => end.appendChild(button("add-inline", tr("review.switch", { point: tr("review.p." + k) }), () => leave(() => switchTo(k)))));
    end.appendChild(button("add-inline", tr("review.exit"), () => leave(companyDemoExit_)));
    panel.appendChild(end);
    panel.scrollTop = at;
  }
  function applySpeed() { try { if (state.fast) localStorage.setItem("etReviewFast", "1"); else localStorage.removeItem("etReviewFast"); } catch (e) { /* real-life speed */ } }
  function open() { where = whereNow(); note = ""; byHand = ""; if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); panel.hidden = false; draw(); panel.scrollTop = 0; }
  function close() { panel.hidden = true; writing = null; draw(); }
  bar.addEventListener("click", () => { if (panel.hidden) open(); else close(); });
  // The app behind does not feel the menu's touches (pull to refresh, idle offers, "tap anywhere closes").
  ["touchstart", "touchmove", "touchend", "click", "keydown"].forEach((type) => [bar, panel].forEach((e) => e.addEventListener(type, (ev) => ev.stopPropagation(), { passive: true })));

  document.body.classList.add("review-copy");
  document.body.append(bar, panel);
  document.getElementById("more-demo-card").hidden = true;   // its Exit and Start over are in the menu
  draw();
  stackTopBanners_();
  companyDemoSwap_("review").then((kept) => { if (kept) state = Object.assign(state, kept);
    state.comments.forEach((c) => { if (!c.id) c.id = newId(); });   // made before comments could be edited (2.123.0)
    applySpeed(); draw(); }).catch(() => { /* starts with no ticks */ });
  // The language can change without a reload (the welcome's first step).
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
})();
