// Dividing a broad category into separate ones (owner's design, 2027-01-01; backend/CategoryDivide.gs). Two steps in one sheet: which
// parts, then where each past expense goes (grouped by shop or description, each one changeable on its own). One save, with Undo.
// Opened from a category's window in More → Categories, or from Home's suggestion (homeSuggestion_ in app.js, divideSuggestion_ below).
// The save waits in the phone's own line (queueMoneyAction_), so it survives closing the app (owner, 2027-01-02).
/* global tr, meta, callApi, escapeHtml, I18n, queueMoneyAction_, moneyHooks_, newRequestId_, showUndoToast_, nsWhat_, bringModalToFront_, loadMeta, allRefreshed_ */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const DIVIDE_AT = 10;   // confirmed expenses in the category before Home suggests it
  // The categories Home may suggest dividing, with the parts the app knows (DIVIDE_PARTS_ in CategoryDivide.gs).
  const PART_KEYS = { food: ["groceries", "restaurants", "delivery", "snacks"], transport: ["taxi_apps", "public_transport", "fuel", "parking_tolls"],
    home: ["rent", "utilities", "internet_phone", "repairs"], travel: ["flights", "lodging", "tours_activities"] };
  const offered = () => !!(meta && meta.capabilities && meta.capabilities.categoryDivide);
  const shown = (c) => String(c.hidden || "") !== "yes";

  let s = null;      // the window's state; null = closed
  let opening = 0;   // an answer that arrives after the window was closed or reopened is ignored

  // kept: the window as it was left, for a save that failed ({ step, opts, group, one, item, hide, replaces: the failed save, reason }).
  async function open(cat, kept) {
    if (!cat) return;
    const mine = ++opening;
    s = null;
    $("divide-title").textContent = tr("divide.title", { name: cat.name });
    $("divide-error").textContent = "";
    $("divide-body").innerHTML = `<p class="hint">${escapeHtml(tr("common.loading"))}</p>`;
    $("divide-actions").hidden = true;
    bringModalToFront_($("divide-backdrop"));
    $("divide-backdrop").hidden = false;
    let data;
    try { data = await callApi("getCategoryDivision", { id: cat.id }); }
    catch (err) { if (mine === opening) $("divide-body").innerHTML = `<p class="hint error-text" role="alert">${escapeHtml(err.message)}</p>`; return; }
    if (mine !== opening || $("divide-backdrop").hidden) return;
    s = { cat, data, step: 1, opts: [], group: {}, one: {}, item: {}, hide: true, payer: {}, replaces: (kept && kept.replaces) || "" };
    data.items.forEach((r) => (r.payments || []).forEach((id) => { if (!s.payer[id]) s.payer[id] = r; }));
    const hinted = new Set(data.groups.concat(data.items).map((g) => g.hint).filter(Boolean));
    data.parts.forEach((p) => {
      const on = hinted.has(p.key) || (!data.groups.length && !data.items.length);
      if (p.similar) s.opts.push({ ref: "use:" + p.similar.id, use: p.similar.id, part: p.key, name: p.similar.name, icon: p.similar.icon, note: tr("divide.similar", { part: p.name }), on });
      s.opts.push({ ref: p.key, key: p.key, part: p.key, name: p.name, icon: p.icon, note: p.existing ? tr(p.existing.hidden ? "divide.haveHidden" : "divide.have") : "", on: on && !p.similar });
    });
    if (kept) Object.assign(s, { step: kept.step, opts: kept.opts, group: kept.group, one: kept.one, item: kept.item, hide: kept.hide });   // a save that failed: as it was left
    draw();
    if (kept && kept.reason) $("divide-error").textContent = kept.reason;
  }
  function close() { opening++; s = null; $("divide-backdrop").hidden = true; }

  const picked = () => s.opts.filter((o) => o.on);
  const hasAny = () => s.data.groups.length > 0 || s.data.items.length > 0;
  const valid = (ref) => !!ref && picked().some((o) => o.ref === ref);
  const hintRef = (hint) => { const o = hint && picked().find((x) => x.part === hint); return o ? o.ref : ""; };
  const ok = (ref) => (valid(ref) ? ref : "");
  // What the person chose comes first. A programmed expense and its past payments go together: with no choice of its own, each follows the
  // other's (testers 2027-01-02, #1); then the app's own suggestion.
  const chosen = (g, e) => (s.one[e.id] !== undefined ? s.one[e.id] : s.group[g.key]);
  const entryRef = (g, e) => {
    const c = chosen(g, e), r = s.payer[e.id];
    if (c !== undefined) return ok(c);
    if (r && s.item[r.id] !== undefined) return ok(s.item[r.id]);
    return hintRef(g.hint) || (r ? hintRef(r.hint) : "");
  };
  const itemRef = (r) => {
    if (s.item[r.id] !== undefined) return ok(s.item[r.id]);
    const pays = s.data.groups.flatMap((g) => g.entries.filter((e) => s.payer[e.id] === r).map((e) => ({ hint: g.hint, c: chosen(g, e) })));
    const c = pays.find((p) => p.c !== undefined);
    return c ? ok(c.c) : hintRef(r.hint) || pays.map((p) => hintRef(p.hint)).find(Boolean) || "";
  };
  const money = (amount, currency) => formatAmount(Math.abs(amount), currency, amount < 0 ? "−" : "");   // (a refund subtracts)
  const options = (ref, mixed) => (mixed ? `<option value="mixed" selected>${escapeHtml(tr("divide.mixed"))}</option>` : "")
    + `<option value=""${!mixed && !ref ? " selected" : ""}>${escapeHtml(tr("divide.stay", { name: s.cat.name }))}</option>`
    + picked().map((o) => `<option value="${escapeHtml(o.ref)}"${!mixed && o.ref === ref ? " selected" : ""}>${escapeHtml((o.icon ? o.icon + " " : "") + o.name)}</option>`).join("");
  const dateOf = (iso) => I18n.fmtDateMedium(new Date(iso + "T00:00:00"));

  function draw() {
    $("divide-title").textContent = tr(s.step === 1 ? "divide.title" : "divide.title2", { name: s.cat.name });
    $("divide-error").textContent = "";
    $("divide-actions").hidden = false;
    const last = s.step === 2 || !hasAny();
    $("divide-next").hidden = last;
    $("divide-save-btn").hidden = !last;
    $("divide-save-btn").textContent = tr("divide.save", { name: s.cat.name });
    $("divide-prev").hidden = s.step === 1;
    if (s.step === 1) drawParts(); else drawPlaces();
  }
  function drawParts() {
    $("divide-body").innerHTML = `<p class="hint">${escapeHtml(tr("divide.hint"))}</p>`
      + s.opts.map((o, i) => `<label class="checkbox-row divide-part"><input type="checkbox" data-opt="${i}"${o.on ? " checked" : ""}><span>${escapeHtml((o.icon ? o.icon + " " : "") + o.name)}${o.note ? `<small class="hint">${escapeHtml(o.note)}</small>` : ""}</span></label>`).join("")
      + `<label for="divide-name">${escapeHtml(tr("divide.other"))}</label><div class="divide-add"><input type="text" id="divide-name" maxlength="40" placeholder="${escapeHtml(tr("divide.otherPlaceholder"))}"><button type="button" class="add-inline" id="divide-add">${escapeHtml(tr("divide.add"))}</button></div>`;
  }
  function addTyped() {   // false = it cannot be added (said in the window)
    const box = $("divide-name"), name = box ? box.value.replace(/\s+/g, " ").trim() : "";
    if (!name) return true;
    const same = (a) => String(a).toLowerCase() === name.toLowerCase();
    if (same(s.cat.name)) { $("divide-error").textContent = tr("divide.errSame", { name: s.cat.name }); return false; }
    const there = s.opts.find((o) => same(o.name));
    if (there) there.on = true;
    else {
      const mine = meta.categories.find((c) => c.type === "expense" && same(c.name));
      s.opts.push({ ref: "new:" + name, newName: name, name: mine ? mine.name : name, icon: mine ? mine.icon : "", note: mine ? tr(shown(mine) ? "divide.have" : "divide.haveHidden") : "", on: true });
    }
    return true;
  }
  const linesHtml = (g) => `<ul class="tidy-samples">${g.entries.map((e) => `<li class="divide-line"><span>${escapeHtml(dateOf(e.date))}${e.description && e.description !== g.label ? " · " + escapeHtml(e.description) : ""}</span><span>${escapeHtml(money(e.amount, e.currency))}</span>`
    + `<select class="divide-select" data-for="entry" data-entry="${escapeHtml(e.id)}" aria-label="${escapeHtml(tr("divide.where", { name: dateOf(e.date) }))}">${options(entryRef(g, e))}</select></li>`).join("")}</ul>`;
  const linesWord = (g) => tr(g.open ? "tidy.hideLines" : "tidy.showLines");
  // One card per group (owner, 2027-01-02: it was not clear what belonged to which): its name and total on top, then where it goes, and its
  // entries inside the same card.
  const card = (attr, name, total, note, body) => `<div class="tidy-group divide-group"${attr}><div class="divide-head"><div class="tidy-group-top"><span class="tidy-group-name">${escapeHtml(name)}</span><span class="tidy-group-total">${escapeHtml(total)}</span></div>`
    + (note ? `<div class="hint">${escapeHtml(note)}</div>` : "") + `</div><div class="divide-box">${body}</div></div>`;
  const goesTo = (attr, name, opts) => `<div class="divide-to"><span class="hint" aria-hidden="true">${escapeHtml(tr("divide.goesTo"))}</span><select class="divide-select" ${attr} aria-label="${escapeHtml(tr("divide.where", { name }))}">${opts}</select></div>`;
  const nameOf = (g) => g.label || tr("divide.noDescription");
  const groupOptions = (g) => { const refs = new Set(g.entries.map((e) => entryRef(g, e))); return options([...refs][0], refs.size > 1); };
  const BY = { shop: "divide.byShop", description: "divide.byDescription", one: "divide.oneByOne" };
  function drawPlaces() {
    const { groups, items, main } = s.data;
    const row = (g) => {
      const many = g.entries.length > 1;
      const meta1 = many ? tr("divide.count", { n: g.entries.length }) : dateOf(g.entries[0].date);
      const total = many || !g.entries[0].currency ? money(g.total, main) : money(g.entries[0].amount, g.entries[0].currency);
      return card(` data-group="${escapeHtml(g.key)}"`, nameOf(g), total, meta1, goesTo('data-for="group"', nameOf(g), groupOptions(g))
        + (many ? `<button type="button" class="add-inline divide-lines" aria-expanded="${!!g.open}" aria-label="${escapeHtml(linesWord(g) + ": " + nameOf(g))}">${escapeHtml(linesWord(g))}</button>` : "")
        + (g.open ? linesHtml(g) : ""));
    };
    const sections = ["shop", "description", "one"].map((by) => {
      const list = groups.filter((g) => g.by === by);
      return list.length ? `<h3>${escapeHtml(tr(BY[by]))}</h3>${list.map(row).join("")}` : "";
    });
    if (items.length) sections.push(`<h3>${escapeHtml(tr("divide.items"))}</h3>` + (items.some((r) => (r.payments || []).length) ? `<p class="hint">${escapeHtml(tr("divide.itemsHint"))}</p>` : "") + items.map((r) => card("", r.name || tr("divide.noDescription"), money(r.amount, r.currency), "", goesTo(`data-for="item" data-item="${escapeHtml(r.id)}"`, r.name, options(itemRef(r))))).join(""));
    const top = $("divide-sheet").scrollTop;
    $("divide-body").innerHTML = `<p class="hint">${escapeHtml(tr("divide.hint2"))}</p>${sections.join("")}<p class="hint" id="divide-left" role="status"></p>`
      + `<label class="checkbox-row" id="divide-hide-row"><input type="checkbox" id="divide-hide"${s.hide ? " checked" : ""}><span>${escapeHtml(tr("divide.hide", { name: s.cat.name }))}</span></label>`
      + `<p class="hint">${escapeHtml(tr("divide.undoNote"))}</p>`;
    $("divide-sheet").scrollTop = top;
    count();
  }
  // After a choice, the other lists that follow it are put right where they are: drawing the screen again lost the place of a screen reader.
  function follow(touched) {
    $("divide-body").querySelectorAll(".divide-select").forEach((sel) => {
      if (sel === touched) { const m = sel.querySelector('option[value="mixed"]'); if (m) m.remove(); return; }
      const box = sel.closest("[data-group]"), g = box && s.data.groups.find((x) => x.key === box.dataset.group);
      const html = sel.dataset.for === "item" ? options(itemRef(s.data.items.find((r) => String(r.id) === sel.dataset.item)))
        : sel.dataset.for === "group" ? groupOptions(g) : options(entryRef(g, g.entries.find((e) => String(e.id) === sel.dataset.entry)));
      sel.innerHTML = html;
    });
    count();
  }
  const staying = () => s.data.groups.reduce((n, g) => n + g.entries.filter((e) => !entryRef(g, e)).length, 0);
  const canHide = () => s.data.canHide && !s.data.others && hasAny() && !staying() && s.data.items.every((r) => itemRef(r));
  function count() {
    const n = staying();
    $("divide-left").textContent = n ? tr("divide.left", { n, name: s.cat.name }) : "";
    $("divide-hide-row").hidden = !canHide();
  }

  $("divide-body").addEventListener("change", (ev) => {
    const t = ev.target;
    if (!s) return;
    if (t.dataset.opt !== undefined) { s.opts[Number(t.dataset.opt)].on = t.checked; return; }
    if (t.id === "divide-hide") { s.hide = t.checked; return; }
    if (!t.dataset.for || t.value === "mixed") return;
    if (t.dataset.for === "item") { s.item[t.dataset.item] = t.value; follow(t); return; }
    const g = s.data.groups.find((x) => x.key === t.closest("[data-group]").dataset.group);
    if (t.dataset.for === "entry") s.one[t.dataset.entry] = t.value;
    else { s.group[g.key] = t.value; g.entries.forEach((e) => { delete s.one[e.id]; }); }
    follow(t);
  });
  $("divide-body").addEventListener("click", (ev) => {
    if (!s) return;
    if (ev.target.closest("#divide-add")) {
      $("divide-error").textContent = "";
      if (!addTyped()) return;
      const name = $("divide-name").value.replace(/\s+/g, " ").trim().toLowerCase();
      drawParts();
      const at = s.opts.findIndex((o) => o.on && String(o.name).toLowerCase() === name);
      if (at >= 0) $("divide-body").querySelector(`[data-opt="${at}"]`).focus();   // (the part just added, not the top of the page)
      return;
    }
    const lines = ev.target.closest(".divide-lines");
    if (lines) {
      const g = s.data.groups.find((x) => x.key === lines.closest("[data-group]").dataset.group);
      g.open = !g.open;
      const list = lines.parentElement.querySelector(".tidy-samples");
      if (list) list.remove();
      if (g.open) lines.insertAdjacentHTML("afterend", linesHtml(g));
      lines.textContent = linesWord(g);
      lines.setAttribute("aria-expanded", String(!!g.open));
      lines.setAttribute("aria-label", linesWord(g) + ": " + nameOf(g));
    }
  });
  // The parts are right: at least one, and a name left in the box counts as added.
  function partsOk() {
    $("divide-error").textContent = "";
    if (!addTyped()) return false;
    if (picked().length) return true;
    drawParts();
    $("divide-error").textContent = tr("divide.errPick");
    return false;
  }
  // The other step, from its top: the window takes the focus, so its new title is what a screen reader says next.
  function goStep(n) {
    s.step = n;
    draw();
    const sheet = $("divide-sheet");
    sheet.scrollTop = 0;
    sheet.tabIndex = -1;
    sheet.focus({ preventScroll: true });
  }
  $("divide-next").addEventListener("click", () => { if (s && partsOk()) goStep(2); });
  $("divide-prev").addEventListener("click", () => { if (s) goStep(1); });
  $("divide-close").addEventListener("click", close);

  // Every list that shows categories or sums by them.
  async function refreshAll() {
    await ($("screen-categories").hidden ? loadMeta() : refreshCategoriesAfterChange_());   // (it loads meta itself)
    const jobs = [refreshEntryList(), refreshHomeGlance_(true)];
    refreshBudgetsInBackground_();
    await allRefreshed_(...jobs);
  }
  $("divide-save-btn").addEventListener("click", () => {
    if (!s || (s.step === 1 && !partsOk())) return;
    const st = s, cat = s.cat;
    const moves = {};
    st.data.groups.forEach((g) => g.entries.forEach((e) => { const ref = entryRef(g, e); if (ref) (moves[ref] = moves[ref] || []).push(e.id); }));
    const payload = {
      id: cat.id,
      parts: picked().map((o) => (o.use ? { ref: o.ref, use: o.use } : o.key ? { ref: o.ref, key: o.key } : { ref: o.ref, name: o.newName })),
      moves: Object.keys(moves).map((to) => ({ to, ids: moves[to] })),
      items: st.data.items.map((r) => ({ id: r.id, to: itemRef(r) })).filter((r) => r.to),
      hide: canHide() && st.hide
    };
    const choices = { step: st.step, opts: st.opts, group: st.group, one: st.one, item: st.item, hide: st.hide };
    close();
    queueMoneyAction_("divideCategory", Object.assign({ _requestId: newRequestId_() }, payload), nsWhat_("category", cat.name),
      { cat: { id: cat.id, name: cat.name }, choices }, st.replaces);
  });

  // What the line does once one of these two lands, or when a refused one is opened again ("Show me").
  moneyHooks_.divideCategory = {
    after: refreshAll,
    landed: (item, res) => {
      const name = item.ctx.cat.name;
      showUndoToast_(tr(res.moved ? "divide.done" : "divide.doneEmpty", { n: res.moved, name, parts: res.parts.join(", ") }), () => {
        queueMoneyAction_("undoDivideCategory", res.undo, nsWhat_("category", name), {});
      });
    },
    reopen: (item) => open((meta.categories || []).find((c) => c.id === item.ctx.cat.id) || item.ctx.cat, Object.assign({}, item.ctx.choices, { replaces: item.id, reason: item.lastError || "" }))
  };
  moneyHooks_.undoDivideCategory = { after: refreshAll, done: "divide.undone" };

  // Home's suggestion: one category at a time, the fullest first. Only on copies that started with the broad list, and never for a
  // category whose parts are already there (two of them or more). Travel is offered with the first trip, whatever it holds.
  window.divideSuggestion_ = function (glance) {
    if (!offered() || !meta.settings || String(meta.settings.starter_list || "") !== "broad") return null;
    const counts = (glance && glance.expenseCounts) || {};
    const keys = new Set(meta.categories.filter(shown).map((c) => c.key));
    const trips = (meta.trips || []).filter((t) => !isPracticeTripName_(t.name)).length;
    const list = meta.categories.filter((c) => c.type === "expense" && shown(c) && PART_KEYS[c.key] && PART_KEYS[c.key].filter((k) => keys.has(k)).length < 2)
      .map((c) => ({ c, n: counts[c.id] || 0, trip: c.key === "travel" && trips > 0 }))
      .filter((x) => x.trip || x.n >= DIVIDE_AT).sort((a, b) => b.trip - a.trip || b.n - a.n);
    return list.map(({ c, n, trip }) => ({
      key: "divide:" + c.id, text: trip ? tr("divide.cardTrip", { name: c.name }) : tr("divide.card", { n, name: c.name, parts: tr("divide.cardParts." + c.key) }), btn: tr("divide.cardBtn"),
      alt: { label: tr("divide.cardKeep"), go: () => {} }, go: () => open(c)
    }));
  };
  window.openDivideCategory_ = open;
  window.divideOffered_ = offered;
})();
