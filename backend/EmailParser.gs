/**
 * Email parsing rules, built from real sample transaction emails (not the
 * generic assumption that one bank = one simple pattern). Several senders
 * reuse the same sender address and subject for multiple transaction
 * types — SIP and Interbank both do this — so a rule matches on sender
 * AND, where needed, a keyword inside the body.
 *
 * This logic lives in code rather than as raw regex in the Parsing Rules
 * sheet: that sheet stays as a readable reference of what's configured
 * (see seedParsingRulesDoc), not the literal execution engine.
 *
 * Classification rules learned from the samples:
 * - "Consumo" (a purchase) -> expense.
 * - "Pago de servicios" (a utility bill) -> expense.
 * - "Pago tarjeta de crédito" / "pago deuda" (paying off a card balance)
 *   -> transfer. The real expense was already counted when each purchase
 *   happened; counting the bill payment too would double it.
 * - A transfer/wallet payment to the owner's own full name at another
 *   bank -> transfer (confirmed from real samples).
 * - A transfer/wallet payment to anyone else -> pending expense with no
 *   category, flagged for review — could be paying a vendor (very common
 *   via Yape/Plin in Peru), a gift, or a friend. Never guessed.
 */

// The person's own name is learned, not typed (OwnerNames.gs): the recipient is "me" only when ALL the words of one of their
// names are in it — not just the surname, since people transfer to relatives who share it.
function isOwnAccount_(name) {
  if (!name) return false;
  return isOwnFullName_(name);
}

// One decimal counts too: Diners prints "Monto: $ 85.5" for US$ 85.50, and the old two-decimals-or-none pattern read it as 85 (found
// on the owner's real e-mail, 2026-11-26).
function extractAmount_(text) {
  if (!text) return null;
  var m = text.match(/(S\/\.?|US\$|\$)\s*([\d,]+(?:\.\d{1,2})?)/);
  if (!m) return null;
  var isUsd = m[1].indexOf('$') !== -1;
  return {
    amount: parseFloat(m[2].replace(/,/g, '')),
    currency: isUsd ? 'USD' : 'PEN'
  };
}

// An amount that may come with no currency sign (Sip's CTS withdrawal: "Monto de retiro 1234.56"). A sign wins; with none, the
// plain number is soles unless the e-mail says dollars.
function sipCtsAmount_(value, body) {
  var signed = extractAmount_(value);
  if (signed) return signed;
  var m = String(value || '').match(/([\d,]+(?:\.\d{1,2})?)/);
  if (!m) return null;
  var amount = parseFloat(m[1].replace(/,/g, ''));
  if (!(amount > 0)) return null;
  return { amount: amount, currency: /d[oó]lares|US\$|\bUSD\b/i.test(String(body || '')) ? 'USD' : 'PEN' };
}

function extractLast4_(text) {
  if (!text) return null;
  // Apple prints bullets: "Visa •••• 3052"; Banco Falabella spaces them: "• • • • 1234" (2026-11-22).
  var m = text.match(/(?:[*Xx•]{2,}|(?:•\s*){2,})\s*(\d{4})\b/);
  return m ? m[1] : null;
}

// The last four digits of a MASKED number printed after a label ("************1234", "**** 1234", "**** ****** 1234").
// afterLabel_ cannot be used for these: it cleans the value, and cleaning deletes every "*", while extractLast4_ needs at least two of them,
// so the digits were lost (found 2026-10-28 on the owner's real BCP, Diners and Interbank e-mails). Here the raw text is searched: the label's
// line and the next one, after EVERY place the label appears (BCP's "Desde" is in the intro sentence AND in the data block, Diners' "Tarjeta"
// is in "Usuario de tarjeta" too); the first place with a masked number wins. A label that is not in the e-mail at all: the whole e-mail is
// searched, like the rules always did.
function lastFourAfter_(body, label) {
  if (!body) return null;
  var re = new RegExp(label + '[^\r\n]*(?:\r?\n[^\r\n]*)?', 'gi');
  var m, found = false;
  while ((m = re.exec(body)) !== null) {
    found = true;
    var l4 = extractLast4_(m[0]);
    if (l4) return l4;
    if (m[0].length === 0) re.lastIndex++;
  }
  return found ? null : extractLast4_(body);
}

// Interbank names the debited ACCOUNT under "Cuenta cargo"/"Cuenta a cargo"
// as a few lines ("Cuenta Simple / Soles / 000 0000000000"), not a masked
// card, so the last four digits of that account number are what identify
// which of the owner's accounts it was (falls back to a masked card's
// digits when the account is a card).
function extractAccountLast4_(body, label) {
  var i = body.search(new RegExp(label, 'i'));
  if (i === -1) return null;
  var chunk = body.substring(i, i + 300).replace(/(\d)[ -](?=\d)/g, '$1');
  var m = chunk.match(/\d{10,}/);
  return m ? m[0].slice(-4) : extractLast4_(chunk);
}

// A CCI (Peru's 20-digit interbank code: bank 3 + branch 3 + account 12 + check 2) after `label`: the last four digits of the
// ACCOUNT, i.e. the four just before the two check digits. Read from SIP's "Transferencia a otro banco" and Interbank's
// "Constancia de transferencia" e-mails, only for a payee who is the person (2026-11-20).
function cciAccountLast4_(body, label) {
  var i = String(body || '').search(new RegExp(label, 'i'));
  if (i === -1) return null;
  var m = body.substring(i, i + 300).replace(/(\d)[ -](?=\d)/g, '$1').match(/(?:^|\D)(\d{20})(?!\d)/);
  return m ? m[1].slice(14, 18) : null;
}

// Interbank's "Constancia de transferencia" between two of the person's Interbank accounts names the destination by product and
// account number ("Cuenta destino / Cuenta Simple / Soles / 8980000001234"), never by the person's name (2026-11-23, owner's sueldo →
// soles transfer read as an expense). The last four digits of that account number (10 to 19 digits: a 20-digit CCI is not one).
// Only the label's own line and the 3 lines under it are looked at (product, currency, number), and only the FIRST long number there
// counts, so the number of another block (the account it left) is never taken.
// The scan turns the entry into a transfer only when one of the person's Interbank accounts has those digits (`toIfOwnLast4`).
function interbankDestAccountLast4_(body, label) {
  var text = String(body || '');
  var i = text.search(new RegExp(label, 'i'));
  if (i === -1) return null;
  var lines = text.substring(i).split(/\r?\n/).filter(function (l) { return l.trim(); }).slice(0, 4);
  for (var k = 0; k < lines.length; k++) {
    var m = lines[k].replace(/(\d)[ -](?=\d)/g, '$1').match(/\d{8,}/);
    if (m) return m[0].length >= 10 && m[0].length <= 19 ? m[0].slice(-4) : null;
  }
  return null;
}

// An e-mail that names the account the money left only by its product name (SIP: "Cuenta Ahorramás Soles"): the person's one account
// whose name is in it as whole words ("AhorraMás"). Never a credit card or an investment platform; only accounts of that bank or with no bank.
function emailAccountByName_(name, bank, paymentMethods) {
  var words = ownerNameTokens_(name);
  if (!words.length) return null;
  var hits = paymentMethods.filter(function (pm) {
    if (pm.type === 'credit' || pm.type === 'investment' || pm.type === 'cheque') return false;
    if (pm.bank_id && (!bank || pm.bank_id !== bank.id)) return false;
    var nick = ownerNameTokens_(pm.nickname).join('');
    if (nick.length < 4) return false;
    // whole words in a row, spaces ignored: "AhorraMás" = "Ahorra Más" = "Ahorramás"; never part of a word
    for (var i = 0; i < words.length; i++) {
      var run = '';
      for (var j = i; j < words.length && run.length < nick.length; j++) run += words[j];
      if (run === nick) return true;
    }
    return false;
  });
  return hits.length === 1 ? hits[0] : null;
}

// A card named only by its product name, no digits ("Realizaste un consumo con tu Tarjeta Interbank Visa Infinite", 2026-11-27; it replaced a
// shortcut to the owner's own card). The text after the last `word` of the subject; null when the subject has none.
function subjectCardName_(subject, word) {
  var m = String(subject || '').match(new RegExp('.*\\b' + word + '\\s+(.+)$', 'i'));
  return m ? cleanText_(m[1]) : null;
}

// Which credit card of the bank that name is: the one whose name is in it ("Visa Infinite" in "Interbank Visa Infinite"), else the bank's
// ONLY credit card. Never a debit card ("Tarjeta de Debito ..." is read the usual way); null when it cannot be told.
function emailCardByName_(name, bank, paymentMethods, last4) {
  if (!name || !bank || /d[e\u00e9]bito/i.test(name)) return null;
  var cards = paymentMethods.filter(function (pm) { return pm.type === 'credit' && pm.bank_id === bank.id && (!last4 || pmHasNoDigits_(pm)); });   // digits read but matching no account: only a card with no digits filled in
  var words = ownerNameTokens_(name);
  var named = cards.filter(function (pm) {
    var nick = ownerNameTokens_(String(pm.nickname || '').replace(new RegExp(rulePackEscape_(bank.name), 'ig'), ' ')).join('');
    if (nick.length < 4) return false;
    for (var i = 0; i < words.length; i++) {
      var run = '';
      for (var j = i; j < words.length && run.length < nick.length; j++) run += words[j];
      if (run === nick) return true;
    }
    return false;
  });
  if (named.length === 1) return named[0];
  return cards.length === 1 ? cards[0] : null;
}

// Real emails often glue "Label" straight onto its value with no space
// (e.g. "Enviado aJean Pierre..."), and some senders' "plain text" body
// still carries markdown-style *bold* markers or a stray <br>. The
// connector below tolerates a colon, an asterisk, and/or a newline in any
// combination between the label and the value.
// A label may be followed by the Spanish "es" ("Tu código de operación es:\n517632", Interbank card payments since 2026): that word
// is part of the label, never the value. Reading "es:" as the operation code gave EVERY such e-mail the same id, so after the first
// one each new card payment was dropped as a repeat (found 2026-11-10 on the owner's mailbox).
function afterLabel_(body, label) {
  var re = new RegExp(label + '(?:\\s+es\\b)?\\s*:?\\s*\\*?\\s*\\r?\\n?\\s*([^\\r\\n]+)', 'i');
  var m = body.match(re);
  return m ? cleanText_(m[1]) : null;
}

// The "Total" of an Amazon.com shipment. Amazon wrote "$42.10" until late 2026, then "42.10 USD" (the code after the number; seen in the
// owner's real mailbox, 2026-11-28 and 2026-12-01, which left two shipments unread). Amazon.com charges in dollars, so a bare "USD" on
// either side of the number is dollars too.
function amazonTotal_(text) {
  var signed = extractAmount_(text);
  if (signed) return signed;
  var m = String(text || '').match(/(?:\bUSD\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*USD\b)/i);
  if (!m) return null;
  var amount = parseFloat(String(m[1] || m[2]).replace(/,/g, ''));
  return amount > 0 ? { amount: amount, currency: 'USD' } : null;
}

// Invisible text-direction and zero-width characters some senders put inside numbers and subjects (Amazon).
function stripDirectionMarks_(text) {
  return String(text || '').replace(/[​-‏‪-‮⁦-⁩﻿]/g, '');
}

function cleanText_(text) {
  if (!text) return text;
  return text
    .replace(/<[^>]+>/g, ' ')   // stray HTML tags some senders leave in
    // A payment company glued to the shop by its "*" ("SQ*PANADERIA LUZ", CategoryGuess.gs): taken off before the "*" goes, or the
    // two would run together ("SQPANADERIA"). Only the listed names; any other "*" is dropped as before, so other shops keep their key.
    .replace(PAY_PREFIX_STAR_RE_, '')
    .replace(/\*/g, '')         // markdown-style bold markers
    .replace(/\s+/g, ' ')
    .trim();
}

function fallbackExternalId_(sender, dateStr, amount, extra) {
  var raw = sender + '|' + dateStr + '|' + amount + '|' + (extra || '');
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, raw);
  return 'gen-' + Utilities.base64EncodeWebSafe(digest).substring(0, 16);
}

// BCP and Yape emails don't name the account (a debit-card email carries card
// digits, a Yape email nothing at all), but the money always leaves the
// BCP account of that currency — Yape is a rail on top of it, like Plin on
// Interbank. Used when the email's own last4 doesn't identify one.
var BCP_ACCOUNTS = { PEN: 'BCP soles', USD: 'BCP dolares' };

var EMAIL_RULES = [
  // ---- BCP ----
  {
    bank: 'BCP', accountByCurrency: BCP_ACCOUNTS, sender: 'notificaciones@notificacionesbcp.com.pe',
    label: 'Consumo tarjeta de débito',
    match: function (subject) { return /realizaste un consumo/i.test(subject) && /d.bito/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Total del consumo') || body);
      if (!amt) return null;
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: afterLabel_(body, 'Empresa'),
        merchant: afterLabel_(body, 'Empresa'),
        last4: lastFourAfter_(body, 'Número de Tarjeta de Débito'),
        externalId: afterLabel_(body, 'Número de operación')
      };
    }
  },
  {
    bank: 'BCP', accountByCurrency: BCP_ACCOUNTS, sender: 'notificaciones@notificacionesbcp.com.pe',
    label: 'Pago de servicios',
    match: function (subject) { return /constancia de pago de servicio/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto total') || body);
      if (!amt) return null;
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: [afterLabel_(body, 'Empresa'), afterLabel_(body, 'Servicio')].filter(Boolean).join(' - '),
        merchant: afterLabel_(body, 'Empresa'),
        last4: lastFourAfter_(body, 'Cuenta de origen'),
        externalId: afterLabel_(body, 'Número de operación')
      };
    }
  },
  {
    bank: 'BCP', accountByCurrency: BCP_ACCOUNTS, sender: 'notificaciones@notificacionesbcp.com.pe',
    label: 'Transferencia a terceros',
    match: function (subject) { return /constancia de transferencia a terceros/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto transferido') || body);
      if (!amt) return null;
      var recipient = afterLabel_(body, 'Enviado a');
      var own = isOwnAccount_(recipient);
      return {
        type: own ? 'transfer' : 'expense', needsReview: !own,
        amount: amt.amount, currency: amt.currency, description: recipient,
        last4: lastFourAfter_(body, 'Desde'),
        externalId: afterLabel_(body, 'Número de operación')
      };
    }
  },
  // BCP to ANOTHER bank (e.g. to the owner's own Interbank account). Same shape as "a terceros", other
  // labels: the amount is under "Monto enviado" (a commission line follows, so "Total cobrado" is the real
  // debit), and "Desde" appears twice (intro sentence, then the data block), so the source account's last
  // four digits are read from the line pair "Desde *Clasica*" / "**** 0005" only.
  {
    bank: 'BCP', accountByCurrency: BCP_ACCOUNTS, sender: 'notificaciones@notificacionesbcp.com.pe',
    label: 'Transferencia a otros bancos',
    match: function (subject) { return /constancia de transferencia a otros bancos/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Total cobrado') || afterLabel_(body, 'Monto enviado') || body);
      if (!amt) return null;
      var recipient = afterLabel_(body, 'Enviado a');
      var own = !!recipient && isOwnNameWithInitial_(recipient);
      var from = body.match(/\n\s*\*?Desde\*?\s*\*?[^\n]*\n\s*\*{2,}\s*(\d{4})\b/);
      var fields = {
        type: own ? 'transfer' : 'expense', needsReview: !own,
        amount: amt.amount, currency: amt.currency, description: recipient,
        last4: from ? from[1] : null,
        externalId: afterLabel_(body, 'Número de operación')
      };
      // The person's own account at the other bank (2026-12-02, owner: a dollar transfer to his Sip account was filed to his Interbank
      // one by the "same place" habit): "Enviado a <name>" / "**** 1234" and "Banco destino Sip" say where it went.
      if (own) {
        var to = /Enviado a/i.test(body) ? lastFourAfter_(body, 'Enviado a') : null;
        if (to) fields.toLast4 = to;
        var toBank = afterLabel_(body, 'Banco destino');
        if (toBank) fields.toBankName = toBank;
        if (to || toBank) fields.toOwnAlways = true;
      }
      return fields;
    }
  },
  // Money RECEIVED by Yapeo on the BCP account ("Recibiste un yapeo de S/ 250.00 de <who>"). Built from a friend's forwarded copy
  // (2026-10-26). The email has "Monto recibido" and "Enviado por <who>" but NO operation number, so the entry's id is generated
  // from the message (computeEmailExternalId_). Always lands pending.
  {
    bank: 'BCP', rail: 'yape', accountByCurrency: BCP_ACCOUNTS, sender: 'notificaciones@notificacionesbcp.com.pe',
    label: 'Yapeo recibido',
    match: function (subject) { return /constancia de recepci.n de yapeo/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto recibido') || body);
      if (!amt) return null;
      var from = afterLabel_(body, 'Enviado por');
      if (!from) {   // the sentence wraps over two lines in the real email, so the label above is the reliable one
        var m = body.match(/recibiste un yapeo de\s*\*?\s*(?:S\/\.?|US\$|\$)\s*[\d,.]+\s*\*?\s+de\s+([^\r\n]+)/i);
        from = m ? cleanText_(m[1]).replace(/\.$/, '') : null;
      }
      return {
        type: 'income', needsReview: true,
        amount: amt.amount, currency: amt.currency, description: from ? 'Yape de ' + from : 'Yape recibido',
        last4: null,
        externalId: null
      };
    }
  },
  // EBANX is a payment processor many foreign shops use for Peruvian cards (the statement shows "EBN*<SHOP>"). The email names the card
  // by its last four digits ("Últimos dígitos tarjeta de crédito") but not the bank, so there is no `bank` on the rule (like the exchange
  // house) and the account is found by those digits among ALL the person's accounts (see the bank-less lookup in the entry builder);
  // if no single account has them it stays blank for review. The amount is "Valor final en <CUR>" (what was really charged). The shop is
  // read from the subject ("Pago confirmado del pedido BL123 de Adobe - Braintree" -> Adobe); the order number is the dedup id. If no
  // amount can be found the email is listed under "Bank emails I couldn't read" instead of guessed.
  {
    sender: 'payments@ebanx.com', house: 'EBANX',   // `house`: a name for "Your bank is ready" without being an account (listSupportedSenders)
    label: 'Pago confirmado (EBANX)',
    match: function (subject) { return /pago confirmado del pedido/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Valor final en [A-Z]{3}') || body);
      if (!amt) return null;
      var m = subject.match(/pedido\s+(\S+)\s+de\s+(.+)$/i);
      var shop = m ? cleanText_(m[2]).split(/\s+-\s+/)[0] : null;
      return {
        type: 'expense', needsReview: true,
        amount: amt.amount, currency: amt.currency, description: shop, merchant: shop,
        last4: (String(afterLabel_(body, 'Últimos dígitos tarjeta de crédito') || '').match(/\b(\d{4})\b/) || [])[1] || null,   // plain digits, not masked
        externalId: m ? 'ebanx-' + m[1] : null
      };
    }
  },
  // ---- Amazon.com shipment (owner's request, 2026-11-02) ----
  // Diners sends no e-mail for Amazon charges, so Amazon's own "Shipped …" e-mail is read instead. Amazon charges the card when it ships,
  // so this e-mail's day is the day the money left (the earlier "Ordered …" e-mail is not read). It names no card (the person pays Amazon
  // with several), so there is no `bank` and the account stays blank for review. When the card's bank ALSO e-mails the charge, the two are
  // one purchase: see amazonShipmentTwin_ below. An order shipped in several packages sends one e-mail per package, each with its own
  // Total, so the dedup id is the order number AND that total. English e-mails only (the only kind seen).
  // Amazon hides text-direction marks in its e-mails ("Order # <U+202B>112-…", "and <U+2066>5<U+2069> more items" in the subject, seen
  // in the owner's real mailbox 2026-11-03): without removing them the order number is not found and the bank-e-mail match never happens.
  {
    sender: 'shipment-tracking@amazon.com', house: 'Amazon', amazonShipment: true,
    label: 'Envío de Amazon.com',
    match: function (subject, body) { return /^\s*Shipped\b/i.test(stripDirectionMarks_(subject)) && /(?:^|\n)[ \t]*\*?Total\b/i.test(body); },
    extract: function (subject, body) {
      subject = stripDirectionMarks_(subject);
      body = stripDirectionMarks_(body);
      var total = body.match(/(?:^|\n)[ \t]*\*?Total\*?[ \t]*:?\s*([^\r\n]+)/i);
      var amt = amazonTotal_(total ? total[1] : null);
      if (!amt) return null;
      var order = body.match(/Order\s*#\s*([\d-]{10,})/i);
      var what = cleanText_(String(subject).replace(/^\s*Shipped\s*:?\s*/i, '').replace(/"/g, ''));
      return {
        type: 'expense', needsReview: true,
        amount: amt.amount, currency: amt.currency,
        description: 'Amazon' + (what ? ' - ' + what.slice(0, 60) : ''),
        merchant: 'Amazon',
        last4: null,
        externalId: order ? 'amazon-' + order[1] + '-' + amt.amount.toFixed(2) : null
      };
    }
  },
  // ---- Exchange house: one confirmation names BOTH sides of the exchange (CurrencyExchange.gs) ----
  // The sender is the exact address the e-mails really come from (a look-alike of a webmail domain, so it is matched whole, never by domain);
  // the rule also needs the "Enviaste" and "Recibirás" lines, so a spoofed or unrelated mail from that address matches nothing.
  // No `bank`: it is not an account the person holds, so More → Bank emails does not list it.
  {
    sender: 'no-reply@gmai.com', house: 'Cambio Mundial', exchange: true,
    label: 'Cambio de moneda (Cambio Mundial): confirmación de operación',
    match: function (subject, body) { return /confirmaci[oó]n de operaci[oó]n/i.test(subject) && /Enviaste:/i.test(body) && /Recibir[aá]s:/i.test(body); },
    extract: function () { return null; }   // two legs, not one entry: processExchangeEmail_ reads it
  },
  // "Your recent download with your Apple Account" (2026-11-22, found in the owner's "couldn't read" list): a security notice that an
  // app was downloaded on a new device. No money moves, so it is ignored on purpose (never an entry, never listed as unreadable).
  // Apple's English wording only: the one sample seen.
  {
    sender: 'no_reply@email.apple.com',
    label: 'Recent download notice — IGNORED, not a payment',
    match: function (subject) { return /your recent download with your apple account/i.test(subject); },
    skip: true
  },
  // "Cambios a tus suscripciones de Apple" (2026-12-15, found in the owner's "couldn't read" list): a plan changed (one subscription folded
  // into another), with the old and new prices listed but nothing charged. The renewal later sends its own "Recibo de Apple", which the
  // rule below reads, so this notice is ignored on purpose. English wording guessed from Apple's usual subject, Spanish from the sample.
  {
    sender: 'no_reply@email.apple.com',
    label: 'Subscription change notice — IGNORED, not a payment',
    match: function (subject) { return /cambios a tus suscripciones de apple|changes to your apple subscriptions/i.test(subject); },
    skip: true
  },
  // ---- Apple (subscription / App Store receipts) ----
  // The receipt itself names the card ("Visa •••• 3052"), so unlike most
  // rules the Payment Method is resolved by last4, not guessed. The order id
  // ("ID del pedido") is the dedup key — every renewal gets a fresh one.
  {
    bank: 'Interbank', sender: 'no_reply@email.apple.com',
    label: 'Recibo de Apple',
    match: function (subject) { return /recibo de apple|receipt from apple/i.test(subject); },
    extract: function (subject, body) {
      var totalMatch = body.match(/[\u2022*Xx]{2,}\s*\d{4}\s*\n+\s*((?:S\/\.?|US\$|\$)\s*[\d,]+(?:\.\d{1,2})?)/);
      var amt = extractAmount_(totalMatch ? totalMatch[1] : null);
      if (!amt) return null;
      // Item name = the line right after the Apple-account email line.
      var lines = body.split(/\r?\n/).map(cleanText_).filter(Boolean);
      var acct = lines.findIndex(function (l) { return /^Cuenta de Apple/i.test(l); });
      var emailIdx = -1;
      for (var i = acct + 1; acct !== -1 && i < lines.length && emailIdx === -1; i++) {
        if (/@/.test(lines[i])) emailIdx = i;
      }
      var item = emailIdx !== -1 && lines[emailIdx + 1] ? lines[emailIdx + 1] : 'Apple';
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: item, merchant: item,
        last4: extractLast4_(body.substring(body.search(/[\u2022*Xx]{2,}\s*\d{4}/)) || null),
        externalId: afterLabel_(body, 'ID del pedido')
      };
    }
  },
  // ---- DiDi (taxi/moto trips) ----
  // DiDi sends no card notification of its own and its receipt only says
  // "Credit / Debit Card", so trips are assigned to the Interbank credit
  // card (owner's choice) and always to Transport. The receipt has no
  // order id, so the dedup key is built from the trip date, total and
  // pickup/dropoff times (two same-price trips in a day still differ).
  {
    bank: 'Interbank', sender: 'didi@pe.didiglobal.com',
    label: 'Viaje DiDi',
    match: function (subject, body) { return /fare breakdown|thanks for riding/i.test(body); },
    extract: function (subject, body) {
      var totalMatch = body.match(/(?:^|\n)\s*\*?Total\*?\s+([^\n]+)/);
      var amt = extractAmount_(totalMatch ? totalMatch[1] : null);
      if (!amt) return null;
      var service = body.match(/thanks for riding with ([^\n*]+)/i);
      var dateLine = body.match(/[A-Za-z]{3}, \d{1,2} [A-Za-z]{3}, \d{4}/);
      var times = body.match(/\d{1,2}:\d{2}\s*[ap]m/gi) || [];
      // The pinned card is the OWNER's. On a friend's copy no card is guessed (2026-11-05): the bank's own e-mail, when there is one, is
      // joined to this receipt and names the card (EmailPairs.gs); otherwise the person picks it.
      var friend = isFriendCopy_();
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: 'DiDi' + (service ? ' ' + cleanText_(service[1]) : ''),
        merchant: 'DiDi', defaultCategory: 'Transport',
        last4: friend ? null : '3052', // Interbank Visa Infinite — pinned, see rule comment
        cardUnknown: friend,
        externalId: fallbackExternalId_('didi', dateLine ? dateLine[0] : '', amt.amount, times.join('-'))
      };
    }
  },
  // ---- Uber (ride receipts; UberRides.gs) ----
  // The receipt has the ride's price; the card's bank has what was charged, maybe in dollars. No `bank`: the receipt names the card by its
  // last four digits. The same address also sends notices that are not receipts ("how was your ride?"): the second rule ignores those.
  {
    sender: 'noreply@uber.com', house: 'Uber', uberReceipt: true,
    label: 'Viaje en Uber',
    match: function (subject, body) { 
      // By its subject, or (another wording or language) by a Total and the length of the ride. Never Uber Eats.
      return !/eats/i.test(subject) && !uberIsSummary_(body) && /(?:^|\n)[\s|*]*Total\b/i.test(body) &&
        (/votre course|tu viaje|your\b.*\btrip/i.test(subject) || /\d (?:km|kil[oó]m|miles|millas)/i.test(body));
    },
    extract: function (subject, body) {
      var f = uberReceiptFields_(body);
      if (!f) return null;
      // When it was asked for, how long it was, the card and the total. Sent again with another total (a tip), it is read and joins its ride
      // (uberSameRideAgain_).
      f.externalId = fallbackExternalId_('uber', f.uber.start, f.last4 || '', f.uber.length + '|' + (f.uber.paid === null ? '' : f.uber.paid) + '|' + f.amount);
      return f;
    }
  },
  { sender: 'noreply@uber.com', label: 'Uber (no es un recibo)', skip: true, match: function () { return true; } },
  // ---- Crecer Seguros (card-protection insurance, monthly boleta) ----
  // The e-invoice email names the product and the total but no card, so the
  // charge is pinned to the Diners credit card (owner's choice; it is the
  // only Payment Method under that bank, so no last4 is needed) and to the
  // "Credit card" category. The boleta number is the dedup key — each month
  // has a new one.
  {
    bank: 'Diners', sender: 'tucomprobante@crecerseguros.pe',
    label: 'Seguro protección de tarjetas',
    match: function (subject, body) { return /Monto Total/i.test(body); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto Total'));
      if (!amt) return null;
      var product = afterLabel_(body, 'Producto');
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: 'Crecer Seguros' + (product ? ' - ' + product.replace(/([a-z])([A-Z])/g, '$1 $2') : ''),
        merchant: 'Crecer Seguros', defaultCategory: 'Credit card', defaultCategoryAlt: 'Insurance',
        last4: null,
        externalId: afterLabel_(body, 'Número')
      };
    }
  },
  // ---- Yape ----
  {
    bank: 'Yape', rail: 'yape', accountByCurrency: BCP_ACCOUNTS, sender: 'notificaciones@yape.pe',
    label: 'Yapeo enviado',
    match: function (subject, body) { return /acabas de yapear/i.test(body); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto de yapeo') || body);
      if (!amt) return null;
      var recipient = afterLabel_(body, 'Nombre del Beneficiario');
      return {
        type: 'expense', needsReview: true,
        amount: amt.amount, currency: amt.currency, description: 'Yape a ' + recipient,
        last4: null,
        externalId: afterLabel_(body, 'de operación')
      };
    }
  },
  // A separate USD wallet ("Yape dólares"), a different email template
  // from the PEN one above — no "Monto de yapeo"/"Nombre del
  // Beneficiario" labels at all; the amount and recipient are embedded
  // inline in a sentence instead ("Yapeaste $10.11 a Mia Lo*. Has
  // hecho un yapeo con 'Yape dólares'."). Added from a real sample
  // (Yape_dolares.pdf) — matched on that exact quoted phrase, distinct
  // enough from the PEN rule's "acabas de yapear" body text that the two
  // can never both match the same email. extractAmount_ already reads
  // the currency from the $ sign itself (see the file header comment),
  // so this doesn't need to hardcode USD.
  {
    bank: 'Yape', rail: 'yape', accountByCurrency: BCP_ACCOUNTS, sender: 'notificaciones@yape.pe',
    label: 'Yapeo enviado (dólares)',
    match: function (subject, body) { return /yape\s*d[oó]lares/i.test(body); },
    extract: function (subject, body) {
      var amt = extractAmount_(body);
      if (!amt) return null;
      // Line breaks count as spaces and the name starts after the first word "a", so "US$ 10.11", a name on its own
      // line or no full stop still read (2026-12-06: the newer "comprobante por yapeo dólares" e-mails); the pack twin reads it the same way.
      var recipientMatch = body.replace(/\s+/g, ' ').match(/Yapeaste\s+.+?\s+a\s+(.+?)\.?\s*Has hecho/i);
      var recipient = recipientMatch ? cleanText_(recipientMatch[1]) : null;
      return {
        type: 'expense', needsReview: true,
        amount: amt.amount, currency: amt.currency,
        description: recipient ? ('Yape a ' + recipient) : 'Yape',
        last4: null,
        externalId: afterLabel_(body, 'de operación')
      };
    }
  },
  // ---- Diners ----
  {
    bank: 'Diners', sender: 'avisos@dinersenlinea.pe',
    label: 'Consumo',
    match: function () { return true; },
    extract: function (subject, body) {
      var amt = extractAmount_(body);
      if (!amt) return null;
      var merchantMatch = body.match(/en el comercio ([^\n]+?) por/i);
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: merchantMatch ? merchantMatch[1].trim() : null,
        merchant: merchantMatch ? merchantMatch[1].trim() : null,
        last4: null, // no card digits in this email; matched by bank alone
        externalId: null
      };
    }
  },
  {
    bank: 'Diners', sender: 'dinersenlinea@dinersclub.com.pe',
    label: 'Pago de tarjeta (transferencia interna)',
    cardIsDestination: true,
    match: function () { return true; },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto') || body);
      if (!amt) return null;
      return {
        type: 'transfer', amount: amt.amount, currency: amt.currency,
        description: 'Pago tarjeta Diners',
        last4: lastFourAfter_(body, 'Tarjeta'),
        externalId: afterLabel_(body, 'Operación:')
      };
    }
  },
  // ---- Interbank (card/account notifications) ----
  // Paying the Diners bill from the Interbank debit card produces TWO emails
  // for the one payment: this "consumo" (merchant "Diners Club") and Diners'
  // own "comprobante de pago" (the transfer rule below). Keep the Diners one
  // — it's the transfer, and counting this as an expense too would double it.
  {
    bank: 'Interbank', sender: 'servicioalcliente@netinterbank.com.pe',
    label: 'Consumo en "Diners Club" — IGNORED, duplicate of the Diners payment email',
    match: function (subject, body) {
      return /realizaste un consumo/i.test(subject) && /Comercio\s*:?\s*\*?\s*\r?\n?\s*Diners Club\s*(?:[\r\n]|Monto)/i.test(body);
    },
    skip: true,
    // Still never an entry, but it is the only e-mail that says which account paid the Diners bill (DinersPaidFrom.gs, 2026-11-26).
    dinersPaidFrom: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto') || body);
      return amt ? { amount: amt.amount, currency: amt.currency, last4: lastFourAfter_(body, 'Tarjeta') } : null;
    }
  },
  {
    bank: 'Interbank', sender: 'servicioalcliente@netinterbank.com.pe',
    label: 'Consumo',
    match: function (subject) { return /realizaste un consumo/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto') || body);
      if (!amt) return null;
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: afterLabel_(body, 'Comercio'),
        merchant: afterLabel_(body, 'Comercio'),
        last4: lastFourAfter_(body, 'Tarjeta'),   // the masked digits on the "Tarjeta: ****1234" line (2026-11-27; the title line also says "Tarjeta" and has none)
        // No digits (or digits of no account): the card's name in the subject ("...con tu Tarjeta Interbank Visa Infinite") picks the card (emailCardByName_).
        cardName: subjectCardName_(subject, 'tarjeta'),
        externalId: null
      };
    }
  },
  // A "Constancia de pago" that pays one of the person's OWN cards (owner, 2026-11-17): it names the card under "Tarjeta de crédito"
  // (or "Tarjeta de crédito pagada" when paid with a debit card) and has no "Empresa". It is a transfer: From = the account under
  // "Cuenta cargo" (blank when a debit card paid: "Tarjeta de cargo" names a card, not an account), To = the card with those last four
  // digits (`toLast4`, resolved in processOneMessage_; a card that is not one of the person's accounts stays an expense for review).
  // Checked on the owner's whole mailbox (2026-11-17): the "pagaste la deuda" e-mail never comes for the same payment, so no join.
  {
    bank: 'Interbank', sender: 'servicioalcliente@netinterbank.com.pe',
    label: 'Pago de tarjeta (Constancia)',
    // Paid with a debit card, the e-mail names no account: the person's one Interbank account in the payment's currency (owner, 2026-11-25).
    fromByCurrency: true,
    match: function (subject, body) {
      return /^constancia de pago$/i.test(subject.trim()) && /tarjeta de cr[eé]dito/i.test(body || '') && !/\bempresa\b/i.test(body || '');
    },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Moneda y monto') || body);
      if (!amt) return null;
      var toLast4 = extractAccountLast4_(body, 'Tarjeta de cr[eé]dito');
      if (!toLast4) return null;
      var byDebitCard = /tarjeta de cargo/i.test(body);
      var fields = {
        type: 'transfer', amount: amt.amount, currency: amt.currency,
        description: 'Pago tarjeta Interbank',
        last4: byDebitCard ? null : extractAccountLast4_(body, 'Cuenta cargo'),
        toLast4: toLast4,
        externalId: afterLabel_(body, 'Código de operación')
      };
      return fields;
    }
  },
  {
    bank: 'Interbank', sender: 'servicioalcliente@netinterbank.com.pe',
    label: 'Pago de servicios',
    // A bill payment always names the company ("Empresa"); a card payment is the rule above.
    match: function (subject, body) { return /^constancia de pago$/i.test(subject.trim()) && /\bempresa\b/i.test(body || ''); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Moneda y monto') || body);
      if (!amt) return null;
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: afterLabel_(body, 'Empresa'),
        merchant: afterLabel_(body, 'Empresa'),
        last4: extractAccountLast4_(body, 'Cuenta cargo'),
        externalId: afterLabel_(body, 'Código de operación')
      };
    }
  },
  {
    bank: 'Interbank', sender: 'servicioalcliente@netinterbank.com.pe',
    label: 'Transferencia',
    match: function (subject) { return /constancia de transferencia$/i.test(subject.trim()); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto y moneda') || body);
      if (!amt) return null;
      // Two layouts (2026-11-20, owner's transfer to Inteligo): "Cuenta a cargo" / "Cuenta destino", or "Cuenta cargo" / "Destinatario".
      var recipient = afterLabel_(body, 'Cuenta destino') || afterLabel_(body, 'Destinatario');
      var own = isOwnAccount_(recipient);
      var fields = {
        type: own ? 'transfer' : 'expense', needsReview: !own,
        amount: amt.amount, currency: amt.currency, description: recipient,
        last4: extractAccountLast4_(body, 'Cuenta a cargo') || extractAccountLast4_(body, 'Cuenta cargo'),
        externalId: afterLabel_(body, 'Código de operación')
      };
      // To the person's own account at another bank, named by its CCI: To = the account with those digits.
      var toLast4 = own ? (cciAccountLast4_(body, 'Cuenta destino') || cciAccountLast4_(body, 'Destinatario')) : null;
      if (toLast4) { fields.toLast4 = toLast4; fields.toOwnAlways = true; fields.toCci = cciLast4_(body, 'Cuenta destino') || cciLast4_(body, 'Destinatario'); }
      // No name, only a product + account number: maybe one of the person's own Interbank accounts (resolved in processOneMessage_).
      var ownMaybe = own ? null : interbankDestAccountLast4_(body, 'Cuenta destino');
      if (ownMaybe) fields.toIfOwnLast4 = ownMaybe;
      return fields;
    }
  },
  // "Solicitud de retiro sin tarjeta" (owner, 2026-11-28): the code to take cash out of a machine with no card. It is only the
  // REQUEST: Interbank sends no e-mail when the cash actually comes out, and a code never used just expires after 3 hours (checked on
  // the owner's whole mailbox: 4 requests, no confirmation ever). So it waits in Needs review as a withdrawal to the person's Cash
  // account (`toCash`), with a description saying it is not a confirmation: confirm it if the cash was taken, discard it if not.
  // Two layouts: "Cuenta a cargo" / "Monto y moneda" (2026) and "Cuenta cargo:" / "Moneda y monto a retirar:" (2025). "Retiro" says
  // who takes the cash: "Para mi" = cash in the person's pocket; anyone else = money given away, an expense with no To.
  {
    bank: 'Interbank', sender: 'servicioalcliente@netinterbank.com.pe',
    label: 'Retiro sin tarjeta (solicitud)',
    match: function (subject) { return /solicitud de retiro sin tarjeta/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto y moneda') || afterLabel_(body, 'Moneda y monto(?: a retirar)?') || '');
      if (!amt) return null;
      var who = body.match(/(?:^|\n)[ \t]*Retiro[ \t]*(?::[ \t]*|\r?\n\s*)([^\r\n]+)/i);
      var forMe = !who || /para m[ií]/i.test(who[1]);
      return {
        type: forMe ? 'transfer' : 'expense', needsReview: true,
        amount: amt.amount, currency: amt.currency,
        description: tr_(forMe ? 'desc.cardlessRequest' : 'desc.cardlessRequestOther'),
        last4: extractAccountLast4_(body, 'Cuenta a cargo') || extractAccountLast4_(body, 'Cuenta cargo'),
        toCash: forMe,
        externalId: null
      };
    }
  },
  // Plin is a payment rail, not an account: the money always leaves one of
  // the owner's Interbank savings accounts (IBK soles / IBK dolares), and
  // this email names it under "Cuenta cargo" ("Cuenta Simple / Soles /
  // 000 0000000000"). So it resolves like any other Interbank rule — by
  // the account's last four digits. (Until 2026-09-24 this rule pointed at
  // `bank: 'Plin'` so a payment wouldn't fall back to the Interbank credit
  // card; with real accounts registered, the account number does the job.)
  {
    bank: 'Interbank', sender: 'servicioalcliente@netinterbank.com.pe',
    label: 'Pago Plin',
    match: function (subject) { return /constancia de pago plin/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto y moneda') || body);
      if (!amt) return null;
      var recipient = afterLabel_(body, 'Destinatario');
      var own = isOwnAccount_(recipient);
      return {
        type: own ? 'transfer' : 'expense', needsReview: !own,
        amount: amt.amount, currency: amt.currency,
        description: own ? 'Plin (propio)' : 'Plin a ' + recipient,
        // "Constancia de Pago Plin TC" (Plin paid with the Interbank credit card) names the card under "Tarjeta cargo"
        // ("Tarjeta infinite 400000******0000") instead of "Cuenta cargo" (owner, 2026-11-12).
        last4: extractAccountLast4_(body, 'Cuenta cargo') || extractAccountLast4_(body, 'Tarjeta cargo'),
        externalId: afterLabel_(body, 'Código de operación')
      };
    }
  },
  // ---- Interbank (credit card bill payment — different sender) ----
  {
    bank: 'Interbank', sender: 'notificaciones@interbank.pe',
    label: 'Pago de deuda (transferencia interna)',
    cardIsDestination: true,
    match: function () { return true; },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto pagado') || body);
      if (!amt) return null;
      return {
        type: 'transfer', amount: amt.amount, currency: amt.currency,
        description: 'Pago tarjeta Interbank',
        last4: lastFourAfter_(body, 'Tarjeta de crédito'),
        externalId: afterLabel_(body, 'código de operación')
      };
    }
  },
  // ---- SIP (card notifications) ----
  {
    bank: 'SIP', sender: 'no-reply@servicioalcliente.sip.pe',
    label: 'Consumo',
    match: function (subject) { return /realizaste un consumo/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto') || body);
      if (!amt) return null;
      return {
        type: 'expense', amount: amt.amount, currency: amt.currency,
        description: afterLabel_(body, 'Establecimiento'),
        merchant: afterLabel_(body, 'Establecimiento'),
        last4: extractLast4_(afterLabel_(body, 'Tarjeta Titular') || body),
        externalId: null
      };
    }
  },
  {
    bank: 'SIP', sender: 'no-reply@servicioalcliente.sip.pe',
    label: 'Pago de tarjeta (transferencia interna) — canonical, dedup source',
    cardIsDestination: true,
    match: function (subject) { return /pago de tu tarjeta de cr.dito sip se realiz/i.test(subject); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto abonado') || body);
      if (!amt) return null;
      return {
        type: 'transfer', amount: amt.amount, currency: amt.currency,
        description: 'Pago tarjeta Sip',
        last4: null,
        // The account that paid ("Número de cuenta AhorraMás 00******1234", 2026-11-30): From.
        fromLast4: extractAccountLast4_(body, 'Número de cuenta'),
        externalId: afterLabel_(body, 'Número de operación')
      };
    }
  },
  // ---- SIP CTS (2026-11-20, found in the owner's "couldn't read" list) ----
  // "Constancia de Solicitud de Retiro CTS": money leaves the CTS account ("Cuenta de cargo") for one of the person's own accounts
  // ("Cuenta de destino"; Sip only pays a withdrawal into an account of the CTS holder), so it is a transfer, never an expense. The
  // amount ("Monto de retiro 1234.56") carries NO currency sign: soles unless the e-mail says dollars. Dated the day of the request
  // (the bank says the money can take up to 2 business days). A destination that is not one of the person's accounts keeps the
  // transfer with To blank (`toOwnAlways`) instead of turning it into an expense.
  {
    bank: 'SIP', sender: 'no-reply@servicioalcliente.sip.pe',
    label: 'Retiro CTS',
    match: function (subject) { return /solicitud de retiro (de )?cts/i.test(subject); },
    extract: function (subject, body) {
      var amt = sipCtsAmount_(afterLabel_(body, 'Monto de retiro'), body);
      if (!amt) return null;
      var request = afterLabel_(body, 'Número de solicitud');
      return {
        type: 'transfer', amount: amt.amount, currency: amt.currency,
        description: 'Retiro CTS',
        last4: extractAccountLast4_(body, 'Cuenta de cargo'),
        toLast4: extractAccountLast4_(body, 'Cuenta de destino'),
        toOwnAlways: true,
        externalId: request ? 'cts-' + request : null
      };
    }
  },
  // "Abono semestral CTS": the employer's deposit, but the e-mail names NO amount, so nothing can be recorded from it (the CTS
  // statement shows it). Ignored on purpose so it is not listed under "Bank emails I couldn't read".
  {
    bank: 'SIP', sender: 'no-reply@servicioalcliente.sip.pe',
    label: 'Abono semestral CTS — IGNORED, the e-mail has no amount',
    match: function (subject) { return /abono semestral (de )?cts/i.test(subject); },
    skip: true
  },
  // ---- SIP (account-level operations, one generic sender/subject) ----
  {
    bank: 'SIP', sender: 'no-reply@operaciones.agora.pe',
    label: 'Pago de tarjeta — IGNORED, duplicate of servicioalcliente.sip.pe version above',
    match: function (subject, body) { return /operaci.n realizada:\s*pago tarjeta/i.test(body); },
    skip: true
  },
  {
    bank: 'SIP', sender: 'no-reply@operaciones.agora.pe',
    label: 'Transferencia a otro banco',
    match: function (subject, body) { return /transferencia a otro banco/i.test(body); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto') || body);
      if (!amt) return null;
      var recipient = afterLabel_(body, 'Destino');
      var own = isOwnAccount_(recipient);
      // SIP names the account the money left only by its product name ("Origen: Cuenta Ahorramás Soles", no digits), and the person's
      // own account at the other bank by its CCI (2026-11-20, owner's 5,000 transfer to BCP landed with From and To blank).
      var fields = {
        type: own ? 'transfer' : 'expense', needsReview: !own,
        amount: amt.amount, currency: amt.currency, description: recipient,
        last4: null,
        externalId: afterLabel_(body, 'Nro. de Operación'),
        accountName: afterLabel_(body, 'Origen')
      };
      var toLast4 = own ? cciAccountLast4_(body, 'Destino') : null;
      if (toLast4) { fields.toLast4 = toLast4; fields.toOwnAlways = true; fields.toCci = cciLast4_(body, 'Destino'); }
      return fields;
    }
  },
  {
    bank: 'SIP', sender: 'no-reply@operaciones.agora.pe',
    label: 'Enviar a celular',
    match: function (subject, body) { return /enviar a celular/i.test(body); },
    extract: function (subject, body) {
      var amt = extractAmount_(afterLabel_(body, 'Monto') || body);
      if (!amt) return null;
      var recipient = afterLabel_(body, 'Enviado a');
      var own = isOwnAccount_(recipient);
      return {
        type: own ? 'transfer' : 'expense', needsReview: !own,
        amount: amt.amount, currency: amt.currency,
        description: own ? 'Envío a celular (propio)' : 'Envío a celular: ' + recipient,
        last4: null,
        externalId: afterLabel_(body, 'Nro. de Operación')
      };
    }
  }
];

// ---- Default category for auto-captured entries ----
// See CategoryGuess.gs — merchant history first, then Programmed items.

// Shared by capture (processOneMessage_) and the merchant backfill so both
// compute the exact same dedup fingerprint for a given email.
// An email with no operation number is identified by sender+date+amount+
// description AND its own Gmail message id (messageId, when known): two
// genuinely separate identical purchases on one day are two different emails
// and must be two entries (the "possible duplicate" warning flags the pair),
// while re-reading the SAME email still gives the same id. Callers without a
// message (the old merchant back-fill) get the older, message-less key.
function computeEmailExternalId_(sender, dateStr, fields, messageId) {
  return fields.externalId ||
    fallbackExternalId_(sender, dateStr, fields.amount, (fields.description || '') + (messageId ? '|' + messageId : ''));
}

/**
 * Confirms a pending entry. Shared by both the app's plain Confirm button
 * and the Telegram bot's Confirm tap. (It used to also teach the Category
 * Keywords sheet from the confirmed description; category guessing now
 * learns from confirmed entries' `merchant` directly — see
 * CategoryGuess.gs — so there's nothing to teach here.)
 *
 * Also closes a real gap found 2026-09-17: the split-entry UI's own
 * "100% to whoever paid, by default" logic (see saveEntrySplits in
 * Loans.gs) only ever ran from the frontend — the app's own entry-form
 * submit handler, and the Phase 5.7 "Split" popup. Neither the app's
 * plain Confirm button nor Telegram's ever called it, so a friend-paid
 * expense confirmed through either of those (e.g. after a Telegram
 * "paid by Ana" reply) silently got no loan at all, even though it
 * displayed "paid by Ana" — the debt just didn't exist anywhere. Now
 * every confirm path runs the same default. Skipped when a real split
 * already exists for this entry (e.g. from a Telegram "split ..." reply,
 * or the in-app Split popup already having called saveEntrySplits
 * itself) — saveEntrySplits replaces whatever's there from scratch, so
 * calling it again with an empty list here would silently wipe out a
 * split the owner just went to the trouble of setting up.
 */
function confirmEntryWithLearning_(entryId, opts) {
  var entry = (opts && opts.entry && String(opts.entry.id) === String(entryId)) ? opts.entry : getEntryById_(entryId);
  // Every confirmed entry has a category (the app's own Confirm enforces it
  // too); one without would show as uncategorised in every report.
  if (entry && entry.type !== 'investment' && !entry.category_id) {
    throw new Error(tr_('err.pickCategoryFirst'));
  }
  // The extra of a repayment of company and personal debts, still Personal: only after the person said so (CompanyCopy.gs).
  if (extraAsks_(entry) && !(opts && opts.personalYes)) throw new Error(tr_('extra.askFirst'));
  if (entry && entry.type === 'investment' && needsInvestmentCategory_(entry.category_id)) {
    setEntryField_(entryId, 'category_id', defaultInvestmentCategoryId_());
  }
  // An investment only counts once it says which platform it went to (the
  // per-platform totals and every report read that field).
  if (entry && entry.type === 'investment' && !entry.to_payment_method_id) {
    throw new Error(tr_('err.pickPlatformFirst'));
  }
  // No split: any debt the entry still made is cleared (a friend who paid keeps theirs). Skipped when there is nothing to clear, which
  // read Loans five times and Settlements twice on every confirm (speed, 2026-11-30): paid by the person and no debt from this entry.
  if (entry && entry.type === 'expense' && !getEntrySplits(entryId).length) {
    var hasDebt = getAllRows('Loans').some(function (l) { return String(l.entry_id || '') === String(entryId); });
    if (entry.paid_by !== 'me' || hasDebt) saveEntrySplits(entryId, []);
    else deleteEntryBill_(entryId);   // (what an empty split also does)
  }
  if (entry && entry.trip_id === TRIP_DECLINED_) setEntryField_(entryId, 'trip_id', '');   // see Trips.gs
  // A company copy: an expense or income confirmed with no company gets its one company (CompanyCopy.gs). Every Confirm comes
  // through here (one, several, Telegram), so no source escapes.
  companyDefaultOnConfirm_(entry, opts && (opts.personal || opts.personalYes));
  if (entry && String(entry.extra_ask || '') === '1') setEntryField_(entryId, 'extra_ask', 'done');   // the choice is made
  clearRepayIntent_(entry);   // confirmed as what it is: no longer a repayment waiting for its loans (RepayIntent.gs)
  markChargeWaitingOnConfirm_(entry);   // in a currency its card does not charge in: it joins "Charges to fill in" (Charges.gs)
  setEntryField_(entryId, 'status', 'confirmed');
}

// For More → Bank emails and the "this bank can't be read yet" notes: the address whose inbox is read (empty when e-mail
// reading is off or Google won't say) and the names of the banks that have a parsing rule.
// The address whose inbox is read. A friend's copy asks Google for a short list of permissions that does not include "see your
// own address", so Session.getEffectiveUser().getEmail() comes back EMPTY there; the read-only Gmail permission it does have can
// name the mailbox (the same getProfile call the installer already makes). Remembered once found: it never changes for a copy.
function mailboxAddress_() {
  var props = PropertiesService.getScriptProperties();
  var saved = props.getProperty('MAILBOX_ADDRESS');
  if (saved) return saved;
  var address = '';
  if (gmailUsesReadonly_()) {
    try { address = String(Gmail.Users.getProfile('me').emailAddress || ''); } catch (err) { address = ''; }
  }
  if (!address) {
    try { address = String(Session.getEffectiveUser().getEmail() || ''); } catch (err) { address = ''; }
  }
  if (address) props.setProperty('MAILBOX_ADDRESS', address);
  return address;
}

function getEmailInfo_() {
  var address = featureOn_('gmail') ? mailboxAddress_() : '';
  var seen = {};
  emailRules_().forEach(function (r) { if (r.bank) seen[r.bank] = true; });
  var settings = getSettingsMap();
  // `seen`: the day of the newest e-mail read for each bank ({} until the first one arrives); `since`: when the welcome questions were
  // answered (epoch milliseconds, '' on older copies). The app uses both to tick each bank and to say "no e-mail from X yet".
  // `health`: is the scan working (EmailHealth.gs); null while e-mail reading is off so the app never warns about it.
  return { address: address, banks: Object.keys(seen), seen: bankMailSeenMap_(settings), since: String(settings.onboarded_at || ''),
    health: featureOn_('gmail') ? emailHealthForApp_() : null,
    rulePack: rulePackStatus_(),
    forwardFrom: forwardListed_(settings),   // the person's other addresses: their forwards are not marked "Forwarded by" (ForwardedEmail.gs)
    outlookPending: outlookPending_(),
    outlook: outlookForApp_(),   // the connected Outlook mailbox and how it is doing (OutlookMail.gs); null = none
    forwardSeen: forwardSeenMap_(settings),   // per other address: when it was listed and the newest bank e-mail that came through it
    coverage: bankCoverage_(settings) };   // per bank: the kinds its rules read + the day each last arrived (BankCoverage.gs)
}

// Settings `bank_mail_seen` = JSON {bank: 'yyyy-mm-dd'}: the day of the newest e-mail that became an entry, per bank. It is JSON on
// purpose: a bare date in a Settings cell would be turned into a date by Sheets (see the text-date trap in the specs).
function bankMailSeenMap_(settings) {
  try {
    var map = JSON.parse(String((settings || getSettingsMap()).bank_mail_seen || '{}'));
    return (map && typeof map === 'object') ? map : {};
  } catch (err) { return {}; }
}

function noteBankMailSeen_(bank, dateStr) {
  if (!bank || !dateStr) return;
  var map = bankMailSeenMap_();
  if (map[bank] && String(map[bank]) >= String(dateStr)) return;   // only a newer day changes anything (each change bumps the sheet cache)
  map[bank] = String(dateStr);
  setSetting_('bank_mail_seen', JSON.stringify(map));
}

function uniqueSenders_() {
  var seen = {};
  emailRules_().forEach(function (r) { seen[r.sender] = true; });
  // Uber's receipts last: a receipt is matched to the banks' e-mails of its ride, which come first (UberRides.gs).
  return Object.keys(seen).sort(function (a, b) { return (a === UBER_SENDER_ ? 1 : 0) - (b === UBER_SENDER_ ? 1 : 0); });
}

/**
 * opts (all optional, used by the one-off back-check route):
 *   days    — how far back to search (default 3, the normal 15-minute scan)
 *   senders — only these sender addresses (default: every rule's sender)
 * Safe to run over old mail: anything already in Entries is skipped by its
 * external_id, whatever the "processed" label says.
 */
function processEmails(opts) {
  opts = opts || {};
  var results = { created: 0, skipped: 0, duplicates: 0, unparsed: 0, errors: 0, unparsedSubjects: [] };
  if (!featureOn_('gmail')) return results;   // reading e-mail was not approved for this copy: nothing to do

  // What reading an e-mail needs (every entry's reference, banks, accounts, category guessing) is gathered only when the first
  // e-mail that needs reading turns up: most checks find nothing new, and gathering it read the entries sheet several times
  // on every app open (speed audit 2026-12-16, finding 1). Once gathered it is kept for the rest of the run.
  var mc = mailContext_();
  var senders = opts.senders || uniqueSenders_();
  uberReceiptsSince_();   // from the first check on (UberRides.gs)
  EXCHANGE_HOUSES_MEMO_ = null;   // learned from the entries as they are NOW (CurrencyExchange.gs)
  OTHER_MAILBOX_RUN_ = {};   // the same for one e-mail present in two mailboxes (OutlookMail.gs)
  MAIL_REPEATS_RUN_ = {};   // this run's bank e-mails, for spotting one sent twice (MailRepeats.gs)
  EXCHANGE_HOUSE_LEGS_MEMO_ = null;
  // Per-email memory (the "Processed Emails" tab): the one-off back-check
  // (opts.days) deliberately re-reads everything, so it skips it.
  var tracking = !opts.days;
  UNREAD_LOGGING_ = tracking;
  if (tracking) forgetMailReadByOldDecoder_();
  var handled = tracking ? loadProcessedEmailIds_() : {};
  // A back-check re-reads old mail, which overlaps entries typed or imported long ago under other reference numbers
  // (EmailCoverage.gs): such an e-mail is listed in the result, not created. `includeOverlaps: true` turns that off.
  BACKCHECK_OVERLAPS_ = (!tracking && !opts.includeOverlaps) ? buildEntryOverlapIndex_() : null;
  if (BACKCHECK_OVERLAPS_) { results.overlaps = 0; results.mayAlreadyBeIn = []; }
  // A catch-up (MailCatchup.gs) re-reads old mail for ONE new pack rule only: every other kind was already decided (an entry the person
  // discarded must not come back).
  ONLY_PACK_IDS_ = !tracking && opts.onlyPackIds ? opts.onlyPackIds : null;

  try {
    processSenders_(senders, opts, tracking, handled, results, mc);
    // Interbank "Constancia de pago" PDFs (money received), from the bank or sent to himself (PaymentNotice.gs).
    if (!opts.senders || opts.senders.indexOf(PAYMENT_NOTICE_SENDER_) >= 0) {
      processPaymentNotices_(opts.days || emailLookbackDays_(), tracking, handled, results, mc);
    }
    // Bank e-mails the person forwarded to this Gmail, from another address or sent again later (ForwardedEmail.gs). Normal scan only.
    if (tracking && !opts.senders) {
      try { processForwardedEmails_(emailLookbackDays_(), handled, results, mc); }
      catch (err) { console.error('processForwardedEmails_: ' + err); }
      processOutlook_(handled, results, mc);   // the person's connected Outlook mailbox, if any (OutlookMail.gs)
    }
  } finally {
    BACKCHECK_OVERLAPS_ = null;
    ONLY_PACK_IDS_ = null;
  }
  // Once per copy: fill in which kinds of bank e-mail already arrived before the per-kind days existed (BankCoverage.gs).
  if (tracking && !opts.senders && !PropertiesService.getScriptProperties().getProperty(BANK_KINDS_BACKFILL_PROPERTY_)) {
    try { backfillBankKindDaysOnce_(senders, mc.get().ids); } catch (err) { console.error('backfillBankKindDaysOnce_: ' + err); }
  }
  // "Couldn't read" rows whose e-mail a rule now reads, found by opening it (ManualGaps.gs, 2026-12-15).
  if (tracking && !opts.senders) { try { recheckUnreadRows_(); } catch (err) { console.error('recheckUnreadRows_: ' + err); } }

  Logger.log('processEmails: ' + JSON.stringify(results));
  botAmountsNow_();   // WhatsApp: waiting transactions whose amount these e-mails changed (TelegramButtons.gs)
  return results;
}

var BACKCHECK_OVERLAPS_ = null;   // set only while a back-check runs
var ONLY_PACK_IDS_ = null;   // set only while a catch-up runs: the pack rules it may use

// The run's reading context, built on first use: { ids (every external_id already in Entries), banks, paymentMethods, guessCtx }.
function mailContext_() {
  var built = null;
  return {
    get: function () {
      if (built) return built;
      var ids = {};
      getAllRows('Entries').forEach(function (e) {
        if (e.external_id) ids[e.external_id] = true;
        var joinedId = emailPairJoinedId_(e.email_pair);   // the second e-mail of a joined pair (EmailPairs.gs) is already in
        if (joinedId) ids[joinedId] = true;
        var applePayId = applePayJoinedId_(e[APPLE_PAY_COLUMN_]);   // a bank e-mail already joined into an Apple Pay entry (ApplePay.gs)
        if (applePayId) ids[applePayId] = true;
        uberRideIds_(e).forEach(function (id) { ids[id] = true; });   // the receipt and the other notice of an Uber ride (UberRides.gs)
      });
      ensureEntriesMerchantColumn_();
      ensureEntriesToPaymentMethodColumn_();
      var guessCtx = buildGuessContext_();
      guessCtx.payee = { hist: buildPayeeHistory_(), lookups: payeeLookups_() };   // PayeeGuess.gs: same place, same treatment
      built = {
        ids: ids,
        banks: getAllRows('Banks'),
        paymentMethods: withoutPracticeAccounts_(getAllRows('Payment Methods')),   // the first-use practice's account never receives an e-mail
        guessCtx: guessCtx
      };
      return built;
    }
  };
}

function mailIsFrom_(message, sender) {
  return forwardAddressOf_(message.getFrom()) === String(sender).trim().toLowerCase();
}

function processSenders_(senders, opts, tracking, handled, results, mc) {
  // The normal scan looks back to just before the last good scan (3–30 days, EmailHealth.gs), so an outage loses no e-mail.
  var days = opts.days || emailLookbackDays_();
  senders.forEach(function (sender) {
    gmailSearchMessages_('from:' + sender + ' newer_than:' + days + 'd').forEach(function (message) {
      var messageId = String(message.getId());
      if (tracking && handled[messageId]) return;
      // Gmail's "from:" also finds the words in a sender's NAME ("bank@bank.pe" <someone@else.com>): only the real address counts, as in
      // the Outlook reader (testers, 2026-12-29). Forwarded e-mails are read apart (ForwardedEmail.gs).
      if (!mailIsFrom_(message, sender)) return;
      // One bad email must not block the rest of the run, and is NOT marked
      // handled, so the next run retries it (the duplicate check keeps
      // already-written entries from doubling).
      try {
        var c = mc.get();
        processOneMessage_(message, sender, results, c.ids, c.banks, c.paymentMethods, c.guessCtx);
        if (tracking) { recordProcessedEmail_(messageId); handled[messageId] = true; }
      } catch (err) {
        if (!(err && err.busy)) results.errors++;   // busy: read again next time, nothing failed
        console.error('processOneMessage_ (' + sender + '): ' + err);
      }
    });
  });
}

// ---- Per-email memory (sheet "Processed Emails") ----

function ensureProcessedEmailsSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSheetByName('Processed Emails')) return;
  var sheet = ss.insertSheet('Processed Emails');
  var headers = TABLE_DEFINITIONS['Processed Emails'];
  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange.setFontWeight('bold');
  sheet.setFrozenRows(1);
  // Gmail ids are hex strings; Sheets would turn some (all digits, or like
  // "123e45") into numbers.
  sheet.getRange(1, 1, sheet.getMaxRows(), 2).setNumberFormat('@');
}

function recordProcessedEmail_(messageId) {
  appendRowObject('Processed Emails', { message_id: messageId, processed_at: nowTimestamp_() });
}

// Once, on a friend's copy: until the byte-list fix (GmailReader.gs gmailDecodePartData_) every e-mail it read was either refused or decoded
// into nonsense that matched no rule, and was then written down as "handled" — so a real bank e-mail would never be looked at again.
// Such a copy has never made an e-mail entry, so its list of handled e-mails is wiped once and the next scan reads the last 3 days afresh
// (anything already in Entries is still skipped by its external_id). A copy that HAS e-mail entries read fine, and is left alone.
function forgetMailReadByOldDecoder_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('MAIL_REREAD_BYTES_FIX')) return;
  props.setProperty('MAIL_REREAD_BYTES_FIX', '1');
  if (!isFriendCopy_()) return;
  if (getAllRows('Entries').some(function (e) { return e.source === 'email'; })) return;
  ensureProcessedEmailsSheet_();
  deleteRowsWhere_('Processed Emails', function () { return true; });
}

// message id -> true for every email already handled. Also tidies up old rows.
function loadProcessedEmailIds_() {
  ensureProcessedEmailsSheet_();
  var rows = getAllRows('Processed Emails');

  if (rows.length > 300) {
    var cutoff = Utilities.formatDate(new Date(Date.now() - 14 * 86400000), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss");
    deleteRowsWhere_('Processed Emails', function (r) { return String(r.processed_at) < cutoff; });
    rows = getAllRows('Processed Emails');
  }

  var handled = {};
  rows.forEach(function (r) { handled[String(r.message_id)] = true; });
  return handled;
}

// The rules that match an e-mail, in order, and the first of them that can READ it. The first match decides what the e-mail IS (an ignore rule or an
// exchange house's confirmation ends it there). But when that rule matches and still cannot extract the fields (a bank changed its wording), the
// next matching rule gets its chance: a pack rule can repair what a code rule can no longer read, and a migrated bank's code rule is the fallback of
// its pack twin (RulePack.gs). Returns { rule, fields }: the rule that read it, or the first match with fields null when none could.
function readEmailWithRules_(sender, subject, body) {
  var matching = emailRules_().filter(function (r) { return r.sender === sender && r.match(subject, body); });
  var first = matching[0] || null;
  if (!first || first.skip || first.exchange) return { rule: first, fields: null };
  for (var i = 0; i < matching.length; i++) {
    var r = matching[i];
    if (r.skip || r.exchange) continue;
    var fields = r.extract(subject, body);
    if (fields) return { rule: r, fields: fields };
  }
  return { rule: first, fields: null };
}

// A name read from an e-mail, never longer than a name can be (an e-mail with an odd layout gave a whole paragraph).
var MAIL_NAME_MAX_ = 120;
function mailName_(text) {
  var letters = Array.from(String(text || ''));   // (whole letters: an emoji is never cut in two)
  return letters.length > MAIL_NAME_MAX_ ? letters.slice(0, MAIL_NAME_MAX_ - 1).join('').trim() + '…' : letters.join('');
}

function processOneMessage_(message, sender, results, existingExternalIds, banks, paymentMethods, guessCtx) {
  var subject = message.getSubject();
  // Gmail once handed over an EMPTY subject for a normal BCP purchase e-mail (2026-11-21, owner's copy): no rule could match it, and it
  // landed in "Bank emails I couldn't read" as a row with no wording. Gmail is asked once more, the other way (GmailApp, whichever reader
  // made the scan); a forwarded copy (its own subject is kept) or a message Gmail cannot find keeps what it had.
  if (!String(subject || '').trim() && !message.forwardedBy) {
    try { subject = GmailApp.getMessageById(message.getId()).getSubject() || subject; } catch (e) { /* keep the empty subject */ }
  }
  var body = message.getPlainBody();
  var foreign = forwardIsForeign_(message);   // someone else's forward: its names are not the person's (ForwardedEmail.gs)
  if (!foreign) learnOwnNameFromMail_(message, sender);
  var tz = personTz_();
  var dateStr = Utilities.formatDate(message.getDate(), tz, 'yyyy-MM-dd');
  // The email's own timestamp, not "now" — automation runs on a delay
  // (up to 15 min), so this is closer to when the transaction actually
  // happened and is what same-day entries sort by.
  var createdAt = Utilities.formatDate(message.getDate(), tz, "yyyy-MM-dd'T'HH:mm:ss");

  try { noteForwardSeen_(message, dateStr); } catch (err) { console.error('noteForwardSeen_: ' + err); }   // ForwardedEmail.gs

  var read = readEmailWithRules_(sender, subject, body);
  var rule = read.rule;

  if (!rule) logUnreadEmail_(sender, subject, 'no_rule', dateStr, message);   // ManualGaps.gs; a rule with skip:true is a deliberate ignore, not logged
  if (rule && rule.skip && rule.dinersPaidFrom && UNREAD_LOGGING_) {
    try { dinersPaidFromBankEmail_(rule, rule.dinersPaidFrom(subject, body), createdAt, banks, paymentMethods, 'Diners'); }
    catch (err) { console.error('dinersPaidFromBankEmail_: ' + err); }
  }
  if (!rule || rule.skip) { results.skipped++; return; }
  if (ONLY_PACK_IDS_ && ONLY_PACK_IDS_.indexOf(rule.packId) === -1) { results.skipped++; return; }

  if (rule.exchange) {
    // An exchange house's confirmation: up to two legs, matched against what a bank e-mail already made (CurrencyExchange.gs).
    if (processExchangeEmail_(rule, message, sender, dateStr, createdAt, results, existingExternalIds) === -1) {
      logUnreadEmail_(sender, subject, 'unreadable', dateStr, message);
      results.skipped++;
      results.unparsed++;
      results.unparsedSubjects.push(String(subject || '').slice(0, 60));
    }
    return;
  }

  var fields = read.fields;
  if (!fields) {
    logUnreadEmail_(sender, subject, 'unreadable', dateStr, message);
    // The rule matched but the amount/details couldn't be read — most
    // likely the bank changed its wording. Counted separately so the
    // owner is told (see runAutomation) instead of it vanishing.
    results.skipped++;
    results.unparsed++;
    results.unparsedSubjects.push(String(subject || '').slice(0, 60));
    return;
  }

  // A payment to an exchange house is one leg of a currency exchange, not spending (CurrencyExchange.gs): it lands as a
  // one-sided transfer, and the review card offers "Currency exchange" to add the leg that arrived.
  if (fields.type === 'expense' && fields.description && exchangeHouseIn_(fields.description)) {
    fields.description = tr_('desc.exchangeHouse', { name: fields.description });
    fields.type = 'transfer';
    fields.merchant = '';
    fields.exchangeLeg = true;
  }

  // A purchase's shop without the payment company that took the card ("IZI*LA BRASA NORTE" -> "LA BRASA NORTE", CategoryGuess.gs),
  // for every bank and the rule pack alike (2026-12-20).
  if (fields.type === 'expense') {
    if (fields.description) fields.description = tidyShopName_(fields.description);
    if (fields.merchant) fields.merchant = tidyShopName_(fields.merchant);
  }

  // A purchase whose shop is a card company (any bank's e-mail, the rule pack's `cardPayments`): it is the payment of that card, which the card
  // company's own e-mail makes; this one only says which account paid (CardPayments.gs, DinersPaidFrom.gs).
  var cardPaidBank = cardPaymentBankFor_(rule, fields, banks, paymentMethods);
  if (cardPaidBank) {
    if (UNREAD_LOGGING_) {
      try { dinersPaidFromBankEmail_(rule, fields, createdAt, banks, paymentMethods, cardPaidBank); }
      catch (err) { console.error('dinersPaidFromBankEmail_: ' + err); }
    }
    results.skipped++;
    return;
  }

  // An Uber ride (UberRides.gs): its receipt, or a bank's e-mail for it. A receipt's day is the day the ride was asked for.
  var ride = uberRideOf_(rule, fields, body, createdAt);
  if (ride && ride.r === 'receipt') {
    if (message.getDate().getTime() < uberReceiptsSince_()) { results.skipped++; return; }
    if (ride.s) dateStr = ride.s.slice(0, 10);
    fields.externalId = fields.externalId + '-' + dateStr;
  }

  var externalId = computeEmailExternalId_(sender, dateStr, fields, message.getId());

  // The bank sent the same e-mail again a few minutes later (rule pack `repeats`, MailRepeats.gs): one charge, one entry.
  if (isMailRepeat_(rule, fields, message.getId(), createdAt)) { results.duplicates++; return; }
  if (existingExternalIds[externalId]) { results.duplicates++; return; }
  if (isOtherMailboxCopy_(sender, fields, message.getId(), createdAt)) { results.duplicates++; return; }   // OutlookMail.gs
  if (BACKCHECK_OVERLAPS_) {
    var twin = takeOverlap_(BACKCHECK_OVERLAPS_, fields.currency, fields.amount, dateStr);
    if (twin) {
      results.overlaps++;
      if (results.mayAlreadyBeIn.length < 200) {
        results.mayAlreadyBeIn.push({ date: dateStr, amount: fields.amount, currency: fields.currency, description: String(fields.description || '').slice(0, 40), matches: twin.source + ' ' + twin.type });
      }
      return;
    }
  }
  existingExternalIds[externalId] = true;

  var paymentMethod = emailAccountFor_(rule, fields, banks, paymentMethods);

  // Interbank names an own-account transfer by the destination's account number, not the person (`toIfOwnLast4`, 2026-11-23): when
  // exactly one of the person's other non-card accounts at that bank has those digits, it is a transfer to it (no category).
  // Anything else stays the expense waiting in Needs review.
  var ownDest = emailOwnDestination_(rule, fields, banks, paymentMethods, paymentMethod);
  if (ownDest) { fields.type = 'transfer'; fields.needsReview = false; }

  // The exchange house's own confirmation may already have made this "left" leg (it names both sides): then this e-mail only
  // tells which account paid, and a second leg would count the exchange twice.
  if (fields.exchangeLeg) {
    var leftTwin = findExchangeLegTwin_(getAllRows('Entries'), 'out', fields.currency, fields.amount, dateStr, exchangeCodeKey_(fields.externalId), 'bank');
    if (leftTwin) {
      if (paymentMethod && !leftTwin.payment_method_id) updateRowFields_('Entries', leftTwin.id, { payment_method_id: paymentMethod.id });
      results.duplicates++;
      return;
    }
  }

  // The exchange house's own e-mail already made this "left" leg, and the bank names the house by its legal name: same operation code,
  // currency and amount. This e-mail only tells which account paid.
  if (!fields.exchangeLeg && fields.type === 'expense' && fields.externalId) {
    var houseLeg = exchangeHouseLegByCode_(fields);
    if (houseLeg) {
      if (paymentMethod && !houseLeg.payment_method_id) { updateRowFields_('Entries', houseLeg.id, { payment_method_id: paymentMethod.id }); houseLeg.payment_method_id = paymentMethod.id; }
      results.duplicates++;
      return;
    }
  }

  // An Amazon shipment and the card's own e-mail for its charge are ONE purchase: whichever arrives second makes no entry, and a bank
  // e-mail tells the shipment which card paid.
  var amazonTwin = fields.type === 'expense' ? amazonShipmentTwin_(rule, fields, dateStr, paymentMethod) : null;
  if (amazonTwin) {
    if (!rule.amazonShipment && paymentMethod && !amazonTwin.payment_method_id) updateRowFields_('Entries', amazonTwin.id, { payment_method_id: paymentMethod.id });
    results.duplicates++;
    return;
  }

  // The same purchase paid with Apple Pay may already be waiting from the iPhone's shortcut (ApplePay.gs): this e-mail only tells
  // which account paid, and no second entry is made.
  var applePayTwin = rule.bank ? findApplePayTwin_(fields, createdAt, paymentMethod) : null;
  // Paid in another currency (colones), charged in the card's (dollars): this e-mail is that payment's charge (ApplePay.gs).
  var applePayForeign = !applePayTwin && rule.bank && !rule.cardIsDestination ? findApplePayForeignTwin_(fields, createdAt, paymentMethod) : null;
  if (applePayForeign) joinApplePayForeignTwin_(applePayForeign, fields, externalId, paymentMethod);
  if (applePayTwin) joinApplePayTwin_(applePayTwin, externalId, rule.cardIsDestination ? null : paymentMethod);
  if (applePayTwin || applePayForeign) {
    results.duplicates++;
    results.joined = (results.joined || 0) + 1;
    try { noteBankMailSeen_(rule.bank, dateStr); } catch (err) { console.error('noteBankMailSeen_: ' + err); }
    try { noteBankKindSeen_(rule, dateStr); } catch (err) { console.error('noteBankKindSeen_: ' + err); }
    return;
  }

  var guess = guessCategoryForEmail_(fields, dateStr, guessCtx);

  // A shop's receipt and a bank's e-mail for the same charge are ONE entry (EmailPairs.gs): the second to arrive joins the first, silently.
  var pairRole = emailPairRole_(rule, fields);
  // The bank's side of a paired shop names it its own way: no history under that name, the shop's own history instead.
  if (pairRole && pairRole.role === 'bank' && !guess.categoryId) guess = guessFromPairHistory_(pairRole.pair.id, guessCtx) || guess;
  if (pairRole) {
    var pairPartner = findEmailPairPartner_(pairRole, fields, createdAt);
    if (pairPartner) {
      joinEmailPair_(pairPartner, pairRole, fields, externalId, dateStr, paymentMethod, guess.categoryId);
      results.duplicates++;
      results.joined = (results.joined || 0) + 1;
      try { noteBankMailSeen_(rule.bank, dateStr); } catch (err) { console.error('noteBankMailSeen_: ' + err); }
      try { noteBankKindSeen_(rule, dateStr); } catch (err) { console.error('noteBankKindSeen_: ' + err); }
      return;
    }
  }

  if (ride) {
    if (ride.r === 'bank' && !guess.categoryId) guess = guessFromPairHistory_('uber', guessCtx) || guess;
    if (joinUberRide_({ ride: ride, amount: fields.amount, currency: fields.currency, date: dateStr, externalId: externalId, pmId: paymentMethod ? paymentMethod.id : '', categoryId: guess.categoryId })) {
      results.duplicates++;
      results.joined = (results.joined || 0) + 1;
      try { noteBankMailSeen_(rule.bank, dateStr); } catch (err) { console.error('noteBankMailSeen_: ' + err); }
      try { noteBankKindSeen_(rule, dateStr); } catch (err) { console.error('noteBankKindSeen_: ' + err); }
      return;
    }
  }

  fields.description = mailName_(fields.description);
  fields.merchant = mailName_(fields.merchant);
  var entry = {
    id: Utilities.getUuid(),
    type: fields.type,
    date: dateStr,
    amount: fields.amount,
    currency: fields.currency,
    category_id: guess.categoryId,
    description: fields.description,
    payment_method_id: paymentMethod ? paymentMethod.id : '',
    paid_by: 'me',
    status: 'pending',
    source: 'email',
    external_id: externalId,
    import_batch_id: '',
    created_at: createdAt,
    // The name the bank's e-mail gave, kept for good (a rename of the entry never touches it): a place without a merchant
    // (a transfer, "Yape a Ana Lo*") is filed under its description, the key PayeeGuess.gs / CategoryFollow.gs read.
    merchant: normalizeMerchant_(fields.merchant) || normalizeMerchant_(fields.description)
  };

  // A rule that names the destination card by its digits (`toLast4`, Interbank "Constancia de pago" of a card): To = the person's account
  // with those digits. None (another person's card, or a card not in the app) = it is not a transfer between own accounts: it stays an
  // expense, waiting in Needs review like everything automated.
  if (fields.toLast4) {
    var destBank = banks.find(function (b) { return b.name === rule.bank; });
    var notFrom = paymentMethods.filter(function (pm) { return !paymentMethod || pm.id !== paymentMethod.id; });
    // A CCI in the e-mail: the account whose interbank code the person typed ends that way comes first, at any bank (AccountCci.gs).
    var byCci = fields.toCci ? pmByCci_(notFrom, fields.toCci) : null;
    var dests = byCci ? [byCci] : pmsWithLast4_(notFrom, fields.toLast4,
      destBank ? { bankId: destBank.id } : {});   // (a replaced card's old digits too, same bank only: AccountMove.gs)
    if (!dests.length && fields.toOwnAlways && fields.toCci) {   // a bank whose CCI ends with the account number itself (AhorraMás)
      var byEnding = pmByCciEnding_(notFrom, fields.toCci, fields.currency);
      if (byEnding) dests = [byEnding];
    }
    if (dests.length === 1) { ensureEntriesToPaymentMethodColumn_(); entry.to_payment_method_id = dests[0].id; }
    else if (fields.toOwnAlways) { /* always one of the person's own accounts: stays a transfer, To left blank for review */ }
    else { entry.type = 'expense'; entry.description = 'Pago de tarjeta …' + fields.toLast4; }
  }
  if (ownDest) { ensureEntriesToPaymentMethodColumn_(); entry.to_payment_method_id = ownDest.id; }
  // The e-mail names the destination BANK (BCP "Banco destino Sip", 2026-12-02) and the digits found no account: the person's one
  // account there (not a card, not an investment) that holds the transfer's currency; none or several = To stays blank for review.
  if (fields.toBankName && fields.toOwnAlways && !entry.to_payment_method_id) {
    var toBankKey = String(fields.toBankName).trim().toLowerCase();
    var toBankRow = banks.find(function (b) { return String(b.name || '').trim().toLowerCase() === toBankKey; });
    if (toBankRow) {
      var atToBank = paymentMethods.filter(function (pm) { return pm.bank_id === toBankRow.id && (!paymentMethod || pm.id !== paymentMethod.id); });
      var byCurrency = emailAccountByCurrency_(fields.currency, atToBank);
      if (byCurrency) { ensureEntriesToPaymentMethodColumn_(); entry.to_payment_method_id = byCurrency.id; }
    }
  }
  // A cash withdrawal (`toCash`): To = the person's built-in Cash account, when it exists.
  if (fields.toCash) {
    var cashId = cashAccountId_();
    if (cashId && paymentMethods.some(function (pm) { return String(pm.id) === cashId; })) { ensureEntriesToPaymentMethodColumn_(); entry.to_payment_method_id = cashId; }
  }

  // A card-bill-payment email comes from the CARD's bank and names the
  // card, but the money left some other account of the owner's — so the
  // card it matched is where the money went (To), and From is left blank
  // for the owner to pick (Telegram: "from Plin"; in-app: From picker).
  if (rule.cardIsDestination && paymentMethod) {
    entry.to_payment_method_id = paymentMethod.id;
    entry.payment_method_id = '';
  }
  // ...unless the e-mail says which account paid (`fromLast4`, Sip 2026-11-30): From = the one account of the person with those digits.
  if (rule.cardIsDestination && fields.fromLast4 && !entry.payment_method_id) {
    var payers = pmsWithLast4_(paymentMethods.filter(function (pm) { return !paymentMethod || pm.id !== paymentMethod.id; }), fields.fromLast4, {});
    if (payers.length === 1) entry.payment_method_id = payers[0].id;
  }
  // A card bill payment (Diners, or any card in the pack's `cardPayments`): the paying bank's own e-mail for it may already have come and
  // said which account paid (DinersPaidFrom.gs, CardPayments.gs).
  if (rule.cardIsDestination && cardPaymentBanks_().indexOf(rulePackFold_(rule.bank)) >= 0 && !entry.payment_method_id) {
    var dinersFrom = takeDinersPaidFrom_(fields, createdAt, paymentMethods, rule.bank);
    if (dinersFrom) entry.payment_method_id = dinersFrom.id;
  }

  if (fields.exchangeLeg) { ensureEntriesExchangeColumn_(); entry.exchange = '1'; }
  if (pairRole) { ensureColumn_('Entries', EMAIL_PAIR_COLUMN_); entry[EMAIL_PAIR_COLUMN_] = pairRole.pair.id + '|' + pairRole.role; }   // waits for its partner
  if (ride) { entry[UBER_RIDE_COLUMN_] = JSON.stringify(ride); entry[EMAIL_PAIR_COLUMN_] = 'uber|' + ride.r; }   // (both columns made by joinUberRide_)
  if (message.forwardedBy) { ensureColumn_('Entries', FORWARDED_BY_COLUMN_); entry[FORWARDED_BY_COLUMN_] = message.forwardedBy; }   // ForwardedEmail.gs
  // Same place, same treatment (PayeeGuess.gs): a place the person always files as an investment, or under one category,
  // arrives that way. A rule's own fixed category is certain and is left alone. The entry stays pending either way.
  // A transfer whose e-mail NAMES its destination (digits or bank) is not guessed: a blank To is better than a wrong one (2026-12-02).
  var mailNamedTo = entry.type === 'transfer' && !!(fields.toLast4 || fields.toBankName);
  var payeeGuess = (guessCtx.payee && !fields.defaultCategory && !fields.exchangeLeg && !mailNamedTo)
    ? applyPayeeGuessToNewEntry_(entry, guessCtx.payee.hist, guessCtx.payee.lookups) : null;
  if (payeeGuess) { ensureEntriesToPaymentMethodColumn_(); guess = { categoryId: entry.type === 'investment' ? '' : entry.category_id, reason: payeeGuess.reason, quiet: payeeGuess.quiet }; }
  noteEntryEmailDigits_(entry, fields, rule, banks);   // digits that matched no account: Needs review may offer to remember them (AccountCci.gs)
  botCardComing_(entry.id);   // its message follows below: the bots' catch-up must not send a second one (WhatsAppBot.gs)
  var feeEntry = withScriptLockOnce_(function () {   // the entry, its tag and its fee in one turn; the lock is never held while reading mail
    appendRowObject('Entries', entry);
    autoTagTravelEntry_(entry);   // Travel is Annual by default
    return appendEmailFeeEntry_(entry, fields);   // the operation's fee, its own waiting "Bank fees" entry (EmailFees.gs)
  });
  results.created++;
  if (feeEntry) results.created++;
  try { noteBankMailSeen_(rule.bank, dateStr); } catch (err) { console.error('noteBankMailSeen_: ' + err); }   // More → Bank emails ticks this bank
  try { noteBankKindSeen_(rule, dateStr); } catch (err) { console.error('noteBankKindSeen_: ' + err); }   // ...and this kind of transaction

  var guessedCategory = guess.categoryId ? guessCtx.categoriesById[guess.categoryId] : null;
  // The entry is already saved as pending, so a failed Telegram send must
  // not abort the run or leave the email unlabeled — it still shows up in
  // the app's review queue.
  try {
    sendTelegramEntryNotification_(entry, guessedCategory ? categoryLabel_(guessedCategory) : null, telegramAutoReason_(guess));
  } catch (err) {
    console.error('Telegram notification failed: ' + err);
  }
  if (feeEntry) {
    try { sendTelegramEntryNotification_(feeEntry.entry, feeEntry.categoryLabel, null); }
    catch (err) { console.error('Telegram notification failed: ' + err); }
  }
}

// The person's own account an e-mail's `toIfOwnLast4` names (Interbank transfers, see interbankDestAccountLast4_), or null.
function emailOwnDestination_(rule, fields, banks, paymentMethods, fromAccount) {
  if (!fields.toIfOwnLast4 || fields.type !== 'expense') return null;
  var bank = banks.find(function (b) { return b.name === rule.bank; });
  if (!bank) return null;
  var ownKind = paymentMethods.filter(function (pm) { return pm.type !== 'credit' && pm.type !== 'investment' && (!fromAccount || pm.id !== fromAccount.id); });
  var hits = ownKind.filter(function (pm) { return pm.bank_id === bank.id && pmHasLast4_(pm, fields.toIfOwnLast4); });   // (any of its numbers: AccountNumbers.gs)
  if (!hits.length) hits = pmsWithOldLast4_(ownKind, fields.toIfOwnLast4, { bankId: bank.id });   // a replaced account's old digits (AccountMove.gs)
  return hits.length === 1 ? hits[0] : null;
}

// `fromByCurrency` rules (Interbank card payment made with a debit card): the e-mail names no account, so the money left the person's ONE
// account at that bank (not a card, not an investment) that holds the payment's currency; none or several = blank (owner, 2026-11-25).
function emailAccountByCurrency_(currency, bankPms) {
  var hits = bankPms.filter(function (pm) {
    return pm.type !== 'credit' && pm.type !== 'investment' && applePayAccountCurrencies_(pm).indexOf(String(currency || '').toUpperCase()) >= 0;
  });
  return hits.length === 1 ? hits[0] : null;
}

// Which of the person's accounts a read e-mail names (also used for a bank notice forwarded on WhatsApp, WhatsApp.gs); null when not known.
function emailAccountFor_(rule, fields, banks, paymentMethods) {
  var bank = banks.find(function (b) { return b.name === rule.bank; });
  var paymentMethod = null;
  if (bank && !fields.cardUnknown) {
    var pms = paymentMethods.filter(function (pm) { return pm.bank_id === bank.id; });
    paymentMethod = fields.last4
      ? (pms.find(function (pm) { return pmHasLast4_(pm, fields.last4); })   // (an account in two currencies has two numbers: AccountNumbers.gs)
        // a replaced card's old digits find the account that took its history, wherever it is now — only for this bank's e-mails (AccountMove.gs)
        || (function () { var o = pmsWithOldLast4_(paymentMethods, fields.last4, { bankId: bank.id }); return o.length === 1 ? o[0] : null; })())
      : (rule.fromByCurrency ? emailAccountByCurrency_(fields.currency, pms)
        : ((!rule.accountByCurrency && pms.length === 1) ? pms[0] : null));
    // The e-mail names digits but none of the bank's accounts has them: when the person never filled in ANY digits for this bank (they are
    // optional in the welcome questions) the digits cannot disprove anything, so "the bank's only account" still applies, as it did before
    // the masked digits of BCP / Diners / Interbank card payments were read (2026-10-28). Digits that were filled in and do not match: blank.
    if (!paymentMethod && fields.last4 && !rule.accountByCurrency && !rule.fromByCurrency && pms.length === 1 && pmHasNoDigits_(pms[0])) paymentMethod = pms[0];
    // A card-bill payment that names no card (Sip, 2026-11-30): the bank's ONLY credit card is the one paid, even when the person also
    // has other accounts at that bank (Sip's savings and CTS accounts made "the bank's only account" fail).
    if (!paymentMethod && rule.cardIsDestination && !fields.last4) {
      var cards = pms.filter(function (pm) { return pm.type === 'credit' && !isPracticeAccount_(pm); });
      if (cards.length === 1) paymentMethod = cards[0];
    }
  }
  // A rule with no bank (EBANX) still names the card by its last four digits: use them when exactly one account has them.
  if (!paymentMethod && !rule.bank && fields.last4) {
    var byCard = pmsWithLast4_(paymentMethods, fields.last4, {});
    if (byCard.length === 1) paymentMethod = byCard[0];
  }
  if (!paymentMethod && fields.accountName) paymentMethod = emailAccountByName_(fields.accountName, bank, paymentMethods);
  if (!paymentMethod && fields.cardName) paymentMethod = emailCardByName_(fields.cardName, bank, paymentMethods, fields.last4);
  // No account named in the email: the rule may say which account of that
  // currency the money always leaves (BCP, Yape).
  if (!paymentMethod && rule.rail) {
    paymentMethod = railAccount_(rule.rail, fields.currency, paymentMethods);   // Yape: the account the person linked (Accounts.gs)
  }
  if (!paymentMethod && rule.accountByCurrency && rule.accountByCurrency[fields.currency]) {
    paymentMethod = paymentMethods.find(function (pm) { return plainNickname_(pm.nickname) === plainNickname_(rule.accountByCurrency[fields.currency]); }) || null;
  }
  return paymentMethod;
}

// Amazon charges the card when it ships, so the bank's e-mail for that charge comes the same day or a day or two from the shipment e-mail.
// A bank e-mail for an Amazon charge of the SAME currency and EXACT amount, within AMAZON_CHARGE_DAYS_ of the shipment, is that shipment's
// charge. Returns the entry already in the sheet that this e-mail repeats, or null.
//  - a shipment e-mail: a bank e-mail entry for Amazon that came first;
//  - a bank e-mail for Amazon: the shipment's entry, when it has no account yet or already has this one (so a re-read e-mail is still a repeat).
var AMAZON_CHARGE_DAYS_ = 5;

function amazonShipmentTwin_(rule, fields, dateStr, paymentMethod) {
  var isShipment = !!rule.amazonShipment;
  var isAmazon = function (text) { return /amazon|amzn/i.test(String(text || '')); };
  if (!isShipment && !(rule.bank && isAmazon(fields.merchant || fields.description))) return null;
  var day = overlapDayNumber_(dateStr);
  var amount = Math.abs(Number(fields.amount)).toFixed(2);
  return getAllRows('Entries').find(function (e) {
    if (e.type !== 'expense' || e.currency !== fields.currency || Math.abs(Number(e.amount)).toFixed(2) !== amount) return false;
    if (Math.abs(overlapDayNumber_(e.date) - day) > AMAZON_CHARGE_DAYS_) return false;
    var eIsShipment = /^amazon-/.test(String(e.external_id || ''));
    if (isShipment) return !eIsShipment && e.source === 'email' && isAmazon(e.merchant);
    if (!eIsShipment) return false;
    return !e.payment_method_id || (!!paymentMethod && String(e.payment_method_id) === String(paymentMethod.id));
  }) || null;
}

/**
 * Temporary debug helper: returns the raw plain-text body of the newest
 * matching message so extraction regexes can be fixed against real data.
 */
function debugGmailSearch_(query) {
  var msgs = gmailSearchMessages_(query, { max: 1 });
  if (!msgs.length) return { found: false };
  var msg = msgs[0];
  return {
    found: true,
    subject: msg.getSubject(),
    from: msg.getFrom(),
    body: msg.getPlainBody()
  };
}

/**
 * Fills the Parsing Rules sheet as a human-readable log of what's
 * configured above — not executed, just for reference. Rebuilds the
 * sheet from the live EMAIL_RULES array every time (clears existing rows
 * first, then rewrites) rather than only seeding an empty sheet, so it's
 * genuinely "safe to re-run" whenever a rule is added or changed in code
 * — the original seed-only-if-empty version left the sheet silently
 * stale after the first time it was ever populated, since re-running it
 * was a no-op (found 2026-09-22 adding the Yape-dólares rule below).
 */
function seedParsingRulesDoc() {
  noteDataChange_();   // changes data outside getSheet: the change counter must move (DataVersion.gs)
  var banks = getAllRows('Banks');
  var rows = emailRules_().map(function (r) {
    var bank = banks.find(function (b) { return b.name === r.bank; });
    return {
      id: Utilities.getUuid(),
      bank_id: bank ? bank.id : '',
      sender: r.sender,
      pattern: r.label + (r.skip ? ' (ignored)' : ''),
      field_mappings: 'See EmailParser.gs — logic lives in code, this row is documentation only.'
    };
  });

  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Parsing Rules');
  if (!sheet) throw new Error('Run "1. Build sheet tabs" first — missing sheet: Parsing Rules');
  if (sheet.getLastRow() > 1) sheet.deleteRows(2, sheet.getLastRow() - 1);

  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  var values = rows.map(function (row) {
    return headers.map(function (h) { return row[h] !== undefined ? safeCellValue_('Parsing Rules', h, row[h]) : ''; });
  });
  if (values.length) sheet.getRange(2, 1, values.length, headers.length).setValues(values);
}

/**
 * Read-only diagnostic: every recent message from the given senders, with
 * which rule (if any) matched it and a short body preview — for finding out
 * why an email was skipped. Writes nothing.
 */
function debugListEmails_(senders, days) {
  var out = [];
  var tz = personTz_();
  senders.forEach(function (sender) {
    gmailSearchMessages_('from:' + sender + ' newer_than:' + (days || 7) + 'd', { max: 50 }).forEach(function (message) {
      var subject = message.getSubject();
      var body = message.getPlainBody();
      var rule = emailRules_().filter(function (r) { return r.sender === sender; })
        .find(function (r) { return r.match(subject, body); });
      out.push({
        sender: sender,
        date: Utilities.formatDate(message.getDate(), tz, 'yyyy-MM-dd HH:mm'),
        subject: subject,
        rule: rule ? rule.label + (rule.skip ? ' (ignored)' : '') : null,
        preview: body.replace(/\s+/g, ' ').substring(0, 400)
      });
    });
  });
  return out;
}

/**
 * Read-only diagnostic: a Gmail search returning, per thread, the newest
 * message's date, sender, subject and ATTACHMENT names/sizes — never the
 * body or attachment contents. Used to find out whether statements arrive
 * by email.
 */
function debugSearchEmails_(query, max) {
  var tz = personTz_();
  var out = [];
  gmailSearchMessages_(query, { max: Math.min(max || 20, 40) }).forEach(function (m) {
    out.push({
      date: Utilities.formatDate(m.getDate(), tz, 'yyyy-MM-dd'),
      from: m.getFrom(),
      subject: m.getSubject(),
      attachments: m.getAttachments().map(function (a) { return a.getName() + ' (' + Math.round(a.getSize() / 1024) + ' KB)'; })
    });
  });
  return out;
}

/**
 * Read-only: the subject, sender and plain-text body of the newest message
 * matching a Gmail search — for writing a new parsing rule from a real email
 * without asking the owner to copy the text out by hand.
 */
function debugEmailBody_(query, chars) {
  var found = gmailSearchMessages_(query, { max: 1 });
  if (!found.length) return null;
  var m = found[0];
  return {
    from: m.getFrom(), subject: m.getSubject(), date: String(m.getDate()),
    body: m.getPlainBody().substring(0, chars || 3000)
  };
}
