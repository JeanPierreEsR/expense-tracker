// A minimal in-memory imitation of the parts of Google Apps Script the
// backend (backend/*.gs) actually uses. Only the PLATFORM is faked here — the
// app's own logic is the real .gs code, loaded unchanged by gas-runtime.js.
//
// Anything the backend calls that isn't imitated throws "FAKE-GOOGLE: ... not
// supported", so a gap shows up loudly instead of silently passing.
// Everything in tests/ is made-up data only; never put real data here.

const crypto = require("crypto");

const TZ = process.env.SCRIPT_TZ || "America/Lima";   // the script's own time zone (tests vary it with SCRIPT_TZ, together with TZ for the runtime)

function unsupported(what) {
  throw new Error("FAKE-GOOGLE: " + what + " is not supported yet (add it to tests/harness/fake-google.js)");
}

// ---- Dates ----------------------------------------------------------------

function tzParts(date, tz) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  });
  const p = {};
  f.formatToParts(date).forEach((x) => { p[x.type] = x.value; });
  return p;
}

function formatDate(date, tz, fmt) {
  const p = tzParts(date, tz || TZ);
  const ms = String(date.getMilliseconds()).padStart(3, "0");
  let out = "";
  for (let i = 0; i < fmt.length; ) {
    if (fmt[i] === "'") {
      const j = fmt.indexOf("'", i + 1);
      out += fmt.slice(i + 1, j);
      i = j + 1;
      continue;
    }
    const rest = fmt.slice(i);
    const tok = ["yyyy", "MM", "dd", "HH", "mm", "ss", "SSS"].find((t) => rest.startsWith(t));
    if (!tok) {
      if (/[A-Za-z]/.test(fmt[i])) unsupported("date format token '" + fmt[i] + "' in " + fmt);
      out += fmt[i++];
      continue;
    }
    out += ({ yyyy: p.year, MM: p.month, dd: p.day, HH: p.hour, mm: p.minute, ss: p.second, SSS: ms })[tok];
    i += tok.length;
  }
  return out;
}

// Sheets turns a recognisable date string into a real Date when it is written
// to a cell that isn't text-formatted (see the comment above DATE_FIELD_FORMATS
// in Api.gs). Mimicked so the backend's string-normalising code is exercised.
// The instant at which it is midnight of that calendar day in the Sheet's own time zone (any zone, daylight saving included).
function zoneOffsetMs_(utcMs, tz) {
  const p = tzParts(new Date(utcMs), tz);
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}
function wallToInstant_(y, m, d, h, mi, s, tz) {
  const naive = Date.UTC(y, m - 1, d, h, mi, s);
  let guess = naive - zoneOffsetMs_(naive, tz);
  guess = naive - zoneOffsetMs_(guess, tz);   // second pass settles the daylight-saving edge
  return new Date(guess);
}
function midnightInZone_(y, m, d, tz) { return wallToInstant_(y, m, d, 0, 0, 0, tz); }
// Changing a Sheet's time zone does not change what a date cell SAYS (it holds a serial number: the day as written): its wall-clock
// reading is kept and the moment it stands for moves with the zone. Mirrors that for every date in every tab.
function rezoneSheetDates_(sheets, fromTz, toTz) {
  sheets.forEach((sh) => sh.rows.forEach((row) => row.forEach((v, i) => {
    if (!(v instanceof Date)) return;
    const p = tzParts(v, fromTz);
    row[i] = wallToInstant_(Number(p.year), Number(p.month), Number(p.day), Number(p.hour), Number(p.minute), Number(p.second), toTz);
  })));
}
let sheetTz = TZ;   // the Sheet's own time zone, which can differ from the script's (tests set it with setSheetTimeZone)
function setSheetTimeZone(z) { sheetTz = z || TZ; }
function changeSheetTimeZone_(sheets, z) { rezoneSheetDates_(sheets, sheetTz, z); sheetTz = z; }
function maybeDate(v) {
  if (typeof v !== "string") return v;
  // "2026-09-30" and also "2026-09" (Sheets reads that as 1 Sep 2026).
  if (/^\d{4}-\d{2}$/.test(v) && Number(v.slice(5)) >= 1 && Number(v.slice(5)) <= 12) return midnightInZone_(Number(v.slice(0, 4)), Number(v.slice(5)), 1, sheetTz);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return v;
  return midnightInZone_(Number(m[1]), Number(m[2]), Number(m[3]), sheetTz);
}

// ---- Spreadsheet ------------------------------------------------------------

// Real Google Sheets is far slower than this in-memory fake, so wall-clock time
// here understates the real app. What carries over is the AMOUNT of sheet work:
// each read call and each cell read is counted, and a request that does 10x the
// reads will be roughly 10x slower on the real sheet too.
const stats = { reads: 0, cellsRead: 0, writes: 0, cellsWritten: 0, rowDeletes: 0 };
function resetStats() { stats.reads = 0; stats.cellsRead = 0; stats.writes = 0; stats.cellsWritten = 0; stats.rowDeletes = 0; }

class FakeRange {
  constructor(sheet, row, col, nrows, ncols) {
    Object.assign(this, { sheet, row, col, nrows, ncols });
  }
  getValues() { return this.sheet._read(this.row, this.col, this.nrows, this.ncols); }
  getValue() { return this.sheet._read(this.row, this.col, 1, 1)[0][0]; }
  setValues(vals) { this.sheet._write(this.row, this.col, vals); return this; }
  setValue(v) { this.sheet._write(this.row, this.col, [[v]]); return this; }
  getRow() { return this.row; }
  getColumn() { return this.col; }
  getNumRows() { return this.nrows; }
  getNumColumns() { return this.ncols; }
  getSheet() { return this.sheet; }
  setNumberFormat(fmt) {
    if (fmt === "@") for (let c = this.col; c < this.col + this.ncols; c++) this.sheet.textCols.add(c);
    return this;
  }
  setFontWeight() { return this; }
  clearContent() {
    for (let r = this.row; r < this.row + this.nrows; r++) {
      const arr = this.sheet.rows[r - 1];
      if (!arr) continue;
      for (let c = this.col; c < this.col + this.ncols; c++) arr[c - 1] = "";
    }
    this.sheet._trim();
    return this;
  }
}

class FakeSheet {
  constructor(name) {
    this.name = name;
    this.rows = [];          // rows[r-1][c-1]
    this.textCols = new Set();
    this.lastCol = 0;
    this.frozen = 0;
    // A sheet whose every row is a real row (no spare blank rows), as the owner's spare account had on its Entries tab. Google
    // refuses to delete rows when that would leave nothing but the frozen header: "You can't delete all non-frozen rows"
    // (found 2026-10-22). Off by default, so the other tests keep their roomy 1000-row sheets.
    this.tightRows = false;
    this.extraRows = 0;
  }
  getFrozenRows() { return this.frozen; }
  getTabColor() { return this.tabColor || null; }
  setTabColor(c) { this.tabColor = c || null; return this; }
  isSheetHidden() { return !!this.hidden; }
  hideSheet() { this.hidden = true; return this; }
  showSheet() { this.hidden = false; return this; }
  insertRowAfter() { this.extraRows++; }
  _checkDelete(n) {
    if (this.tightRows && this.rows.length + this.extraRows - n <= this.frozen) {
      throw new Error("You can't delete all non-frozen rows.");
    }
  }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return this.lastCol; }
  // Everything from A1 to the last row and column with content (one range, as real Sheets does).
  getDataRange() { return new FakeRange(this, 1, 1, Math.max(1, this.rows.length), Math.max(1, this.lastCol)); }
  getMaxRows() { return this.tightRows ? this.rows.length + this.extraRows : Math.max(1000, this.rows.length); }
  setFrozenRows(n) { this.frozen = n; }
  getRange(row, col, nrows, ncols) {
    if (typeof row !== "number") unsupported("getRange with A1 notation");
    return new FakeRange(this, row, col || 1, nrows || 1, ncols || 1);
  }
  appendRow(values) {
    this._write(this.rows.length + 1, 1, [values]);
  }
  // Each call is one round trip to Google on the real thing (~0.1-0.3 s), which is why they are counted.
  deleteRow(r) { this._memoCheck("delete"); this._checkDelete(1); stats.rowDeletes++; stats.dataWrites = (stats.dataWrites || 0) + 1; this.rows.splice(r - 1, 1); }
  deleteRows(r, n) { this._memoCheck("delete"); this._checkDelete(n); stats.rowDeletes++; stats.dataWrites = (stats.dataWrites || 0) + 1; this.rows.splice(r - 1, n); }
  clear() { stats.dataWrites = (stats.dataWrites || 0) + 1; this.rows = []; this.lastCol = 0; }
  _norm(v, col) {
    if (v === undefined || v === null) return "";
    if (this.textCols.has(col)) return v;   // a plain-text column takes everything as typed, an apostrophe too
    // As a real Sheet: a leading apostrophe means "this is text" and is not part of the value; without it, text starting with = + - @ is
    // read as a formula (the marker shows up in the cell, so a test sees it).
    if (typeof v === "string" && v[0] === "'") return v.slice(1);
    if (typeof v === "string" && /^[=+\-@]/.test(v) && (v.trim().length === 1 || isNaN(Number(v)))) return "#FORMULA#" + v;
    return maybeDate(v);
  }
  // Stale-memory alarm (speed Batch 2, 2026-12-17): a write to a tab while the backend still remembers that tab's rows (ROWS_MEMO_,
  // SAVE_MEMO_) means a later read in the same request would get the rows from BEFORE the write. Every write must drop them first
  // (getSheet / headerSheet_ do). The runtime sets ss.memoProbe; a hit is a test failure (gas-runtime.js).
  _memoCheck(what) {
    const probe = this.ss && this.ss.memoProbe;
    if (probe) probe(this.name, what);
  }
  _write(row, col, vals) {
    this._memoCheck("write");
    stats.writes++;
    // Only the header row (row 1, one row) is not data: a new tab's headers, a missing column's name (headerSheet_ in Api.gs). A write that starts at
    // row 1 and covers more rows (a whole-tab rewrite) counts.
    if (!(row === 1 && vals.length === 1) && !(stats.changeIgnored || []).includes(this.name)) stats.dataWrites = (stats.dataWrites || 0) + 1;
    if (process.env.CHANGE_DEBUG) (stats.writeStacks = stats.writeStacks || []).push(this.name + ': ' + new Error().stack.split('\n').filter((l) => /\.gs:/.test(l)).slice(0, 4).map((l) => l.trim().replace(/^at /, '')).join(' < '));
    vals.forEach((rv) => { stats.cellsWritten += rv.length; });
    vals.forEach((rv, i) => {
      const r = row + i;
      while (this.rows.length < r) this.rows.push([]);
      const arr = this.rows[r - 1];
      rv.forEach((v, j) => {
        const c = col + j;
        while (arr.length < c) arr.push("");
        arr[c - 1] = this._norm(v, c);
        if (c > this.lastCol && arr[c - 1] !== "") this.lastCol = c;
      });
    });
  }
  _read(row, col, nrows, ncols) {
    stats.reads++;
    stats.cellsRead += nrows * ncols;
    if (stats.bySheet) {   // tests/perf-sweep.js: which sheet each read hit (big = more than one row)
      const k = this.name + (nrows > 1 ? "" : " (1 row)");
      stats.bySheet[k] = (stats.bySheet[k] || 0) + 1;
      if (stats.trace && k === stats.trace) (stats.traces = stats.traces || []).push(String(new Error().stack).split("\n").filter((l) => !/fake-google|node:|gas-runtime/.test(l)).slice(1, 7).map((l) => l.trim().replace(/^at /, "").replace(/ \(.*$/, "")).join(" < "));
    }
    const out = [];
    for (let r = row; r < row + nrows; r++) {
      const src = this.rows[r - 1] || [];
      const line = [];
      for (let c = col; c < col + ncols; c++) {
        const v = src[c - 1];
        line.push(v === undefined ? "" : v);
      }
      out.push(line);
    }
    return out;
  }
  _trim() {
    while (this.rows.length && this.rows[this.rows.length - 1].every((v) => v === "")) this.rows.pop();
  }
}

class FakeSpreadsheet {
  constructor() { this.sheets = new Map(); }
  getSheetByName(n) { return this.sheets.get(n) || null; }
  insertSheet(n) {
    const s = new FakeSheet(n);
    s.ss = this;
    s.fresh = stats.requestSeq;   // made during this request (gas-runtime's change-counter check)
    this.sheets.set(n, s);
    return s;
  }
  deleteSheet(s) { stats.dataWrites = (stats.dataWrites || 0) + 1; this.sheets.delete(s.getName()); }
  getSheets() { return [...this.sheets.values()]; }
  // Tab order (SheetTabs.gs): the Map keeps insertion order, so a move rebuilds it.
  setActiveSheet(s) { this.active = s; return s; }
  getActiveSheet() { return this.active || this.getSheets()[0] || null; }
  moveActiveSheet(pos) {
    const list = this.getSheets().filter((s) => s !== this.active);
    list.splice(pos - 1, 0, this.active);
    this.sheets = new Map(list.map((s) => [s.getName(), s]));
  }
}

// ---- Everything else -----------------------------------------------------------

// The words the forwarded-e-mail search uses (ForwardedEmail.gs): -from:(a OR b) leaves those senders out; {"x" "y" filename:eml} keeps
// a message whose text or From names one of the quoted words, or that carries an attached .eml.
function matchesForwardWords(m, query) {
  const notFrom = (/(?:^|\s)-from:\(([^)]*)\)/.exec(query) || [])[1];
  if (notFrom && notFrom.split(/\s+OR\s+/).some((f) => m.getFrom().toLowerCase().includes(f.toLowerCase()))) return false;
  const anyOf = (/\{([^}]*)\}/.exec(query) || [])[1];
  if (!anyOf) return true;
  const words = [...anyOf.matchAll(/"([^"]+)"/g)].map((x) => x[1].toLowerCase());
  const text = (m.getFrom() + "\n" + m.getPlainBody() + "\n" + (m._html || "")).toLowerCase();
  if (words.some((w) => text.includes(w))) return true;
  return /filename:eml/.test(anyOf) && m.getAttachments().some((a) => /\.eml$/i.test(a.getName()));
}

// ---- Gmail -----------------------------------------------------------------
// Threads hold messages and labels. search() understands just what the backend
// uses: from:<address>, -label:<name>, newer_than:<N>d (+ start/max).
function buildGmail() {
  const threads = [];
  const labels = new Map();
  let nextId = 1;

  const mkLabel = (name) => ({ getName: () => name });
  const api = {
    getUserLabelByName: (n) => labels.get(n) || null,
    createLabel(n) { const l = mkLabel(n); labels.set(n, l); return l; },
    search(query, start = 0, max = 500) {
      // from:addr, from:me (the test user), or from:(a OR b)
      const fromRaw = (/(?:^|\s)from:(\([^)]*\)|\S+)/.exec(query) || [])[1];
      const froms = fromRaw ? fromRaw.replace(/[()]/g, "").split(/\s+OR\s+/).map((f) => (f === "me" ? "test@example.com" : f)) : null;
      const needAttachment = /has:attachment/.test(query);
      const notLabel = (/-label:(\S+)/.exec(query) || [])[1];
      const mustLabel = (/(?:^|\s)label:(\S+)/.exec(query) || [])[1];
      const days = (/newer_than:(\d+)d/.exec(query) || [])[1];
      const cutoff = days ? Date.now() - Number(days) * 86400000 : 0;
      return threads
        .filter((t) => (!froms || t.messages.some((m) => froms.some((f) => m.getFrom().includes(f)))))
        .filter((t) => !needAttachment || t.messages.some((m) => m.getAttachments().length))
        .filter((t) => t.messages.some((m) => matchesForwardWords(m, query)))
        .filter((t) => !notLabel || !t.labelNames.has(notLabel))
        .filter((t) => !mustLabel || t.labelNames.has(mustLabel))
        .filter((t) => t.messages.some((m) => m.getDate().getTime() >= cutoff))
        .slice(start, start + max);
    },
    getMessageById(id) {
      const m = threads.flatMap((t) => t.messages).find((x) => x.getId() === id);
      if (!m) throw new Error("No message with id " + id);
      return m;
    }
  };

  // Test helper: add an email (own thread unless threadWith is given).
  function addEmail({ from, to, subject, body, html, daysAgo = 0, sentAt: at, threadWith, attachments = [] }) {
    const sentAt = at !== undefined ? at : Date.now() - daysAgo * 86400000 + 1000 * nextId;   // `sentAt`: an exact moment (the journeys' e-mails)
    const msg = {
      _id: "m" + nextId++,
      _html: html, _attachments: attachments,
      getSubject: () => subject, getTo: () => to || "Owner <test@example.com>", getPlainBody: () => (body === undefined ? "" : body), getFrom: () => from, getBody: () => (html !== undefined ? html : (body === undefined ? "" : body)),
      getDate: () => new Date(sentAt),   // fixed at creation: a real e-mail's date does not change between two reads
      getId() { return this._id; },
      getAttachments: () => attachments.map((a) => ({ getName: () => a.name, getSize: () => a.size || 2048, getContentType: () => a.type || "application/pdf", getBytes: () => (a.bytes ? [...a.bytes] : []) }))
    };
    let thread = threadWith;
    if (!thread) {
      thread = {
        messages: [], labelNames: new Set(),
        getMessages() { return this.messages; },
        addLabel(l) { this.labelNames.add(l.getName()); },
        removeLabel(l) { this.labelNames.delete(l.getName()); },
        getFirstMessageSubject() { return this.messages[0].getSubject(); }
      };
      threads.push(thread);
    }
    thread.messages.push(msg);
    return thread;
  }
  // The newer "Gmail" advanced service (read-only): messages instead of threads, bodies as
  // base64url parts — the shape the real API returns. Understands the same few search words.
  const b64u = (buf) => Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const allMessages = () => threads.flatMap((t) => t.messages.map((m) => ({ m, t })));
  function matchesQuery(m, query) {
    const fromRaw = (/(?:^|\s)from:(\([^)]*\)|\S+)/.exec(query) || [])[1];
    const froms = fromRaw ? fromRaw.replace(/[()]/g, "").split(/\s+OR\s+/).map((f) => (f === "me" ? "test@example.com" : f)) : null;
    const days = (/newer_than:(\d+)d/.exec(query) || [])[1];
    const cutoff = days ? Date.now() - Number(days) * 86400000 : 0;
    if (froms && !froms.some((f) => m.getFrom().includes(f))) return false;
    if (/has:attachment/.test(query) && !m.getAttachments().length) return false;
    if (!matchesForwardWords(m, query)) return false;
    return m.getDate().getTime() >= cutoff;
  }
  function resource(m, t) {
    const header = (name, value) => ({ name, value });
    const parts = [];
    if (m.getPlainBody() !== "" || m._html === undefined) parts.push({ mimeType: "text/plain", headers: [header("Content-Type", "text/plain; charset=UTF-8")], body: { size: 1, data: b64u(m.getPlainBody()) } });
    if (m._html !== undefined) parts.push({ mimeType: "text/html", headers: [header("Content-Type", "text/html; charset=UTF-8")], body: { size: 1, data: b64u(m._html) } });
    const body = parts.length > 1 ? [{ mimeType: "multipart/alternative", parts }] : parts;
    const atts = m._attachments.map((a, i) => ({ mimeType: a.type || "application/pdf", filename: a.name, headers: [header("Content-Disposition", "attachment; filename=\"" + a.name + "\"")], body: { attachmentId: m._id + "-att" + i, size: a.size || 2048 } }));
    return {
      id: m._id, threadId: "t" + threads.indexOf(t), internalDate: String(m.getDate().getTime()),
      payload: { mimeType: "multipart/mixed", headers: [header("From", m.getFrom()), header("To", m.getTo()), header("Subject", m.getSubject())], body: { size: 0 }, parts: body.concat(atts) }
    };
  }
  const advanced = {
    Users: {
      getProfile: () => ({ emailAddress: "test@example.com", messagesTotal: allMessages().length, threadsTotal: threads.length }),
      Messages: {
        list(userId, p = {}) {
          const hits = allMessages().filter(({ m }) => matchesQuery(m, p.q || "")).sort((a, b) => b.m.getDate() - a.m.getDate());
          const start = Number(p.pageToken || 0), size = p.maxResults || 100;
          const page = hits.slice(start, start + size);
          const out = { messages: page.map(({ m, t }) => ({ id: m._id, threadId: "t" + threads.indexOf(t) })), resultSizeEstimate: hits.length };
          if (start + size < hits.length) out.nextPageToken = String(start + size);
          return out;
        },
        get(userId, id) {
          const hit = allMessages().find(({ m }) => m._id === id);
          if (!hit) throw new Error("Requested entity was not found.");
          return resource(hit.m, hit.t);
        },
        Attachments: {
          get(userId, messageId, attachmentId) {
            const hit = allMessages().find(({ m }) => m._id === messageId);
            const i = Number(/-att(\d+)$/.exec(attachmentId)[1]);
            const a = hit.m._attachments[i];
            return { size: a.size || 2048, data: b64u(a.bytes ? Buffer.from(a.bytes) : Buffer.alloc(0)) };
          }
        }
      }
    }
  };
  return { api, addEmail, threads, advanced };
}

function buildServices(state) {
  const ss = new FakeSpreadsheet();
  const props = new Map();
  const cache = new Map();
  let scriptLockHeld = false;
  const fetchLog = [];
  const uiLog = [];
  const mailLog = [];

  const uiChain = {
    addItem() { return uiChain; }, addToUi() { return uiChain; },
    createMenu() { return uiChain; },
    // Tests can script the dialogs: state.promptResponse (text typed into a
    // prompt; unset = the user cancels) and state.alertButton (answer to a
    // yes/no alert; default OK).
    alert(...args) { uiLog.push(args.map(String).join(" | ")); return state.alertButton || "OK"; },
    prompt() {
      return state.promptResponse === undefined
        ? { getSelectedButton: () => "CANCEL", getResponseText: () => "" }
        : { getSelectedButton: () => "OK", getResponseText: () => state.promptResponse };
    },
    ButtonSet: { OK_CANCEL: 1, YES_NO: 2 }, Button: { OK: "OK", CANCEL: "CANCEL", YES: "YES", NO: "NO" }
  };

  const store = (m) => ({
    getProperty: (k) => (m.has(k) ? m.get(k) : null),
    setProperty(k, v) { m.set(k, String(v)); },
    setProperties(o, wipe) { if (wipe) m.clear(); Object.keys(o).forEach((k) => m.set(k, String(o[k]))); },
    deleteProperty(k) { m.delete(k); },
    deleteAllProperties() { m.clear(); },
    getProperties: () => Object.fromEntries(m),
    getKeys: () => [...m.keys()]
  });

  const gmail = buildGmail();
  // Sheets "toast" notices (what a trigger can show, since it cannot open a dialog) are recorded, never displayed.
  const toastLog = [];
  const triggers = [];
  ss.toast = (message, title, seconds) => { toastLog.push({ message, title, seconds }); };
  return {
    ss, props, cache, fetchLog, uiLog, toastLog, mailLog, gmail,
    SpreadsheetApp: {
      getActiveSpreadsheet: () => Object.assign(ss, {
        getSpreadsheetTimeZone: () => sheetTz,
        setSpreadsheetTimeZone: (z) => { if (ss.failSetTimeZone) throw new Error("Cannot change the time zone"); changeSheetTimeZone_([...ss.sheets.values()], z); }
      }),
      getUi: () => uiChain
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      sleep: () => {},   // no real wait in tests (withAlertClaim_ counts the time itself)
      formatDate,
      DigestAlgorithm: { MD5: "md5", SHA_1: "sha1", SHA_256: "sha256" },
      computeDigest(alg, input) {
        return [...crypto.createHash(alg).update(String(input)).digest()].map((b) => (b > 127 ? b - 256 : b));
      },
      newBlob: (data, contentType, name) => ({
        data, contentType, name, getName: () => name, getContentType: () => contentType,
        getBytes: () => [...(typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(Array.from(data, (b) => b & 255)))].map((b) => (b > 127 ? b - 256 : b)),
        getDataAsString: (charset) => (typeof data === "string" ? data
          : Buffer.from(Array.from(data, (b) => b & 255)).toString(/iso-8859-1|latin1|windows-1252/i.test(charset || "") ? "latin1" : "utf8"))
      }),
      // Strict like Google's: a character outside the alphabet (line break, the other alphabet) is "Could not decode string".
      base64Decode: (s) => { if (!/^[A-Za-z0-9+/]*={0,2}$/.test(String(s))) throw new Error("Exception: Could not decode string."); return [...Buffer.from(String(s), "base64")].map((b) => (b > 127 ? b - 256 : b)); },
      base64DecodeWebSafe: (s) => { if (!/^[A-Za-z0-9_-]*={0,2}$/.test(String(s))) throw new Error("Exception: Could not decode string."); return [...Buffer.from(String(s), "base64url")].map((b) => (b > 127 ? b - 256 : b)); },
      base64Encode: (x) => Buffer.from(typeof x === "string" ? x : Buffer.from(x)).toString("base64"),
      base64EncodeWebSafe: (x) => Buffer.from(typeof x === "string" ? x : Buffer.from(x)).toString("base64url"),
      parseCsv: () => unsupported("Utilities.parseCsv"),
      // Ready answers (ReadyAnswers.gs): like Google's, gzip takes and gives a Blob; ungzip wants a gzip Blob.
      gzip(blob) {
        const out = require("zlib").gzipSync(Buffer.from(blob.getBytes().map((b) => b & 255)));
        return this.newBlob([...out].map((b) => (b > 127 ? b - 256 : b)), "application/x-gzip");
      },
      ungzip(blob) {
        if (blob.getContentType && blob.getContentType() !== "application/x-gzip") throw new Error("Exception: Invalid argument: blob");
        const out = require("zlib").gunzipSync(Buffer.from(blob.getBytes().map((b) => b & 255)));
        return this.newBlob([...out].map((b) => (b > 127 ? b - 256 : b)));
      }
    },
    PropertiesService: {
      getScriptProperties: () => store(props),
      getUserProperties: () => store(new Map()),
      getDocumentProperties: () => store(new Map())
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (cache.has(k) ? cache.get(k) : null),
        put(k, v) { cache.set(k, String(v)); },
        remove(k) { cache.delete(k); },
        removeAll(ks) { ks.forEach((k) => cache.delete(k)); }
      })
    },
    LockService: {
      // Google's lock is one per run: taken a second time inside the same run it says yes, and the inner release lets it go for the
      // outer one too. So taking it while it is held is an alarm here (use withScriptLockOnce_, or ask hasLock() first).
      getScriptLock: () => ({
        tryLock() { if (scriptLockHeld) throw new Error("FAKE-GOOGLE: the script lock was taken twice in one run (the inner release would drop it)"); scriptLockHeld = true; return true; },
        waitLock() { this.tryLock(); }, releaseLock() { scriptLockHeld = false; }, hasLock: () => scriptLockHeld
      })
    },
    Session: {
      getScriptTimeZone: () => TZ,
      getActiveUser: () => ({ getEmail: () => "test@example.com" }),
      getEffectiveUser: () => { throw new Error("Session.getEffectiveUser: userinfo.email scope not granted (as in production)"); }
    },
    ContentService: {
      MimeType: { JSON: "json", TEXT: "text" },
      createTextOutput(text) {
        const o = { _text: text, setMimeType() { return o; }, getContent: () => text };
        return o;
      }
    },
    // Telegram etc. Every outgoing call is recorded in fetchLog; the reply is
    // whatever state.fetchHandler(url, options) returns (default: Telegram "ok").
    UrlFetchApp: {
      fetch(url, options) {
        fetchLog.push({ url, options });
        const body = state.fetchHandler
          ? state.fetchHandler(url, options)
          : { ok: true, result: { message_id: 1 } };
        // A handler may answer a plain download instead: { http: code, headers: {...}, bytes: [...] }.
        if (body && body.http) {
          return { getResponseCode: () => body.http, getAllHeaders: () => body.headers || {}, getContent: () => (body.bytes || []).slice(),
            getContentText: () => Buffer.from(body.bytes || []).toString("utf8") };
        }
        return { getContentText: () => JSON.stringify(body), getResponseCode: () => 200 };
      }
    },
    ScriptApp: {
      // Triggers are only recorded (a real one would fire later): enough to see which handlers a copy has installed.
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger(t) { const i = triggers.indexOf(t); if (i >= 0) triggers.splice(i, 1); },
      invalidateAuth() { state.authInvalidated = (state.authInvalidated || 0) + 1; },
      newTrigger(fn) {
        const t = { fn, kind: "", every: 0, getHandlerFunction: () => fn, getEventType: () => t.kind };
        const b = {
          timeBased: () => { t.kind = "CLOCK"; return b; },
          everyMinutes: (n) => { t.every = n; return b; },
          forSpreadsheet: () => b,
          onEdit: () => { t.kind = "ON_EDIT"; return b; },
          onChange: () => { t.kind = "ON_CHANGE"; return b; },
          create: () => { triggers.push(t); return t; }
        };
        return b;
      },
      getService: () => ({ getUrl: () => "http://localhost/fake-exec" })
    },
    // Outgoing mail is recorded in mailLog; quota is whatever state.mailQuota says (default plenty).
    MailApp: {
      sendEmail(msg) { mailLog.push(msg); },
      getRemainingDailyQuota: () => (state.mailQuota === undefined ? 100 : state.mailQuota)
    },
    GmailApp: gmail.api,
    Gmail: gmail.advanced,
    DriveApp: new Proxy({}, { get: (_, p) => () => unsupported("DriveApp." + String(p)) }),
    Logger: { log: (...a) => { if (state.verbose) console.log("[Logger]", ...a); } }
  };
}

module.exports = { buildServices, formatDate, setSheetTimeZone, TZ, stats, resetStats };
