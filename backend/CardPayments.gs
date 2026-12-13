/**
 * A purchase at a card company is the payment of that card (owner, 2026-12-13: "generalize the Diners Club rule to other banks").
 *
 * Paying a card bill with another bank's debit card makes that bank e-mail a PURCHASE whose shop is the card company ("Comercio: Diners
 * Club"). The card company's own e-mail already makes the card payment, so the purchase is never an expense, whichever bank sent it: it only
 * says which account paid, and that fills From on the card payment (DinersPaidFrom.gs, now for any card in the list). Which card companies
 * and which shop words is data in the rule pack (`cardPayments`, RulePack.gs), like the DiDi / Apple pairs.
 *
 * Safeguards: only when the person has an account at that card's bank (else it may be someone else's card: an ordinary purchase), and never
 * for an e-mail from the card's own bank (a Diners purchase is a real purchase). No pack list = this step does nothing; Interbank's code
 * rule that ignores "Diners Club" stays as the fallback.
 */

// The pack line whose words the purchase's shop contains, or null. `bank` = the bank of the rule that read the e-mail.
function cardPaymentLineFor_(fields, bank) {
  if (!fields || fields.type !== 'expense' || fields.exchangeLeg) return null;
  var shop = rulePackFold_(fields.merchant || fields.description || '');
  if (!shop) return null;
  var lines = rulePackCardPayments_();
  for (var i = 0; i < lines.length; i++) {
    if (bank && rulePackFold_(lines[i].bank) === rulePackFold_(bank)) continue;
    if (rulePackAnyIn_(lines[i].merchantHas, shop)) return lines[i];
  }
  return null;
}

// The same, only when the person has an account at that card's bank. Returns the app's name of that bank, or null.
function cardPaymentBankFor_(rule, fields, banks, paymentMethods) {
  var line = cardPaymentLineFor_(fields, rule && rule.bank);
  if (!line) return null;
  var bank = banks.find(function (b) { return rulePackFold_(b.name) === rulePackFold_(line.bank); });
  if (!bank || !paymentMethods.some(function (pm) { return pm.bank_id === bank.id; })) return null;
  return bank.name;
}

// The banks whose card payment can take the paying account from another bank's e-mail. Diners always (Interbank's code rule).
function cardPaymentBanks_() {
  var out = ['diners'];
  rulePackCardPayments_().forEach(function (c) { var b = rulePackFold_(c.bank); if (out.indexOf(b) === -1) out.push(b); });
  return out;
}

// ---- read-only count (owner's copy, Mac helper key): which banks e-mail a purchase at a card company? ----
// For each card company in the list (Diners when the pack has none), the last `days` days of every bank sender's mail that mentions its words,
// read with today's rules. Counted per bank and sender: purchases whose shop has the words, e-mails a code rule already ignores as such a
// payment, and other e-mails that only mention the words. No amount, name or number in the answer.
function cardPaymentCount_(p) {
  if (isFriendCopy_()) throw codedError_('count_not_here', 'This check runs on the owner\'s copy only.');
  var days = Math.max(1, Math.min(90, Math.floor(Number((p || {}).days) || 90)));
  var lines = rulePackCardPayments_();
  if (!lines.length) lines = [{ id: 'diners', bank: 'Diners', merchantHas: ['diners club'] }];
  var senders = uniqueSenders_();
  var report = { days: days, fromPack: rulePackCardPayments_().length > 0, cards: [] };
  lines.forEach(function (line) {
    var card = { id: line.id, bank: line.bank, words: line.merchantHas, rows: [] };
    var byKey = {};
    senders.forEach(function (sender) {
      var words = line.merchantHas.map(function (w) { return '"' + String(w).replace(/"/g, '') + '"'; }).join(' OR ');
      gmailSearchMessages_('from:' + sender + ' (' + words + ') newer_than:' + days + 'd', { max: 200 }).forEach(function (m) {
        var read = readEmailWithRules_(sender, m.getSubject(), m.getPlainBody());
        var rule = read.rule;
        var bank = rule ? (rule.bank || '') : '';
        if (rulePackFold_(bank) === rulePackFold_(line.bank)) return;   // the card company's own e-mails
        var key = bank + '|' + sender;
        var row = byKey[key] || (byKey[key] = { bank: bank || '(no rule)', sender: sender, purchases: 0, ignoredByCode: 0, other: 0, rules: {} });
        var shop = read.fields && read.fields.type === 'expense' ? rulePackFold_(read.fields.merchant || read.fields.description || '') : '';
        if (shop && rulePackAnyIn_(line.merchantHas, shop)) {
          row.purchases++;
          var name = rule.packId || rule.label;
          row.rules[name] = (row.rules[name] || 0) + 1;
        } else if (rule && rule.skip && rule.dinersPaidFrom) row.ignoredByCode++;
        else row.other++;
      });
    });
    Object.keys(byKey).forEach(function (k) { card.rows.push(byKey[k]); });
    report.cards.push(card);
  });
  return report;
}
