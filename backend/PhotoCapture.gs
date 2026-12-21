/**
 * Photo capture — a receipt image sent to the Telegram bot (or to the WhatsApp bot, WhatsAppBot.gs) becomes a
 * `pending` entry, exactly like an email would (principle 6: nothing
 * automated is ever confirmed).
 *
 * Built for payments that generate NO email: a Plin payment made from
 * WhatsApp (Interbank's "¡Plineaste!" image) and money received by Yape
 * ("¡Te Yapearon!" screen). Flow:
 *   Telegram photo -> queued for the Mac Mini (Tesseract) -> per-receipt
 *   reader (parsePhotoReceipt_, below) -> pending Entry -> the usual
 *   Confirm/Discard card.
 *
 * Deterministic on purpose, like EmailParser.gs: keyword/regex readers, no
 * AI (the $0 rule). An image that isn't a recognised receipt, or whose
 * amount can't be read, saves NOTHING and says so.
 *
 * The readers are pure functions of the OCR text so they can be tested
 * without Apps Script; everything that touches Telegram/Sheets is in
 * the handler at the bottom.
 */

// Plin is a rail, not an account: money always leaves an Interbank savings
// account of that currency (same rule as the Plin email rule).
var PLIN_ACCOUNTS = { PEN: 'IBK soles', USD: 'IBK dolares' };

var SPANISH_MONTHS_ = {
  ene: 1, feb: 2, mar: 3, abr: 4, may: 5, jun: 6,
  jul: 7, ago: 8, set: 9, sep: 9, oct: 10, nov: 11, dic: 12
};

// ---- Pure readers (no Apps Script services) ----

// "12.95" / "12,95" / "1,295.50" / "1,295" -> number. Tesseract sometimes reads
// the printed decimal point as a comma, so a comma followed by exactly one or
// two digits at the end (and no dot) is a decimal mark; any other comma is a
// thousands separator. (A wrong "1,295" for "12,95" was once saved as S/ 1,295.)
function photoNumber_(raw) {
  if (/^\d+,\d{1,2}$/.test(raw)) return parseFloat(raw.replace(',', '.'));
  return parseFloat(raw.replace(/,/g, ''));
}

// `solesOnly` (Plin: it moves soles only, owner 2026-12-15): a bare "$" in front of the amount is the stylised "S/" misread —
// Tesseract read a real S/ 53.35 Plin as "$53.35" on most small copies — so it counts as soles, never dollars.
function photoAmount_(text, allowBareDollar, solesOnly) {
  // "S/ 70", "S/5.00", "S/.12.50" — OCR sometimes reads the stylised "S/"
  // as "s/", "5/", "8/" or "$/", so be lenient about the prefix. Soles are tried first.
  var m = text.match(/([Ss58$])\s*\/\s*\.?\s*(\d[\d,]*(?:[.,]\d{1,2})?)/);
  var currency = 'PEN';
  if (!m && solesOnly) m = text.match(/(\$)\s*(\d[\d,]*(?:[.,]\d{1,2})?)/);
  if (!m && !solesOnly) {
    // Dollars only when explicit ("US$"), or a bare "$" on screens that
    // carry no ads (a Yape screen has "*$150 y gana" further down, which
    // must never be mistaken for the payment if the soles amount is lost).
    m = text.match(allowBareDollar
      ? /(US\s*\$|\$)\s*(\d[\d,]*(?:[.,]\d{1,2})?)/
      : /(US\s*\$)\s*(\d[\d,]*(?:[.,]\d{1,2})?)/);
    currency = 'USD';
  }
  if (!m) return null;
  var amount = photoNumber_(m[2]);
  if (!(amount > 0)) return null;
  return { amount: amount, currency: currency };
}

// Tesseract (the Mac Mini reader) often turns the big stylised "S/" into
// "51" or "5" ("S/ 70" -> "5170", "S/5.00" -> "55.00"). Looked for ONLY on
// the first few lines after the receipt's title line, as a line that is
// nothing but that misread prefix plus the number — never anywhere else,
// so an ad or a date can't be mistaken for the amount.
function photoLooseAmount_(lines, titleRe) {
  for (var i = 0; i < lines.length; i++) {
    if (!titleRe.test(lines[i])) continue;
    for (var j = i + 1; j < lines.length && j <= i + 6; j++) {
      var m = lines[j].match(/^[Ss5$]\s*[\/1lI|i]?\s*(\d[\d,]*(?:[.,]\d{1,2})?)\s*[^\d\s]{0,2}$/);
      if (!m) continue;
      var amount = photoNumber_(m[1]);
      // "5170" -> the "51" was "S/"; a bare 4+ digit token with no slash-like
      // prefix is not trusted.
      if (amount > 0 && /^[Ss5$]\s*[\/1lI|i]/.test(lines[j])) return { amount: amount, currency: 'PEN' };
    }
    // Sometimes the "S/" is dropped entirely and the line is just the
    // number with two decimals plus a stray character ("35.00 u"). Only a
    // two-decimal figure is trusted: the masked card line, the date and the
    // operation code never look like that.
    for (var k = i + 1; k < lines.length && k <= i + 6; k++) {
      var d = lines[k].match(/^(\d[\d,]*[.,]\d{2})\s*[^\d\s]{0,2}$/);
      if (!d) continue;
      var bare = photoNumber_(d[1]);
      if (bare > 0) return { amount: bare, currency: 'PEN' };
    }
  }
  return null;
}

// "22 Set 2026 | 12:21 PM" / "24 set. 2026 | 8:17 a.m." -> { date, time }
function photoDateTime_(text) {
  var m = text.match(/(\d{1,2})\s+([A-Za-zñÑ]{3,4})\.?\s+(\d{4})/);
  if (!m) return null;
  var month = SPANISH_MONTHS_[m[2].toLowerCase().substring(0, 3)];
  if (!month) return null;
  var out = {
    date: m[3] + '-' + ('0' + month).slice(-2) + '-' + ('0' + m[1]).slice(-2),
    time: null
  };
  var after = text.substring(m.index + m[0].length, m.index + m[0].length + 40);
  var t = after.match(/(\d{1,2}):(\d{2})\s*([ap])\.?\s*m/i);
  if (t) {
    var h = parseInt(t[1], 10) % 12;
    if (t[3].toLowerCase() === 'p') h += 12;
    out.time = ('0' + h).slice(-2) + ':' + t[2] + ':00';
  }
  return out;
}

function photoOperationCode_(text) {
  var m = text.match(/(?:c[oó]digo\s+de\s+operaci[oó]n|nro\.?\s*de\s+operaci[oó]n)\s*:?\s*(\d{6,})/i);
  return m ? m[1] : null;
}

// First non-empty line after a marker line, skipping lines that are only
// symbols/digits (the masked "··· ··· 556 - Yape" line, an amount).
function photoLineAfter_(lines, markerRe) {
  for (var i = 0; i < lines.length; i++) {
    if (!markerRe.test(lines[i])) continue;
    for (var j = i + 1; j < lines.length && j <= i + 3; j++) {
      var l = lines[j].replace(/[*]/g, '*').trim();
      if (l && /[A-Za-zÁÉÍÓÚáéíóúñÑ]{2,}/.test(l) && !/^[\W\d_]*\d/.test(l)) return l;
    }
  }
  return null;
}

// Lower-case, accent-free, "*" and punctuation removed, words split.
function photoNameTokens_(name) {
  return String(name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
}

/**
 * Is the (masked) name printed on a Yape image the owner's? Yape masks the end of
 * the surname ("Ana Lo*"), so each word of the masked name must match a word of
 * one of the owner's names in order, the LAST one as a prefix. `ownerNames` is the
 * Settings value `owner_names`: comma-separated, e.g. the full name and/or how Yape
 * shows it. At least two words must match, so a lone first name never counts.
 */
function photoIsOwnerName_(maskedName, ownerNames) {
  var m = photoNameTokens_(maskedName);
  if (m.length < 2) return false;
  return String(ownerNames || '').split(',').some(function (variant) {
    var v = photoNameTokens_(variant), used = {};
    if (v.length < 2) return false;
    // In any order (a bank statement prints the surnames first, Yape the given name first); each word of the masked name
    // is a different word of the owner's name.
    for (var j = 0; j < m.length; j++) {
      var last = j === m.length - 1, found = -1;
      for (var k = 0; k < v.length; k++) {
        if (used[k]) continue;
        if (last ? v[k].indexOf(m[j]) === 0 : v[k] === m[j]) { found = k; break; }
      }
      if (found < 0) return false;
      used[found] = true;
    }
    return true;
  });
}

// The optional message the sender typed ("almuerzo del menu"): the line right
// after the date/time line, unless that is already the next block.
function photoNoteAfterDate_(lines) {
  for (var i = 0; i < lines.length - 1; i++) {
    if (!/\d{1,2}\s+[A-Za-zñÑ]{3,4}\.?\s+\d{4}/.test(lines[i])) continue;
    var l = lines[i + 1].trim();
    // OCR turns the little message icon into a stray character in front of the text.
    l = l.replace(/^[^A-Za-zÁÉÍÓÚáéíóúñÑ0-9]*[A-Za-z0-9]\s+(?=\S{2})/, '').trim();
    if (l && /[A-Za-zÁÉÍÓÚáéíóúñÑ]{3,}/.test(l) && !/c[oó]digo\s+de\s+seguridad|datos\s+de\s+la\s+transacci/i.test(l)) return l;
    return null;
  }
  return null;
}

// Yape prints the other person's name masked ("Ana Lo*"). When the text holds a title
// followed, within a few lines, by a line ending in "*", that is the name — more reliable
// than "the first wordy line", which OCR noise (icons, the logo) can fool.
function photoMaskedNameAfter_(lines, markerRe) {
  for (var i = 0; i < lines.length; i++) {
    if (!markerRe.test(lines[i])) continue;
    for (var j = i + 1; j < lines.length && j <= i + 4; j++) {
      if (/^[^\d]*[A-Za-zÁÉÍÓÚáéíóúñÑ]{2,}[^\d]*\*\s*$/.test(lines[j]) && !/compartir|\$/i.test(lines[j])) return lines[j].replace(/^[^A-Za-zÁÉÍÓÚáéíóúñÑ]+/, '').trim();
    }
  }
  return null;
}

var PHOTO_WALLET_LINE_RE_ = /\d{3}\s*[-–]\s*(?:plin|yape)\b/i;

// The name printed just above the phone line ("Ana Lopez Tor" over "··· ··· 334 - Plin"): letters only, a grey "Enviado a"
// in front dropped when the reader caught it.
function photoNameBeforeWallet_(lines) {
  for (var i = 1; i < lines.length; i++) {
    if (!PHOTO_WALLET_LINE_RE_.test(lines[i])) continue;
    var l = lines[i - 1].replace(/^enviado\s+a\s*:?\s*/i, '').trim();
    if (/\d/.test(l) || ownerNameTokens_(l).length < 2) return null;
    return l.replace(/\s+/g, ' ');
  }
  return null;
}

// "Plineo exitoso": the operation code is a bare number on its own line below the phone line (its grey label is often lost).
function photoBareCodeAfterWallet_(lines) {
  for (var i = 0; i < lines.length; i++) {
    if (!PHOTO_WALLET_LINE_RE_.test(lines[i])) continue;
    for (var j = i + 1; j < lines.length && j <= i + 3; j++) {
      var m = lines[j].match(/^(?:c[oó]digo\s+de\s+operaci[oó]n\s*:?\s*)?(\d{6,12})$/i);
      if (m) return m[1];
    }
  }
  return null;
}

function photoDescription_(kind, name, note) {
  if (kind === 'plin_sent') return name ? 'Plin a ' + name : 'Plin';
  if (kind === 'yape_received') return name ? 'Yape de ' + name : 'Yape recibido';
  return (name ? 'Yape a ' + name : 'Yape') + (note ? ' — ' + note : '');
}

// The wallet the money reached, printed after the phone's last digits ("··· ··· 334 - Plin" / "334 - Yape") or, on a Yape
// screen, as "Destino Yape". null when the image doesn't say.
function photoDestWallet_(text) {
  var m = String(text).match(/\d{3}\s*[-–]\s*(plin|yape)\b/i) || String(text).match(/destino\s*:?\s*(plin|yape)\b/i);
  return m ? m[1].toLowerCase() : null;
}

/**
 * Returns null when the text isn't a recognised receipt, otherwise
 * { kind, type, amount, currency, description, date, time, externalId,
 *   accountByCurrency, counterparty } — externalId may be null (the
 * caller falls back to a hash, like the email path does).
 */
function parsePhotoReceipt_(text) {
  if (!text) return null;
  // The Mac helper separates its five reading passes with a form feed. Read
  // each on its own and keep the amount most passes agree on, so one pass
  // that misreads the big amount ("S/30.00" as 350.00) is outvoted.
  var passes = String(text).split('\f').filter(function (p) { return /\S/.test(p); });
  if (passes.length < 2) return parsePhotoOne_(text);
  var results = passes.map(parsePhotoOne_).filter(Boolean);
  // The "S/" read as a digit glued to the amount ("S/53.35" as "553.35" or "853.35") votes for the amount another pass read
  // without it (found on the owner's Plin, 2026-12-15: one stray pass turned S/ 53.35 into a wrong figure).
  var amounts = results.map(function (r) { return r.error ? null : r.amount; });
  results.forEach(function (r) {
    if (r.error || !(r.amount > 0)) return;
    var str = String(r.amount);
    if (!/^[58]\d/.test(str)) return;
    var rest = parseFloat(str.slice(1));
    if (amounts.indexOf(rest) !== -1) r.amount = rest;
  });
  var counts = {}, best = null;
  results.forEach(function (r) {
    if (r.error || !(r.amount > 0)) return;
    var k = r.currency + ' ' + r.amount;
    counts[k] = (counts[k] || 0) + 1;
    if (!best || counts[k] > counts[best.currency + ' ' + best.amount]) best = r;
  });
  if (!best) return results[0] || null;
  // The name, date, time and code by vote too, over every pass that read the same kind of receipt: the pass that read the amount
  // right can miss the date or misread the name (one letter of the name wrong — owner's "Plineo exitoso", 2026-12-15).
  var same = results.filter(function (r) { return !r.error && r.kind === best.kind; });
  ['counterparty', 'date', 'time', 'externalId', 'destWallet', 'note'].forEach(function (f) {
    var c = {}, top = null;
    same.forEach(function (r) {
      if (r[f] == null || r[f] === '') return;
      var v = String(r[f]);
      c[v] = (c[v] || 0) + 1;
      if (top === null || c[v] > c[top]) top = v;
    });
    if (top !== null) best[f] = top;
  });
  best.description = photoDescription_(best.kind, best.counterparty, best.note);
  return best;
}

function parsePhotoOne_(text) {
  if (!text) return null;
  var clean = String(text).replace(/^﻿/, '');
  var lines = clean.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
  var when = photoDateTime_(clean);
  var opCode = photoOperationCode_(clean);

  // Interbank Plin image: money OUT. Two layouts: "¡Plineaste!" (sent from WhatsApp) and "Plineo exitoso" (owner, 2026-12-15:
  // name on the right of a grey "Enviado a", the code on the right of a grey "Código de operación"; the reader often loses
  // the grey labels, so the name is the line just above "900 000 334 - Plin" and the code a bare number below it).
  var plinTitle = /pl[i1l]neaste|pl[i1l]neo\s+exitoso/i;
  if (plinTitle.test(clean)) {
    var amt = photoAmount_(clean, true, true) || photoLooseAmount_(lines, plinTitle);
    if (!amt) return { kind: 'plin_sent', error: 'amount' };
    var recipient = photoNameBeforeWallet_(lines) || photoLineAfter_(lines, plinTitle);
    return {
      kind: 'plin_sent', type: 'expense',
      amount: amt.amount, currency: amt.currency,
      description: photoDescription_('plin_sent', recipient),
      counterparty: recipient, destWallet: photoDestWallet_(clean),
      date: when && when.date, time: when && when.time,
      externalId: opCode || photoBareCodeAfterWallet_(lines), rail: 'plin', accountByCurrency: PLIN_ACCOUNTS
    };
  }

  // Yape "¡Te Yapearon!" screen: money IN, to the BCP account of that
  // currency (Yape is a rail on BCP, same as BCP_ACCOUNTS for sent ones).
  if (/yapearon/i.test(clean)) {
    var amtIn = photoAmount_(clean, false) || photoLooseAmount_(lines, /yapearon/i);
    if (!amtIn) return { kind: 'yape_received', error: 'amount' };
    var sender = photoMaskedNameAfter_(lines, /yapearon/i) || photoLineAfter_(lines.filter(function (l) { return !/compartir/i.test(l); }), /yapearon/i);
    // The amount sits on its own line between the title and the name; the
    // helper skips it (digits) and lands on the sender's name.
    return {
      kind: 'yape_received', type: 'income',
      amount: amtIn.amount, currency: amtIn.currency,
      description: sender ? 'Yape de ' + sender : 'Yape recibido',
      counterparty: sender,
      date: when && when.date, time: when && when.time,
      externalId: opCode, rail: 'yape', accountByCurrency: BCP_ACCOUNTS
    };
  }

  // Yape "¡Yapeaste!" screen: money OUT (to the BCP account of that currency) —
  // unless the name on it is the owner's own, which processPhotoText_ turns into income
  // (people send him their own "Yapeaste" screenshot as proof of payment).
  if (/yapeaste/i.test(clean)) {
    var amtOut = photoAmount_(clean, false) || photoLooseAmount_(lines, /yapeaste/i);
    if (!amtOut) return { kind: 'yape_sent', error: 'amount' };
    var recipientY = photoMaskedNameAfter_(lines, /yapeaste/i) || photoLineAfter_(lines, /yapeaste/i);
    var note = photoNoteAfterDate_(lines);
    return {
      kind: 'yape_sent', type: 'expense',
      amount: amtOut.amount, currency: amtOut.currency,
      description: (recipientY ? 'Yape a ' + recipientY : 'Yape') + (note ? ' — ' + note : ''),
      counterparty: recipientY, note: note, destWallet: photoDestWallet_(clean),
      date: when && when.date, time: when && when.time,
      externalId: opCode, rail: 'yape', accountByCurrency: BCP_ACCOUNTS
    };
  }

  return null;
}

// ---- Telegram / Drive plumbing ----

function downloadTelegramFile_(fileId) {
  var info = telegramApi_('getFile', { file_id: fileId });
  if (!info.ok || !info.result || !info.result.file_path) return null;
  if (telegramViaRelay_()) return telegramRelayFile_(info.result.file_path);   // a friend's copy holds no token (TelegramFriends.gs)
  var res = UrlFetchApp.fetch(
    'https://api.telegram.org/file/bot' + getTelegramToken_() + '/' + info.result.file_path,
    { muteHttpExceptions: true }
  );
  if (res.getResponseCode() !== 200) return null;
  return res.getBlob();
}

function photoFileIdFromMessage_(msg) {
  if (msg.photo && msg.photo.length) {
    // Telegram sends several sizes; the last is the largest.
    return msg.photo[msg.photo.length - 1].file_id;
  }
  if (msg.document && /^image\//i.test(msg.document.mime_type || '')) {
    return msg.document.file_id;
  }
  return null;
}

function photoReply_(chatId, replyToMessageId, text) {
  telegramApi_('sendMessage', {
    chat_id: chatId, text: text,
    reply_to_message_id: replyToMessageId, allow_sending_without_reply: true
  });
}

/**
 * Called from handleTelegramMessage_ for an owner message carrying an image.
 * Images are always read by the Mac Mini helper (mac-helper/ocr_worker.py,
 * Tesseract): the photo is queued straight away and the helper posts the text
 * back via submitPhotoJobText. Google's OCR is deliberately not tried.
 */
function handleTelegramPhoto_(msg) {
  var fileId = photoFileIdFromMessage_(msg);
  if (!fileId) { photoReply_(msg.chat.id, msg.message_id, tr_('photo.noImage')); return; }
  var caption = String(msg.caption || '').trim();
  enqueuePhotoJob_(fileId, msg.chat.id, msg.message_id, caption);
  photoReply_(msg.chat.id, msg.message_id, tr_(caption ? 'photo.queuedWithWords' : 'photo.queued'));
}

/**
 * Reads the recognised text and, if it's a known receipt, writes the pending
 * entry and sends its Confirm/Discard card. Called when the Mac Mini helper
 * posts back the text it read.
 */
function processPhotoText_(chatId, replyToMessageId, text, jobId) {
  var job = jobId ? photoJobById_(jobId) : null;
  var parsed = parsePhotoReceipt_(text);
  if (!parsed) {
    photoNotRead_(job, chatId, replyToMessageId, tr_('photo.notAReceipt'), true);
    return;
  }
  if (parsed.error) {
    photoNotRead_(job, chatId, replyToMessageId, tr_('photo.noAmount', { kind: tr_('photo.kind.' + parsed.kind) }), true);
    return;
  }

  // A "¡Yapeaste!" or "¡Plineaste!" image whose name is the person's own is someone else's receipt sent as proof of paying
  // THEM: income, not an expense (owner, 2026-12-15: a Plin one came in as an expense). It arrives in the wallet printed after
  // the phone digits ("653 - Plin" -> the account Plin is linked to, "653 - Yape" / "Destino Yape" -> Yape's); none printed,
  // no account. Interbank cuts the name ("Ana Lopez Tor"), so a cut last word counts, and so does a name holding every word
  // of a saved one.
  var ownerMatched = false;
  if ((parsed.kind === 'yape_sent' || parsed.kind === 'plin_sent') && parsed.counterparty &&
      (photoIsOwnerName_(parsed.counterparty, getSettingsMap().owner_names) || isOwnFullName_(parsed.counterparty))) {
    ownerMatched = true;
    parsed.type = 'income';
    parsed.description = (parsed.kind === 'plin_sent' ? 'Plin recibido' : 'Yape recibido') + (parsed.note ? ' — ' + parsed.note : '');
    parsed.rail = parsed.destWallet || null;
    parsed.accountByCurrency = {};
  }

  var tz = personTz_();
  var now = new Date();
  var dateStr = parsed.date || Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var createdAt = parsed.date && parsed.time
    ? parsed.date + 'T' + parsed.time
    : Utilities.formatDate(now, tz, "yyyy-MM-dd'T'HH:mm:ss");

  // Same dedup fingerprint as the email path, so a receipt that ALSO
  // arrives by email (or is sent twice) is caught by the operation number.
  var externalId = parsed.externalId ||
    fallbackExternalId_('photo-' + parsed.kind, dateStr, parsed.amount, parsed.description);
  // Compared without leading zeros: the Entries.external_id column isn't
  // plain text, so Sheets stores "01234567" as the number 1234567.
  var stripZeros = function (v) { return String(v).replace(/^0+/, ''); };
  var duplicate = getAllRows('Entries').some(function (e) {
    return e.external_id && stripZeros(e.external_id) === stripZeros(externalId);
  });
  if (duplicate) { photoNotRead_(job, chatId, replyToMessageId, tr_('photo.duplicate'), false); return; }

  var allPaymentMethods = withoutPracticeAccounts_(getAllRows('Payment Methods'));
  var pm = (parsed.rail ? railAccount_(parsed.rail, parsed.currency, allPaymentMethods) : null) || allPaymentMethods.find(function (p) {
    return !!parsed.accountByCurrency[parsed.currency] && plainNickname_(p.nickname) === plainNickname_(parsed.accountByCurrency[parsed.currency]);
  });

  ensureEntriesMerchantColumn_();
  ensureEntriesToPaymentMethodColumn_();
  var categoryId = '', autoReason = '';
  if (parsed.type === 'expense') {
    var guess = guessCategoryForEmail_(
      { type: 'expense', amount: parsed.amount, currency: parsed.currency, merchant: '' },
      dateStr, buildGuessContext_());
    categoryId = guess.categoryId; autoReason = telegramAutoReason_(guess);
  }

  var entry = {
    id: Utilities.getUuid(),
    type: parsed.type,
    date: dateStr,
    amount: parsed.amount,
    currency: parsed.currency,
    category_id: categoryId,
    description: parsed.description,
    payment_method_id: pm ? pm.id : '',
    // Income holds a payor id here, and a masked name like "Ana Lo*"
    // shouldn't spawn a Payor by itself — left for the owner to set.
    paid_by: parsed.type === 'income' ? '' : 'me',
    status: 'pending',
    source: 'photo',
    external_id: externalId,
    import_batch_id: '',
    created_at: createdAt,
    merchant: ''
  };
  appendRowObject('Entries', entry);
  autoTagTravelEntry_(entry);   // Travel is Annual by default
  var card = sendTelegramEntryNotification_(entry, null, autoReason);
  if (ownerMatched) photoReply_(chatId, replyToMessageId, tr_('photo.ownerName'));
  if (job) {
    // From now on a reply to the photo is a reply to this entry's card (photoReplyWords_), and the words sent with it apply.
    photoJobSet_(job.id, 'entry_id', entry.id);
    photoApplyWords_(job.id, card && card.ok && card.result ? String(card.result.message_id) : '');
  }
}

// ---- Words sent with a receipt photo (owner, 2026-12-17) ----
// A caption ("repayment Ana", "category Restaurants"), or a message replying to the photo while the Mac reads it, is kept on the
// photo's job (`note`, a JSON list) and applied to the entry once it is made, exactly as a reply to its card. Once the entry is
// made, a reply to the photo IS a reply to its card. A photo that gives no entry: words that are a whole transaction ("63 lunch")
// are saved as a typed one; anything else is said not to be used. Never guessed.

function photoJobWords_(job) {
  try { var list = JSON.parse(String((job && job.note) || '[]')); return Array.isArray(list) ? list : []; } catch (e) { return []; }
}

function photoJobSet_(id, field, value) {
  ensureColumn_('Photo Jobs', field);
  var sheet = getSheet('Photo Jobs');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, id);
  if (rowIndex !== -1) setCellByRow_(sheet, headers, rowIndex, field, value);
}

// The job of the person's own photo message, or null (no photo tab yet: none, and none is made).
function photoJobForMessage_(chatId, messageId) {
  if (!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Photo Jobs')) return null;
  var jobs = getAllRows('Photo Jobs').filter(function (j) {
    return String(j.chat_id) === String(chatId) && String(j.message_id) === String(messageId);
  });
  return jobs.length ? jobs[jobs.length - 1] : null;
}

// The words still waiting on the job, applied to its entry through the reply engine (the card's message, else none: the engine
// then takes the bot's last message, which is the card). Cleared first, so they are never applied twice.
function photoApplyWords_(jobId, cardId) {
  var job = photoJobById_(jobId);
  var words = photoJobWords_(job);
  if (!job || !job.entry_id || !words.length) return;
  photoJobSet_(job.id, 'note', '');
  var target = cardId || whatsappCardFor_(job.entry_id);
  words.forEach(function (w) {
    whatsappEngineMessage_({ id: job.message_id }, w, target || null, false);
    target = whatsappCardFor_(job.entry_id) || target;   // an edit sends a fresh card: the next words reply to it
  });
}

// The photo gave no entry: its reason, and what happened to the words sent with it. allowNew: words that are a whole transaction
// become one (not for a duplicate: the photo's payment is already recorded).
function photoNotRead_(job, chatId, replyTo, reason, allowNew) {
  var words = photoJobWords_(job);
  if (job && words.length) photoJobSet_(job.id, 'note', '');
  if (!words.length) { photoReply_(chatId, replyTo, reason); return; }
  if (allowNew && words.length === 1 && typedIsNewEntry_(words[0])) {
    photoReply_(chatId, replyTo, reason + '\n\n' + tr_('photo.wordsAsEntry'));
    photoWordsAsEntry_(chatId, replyTo, words[0]);
    return;
  }
  photoReply_(chatId, replyTo, reason + '\n\n' + tr_(allowNew ? 'photo.wordsUnused' : 'photo.wordsUnusedDuplicate'));
}

// Words that are a whole transaction, saved as one typed on the bot the photo came from.
function photoWordsAsEntry_(chatId, messageId, text) {
  if (String(chatId) === WA_CHAT_ID_) return whatsappNewPurchase_(text, { id: String(messageId), text: text });
  telegramNewTypedEntry_({ chat: { id: chatId }, message_id: messageId }, text);
}

// The person's words replying to their own receipt photo (both bots). null: not one of their photos, handle as usual.
// { handled }: answered here. { newEntry }: a whole transaction, the caller saves it as a typed one. { target }: the card to
// handle the words as a reply to.
function photoReplyWords_(chatId, photoMessageId, text, replyTo) {
  var job = photoJobForMessage_(chatId, photoMessageId);
  if (!job) return null;
  if (job.entry_id) {
    var card = whatsappCardFor_(job.entry_id);
    return card ? { target: card } : null;
  }
  if (job.status === 'queued' || job.status === 'processing') {
    var words = photoJobWords_(job);
    words.push(text);
    photoJobSet_(job.id, 'note', JSON.stringify(words));
    // The entry may have been made while this was written: then the words are applied now.
    var again = photoJobById_(job.id);
    if (again && again.entry_id) { photoApplyWords_(job.id, ''); return { handled: true }; }
    botText_(tr_('photo.wordsKept'), replyTo);
    return { handled: true };
  }
  if (typedIsNewEntry_(text)) return { newEntry: true };
  botText_(tr_('photo.wordsNoEntry'), replyTo);
  return { handled: true };
}

// ---- Job queue for the Mac Mini's Tesseract helper ----
// The Mac can't be reached from the internet, so it PULLS: every ~30 s it
// asks listPhotoJobs, fetches each image (getPhotoJob), reads it locally and
// posts the text back (submitPhotoJobText) — or reports failPhotoJob.

var PHOTO_JOB_HEADERS_ = ['id', 'file_id', 'chat_id', 'message_id', 'status', 'created_at', 'updated_at', 'note', 'entry_id'];

function ensurePhotoJobsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('Photo Jobs');
  if (sheet) return sheet;
  sheet = ss.insertSheet('Photo Jobs');
  sheet.getRange(1, 1, 1, PHOTO_JOB_HEADERS_.length).setValues([PHOTO_JOB_HEADERS_]).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return sheet;
}

function nowIso_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss");
}

// words: the caption sent with the photo ('' for none), applied to its entry (photoApplyWords_).
function enqueuePhotoJob_(fileId, chatId, messageId, words) {
  ensurePhotoJobsSheet_();
  if (words) { ensureColumn_('Photo Jobs', 'note'); ensureColumn_('Photo Jobs', 'entry_id'); }
  var now = nowIso_();
  appendRowObject('Photo Jobs', {
    id: Utilities.getUuid(), file_id: String(fileId), chat_id: String(chatId),
    message_id: String(messageId), status: 'queued', created_at: now, updated_at: now,
    note: words ? JSON.stringify([words]) : ''
  });
}

function photoJobById_(id) {
  ensurePhotoJobsSheet_();
  return getAllRows('Photo Jobs').find(function (j) { return j.id === id; });
}

function setPhotoJobStatus_(id, status) {
  var sheet = getSheet('Photo Jobs');
  var headers = getHeaders(sheet);
  var rowIndex = findRowIndexById(sheet, headers, id);
  if (rowIndex === -1) return;
  setCellByRow_(sheet, headers, rowIndex, 'status', status);
  setCellByRow_(sheet, headers, rowIndex, 'updated_at', nowIso_());
}

// Queued jobs, plus any the Mac claimed but never finished (crashed, asleep)
// more than 5 minutes ago.
function listPhotoJobs() {
  ensurePhotoJobsSheet_();
  var cutoff = Utilities.formatDate(new Date(Date.now() - 5 * 60 * 1000), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss");
  return getAllRows('Photo Jobs').filter(function (j) {
    return j.status === 'queued' || (j.status === 'processing' && String(j.updated_at) < cutoff);
  }).map(function (j) { return { id: j.id }; });
}

function getPhotoJob(payload) {
  var job = photoJobById_(payload.id);
  if (!job) throw new Error('Unknown photo job');
  setPhotoJobStatus_(job.id, 'processing');
  // A WhatsApp photo ("wa:<media id>", WhatsAppBot.gs) comes through the relay; a Telegram one from Telegram.
  if (String(job.file_id).indexOf('wa:') === 0) {
    var media = whatsappDownloadMedia_(String(job.file_id).slice(3));
    if (!media) {
      setPhotoJobStatus_(job.id, 'failed');
      photoNotRead_(job, job.chat_id, job.message_id, tr_('whatsapp.photoDownloadFailed'), true);
      throw new Error('Could not download the image');
    }
    return { id: job.id, mime: media.mime, base64: media.base64 };
  }
  var blob = downloadTelegramFile_(job.file_id);
  if (!blob) {
    setPhotoJobStatus_(job.id, 'failed');
    photoNotRead_(job, job.chat_id, job.message_id, tr_('photo.downloadFailed'), true);
    throw new Error('Could not download the image');
  }
  return { id: job.id, mime: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) };
}

function submitPhotoJobText(payload) {
  var job = photoJobById_(payload.id);
  if (!job) throw new Error('Unknown photo job');
  if (job.status === 'done') return { done: true, alreadyDone: true };
  setPhotoJobStatus_(job.id, 'done');
  processPhotoText_(job.chat_id, job.message_id, String(payload.text || ''), job.id);
  return { done: true };
}

function failPhotoJob(payload) {
  var job = photoJobById_(payload.id);
  if (!job) throw new Error('Unknown photo job');
  setPhotoJobStatus_(job.id, 'failed');
  photoNotRead_(job, job.chat_id, job.message_id, tr_('photo.macFailed', { error: String(payload.error || tr_('photo.unknownError')) }), true);
  return { done: true };
}
