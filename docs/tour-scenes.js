// Small animated pictures for the welcome tour (and More → How to use the app), plus the Bank emails sheet's picture.
//
// A tour card only says that a feature exists (owner, 2026-11-14): its picture shows the RESULT of the feature (the new entry in the
// list, the budget bar filling, the friend's balance, the split bill…), as a short loop with no finger and no steps (one exception: "Record an expense"). How to use a
// feature is taught by the real tutorials, practices and bubbles, on the real screens.
//
// One tiny engine plays any number of scenes. A scene is just data:
//   build(stage, ctx)    -> draws the starting picture and returns handles to its parts
//   timeline(parts, ctx) -> [[milliseconds, fn(instant)], …]; fn does one thing (a row arrives, a bar fills, the page glides…)
//   hold                 -> pause before the scene loops
// Every screen is drawn with the APP'S OWN PIECES (owner, 2026-11-13): its own classes at its real size (a 390 px wide phone screen),
// then shrunk to fit the card, so a picture follows any change to the app's look by itself. The pieces that never depend on the
// scene (the tab bar, the More tab, the My data hub) are copied from the live app itself. The words are the app's own (tr). Nothing
// inside a picture can be tapped: a tap on the picture replays it. With "reduce motion" on, only the final picture is shown.
// ctx = { tr, home, money, period, restore, icon }  (the tour passes the app's own helpers; icon(name) draws one of its line icons).
(function (root) {
  "use strict";

  const SCENES = {};
  let timers = [];

  function stop() { timers.forEach(clearTimeout); timers = []; }

  function h(tag, cls, text, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }

  // The animation never makes its card shorter while it plays (owner, 2026-11-14): when a scene looped it was emptied and rebuilt,
  // the card shrank for an instant and the phone pulled the person reading below it back up to the animation. The stage keeps the
  // tallest height it has had for this scene, so nothing under it moves and the page never scrolls by itself.
  function holdHeight(stage, key) {
    if (stage.dataset.tsKey !== key) { stage.dataset.tsKey = key; stage.style.minHeight = ""; }
    if (stage._tsHold) return;
    const grow = () => { const hgt = stage.offsetHeight; if (hgt > (parseFloat(stage.style.minHeight) || 0)) stage.style.minHeight = hgt + "px"; };
    stage._tsHold = root.ResizeObserver ? new ResizeObserver(grow) : null;
    if (stage._tsHold) stage._tsHold.observe(stage);
  }

  function play(key, stage, ctx) {
    stop();
    const scene = SCENES[key];
    if (!scene) { stage.hidden = true; stage.innerHTML = ""; return false; }
    stage.hidden = false;
    holdHeight(stage, key);
    const reduce = !!(root.matchMedia && root.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const run = () => {
      stage.innerHTML = "";
      const parts = scene.build(stage, ctx);
      const steps = scene.timeline(parts, ctx);
      if (reduce) { steps.forEach((s) => s[1](true)); return; }
      let end = 0;
      // The first picture is drawn at once (design review 2026-11-12: a card opened blank for about a second while the first
      // step waited for its timer); the rest plays on its timeline.
      const first = steps.reduce((m, s) => Math.min(m, s[0]), Infinity);
      steps.forEach((s) => {
        end = Math.max(end, s[0]);
        if (s[0] === first) s[1](true);
        else timers.push(setTimeout(() => s[1](false), s[0]));
      });
      // ctx.onEnd: told once, when the first run has played to its end (the tour's first card then hints that swiping goes on)
      if (ctx.onEnd && !ended) timers.push(setTimeout(() => { if (!ended) { ended = true; ctx.onEnd(); } }, end + 400));
      timers.push(setTimeout(run, end + (scene.hold || 1500)));
    };
    let ended = false;
    run();
    stage.onclick = () => play(key, stage, ctx);   // tap to replay
    return true;
  }

  // ------------------------------------------------------------------
  // RULE: a scene may only show things the app really does and says (its own screens, labels and numbers). No invented
  // banners, badges or messages. Draw with the app's own classes (below), never with look-alikes: then a change to the app's
  // look reaches the pictures by itself. When a screen's LAYOUT changes in the app, check its scene.
  // ------------------------------------------------------------------

  // ---- The app's own pieces -------------------------------------------------------------------------------------------------------------
  const APP_W = 390;   // the app's design width; the picture is drawn at this size and shrunk to the card
  const svg_ = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  // The round header buttons' icons, as index.html draws them.
  const BTN_ICON = { plus: '<path d="M12 5v14M5 12h14"/>', back: '<path d="M15 18l-6-6 6-6"/>', next: '<path d="M9 18l6-6-6-6"/>', pencil: '<path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>' };
  function iconBtn(parent, name, cls) { const b = h("span", "icon-btn" + (cls ? " " + cls : ""), null, parent); b.innerHTML = svg_(BTN_ICON[name]); return b; }
  // A line icon in front of a link or a title (the app's own set).
  function ico(ctx, name, parent) { const s = h("span", "ico link-ico", null, null); s.innerHTML = ctx.icon ? ctx.icon(name) : ""; if (parent) parent.insertBefore(s, parent.firstChild); return s; }
  // A copy of a live piece of the app is only a picture: no ids, labels' targets or translation hooks of its own.
  function strip(el) {
    [el].concat(Array.from(el.querySelectorAll("*"))).forEach((e) => {
      ["id", "for", "data-i18n", "data-i18n-aria-label", "data-i18n-placeholder", "data-screen", "tabindex", "role", "aria-controls"].forEach((a) => e.removeAttribute(a));
    });
    return el;
  }

  // A phone screen at the app's real size: the app's header, the screen's content (p.scroll, which can glide up like a page),
  // the tab bar copied from the app with the right tab lit, and the round "+" where Home has it. o = { nav, fab, h, header }.
  function device(stage, ctx, o) {
    o = o || {};
    const H = o.h || 540;
    const k = Math.min(1, (stage.clientWidth || 320) / APP_W);
    const frame = h("div", "ts-device", null, stage);
    frame.style.height = Math.round(H * k) + "px";
    // Every animated phone says it is an example, and nothing in it can be tapped (journeys run, 2026-11-17: three people tried to
    // confirm the made-up "Cafe Luna" item; others took the tour's figures for their own).
    // inert (testers 2.89.1): its copied buttons (the tab bar) are not reached by Tab or a screen reader either; a tap still lands on
    // the stage (tap to replay).
    frame.setAttribute("aria-hidden", "true");
    frame.inert = true;
    const app = h("div", "ts-app", null, frame);
    // The "Example" tag sits ON the phone's top edge, outside its screen (testers 2.89.1: inside, it covered the header's
    // "Expense Tracker" on a narrow stage, where the picture shrinks and the tag does not).
    const tag = h("div", "ts-example-tag", ctx.tr("tour.exampleTag"), stage);
    tag.setAttribute("aria-hidden", "true");
    app.style.height = H + "px";
    app.style.transform = "scale(" + k + ")";
    if (o.header !== false) { const hd = h("header", null, null, app); h("h1", null, ctx.tr("app.title"), hd); }
    const main = h("div", "ts-main", null, app);
    const scroll = h("div", "ts-scroll", null, main);
    let nav = null;
    if (o.nav) {
      const real = document.getElementById("bottom-nav");
      if (real) {
        nav = real.cloneNode(true);
        nav.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.screen === o.nav));
        app.appendChild(strip(nav));
      }
    }
    const fab = o.fab ? h("div", "fab", "+", app) : null;
    return { stage, frame, app, main, scroll, nav, fab, k, ctx };
  }
  // Glide the page (or a sheet's body) so `el` sits near the top, never past the end, as a finger scrolling would.
  function glide(box, inner, el, k, pad) {
    if (!el) { inner.style.transform = ""; return; }
    const y = (el.getBoundingClientRect().top - inner.getBoundingClientRect().top) / k - (pad == null ? 8 : pad);
    const max = Math.max(0, inner.scrollHeight - box.clientHeight);
    inner.style.transform = "translateY(" + (-Math.max(0, Math.min(max, y))) + "px)";
  }
  const scrollTo = (p, el, pad) => glide(p.main, p.scroll, el, p.k, pad);
  const sheetScrollTo = (p, el, pad) => { if (p.sh) glide(p.sh.clip, p.sh.body, el, p.k, pad); };

  // A pop-up sheet: the app's own sheet (header with ✕, body), already open over the screen. o = { tall, foot } — foot: a button pinned at the bottom.
  function sheetOpen(p, title, o) {
    o = o || {};
    const back = h("div", "ts-sheet show", null, p.app);
    const m = h("div", "currency-modal" + (o.tall ? " ts-tall" : ""), null, back);
    const hd = h("div", "currency-modal-header", null, m);
    h("span", null, title, hd); h("span", "currency-modal-close", "✕", hd);
    const clip = h("div", "ts-sheet-clip", null, m);
    const body = h("div", "budget-modal-body ts-sheet-body", null, clip);
    const foot = o.foot ? h("div", "ts-sheet-foot", null, m) : null;
    p.sh = { back, modal: m, head: hd, clip, body, foot };
    return body;
  }

  // A field as the app draws it: its label and its box.
  function box(parent, label, value) {
    const w = h("div", "ts-field", null, parent);
    if (label) h("label", null, label, w);
    const i = h("input", null, null, w); i.type = "text"; i.readOnly = true; i.tabIndex = -1;
    i.value = value || "";
    return w;
  }
  function seg(parent, labels, on) {
    const row = h("div", "type-tabs budget-period-tabs", null, parent);
    row.style.gridTemplateColumns = "repeat(" + labels.length + ", 1fr)";
    return labels.map((l, i) => h("div", "type-tab" + (i === on ? " active" : ""), l, row));
  }
  function tags(parent, labels) { const row = h("div", "tags-list", null, parent); return labels.map((l) => h("div", "tag-chip", l, row)); }
  function primary(parent, text) { const b = h("button", "primary", text, parent); b.type = "button"; b.tabIndex = -1; return b; }
  function link(parent, ctx, iconName, text) { const a = h("div", "add-inline", text, parent); ico(ctx, iconName, a); return a; }

  // A card with the app's card header: a title, and the round buttons on the right.
  function cardHead(parent, title, buttons) {
    const card = h("div", "card", null, parent);
    const hd = h("div", "budgets-header", null, card);
    const t = h("h2", null, title, hd);
    const acts = h("span", "friends-header-actions", null, hd);
    (buttons || []).forEach((b) => iconBtn(acts, b));
    return { card, title: t };
  }
  // A More sub-screen at its top: the card with Back, its buttons and the title (the tab bar shows More).
  function subScreen(stage, ctx, title, buttons) {
    const p = device(stage, ctx, { nav: "more" });
    const card = h("div", "card", null, p.scroll);
    const hd = h("div", "budgets-header", null, card);
    iconBtn(hd, "back", "back-btn");
    const acts = h("span", "friends-header-actions", null, hd);
    (buttons || ["plus"]).forEach((b) => iconBtn(acts, b));
    h("h2", "screen-title", title, card);
    p.card = card;
    return p;
  }

  // Dates as the app writes them.
  const fmtDay = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return root.I18n ? root.I18n.fmtDateMedium(d) : d.toDateString(); };
  const out = (ctx, n) => "−" + ctx.home + " " + ctx.money(n);
  const inc = (ctx, n) => "+" + ctx.home + " " + ctx.money(n);

  // Categories as the app draws them: a round coloured icon and the name. Only ones every new copy starts with (STARTER_EXPENSE_CATEGORIES_
  // in backend/Profile.gs; owner, 2027-01-01).
  const CATS = {
    food: ["🍽️", "scene.cat.food", "#C9E4F7"], transport: ["🚌", "scene.cat.transport", "#FFE0B2"], health: ["🏥", "scene.cat.health", "#E0D9F7"],
    home: ["🏠", "scene.cat.home", "#F7D9C4"], shopping: ["🛍️", "scene.cat.shopping", "#F7C6D9"], salary: ["💰", "scene.cat.salary", "#D9F2D9"],
    extraIncome: ["💵", "scene.cat.extraIncome", "#D9F7F0"]
  };
  function catIcon(parent, key, cls) { const [icon, , bg] = CATS[key]; const i = h("span", cls, icon, parent); i.style.background = bg; return i; }

  // Home's "Recent entries" card: entries grouped by day, as the app lists them.
  function entriesCard(parent, ctx) {
    const c = cardHead(parent, ctx.tr("entries.recent"), ["pencil"]);
    c.card.classList.add("entry-list");
    const list = h("div", null, null, c.card);
    const day = h("div", "day-head", null, list);
    h("span", null, ctx.tr("scene.today"), day);
    const total = h("span", "day-total", "", day);
    let net = 0;
    const add = (o, enter) => {
      const r = h("div", "entry" + (enter ? " ts-enter" : ""), null, null);
      const l = h("div", "entry-left", null, r);
      const cat = h("div", "entry-category", null, l);
      if (o.dot) { const d = h("span", "type-dot", null, cat); d.dataset.type = o.dot; }
      else catIcon(cat, o.cat, "entry-cat-icon");
      cat.appendChild(document.createTextNode(o.name || ctx.tr(CATS[o.cat][1])));
      if (o.desc) h("div", "entry-desc", o.desc, l);
      if (o.parts) r.partsLine = h("div", "entry-desc entry-parts", o.parts, l);   // a purchase split into categories
      h("div", "entry-meta", fmtDay(0) + " · " + (o.acct || ctx.tr("accounts.type.cash")), l);   // the account, as real rows show it (a transfer: the account it left)
      const a = h("div", "entry-amount", null, r);
      h("span", "primary-amt" + (o.sign === "+" ? " income" : ""), o.amt, a);
      if (o.sub) h("span", "original-amt", o.sub, a);
      day.after(r);
      if (o.net) { net += o.net; total.textContent = (net < 0 ? "−" : "+") + ctx.home + " " + ctx.money(Math.abs(net)); }
      return r;
    };
    return { card: c.card, add };
  }
  // Home with two entries; `then` is the new entry that arrives in the list (the result of the + form).
  function homeArrives(then) {
    return {
      hold: 4000,   // the result stays up long enough to read before the loop starts again
      build(stage, ctx) {
        const p = device(stage, ctx, { nav: "entries", fab: true });
        p.list = entriesCard(p.scroll, ctx);
        p.list.add({ cat: "transport", amt: out(ctx, 6.5), net: -6.5 });
        p.list.add({ cat: "health", amt: out(ctx, 48), net: -48 });
        return p;
      },
      timeline(p, ctx) { return [[0, () => {}], [700, () => p.list.add(then(ctx), true)]]; }
    };
  }

  // ---- Record an expense or income: from the + to Home's list (owner, 2027-01-01: the finished row alone did not say where it came from;
  //      the one tour picture that shows steps) ----
  SCENES.add = {
    hold: 4000,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { nav: "entries", fab: true });
      p.list = entriesCard(p.scroll, ctx);
      p.list.add({ cat: "transport", amt: out(ctx, 6.5), net: -6.5 });
      p.list.add({ cat: "health", amt: out(ctx, 48), net: -48 });
      const s = sheetOpen(p, tr("entry.newTitle"), { tall: true, foot: true });
      p.sh.back.classList.remove("show");
      const types = h("div", "type-tabs", null, s);
      ["expense", "income", "investment", "transfer"].forEach((t, i) => { const b = h("div", "type-tab" + (i ? "" : " active"), tr("type." + t), types); b.dataset.type = t; });
      p.grid = h("div", "category-grid", null, s);
      ["food", "home", "transport", "health", "shopping"].forEach((k) => {
        const t = h("div", "category-tile", null, p.grid);
        catIcon(t, k, "category-tile-icon"); h("span", "category-tile-name", tr(CATS[k][1]), t);
        if (k === "food") p.tile = t;
      });
      p.form = h("div", null, null, s); p.form.hidden = true;
      const ban = h("div", "category-banner", null, p.form);
      catIcon(ban, "food", "category-banner-icon"); h("span", null, tr(CATS.food[1]), ban); h("span", "add-inline", tr("common.change"), ban);
      p.amount = box(p.form, tr("field.amount"), "").querySelector("input");
      p.save = primary(p.sh.foot, tr("entry.save")); p.save.style.visibility = "hidden";
      return p;
    },
    timeline(p, ctx) {
      const typed = ctx.money(25.5), steps = [
        [0, () => {}],
        [700, () => p.fab.classList.add("ts-press")],
        [1100, () => p.sh.back.classList.add("show")],
        [2100, () => p.tile.classList.add("ts-picked")],
        [2800, () => { p.grid.hidden = true; p.form.hidden = false; p.save.style.visibility = ""; }]
      ];
      typed.split("").forEach((c, i) => steps.push([3300 + i * 160, () => { p.amount.value = typed.slice(0, i + 1); }]));
      return steps.concat([
        [4700, () => p.save.classList.add("ts-press")],
        [5200, () => p.sh.back.classList.remove("show")],
        [5600, () => p.list.add({ cat: "food", desc: ctx.tr("scene.descShop"), amt: out(ctx, 25.5), net: -25.5 }, true)]
      ]);
    }
  };
  // ---- An investment: it arrives in the list as money out to the platform ----
  SCENES.invest = homeArrives((ctx) => ({ dot: "investment", name: ctx.tr("entry.investmentIn", { platform: ctx.tr("scene.platform") }), amt: out(ctx, 500), net: -500 }));
  // ---- Programmed income/expenses: the known amounts are listed ----
  function listRow(parent, name, sub, amount, amountSub, enter) {
    const r = h("div", "recurring-row" + (enter ? " ts-enter" : ""), null, parent);
    const l = h("div", null, null, r);
    h("div", "recurring-row-name", name, l);
    if (sub) h("div", "recurring-row-sub", sub, l);
    const a = h("div", "recurring-row-amount", null, r);
    h("span", "primary-amt", amount, a);
    if (amountSub) h("span", "original-amt", amountSub, a);
    return r;
  }
  SCENES.programmed = {
    hold: 2200,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = subScreen(stage, ctx, tr("recurring.title"));
      h("p", "hint", tr("recurring.intro"), p.card);
      h("h3", "accounts-group-title", tr("recurring.recurring"), p.card);
      p.rows = h("div", null, null, p.card);
      return p;
    },
    timeline(p, ctx) {
      const tr = ctx.tr;
      return [
        [0, () => {}],
        [600, () => listRow(p.rows, CATS.home[0] + " " + tr("scene.rent"), tr("recurring.freqMonthly", { day: 5 }), out(ctx, 1200), null, true)],
        [1400, () => listRow(p.rows, CATS.salary[0] + " " + tr("scene.cat.salary"), tr("recurring.freqMonthly", { day: 30 }), inc(ctx, 3500), null, true)]
      ];
    }
  };

  // ---- Trips & events: the trip's own screen — your share in total, the budget bar filling, Before / During / After ----
  SCENES.trips = {
    hold: 2400,
    build(stage, ctx) {
      const tr = ctx.tr, cur = ctx.home, name = tr("scene.tripName");
      const start = fmtDay(-10), end = fmtDay(-5);
      const p = subScreen(stage, ctx, tr("trips.title"), ["pencil", "plus"]);
      const s = sheetOpen(p, "✈️ " + name, { tall: true });
      h("p", "hint", tr("trips.kind.trip") + " · " + tr("trips.dateRange", { start, end }), s);
      h("div", "trip-total ts-big", cur + " " + ctx.money(1250), s);
      h("p", "hint", tr("trips.total") + " · " + tr("trips.entryCount", { n: 6 }), s);
      const track = h("div", "budget-progress-track", null, s);
      p.fill = h("div", "budget-progress-fill", null, track);
      const sub = h("div", "budget-row-sub", null, s); h("span", null, tr("trips.budgetLeft", { cur, amount: ctx.money(750) }), sub); h("span", null, tr("trips.ofBudget", { cur, amount: ctx.money(2000) }), sub);
      h("div", "trip-phases-title", tr("trips.spentTitle"), s);
      const ph = h("div", "ts-phases", null, s);
      [["trips.before", 400], ["trips.during", 850], ["trips.after", 0]].forEach(([k, v]) => { const c = h("div", "ts-phase", null, ph); h("span", "summary-label", tr(k), c); h("b", null, cur + " " + ctx.money(v), c); });
      h("p", "hint", tr("trips.phaseHint"), s);
      return p;
    },
    timeline(p) { return [[0, () => { p.fill.style.width = "0%"; }], [500, () => { p.fill.style.width = "62.5%"; }]]; }
  };

  // ---- Money with friends: the friend's share arrives in the Loans tab's "Owes you" card ----
  SCENES.friends = {
    hold: 2200,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { nav: "loans" });
      const c = cardHead(p.scroll, tr("loans.owesYou"), ["plus"]);
      p.totalRow = h("div", "budgets-summary-row", null, c.card); p.totalRow.hidden = true;
      h("span", "budgets-summary-label", tr("loans.totalOwed"), p.totalRow);
      p.total = h("span", "loan-total-values income", "", p.totalRow);
      p.list = h("div", null, null, c.card);
      p.empty = h("p", "hint", tr("loans.noneOwed"), c.card);
      return p;
    },
    timeline(p, ctx) {
      return [[0, () => {}], [700, () => {
        p.empty.hidden = true; p.totalRow.hidden = false;
        const r = h("div", "loan-row ts-enter", null, p.list);
        h("span", "loan-row-name", "Ana", r);
        h("span", "loan-row-amount owed-to-me", inc(ctx, 12.75), r);
        p.total.textContent = inc(ctx, 12.75);
      }]];
    }
  };

  // ---- Budgets tab: the bar fills as you spend; orange from 75%, red at 100% (the app's own rule, no extra messages) ----
  SCENES.budgets = {
    hold: 1800,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { nav: "budgets" });
      const c = cardHead(p.scroll, tr("nav.budgets"), ["pencil", "plus"]);
      const row = (key, pctInit) => {
        const r = h("div", "budget-row", null, c.card);
        const top = h("div", "budget-row-top", null, r);
        h("div", "budget-row-name", CATS[key][0] + " " + tr(CATS[key][1]), top); h("span", "budget-row-period", tr("budget.thisMonth"), top);
        const track = h("div", "budget-progress-track", null, r); const fill = h("div", "budget-progress-fill", null, track);
        const sub = h("div", "budget-row-sub", null, r);
        const spent = h("span", null, "", sub); const pct = h("span", "budget-row-pct", "", sub);
        if (pctInit != null) fill.style.width = pctInit + "%";
        return { r, fill, spent, pct };
      };
      p.main_ = row("food");
      const other = row("transport", 32);
      other.spent.textContent = ctx.home + " " + ctx.money(128) + " / " + ctx.home + " " + ctx.money(400); other.pct.textContent = "32%";
      p.limit = 400;
      return p;
    },
    timeline(p, ctx) {
      const set = (value) => () => {
        const share = value / p.limit * 100, m = p.main_;
        m.fill.style.width = Math.min(100, share) + "%";
        m.fill.classList.toggle("warn", share >= 75 && share < 100);   // the app's rule: orange from 75%, red from 100%
        m.fill.classList.toggle("over", share >= 100);
        m.spent.textContent = ctx.home + " " + ctx.money(value) + " / " + ctx.home + " " + ctx.money(p.limit);
        m.pct.textContent = Math.round(share) + "%";
      };
      return [[0, set(0)], [500, set(80)], [800, set(160)], [1900, set(240)], [2200, set(320)], [3300, set(420)], [4800, () => {}]];
    }
  };

  // ---- Projections tab: the projected totals, then the page glides to the categories with their Confirmed / Programmed / Expected lines ----
  SCENES.projections = {
    hold: 1500,
    build(stage, ctx) {
      const tr = ctx.tr;
      const money = (n) => ctx.home + " " + ctx.money(n);
      const now = new Date(), dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
      const left = Math.min(dim - 4, Math.max(4, dim - now.getDate())), frac = left / dim;   // the days still to come this month
      const cats = [
        { key: "food", actual: Math.round(600 * (1 - frac) * 1.1), prog: 0, exp: Math.round(600 * frac) },
        { key: "home", actual: 0, prog: 1500, exp: 0 },
        { key: "health", actual: Math.round(300 * (1 - frac) * 0.9), prog: 0, exp: Math.round(300 * frac) }
      ];
      cats.forEach((c) => { c.total = c.actual + c.prog + c.exp; });
      const add = (k) => cats.reduce((s, c) => s + c[k], 0);
      const income = 3500, invest = 500, expenses = add("total");
      const p = device(stage, ctx, { nav: "projections", h: 600 });
      const top = h("div", "card", null, p.scroll);
      h("h2", null, tr("nav.projections"), top);
      h("p", "hint", tr("projections.projectedFor", { period: ctx.period || "" }), top);
      const sum = h("div", "summary-grid", null, top);
      [["summary.income", "+" + money(income), "income"], ["summary.expenses", "−" + money(expenses), "expense"], ["summary.investments", "−" + money(invest), "investment"],
        ["projections.netMonthEnd", "+" + money(income - expenses - invest), ""]].forEach(([k, v, cls]) => {
        const c = h("div", "summary-item", null, sum);
        h("span", "summary-label", tr(k), c);
        h("span", "summary-value" + (cls ? " " + cls : ""), v, c);
      });
      h("p", "projections-breakdown", tr("projections.lineIncome", { actual: money(income), programmed: money(0) }), top);
      h("p", "projections-breakdown", tr("projections.lineExpenses", { actual: money(add("actual")), programmed: money(add("prog")), expected: money(add("exp")) }), top);
      p.list = h("div", "card", null, p.scroll);
      h("h2", null, tr("overview.byCategory"), p.list);
      cats.forEach((c) => {
        const row = h("div", "recurring-row projection-row-expanded", null, p.list);
        const t = h("div", "projection-row-top", null, row);
        h("div", "recurring-row-name", CATS[c.key][0] + " " + tr(CATS[c.key][1]), t); h("div", "recurring-row-amount", "−" + money(c.total), t);
        const lines = h("div", "projection-row-breakdown", null, row);
        const line = (icon, amount, label) => { const l = h("div", null, null, lines); h("span", "projection-line-icon", icon, l); h("span", "projection-line-amount", money(amount), l); h("span", "projection-line-label", label, l); };
        line("✅", c.actual, tr("projections.actual")); line("🔁", c.prog, tr("projections.programmed")); line("📈", c.exp, tr("projections.expected"));
      });
      return p;
    },
    timeline(p) { return [[0, () => scrollTo(p, null)], [2200, () => scrollTo(p, p.list)], [5200, () => {}]]; }
  };

  // ---- Split a restaurant bill: the split worked out — each dish with who shared it, the ✓ against the bill's total, what each person
  //      pays. Every number comes from the app's own BillSplit maths and every line of text from its own strings. ----
  const BILL_NAMES = { ana: "Ana", luis: "Luis" };
  function billRecompute(p) {
    const tr = p.ctx.tr, fmt = p.fmt;
    const people = ["me"].concat(Object.keys(BILL_NAMES));
    const res = root.BillSplit.compute({
      people,
      items: p.items.map((it, k) => ({ id: k, name: it.name, people: it.people, price: it.price })),
      adjustments: [],
      tip: { type: "percent", mode: "proportional", value: "10" },
      printedTotal: "120.00"
    });
    const counted = tr("bill.counted", { items: fmt(res.itemsCents) });
    if (res.diffCents === 0) { p.check.classList.add("ts-ok"); p.check.textContent = tr("bill.checkOk", { counted, printed: fmt(res.printedCents) }); }
    p.tipPreview.textContent = tr("bill.tipPctOf", { pct: "10", bill: fmt(res.billCents), tip: fmt(res.tipCents), odd: "" });
    people.forEach((k) => {
      const pp = res.perPerson[k], row = h("div", "ts-bill-resrow", null, p.results);
      const left = h("div", null, null, row);
      h("div", null, k === "me" ? tr("common.me") : BILL_NAMES[k], left);
      h("div", "hint", [tr("bill.subItems", { v: p.ctx.money(pp.items / 100) }), tr("bill.subTip", { v: p.ctx.money(pp.tip / 100) })].join(" · "), left);
      h("b", null, fmt(pp.total), row);
    });
    h("div", "hint", tr("bill.tipTotal", { tip: fmt(res.tipCents), total: fmt(res.grandCents) }), p.results);
  }
  SCENES.bill = {
    hold: 2400,
    build(stage, ctx) {
      const tr = ctx.tr, cur = ctx.home;
      const p = device(stage, ctx, { nav: "entries", h: 600 });
      p.ctx = ctx;
      p.fmt = (cents) => cur + " " + ctx.money(cents / 100);
      const S = sheetOpen(p, tr("bill.title"), { tall: true, foot: true });
      box(S, tr("bill.totalBefore") + " (" + cur + ")", "120.00");
      h("label", null, tr("bill.who"), S);
      tags(S, Object.values(BILL_NAMES)).forEach((t) => t.classList.add("selected"));
      p.itemsLabel = h("label", null, tr("bill.items"), S);
      p.items = [["Ceviche", "40.00", ["me", "ana"]], ["Lomo saltado", "32.00", ["me"]], ["Pasta", "28.00", ["ana"]], ["Pizza", "20.00", ["luis"]]].map(([name, price, who]) => {
        const it = { name, price, people: who };
        const row = h("div", "ts-bill-item", null, S);
        const ln = h("div", "ts-bill-line", null, row); h("b", null, name, ln); h("span", "ts-bill-price", price, ln);
        const cs = h("div", "tags-list", null, row);
        [["me", tr("common.me")], ["ana", "Ana"], ["luis", "Luis"]].forEach(([key, label]) => { const c = h("div", "tag-chip", label, cs); if (who.includes(key)) c.classList.add("selected"); });
        return it;
      });
      p.check = h("p", "hint", null, S);
      h("label", null, tr("bill.tip"), S);
      p.tipPreview = h("p", "hint", null, S);
      p.results = h("div", "ts-bill-res", null, S);
      primary(p.sh.foot, tr("bill.apply"));
      billRecompute(p);
      return p;
    },
    timeline(p) {
      return [
        [0, () => { sheetScrollTo(p, p.itemsLabel); p.results.classList.remove("ts-now"); }],
        [2200, () => sheetScrollTo(p, p.check)],
        [3600, () => sheetScrollTo(p, p.results, 120)],
        [4200, () => p.results.classList.add("ts-now")],
        [6000, () => {}]
      ];
    }
  };

  // ---- The More tab: a copy of the person's own More tab (its rows, groups, icons and words, the language picker at the bottom);
  //      the page glides down to the language picker and back up. ----
  SCENES.more = {
    hold: 2000,
    build(stage, ctx) {
      const p = device(stage, ctx, { nav: "more" });
      const real = document.getElementById("screen-more");
      if (real) Array.from(real.children).forEach((c) => { if (!c.hidden && c.classList.contains("card")) p.scroll.appendChild(strip(c.cloneNode(true))); });
      p.lang = p.scroll.querySelector("select") || p.scroll.lastElementChild;
      return p;
    },
    timeline(p) { return [[0, () => scrollTo(p, null)], [1200, () => scrollTo(p, p.lang, 300)], [3800, () => scrollTo(p, null)], [5200, () => {}]]; }
  };

  // ---- More → My data: a copy of the person's own hub (its headings, rows, icons and words; Recently deleted only where the app shows
  //      it). Each row lights up in turn. ----
  SCENES.mydata = {
    hold: 1500,
    build(stage, ctx) {
      const p = device(stage, ctx, { nav: "more" });
      const real = document.querySelector("#screen-my-data .card");
      if (real) p.scroll.appendChild(strip(real.cloneNode(true)));
      p.rows = Array.from(p.scroll.querySelectorAll(".md-row:not([hidden])"));
      return p;
    },
    timeline(p) {
      // A row that lights up below the visible part of the screen (above the tab bar) slides into view, a third of the way down, so
      // the next rows fit too and the page moves only when needed; at the end the page goes back to the top for the next loop.
      const lit = (r) => () => {
        p.rows.forEach((m) => m.classList.toggle("ts-lit", m === r));
        if (!r) { scrollTo(p, null); return; }
        const view = p.main.getBoundingClientRect();
        if (r.getBoundingClientRect().bottom > view.bottom - 4) scrollTo(p, r, Math.round(view.height / p.k / 3));
      };
      const steps = [[0, lit(null)]];
      p.rows.forEach((r, k) => steps.push([600 + k * 1000, lit(r)]));
      steps.push([600 + p.rows.length * 1000, lit(null)]);
      return steps;
    }
  };

  // ---- The big picture, as a flow chart: income lands in savings, a card pays an expense, savings pays the card (a transfer: the Result
  //      does not change), savings puts money into a platform (an investment). Result = income − expenses − investments (Overview's own
  //      formula). Platforms are never in Balances. (A diagram, not a screen: it is drawn as a chart, in the app's colours.)
  const SVGNS = "http://www.w3.org/2000/svg";
  function sv(tag, attrs, parent, text) {
    const e = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k]));
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function lit(e) { e.classList.add("on"); }
  function run(line, on) { line.classList.toggle("run", on); }
  function setAmt(el, text) { el.textContent = text; el.classList.remove("ts-blink"); void el.getBoundingClientRect(); el.classList.add("ts-blink"); }
  SCENES.flow = {
    hold: 2600,
    build(stage, ctx) {
      const tr = ctx.tr, fmt = (v) => ctx.home + " " + ctx.money(v);
      const frame = h("div", "ts-chartframe", null, stage);
      const svg = sv("svg", { viewBox: "0 0 320 312", class: "ts-chart-svg" }, frame);
      const p = { ctx, fmt, svg };
      const fillOf = (c) => "fill:" + c;
      const fl = (parent) => sv("g", { class: "ts-fl" }, parent);
      const head = (g, x, y, dx, dy, color) => sv("polygon", { points: dx ? (x + "," + y + " " + (x - dx * 8) + "," + (y - 5) + " " + (x - dx * 8) + "," + (y + 5)) : (x + "," + y + " " + (x - 5) + "," + (y - dy * 8) + " " + (x + 5) + "," + (y - dy * 8)), style: fillOf(color) }, g);
      const arrow = (g, x1, y1, x2, y2, color) => {
        const line = sv("line", { x1, y1, x2, y2, class: "ts-fl-line", style: "stroke:" + color }, g);
        head(g, x2, y2, Math.sign(x2 - x1), Math.sign(y2 - y1), color);
        return line;
      };
      const typeBox = (g, x, y, color, type, amount) => {
        sv("rect", { x, y, width: 120, height: 36, rx: 10, style: fillOf(color) }, g);
        sv("text", { x: x + 60, y: y + 14, "text-anchor": "middle", class: "ts-chart-pill" }, g, tr("type." + type));
        sv("text", { x: x + 60, y: y + 29, "text-anchor": "middle", class: "ts-chart-pill b" }, g, amount);
      };
      const account = (g, x, name) => {
        sv("rect", { x, y: 98, width: 120, height: 52, rx: 8, class: "ts-chart-acct" }, g);
        sv("text", { x: x + 8, y: 117, class: "ts-chart-muted" }, g, name);
        return sv("text", { x: x + 8, y: 140, class: "ts-chart-num" }, g, fmt(0));
      };
      // column A (moves left once the card appears): income, savings account, investment
      p.colA = sv("g", { class: "ts-col" }, svg);
      p.income = fl(p.colA);
      typeBox(p.income, 100, 4, "var(--income)", "income", "+" + fmt(3500));
      p.incomeArrow = fl(p.colA); p.incomeLine = arrow(p.incomeArrow, 160, 42, 160, 96, "var(--income)");
      p.savings = fl(p.colA); p.savingsAmt = account(p.savings, 100, tr("scene.savings"));
      p.investArrow = fl(p.colA); p.investLine = arrow(p.investArrow, 160, 152, 160, 206, "var(--investment)");
      p.invest = fl(p.colA);
      typeBox(p.invest, 100, 208, "var(--investment)", "investment", "−" + fmt(500));
      sv("text", { x: 160, y: 258, "text-anchor": "middle", class: "ts-chart-muted" }, p.invest, "→ " + tr("scene.platform"));
      // column B: credit card, its expense, and the transfer that pays it
      p.card = fl(svg); p.cardAmt = account(p.card, 186, tr("accounts.type.credit"));
      p.expenseArrow = fl(svg); p.expenseLine = arrow(p.expenseArrow, 246, 152, 246, 206, "var(--expense)");
      p.expense = fl(svg);
      typeBox(p.expense, 186, 208, "var(--expense)", "expense", "−" + fmt(120));
      p.transferArrow = fl(svg); p.transferLine = arrow(p.transferArrow, 138, 124, 182, 124, "var(--transfer)");
      p.transfer = fl(svg);
      sv("line", { x1: 160, y1: 128, x2: 160, y2: 164, class: "ts-chart-stem" }, p.transfer);
      sv("rect", { x: 78, y: 164, width: 164, height: 28, rx: 10, style: fillOf("var(--transfer)") }, p.transfer);
      sv("text", { x: 160, y: 182, "text-anchor": "middle", class: "ts-chart-pill" }, p.transfer, tr("type.transfer") + " · " + fmt(120));
      // the Result
      p.net = fl(svg);
      sv("rect", { x: 14, y: 274, width: 292, height: 32, rx: 10, class: "ts-chart-hub" }, p.net);
      sv("text", { x: 28, y: 295, class: "ts-chart-title" }, p.net, tr("summary.net"));
      p.netVal = sv("text", { x: 292, y: 295, "text-anchor": "end", class: "ts-chart-num" }, p.net, fmt(0));
      lit(p.income);   // the starting picture (also what a swipe shows before the card plays)
      return p;
    },
    timeline(p) {
      const f = p.fmt;
      return [
        [0, () => lit(p.income)],
        // income → savings; the Result appears
        [600, () => { lit(p.savings); lit(p.incomeArrow); run(p.incomeLine, true); }],
        [1300, () => { setAmt(p.savingsAmt, f(3500)); lit(p.net); setAmt(p.netVal, f(3500)); }],
        [1700, () => run(p.incomeLine, false)],
        // the picture moves aside first, then the card appears and stays alone for 2 seconds (owner, 2027-01-01: it went by too fast)
        [2100, () => p.colA.classList.add("left")],
        [2900, () => lit(p.card)],
        // the card pays an expense: the card goes negative, the Result down
        [4900, () => { lit(p.expense); lit(p.expenseArrow); run(p.expenseLine, true); }],
        [5600, () => { setAmt(p.cardAmt, "−" + f(120)); p.cardAmt.classList.add("neg"); setAmt(p.netVal, f(3380)); }],
        [6000, () => run(p.expenseLine, false)],
        // savings pays the card: only the two accounts change, the Result stays
        [6800, () => { lit(p.transfer); lit(p.transferArrow); run(p.transferLine, true); }],
        [7600, () => { setAmt(p.savingsAmt, f(3380)); setAmt(p.cardAmt, f(0)); p.cardAmt.classList.remove("neg"); }],
        [8000, () => run(p.transferLine, false)],
        // savings puts money into a platform: the Result goes down
        [8600, () => { lit(p.invest); lit(p.investArrow); run(p.investLine, true); }],
        [9400, () => { setAmt(p.savingsAmt, f(2880)); setAmt(p.netVal, f(2880)); }],
        [9800, () => run(p.investLine, false)]
      ];
    }
  };

  // ---- A transfer between your own accounts (owner, 2027-01-01): the money travels from one to the other, one goes down, the other goes
  //      up and the total stays. Drawn as a chart, like the first card. ----
  SCENES.transfer = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr, fmt = (v) => ctx.home + " " + ctx.money(v);
      const svg = sv("svg", { viewBox: "0 0 320 196", class: "ts-chart-svg" }, h("div", "ts-chartframe", null, stage));
      const p = { fmt };
      const account = (x, name, v) => {
        sv("rect", { x, y: 14, width: 120, height: 56, rx: 8, class: "ts-chart-acct" }, svg);
        sv("text", { x: x + 8, y: 35, class: "ts-chart-muted" }, svg, name);
        return sv("text", { x: x + 8, y: 58, class: "ts-chart-num" }, svg, fmt(v));
      };
      p.from = account(14, tr("scene.debit"), 1000);
      p.to = account(186, tr("scene.savings"), 500);
      p.move = sv("g", { class: "ts-fl" }, svg);
      p.line = sv("line", { x1: 138, y1: 42, x2: 176, y2: 42, class: "ts-fl-line", style: "stroke:var(--transfer)" }, p.move);
      sv("polygon", { points: "184,42 175,36 175,48", style: "fill:var(--transfer)" }, p.move);
      sv("line", { x1: 160, y1: 48, x2: 160, y2: 88, class: "ts-chart-stem" }, p.move);
      sv("rect", { x: 74, y: 88, width: 172, height: 30, rx: 10, style: "fill:var(--transfer)" }, p.move);
      sv("text", { x: 160, y: 107, "text-anchor": "middle", class: "ts-chart-pill" }, p.move, tr("type.transfer") + " · " + fmt(200));
      sv("rect", { x: 14, y: 142, width: 292, height: 36, rx: 10, class: "ts-chart-hub" }, svg);
      sv("text", { x: 26, y: 165, class: "ts-chart-title" }, svg, tr("scene.totalAccts"));
      p.total = sv("text", { x: 294, y: 165, "text-anchor": "end", class: "ts-chart-num" }, svg, fmt(1500));
      return p;
    },
    timeline(p) {
      return [
        [0, () => {}],
        [1000, () => { lit(p.move); run(p.line, true); }],
        [2000, () => setAmt(p.from, p.fmt(800))],
        [2700, () => setAmt(p.to, p.fmt(700))],
        [3200, () => run(p.line, false)],
        [3700, () => setAmt(p.total, p.fmt(1500))]
      ];
    }
  };

  // ---- Overview tab: this month's totals and the Result, then the page glides to the Breakdown "By category" (pie + list) ----
  //      The made-up month: Income 3,500 − Expenses 1,920 − Investments 500 = Result 1,080 (the app's own formula).
  const PIE = [["home", 700, "#F7D9C4"], ["food", 480, "#C9E4F7"], ["health", 320, "#E0D9F7"], ["transport", 260, "#FFE0B2"], ["shopping", 160, "#F7C6D9"]];
  SCENES.overview = {
    hold: 1500,
    build(stage, ctx) {
      const tr = ctx.tr, money = (n) => ctx.home + " " + ctx.money(n);
      const p = device(stage, ctx, { nav: "overview" });
      // the period: ‹ month › and Week / Month / Year / All time / Custom
      const per = h("div", "card", null, p.scroll);
      const sel = h("div", "period-selector", null, per);
      const arrow = (d) => { h("span", "period-nav-btn", null, sel).innerHTML = svg_(BTN_ICON[d]); };
      arrow("back"); h("div", "tappable ts-period-label", ctx.period || "", sel); arrow("next");
      const pc = h("div", "period-type-chips", null, per);
      ["week", "month", "year", "alltime", "custom"].forEach((k) => h("span", "period-type-chip" + (k === "month" ? " active" : ""), tr("period." + k), pc));
      // the totals and the Result
      const sum = h("div", "card ov-period", null, p.scroll);
      const grid = h("div", "ov-sum-grid", null, sum);
      [["income", "+", "summary.income", "+" + money(3500)], ["expense", "−", "summary.expenses", "−" + money(1920)], ["investment", "±", "summary.investments", "−" + money(500)]].forEach(([cls, sign, k, v]) => {
        const t = h("div", "ov-sum-tile " + cls, null, grid);
        h("span", "ov-sum-sign", sign, t); h("span", "summary-label", tr(k), t); h("span", "summary-value " + cls, v, t);
      });
      h("div", "ov-sum-eq", null, sum);   // the "=" is drawn by the stylesheet (two bars), as in the real screen
      const net = h("div", "ov-sum-net", null, sum);
      h("span", "ov-sum-net-label", tr("summary.net"), net);
      h("span", "ov-sum-net-value", "+" + money(1080), net);
      h("span", "ov-sum-net-eq", [tr("summary.income"), tr("summary.expenses"), tr("summary.investments")].join(" − "), net);
      // the Breakdown: Expense / Income, By category, the pie and its list
      p.card = h("div", "card ov-period", null, p.scroll);
      h("h2", null, tr("overview.breakdownTitle"), p.card);
      const tabs = h("div", "type-tabs overview-type-tabs", null, p.card);
      h("div", "type-tab active", tr("type.expense"), tabs).dataset.type = "expense";
      h("div", "type-tab", tr("type.income"), tabs).dataset.type = "income";
      const sec = h("div", "breakdown-section", null, p.card);
      h("h3", null, tr("overview.byCategory"), sec);
      const wrap = h("div", "pie-chart-wrap", null, sec);
      const pie = h("div", "pie-chart", null, wrap);
      const legend = h("div", "chart-legend", null, sec);
      const total = PIE.reduce((s, it) => s + it[1], 0);
      let cum = 0; const stops = [];
      const half = 110;   // the pie's frame is 220 px square in the app
      PIE.forEach(([key, amt, color]) => {
        const pct = amt / total * 100;
        stops.push(color + " " + cum + "% " + (cum + pct) + "%");
        if (pct >= 4) {   // the app labels slices of 4% and more outside the pie
          const a = (cum + pct / 2) / 100 * 2 * Math.PI, r = half * 0.82;
          const lab = h("div", "pie-outside-label", null, wrap);
          lab.style.left = (half + r * Math.sin(a)) + "px"; lab.style.top = (half - r * Math.cos(a)) + "px";
          const ic = h("span", "pie-outside-icon", CATS[key][0], lab); ic.style.background = color;
          h("span", "pie-outside-pct", Math.round(pct) + "%", lab);
        }
        cum += pct;
        const row = h("div", "legend-row", null, legend);
        const sw = h("span", "legend-swatch", null, row); sw.style.background = color;
        const text = h("div", "legend-text", null, row);
        h("div", "legend-name", CATS[key][0] + " " + tr(CATS[key][1]), text);
        const sub = h("div", "legend-sub", null, text);
        h("span", "legend-amount", money(amt), sub); h("span", "legend-percent", pct.toFixed(1) + "%", sub);
      });
      pie.style.background = "conic-gradient(" + stops.join(", ") + ")";
      return p;
    },
    timeline(p) { return [[0, () => scrollTo(p, null)], [2000, () => scrollTo(p, p.card)], [5000, () => {}]]; }
  };

  // The Needs review card of Home, as the app draws it, opened: a short row with a quick category pick and a one-tap Confirm.
  // opts.hint: the grey line under the title (default: the app's own "Caught automatically from your email"); bare: none, and no quick row; desc, amt, line:
  // the entry's name, amount and an extra grey line.
  function reviewCard(parent, ctx, opts) {
    const tr = ctx.tr;
    const card = h("div", "card review-queue", null, parent);
    const bh = h("div", "budgets-header", null, card);
    const h2 = h("h2", null, null, bh);
    const toggle = h("div", "review-toggle", null, h2);
    h("span", null, tr("review.title") + " (1)", toggle); h("span", "review-toggle-chev", "›", toggle);
    if (!(opts && opts.bare)) h("p", "hint", (opts && opts.hint) || tr("review.intro"), card);
    const item = h("div", "review-item review-collapsed review-more-closed", null, card);
    const top = h("div", "review-item-top", null, item);
    const left = h("div", null, null, top);
    h("div", "review-item-desc", (opts && opts.desc) || "Cafe Luna", left);
    h("div", "review-item-meta", fmtDay(0) + " · " + tr("type.expense").toLowerCase(), left);
    if (opts && opts.line) h("div", "review-item-meta review-listed-price", opts.line, left);
    h("div", "review-item-amount", (opts && opts.amt) || out(ctx, 48), top);
    if (opts && opts.bare) return card;   // the entry alone: no room for the quick category and Confirm
    const quick = h("div", "review-quick", null, item);
    h("span", "review-quick-cat", tr("review.pickCategory"), quick);
    const confirm = h("button", "review-quick-confirm", tr("review.confirm"), quick); confirm.type = "button"; confirm.tabIndex = -1;
    return card;
  }

  // ---- Bank transactions arrive by themselves: on Home, a payment the bank e-mailed about appears under "Needs review" ----
  SCENES.bank = {
    hold: 2400,
    build(stage, ctx) {
      const p = device(stage, ctx, { nav: "entries", fab: true });
      p.review = reviewCard(p.scroll, ctx); p.review.hidden = true;
      const list = entriesCard(p.scroll, ctx);
      list.add({ cat: "transport", amt: out(ctx, 6.5), net: -6.5 });
      list.add({ cat: "food", amt: out(ctx, 25.5), net: -25.5 });
      return p;
    },
    timeline(p) { return [[0, () => { p.review.hidden = true; p.review.classList.remove("ts-pop"); }], [800, () => { p.review.hidden = false; p.review.classList.add("ts-pop"); }]]; }
  };

  // ---- More → Bank emails: the bank e-mails you about a payment → the app lists it under "Needs review". Only what the app really does:
  //      the e-mail is read (nothing is invented about the bank's own screens) and the entry waits for the person's Confirm. ----
  SCENES.bankalerts = {
    hold: 1800,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { header: false, h: 400 });
      p.mail = h("div", "card ts-mail", null, p.scroll); p.mail.hidden = true;
      const ic = h("span", "row-icon", null, p.mail); ic.innerHTML = ctx.icon ? ctx.icon("mail") : "";
      const who = h("div", "ts-mail-who", null, p.mail);
      h("b", null, ctx.bank || tr("bankMail.title"), who);
      h("div", "hint", "Cafe Luna", who);
      h("b", null, out(ctx, 48), p.mail);
      p.arrow = h("div", "ts-arrow", "↓", p.scroll); p.arrow.hidden = true;
      p.review = reviewCard(p.scroll, ctx); p.review.hidden = true;
      return p;
    },
    timeline(p) {
      return [
        [500, () => { p.mail.hidden = false; p.mail.classList.add("ts-pop"); }],
        [1600, () => { p.arrow.hidden = false; }],
        [2000, () => { p.review.hidden = false; p.review.classList.add("ts-pop"); }],
        [4200, () => {}]
      ];
    }
  };

  // ---- "What's new" window (owner, 2026-11-28): one short picture per new feature, the most prominent part of the window. Drawn a
  // little shorter than the tour's (h 420) so the title, the sentence and the buttons fit under it on a small iPhone. ----
  const WN_H = 420;
  function wnHome(stage, ctx) {
    const p = device(stage, ctx, { nav: "entries", fab: true, h: WN_H });
    p.list = entriesCard(p.scroll, ctx);   // the new entry alone: a second row ran under the round "+"
    return p;
  }
  // Apple Pay: a payment made with the iPhone arrives by itself in Needs review (owner, 2026-11-29).
  SCENES["new.applepay"] = {
    hold: 3000,
    build(stage, ctx) {
      const p = device(stage, ctx, { header: false, h: WN_H });
      p.pay = h("div", "card ts-mail", null, p.scroll);
      p.pay.style.marginTop = "24px";   // clear of the "Example" tag on the phone's top edge (no header above it in this picture)
      const ic = h("span", "row-icon", null, p.pay); ic.innerHTML = ctx.icon ? ctx.icon("card") : "";
      const who = h("div", "ts-mail-who", null, p.pay);
      h("b", null, "Apple Pay", who);
      h("div", "hint", "Cafe Luna", who);
      h("b", null, out(ctx, 48), p.pay);
      p.arrow = h("div", "ts-arrow", "↓", p.scroll); p.arrow.hidden = true;
      p.review = reviewCard(p.scroll, ctx, { hint: ctx.tr("scene.apReview") }); p.review.hidden = true;
      return p;
    },
    // The payment is there from the first instant (drawn at once, and again at each loop): never an empty phone between loops.
    timeline(p) {
      return [
        [0, () => { p.arrow.hidden = true; p.review.hidden = true; }],
        [1000, () => { p.arrow.hidden = false; }],
        [1400, () => { p.review.hidden = false; p.review.classList.add("ts-pop"); }]
      ];
    }
  };
  // Connect Outlook: a bank e-mail in the Outlook mailbox arrives by itself in Needs review (2026-12-29).
  SCENES["new.outlook"] = {
    hold: 3000,
    build(stage, ctx) {
      const p = device(stage, ctx, { header: false, h: WN_H });
      p.mail = h("div", "card ts-mail", null, p.scroll);
      p.mail.style.marginTop = "24px";   // clear of the "Example" tag, as in the Apple Pay picture
      const ic = h("span", "row-icon", null, p.mail); ic.innerHTML = ctx.icon ? ctx.icon("mail") : "";
      const who = h("div", "ts-mail-who", null, p.mail);
      h("b", null, "Outlook", who);
      h("div", "hint", "Cafe Luna", who);
      h("b", null, out(ctx, 48), p.mail);
      p.arrow = h("div", "ts-arrow", "↓", p.scroll); p.arrow.hidden = true;
      p.review = reviewCard(p.scroll, ctx); p.review.hidden = true;
      return p;
    },
    timeline(p) {
      return [
        [0, () => { p.arrow.hidden = true; p.review.hidden = true; }],
        [1000, () => { p.arrow.hidden = false; }],
        [1400, () => { p.review.hidden = false; p.review.classList.add("ts-pop"); }]
      ];
    }
  };
  // Balances move at once: on Overview, the debit card's balance drops by the purchase just saved, its row says "Saving…" for a
  // moment, then the exact figure stays (2026-11-30).
  SCENES["new.balances-now"] = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr, money = (n) => ctx.home + " " + ctx.money(n);
      const p = device(stage, ctx, { nav: "overview", h: WN_H });
      const c = cardHead(p.scroll, tr("balances.title"), ["plus"]);
      const list = h("div", null, null, c.card);
      const row = (name, amt) => {
        const r = h("div", "balance-row", null, list);
        const n = h("div", "balance-row-name", name, r);
        return { r, n, amt: h("div", "balance-row-amount", money(amt), r) };
      };
      p.debit = row(tr("scene.debit"), 2450);
      row(tr("scene.savings"), 5200);
      p.money = money;
      return p;
    },
    timeline(p, ctx) {
      const saving = () => p.debit.n.querySelector(".balance-row-saving");
      return [
        [0, () => { p.debit.amt.textContent = p.money(2450); p.debit.amt.classList.remove("ts-blink"); (saving() || { remove() {} }).remove(); }],
        [1000, () => { h("div", "balance-row-saving", ctx.tr("common.savingToast"), p.debit.n); p.debit.amt.textContent = p.money(2402); p.debit.amt.classList.add("ts-blink"); }],
        [2600, () => { (saving() || { remove() {} }).remove(); }]
      ];
    }
  };
  // One purchase, several categories: the purchase arrives on Home, then its line of parts ("Groceries 80.00 · Home 40.00").
  SCENES["new.split-categories"] = {
    hold: 3500,
    build(stage, ctx) { return wnHome(stage, ctx); },
    timeline(p, ctx) {
      return [[0, () => {}], [700, () => {
        p.row = p.list.add({ cat: "home", desc: ctx.tr("scene.descShop"), parts: ctx.tr("scene.cat.home") + " " + ctx.money(80) + " · " + ctx.tr("scene.cat.shopping") + " " + ctx.money(40), amt: out(ctx, 120), net: -120 }, true);   // (short names: the parts line is cut at the screen's edge, "Supermercado" was)
        p.row.partsLine.style.visibility = "hidden";
      }], [1700, () => { p.row.partsLine.style.visibility = ""; p.row.partsLine.classList.add("ts-blink"); }]];
    }
  };
  // A refund on a purchase: the purchase is on Home; the "Refunded" line arrives under it.
  SCENES["new.refunds"] = {
    hold: 3500,
    build(stage, ctx) {
      const p = wnHome(stage, ctx);
      p.row = p.list.add({ cat: "shopping", amt: out(ctx, 120), net: -120 });
      return p;
    },
    timeline(p, ctx) {
      return [[0, () => { (p.row.querySelector(".ts-refund") || { remove() {} }).remove(); }], [900, () => {
        const line = h("div", "entry-desc ts-refund ts-enter", ctx.tr("refund.rowRefunded", { amount: ctx.home + " " + ctx.money(30) }), null);
        p.row.querySelector(".entry-meta").before(line);
      }]];
    }
  };
  // The app without internet: Home still shows, an expense recorded there waits, and goes by itself when the connection is back (2026-12-29).
  SCENES["new.offline"] = {
    hold: 3500,
    build(stage, ctx) {
      const p = device(stage, ctx, { nav: "entries", fab: true, h: WN_H });
      p.offline = h("p", "hint review-check-status", ctx.tr("check.offline"), p.scroll);
      p.offline.style.margin = "0 0 12px";   // in the app it hangs from the card above it; here the header would cut it
      p.list = entriesCard(p.scroll, ctx);
      p.list.add({ cat: "health", amt: out(ctx, 48), net: -48 });
      return p;
    },
    timeline(p, ctx) {
      return [
        [0, () => {}],
        [1000, () => {
          const r = p.list.add({ cat: "food", amt: out(ctx, 25.5), net: -25.5 }, true);
          p.wait = h("div", "entry-queue-status", ctx.tr("entry.waitingNet"), r.querySelector(".entry-left"));
        }],
        [3400, () => { p.offline.style.visibility = "hidden"; p.wait.remove(); }]   // back online: sent by itself
      ];
    }
  };
  // An Uber ride: the card's charge and Uber's receipt become one waiting entry with both prices (2026-12-29).
  SCENES["new.uber"] = {
    hold: 3500,
    build(stage, ctx) {
      const tr = ctx.tr, other = ctx.home === "USD" ? "EUR" : "USD";
      const p = device(stage, ctx, { header: false, h: WN_H });
      const mail = (icon, title, sub, amount) => {
        const m = h("div", "card ts-mail", null, p.scroll);
        const ic = h("span", "row-icon", null, m); ic.innerHTML = ctx.icon ? ctx.icon(icon) : "";
        const who = h("div", "ts-mail-who", null, m);
        h("b", null, title, who); h("div", "hint", sub, who);
        h("b", null, amount, m);
        return m;
      };
      const price = ctx.home + " " + ctx.money(23.5), charge = "−" + other + " " + ctx.money(6.35);
      mail("card", tr("accounts.type.credit"), "Uber", charge).style.marginTop = "24px";   // clear of the "Example" tag
      mail("mail", "Uber", tr("charge.paidLabel"), price);
      p.arrow = h("div", "ts-arrow", "↓", p.scroll); p.arrow.hidden = true;
      p.review = reviewCard(p.scroll, ctx, { desc: "Uber", amt: charge, line: tr("charge.paidLabel") + ": " + price, bare: true }); p.review.hidden = true;
      return p;
    },
    timeline(p) {
      return [
        [0, () => { p.arrow.hidden = true; p.review.hidden = true; }],
        [1300, () => { p.arrow.hidden = false; }],
        [1700, () => { p.review.hidden = false; p.review.classList.add("ts-pop"); }]
      ];
    }
  };
  // A debt repaid in another currency: the window that asks for the rate agreed, and what it pays (2026-12-29).
  SCENES["new.paid-other"] = {
    hold: 3500,
    build(stage, ctx) {
      const tr = ctx.tr, other = ctx.home === "USD" ? "EUR" : "USD";
      const rate = ctx.home === "PEN" ? 3.7 : ctx.home === "EUR" ? 0.9 : 1.1;
      const owed = ctx.home + " " + ctx.money(100 * rate), paid = other + " " + ctx.money(100);
      const p = device(stage, ctx, { nav: "loans", h: WN_H });
      cardHead(p.scroll, tr("loans.owesYou"), ["plus"]);
      const S = sheetOpen(p, tr("paidOther.title", { cur: ctx.home }));
      h("p", null, tr("paidOther.textIn", { friend: "Ana", owed: owed, money: paid }), S);
      h("label", null, tr("paidOther.rate"), S);
      const eq = h("div", "rate-equation", null, S);
      h("span", "rate-equation-label", other + " 1", eq); h("span", "rate-equation-eq", "=", eq); h("span", "rate-equation-label", ctx.home, eq);
      p.rate = h("input", null, null, eq); p.rate.type = "text"; p.rate.readOnly = true; p.rate.tabIndex = -1;
      p.rateText = ctx.money(rate);
      p.result = h("p", "paid-other-result", tr("paidOther.paysAll", { money: paid, debt: owed }), S);
      p.btn = primary(S, tr("paidOther.yes", { cur: ctx.home }));
      return p;
    },
    timeline(p) {
      return [
        [0, () => { p.rate.value = ""; p.result.style.visibility = "hidden"; }],
        [1000, () => { p.rate.value = p.rateText; p.rate.classList.add("ts-blink"); }],
        [1700, () => { p.result.style.visibility = ""; }]
      ];
    }
  };

  // Split by items, custom tip: each person's part of the tip; the empty box takes what is left and the parts add up.
  SCENES["new.bill-tip"] = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr, money = (n) => ctx.home + " " + ctx.money(n);
      const p = device(stage, ctx, { nav: "entries", h: WN_H });
      const S = sheetOpen(p, tr("bill.title"));
      seg(S, [tr("bill.byOrdered"), tr("split.equal"), tr("split.custom")], 2);
      // One short row per person (name, then a small box), so the three parts and the check line fit in the picture.
      p.boxes = [[tr("common.me"), "4.00"], ["Ana", "3.00"], ["Luis", ""]].map(([name, v]) => {
        const row = h("div", "ts-bill-resrow", null, S);
        h("div", null, name, row);
        const i = h("input", null, null, row); i.type = "text"; i.readOnly = true; i.tabIndex = -1; i.value = v;
        i.style.width = "96px"; i.style.textAlign = "right"; i.style.padding = "6px 10px"; i.style.minHeight = "0";
        return i;
      });
      p.check = h("p", "hint", tr("bill.tipCustomOk", { tip: money(10) }), S);
      return p;
    },
    timeline(p) {
      const luis = p.boxes[2];
      return [
        [0, () => { luis.value = ""; luis.classList.remove("ts-blink"); p.check.style.visibility = "hidden"; }],
        [1000, () => { luis.value = "3.00"; luis.classList.add("ts-blink"); }],
        [1800, () => { p.check.style.visibility = ""; p.check.classList.add("ts-ok"); }]
      ];
    }
  };
  // Record repayment: 0.40 short of the only loan -> "Forgive the PEN 0.40 left", ticked; paid more -> the extra's category, under the Amount.
  SCENES["new.repay-rest"] = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr, money = (n) => ctx.home + " " + ctx.money(n);
      const p = device(stage, ctx, { nav: "loans", h: WN_H });
      cardHead(p.scroll, tr("loans.owesYou"), ["plus"]);
      const S = sheetOpen(p, tr("loan.recordRepayment"));
      p.amount = box(S, tr("field.amount"), "48.00").querySelector("input");
      const fl = h("label", "settle-choose-row", null, S);
      p.forgive = h("input", null, null, fl); p.forgive.type = "checkbox"; p.forgive.tabIndex = -1;
      h("span", null, tr("settle.forgiveRest", { amount: money(0.4) }), fl);
      p.forgiveRow = fl;
      p.cat = box(S, tr("transfer.overpayCategoryTheyPaid"), tr("scene.cat.gifts"));
      p.btn = primary(S, "");
      p.money = money;
      return p;
    },
    timeline(p, ctx) {
      const tr = ctx.tr;
      return [
        [0, () => { p.amount.value = "48.00"; p.forgiveRow.hidden = false; p.forgive.checked = true; p.cat.hidden = true; p.btn.textContent = tr("settle.recordAmount", { amount: p.money(48) }); }],
        [1600, () => { p.amount.value = "50.00"; p.amount.classList.add("ts-blink"); p.forgiveRow.hidden = true; p.cat.hidden = false; p.btn.textContent = tr("settle.recordAmountExtra", { amount: p.money(50), extra: p.money(1.6) }); }]
      ];
    }
  };
  // The + form: the account box starts on "Pick the account…"; the person picks it.
  SCENES["new.pick-account"] = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { nav: "entries", h: WN_H });
      const S = sheetOpen(p, tr("entry.newTitle"));
      box(S, tr("field.amount"), "25.00");
      p.acct = box(S, tr("field.paymentMethod"), tr("form.pickAccount")).querySelector("input");
      return p;
    },
    timeline(p, ctx) {
      return [
        [0, () => { p.acct.value = ctx.tr("form.pickAccount"); p.acct.classList.remove("ts-blink"); }],
        [1300, () => { p.acct.value = ctx.tr("scene.debit"); p.acct.classList.add("ts-blink"); }]
      ];
    }
  };

  // Dividing a category (2027-01-01): three Food expenses in Home's list; one after the other, each takes its own, more exact category.
  SCENES["new.divide-category"] = {
    hold: 3000,
    build(stage, ctx) {
      const p = device(stage, ctx, { nav: "entries", h: WN_H });
      p.list = entriesCard(p.scroll, ctx);
      p.rows = [["snacks", 9], ["restaurants", 32], ["groceries", 85]].map(([to, n]) => {
        const r = p.list.add({ cat: "food", amt: out(ctx, n), net: -n });
        const cat = r.querySelector(".entry-category");
        cat.lastChild.remove();
        return { to, name: h("span", null, "", cat) };
      }).reverse();
      return p;
    },
    timeline(p, ctx) {
      return [
        [0, () => p.rows.forEach((x) => { x.name.textContent = ctx.tr("scene.cat.food"); x.name.classList.remove("ts-blink"); })],
        ...p.rows.map((x, i) => [1300 + i * 600, () => { x.name.textContent = ctx.tr("scene.cat." + x.to); x.name.classList.add("ts-blink"); }])
      ];
    }
  };

  // Split several expenses at once (2026-12-10): three expenses ticked in Home's Edit mode; the "Split with friends" window slides up,
  // Ana is picked, % with 60 / 40, "Split them"; the window closes and each row shows the person's share with its "Total" line, and the
  // ticks go away (Edit mode ends with the save). Owner, 2026-12-11: the picture must show the split being changed, not only the result.
  SCENES["new.bulk-split"] = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { nav: "entries", h: WN_H });
      p.list = entriesCard(p.scroll, ctx);
      p.rows = [["transport", 30], ["food", 50], ["health", 100]].map(([cat, n]) => {
        const r = p.list.add({ cat, amt: out(ctx, n), net: -n });
        r.classList.add("entry-check");
        const box = h("input", "friends-check", null, null); box.type = "checkbox"; box.tabIndex = -1;
        r.insertBefore(box, r.firstChild);
        return { r, box, n, amt: r.querySelector(".primary-amt"), sub: null };
      }).reverse();
      p.day = p.list.card.querySelector(".day-total");
      // The window, as the app draws it (app.js openEntriesSplitSheet_), closed until the ticks are done.
      const S = sheetOpen(p, tr("entriesBulk.splitTitle"));
      p.sh.back.classList.remove("show");
      h("label", null, null, S).appendChild(h("b", null, tr("entriesBulk.splitWith", { n: 3 }), null));
      p.chips = tags(S, ["Ana", "Luis", tr("common.more")]);
      p.modes = seg(S, [tr("split.equal"), tr("split.percent")], 0);
      p.pctRows = h("div", null, null, S);
      p.pct = [[tr("common.me") + " (%)", "60"], ["Ana (%)", "40"]].map(([label, v]) => {
        const row = h("div", "split-row", null, p.pctRows);
        h("span", "split-row-name", label, row);
        const i = h("input", null, null, row); i.type = "text"; i.readOnly = true; i.tabIndex = -1; i.dataset.v = v;
        return i;
      });
      p.sum = h("p", "hint", "", S);
      p.btn = primary(S, tr("entriesBulk.splitGo"));
      return p;
    },
    timeline(p, ctx) {
      const tr = ctx.tr;
      const total = (n) => tr("common.total") + " " + ctx.home + " " + ctx.money(n);
      return [
        [0, () => {
          p.rows.forEach((x) => { x.box.hidden = false; x.box.checked = false; x.amt.textContent = out(ctx, x.n); x.amt.classList.remove("ts-blink"); if (x.sub) { x.sub.remove(); x.sub = null; } });
          p.day.textContent = "−" + ctx.home + " " + ctx.money(180);
          p.sh.back.classList.remove("show");
          p.chips[0].classList.remove("selected");
          p.modes.forEach((m, i) => m.classList.toggle("active", i === 0));
          p.pctRows.hidden = true; p.pct.forEach((i) => { i.value = ""; i.classList.remove("ts-blink"); });
          p.sum.textContent = tr("split.pickWho");
          p.btn.classList.remove("ts-blink");
        }],
        [500, () => { p.rows[0].box.checked = true; }],
        [750, () => { p.rows[1].box.checked = true; }],
        [1000, () => { p.rows[2].box.checked = true; }],
        [1500, () => p.sh.back.classList.add("show")],
        [2300, () => { p.chips[0].classList.add("selected"); p.sum.textContent = tr("entriesBulk.splitSumEqual", { n: 2 }); }],
        [3000, () => { p.modes.forEach((m, i) => m.classList.toggle("active", i === 1)); p.pctRows.hidden = false; }],
        [3500, () => { p.pct[0].value = "60"; p.pct[0].classList.add("ts-blink"); }],
        [3900, () => { p.pct[1].value = "40"; p.pct[1].classList.add("ts-blink"); p.sum.textContent = tr("entriesBulk.splitSumPercent", { own: "60", pct: "40" }); }],
        [4700, () => p.btn.classList.add("ts-blink")],
        [5200, () => p.sh.back.classList.remove("show")],
        [5700, () => {
          p.day.textContent = "−" + ctx.home + " " + ctx.money(108);
          p.rows.forEach((x) => {
            x.box.hidden = true;
            x.amt.textContent = out(ctx, x.n * 0.6);
            x.amt.classList.add("ts-blink");
            x.sub = h("span", "original-amt", total(x.n), x.amt.parentNode);
          });
        }]
      ];
    }
  };

  // An account's interbank code (2026-12-19): a bank account's window; "+ Add interbank code (CCI)" opens its box, a whole code is
  // pasted (made-up digits) and, as the box is left, only its last 4 stay (app.js renderPmCci_ / cciLast4FromInput_).
  SCENES["new.account-cci"] = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { nav: "more", h: WN_H });
      const S = sheetOpen(p, tr("accounts.editTitle"));
      box(S, tr("accounts.name"), tr("scene.savings"));
      p.last4 = box(S, tr("accounts.last4"), "4521");
      p.add = h("div", "add-inline", tr("accounts.cciAdd"), S);   // as the app draws it: words only, starting with "+"
      p.field = box(S, tr("accounts.cci"), "");
      p.cci = p.field.querySelector("input");
      p.hint = h("p", "hint", tr("accounts.cciHint"), p.field);
      return p;
    },
    timeline(p) {
      return [
        [0, () => { p.add.hidden = false; p.field.hidden = true; p.cci.value = ""; p.cci.classList.remove("ts-blink"); sheetScrollTo(p, null); }],
        [1000, () => { p.add.hidden = true; p.field.hidden = false; sheetScrollTo(p, p.last4); }],
        [1700, () => { p.cci.value = "003-120-001234567890-37"; }],
        [2900, () => { p.cci.value = "9037"; p.cci.classList.add("ts-blink"); }]
      ];
    }
  };

  // A trip group's debts in chosen currencies (2026-12-09, "like Splitwise"): the trip's window at "Debts with the group in";
  // "Only these currencies" is picked, USD (the trip's currency, already on) and the main currency are tapped, and "Anything else
  // converts into" appears with USD first, as the app draws it (app.js syncTripDebtCurrency_). The hint follows what is picked.
  SCENES["new.trip-debts"] = {
    hold: 3000,
    build(stage, ctx) {
      const tr = ctx.tr;
      const p = device(stage, ctx, { nav: "more", h: WN_H });
      const S = sheetOpen(p, tr("trips.editTitle"));
      box(S, tr("trips.name"), tr("scene.tripName"));
      const label = h("label", null, tr("trips.debtCur"), S);
      p.radios = [tr("trips.debtCurOwn"), tr("trips.debtCurSome")].map((t, i) => {
        const row = h("label", "settle-choose-row", null, S);
        const r = h("input", null, null, row); r.type = "radio"; r.tabIndex = -1; r.checked = i === 0;
        h("span", null, t, row);
        return r;
      });
      const codes = ["USD", ctx.home, "EUR"].filter((c, i, a) => c && a.indexOf(c) === i).slice(0, 3);
      p.chipRow = h("div", "currency-chips currency-row3 currency-row-fill", null, S);
      p.chips = codes.map((c) => h("div", "currency-chip", c, p.chipRow)).concat([h("div", "currency-chip more", tr("common.more"), p.chipRow)]);
      p.intoField = h("div", null, null, S);
      h("label", null, tr("trips.debtCurInto"), p.intoField);
      const intoRow = h("div", "currency-chips currency-row3 currency-row-fill", null, p.intoField);
      p.into = codes.slice(0, 2).map((c, i) => h("div", "currency-chip" + (i === 0 ? " active" : ""), c, intoRow));
      p.hint = h("p", "hint", "", S);
      p.label = label;
      return p;
    },
    timeline(p, ctx) {
      const tr = ctx.tr;
      const two = p.into.length > 1;
      return [
        [0, () => {
          p.radios[0].checked = true; p.radios[1].checked = false;
          p.chipRow.hidden = true; p.intoField.hidden = true;
          p.chips.forEach((c) => c.classList.remove("active", "ts-blink"));
          p.hint.textContent = tr("trips.debtCurOwnHint");
          sheetScrollTo(p, null);
        }],
        [900, () => {
          p.radios[0].checked = false; p.radios[1].checked = true;
          p.chipRow.hidden = false; p.chips[0].classList.add("active");
          p.hint.textContent = tr("trips.debtCurSomeHint", { cur: "USD" });
          sheetScrollTo(p, p.label);
        }],
        [2000, () => { if (two) { p.chips[1].classList.add("active", "ts-blink"); p.intoField.hidden = false; sheetScrollTo(p, p.chipRow); } }],
        [2900, () => { if (two) p.into[0].classList.add("ts-blink"); }]
      ];
    }
  };

  // The STARTING picture of a scene, with no timers and no motion: used to show every card of the swipeable tour already filled in, so
  // nothing looks empty while a swipe is under way. (The card that is on screen plays its scene with play().)
  function preview(key, stage, ctx) {
    const scene = SCENES[key];
    stage.onclick = null;
    if (!scene) { stage.hidden = true; stage.innerHTML = ""; return false; }
    stage.hidden = false; stage.innerHTML = "";
    scene.build(stage, ctx);
    return true;
  }

  // How long a scene takes to watch once, in ms (its timeline), measured on a copy nobody sees. The tour times its swipe nudge with it.
  function length(key, ctx) {
    const scene = SCENES[key];
    if (!scene) return 0;
    const saved = timers;
    timers = [];
    try {
      const parts = scene.build(document.createElement("div"), ctx);
      return scene.timeline(parts, ctx).reduce((m, s) => Math.max(m, s[0]), 0);
    } catch (e) {
      return 0;
    } finally {
      timers.forEach(clearTimeout);
      timers = saved;
    }
  }

  root.TourScenes = { play, preview, stop, length, has: (key) => !!SCENES[key] };
})(typeof window !== "undefined" ? window : this);
