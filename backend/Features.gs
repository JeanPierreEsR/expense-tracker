/**
 * Optional abilities and this copy's own web address (friends & family rollout, stage 1).
 *
 * A friend's copy of the app starts with the basic ability only (read and write
 * its own spreadsheet). "Keep it awake" and "read my bank e-mails" are
 * separate Google approvals the person may or may not give, so the code must
 * work, and say so plainly, when they are missing. The installer writes the
 * Script Property FEATURES ("keepawake,gmail" — whichever were approved).
 *
 *   FEATURES missing  -> everything is on. That is the owner's copy and any old
 *                        install, so nothing changes for them.
 *   FEATURES present  -> only the listed abilities are on ('base' is always on).
 *
 * WEB_APP_URL is this copy's own address (used by the keep-awake ping and as the
 * Telegram webhook fallback). It used to be written into the code, which is
 * wrong for every copy except the owner's. The app tells the backend which
 * address it is using on each signed-in request, and the first one is kept.
 */

function featureOn_(name) {
  var raw = PropertiesService.getScriptProperties().getProperty('FEATURES');
  if (raw === null || raw === undefined || String(raw).trim() === '') return true;
  if (name === 'base') return true;
  return String(raw).split(',').map(function (s) { return s.trim(); }).indexOf(name) !== -1;
}

// For things the person asked for directly (they get a plain sentence, in their language).
function requireFeature_(name, stringKey) {
  if (featureOn_(name)) return;
  var err = new Error(tr_(stringKey));
  err.code = 'feature_off';
  throw err;
}

// True for a copy made by the installer (FEATURES present). The owner's own copy and every old install have no
// FEATURES, so they are never treated as a new person's app (no welcome questions, no sample friends removed).
function isFriendCopy_() {
  var raw = PropertiesService.getScriptProperties().getProperty('FEATURES');
  return !(raw === null || raw === undefined || String(raw).trim() === '');
}

function getWebAppUrl_() {
  return String(PropertiesService.getScriptProperties().getProperty('WEB_APP_URL') || '');
}

// Only a real Apps Script web-app address is accepted, and only once (the first signed-in request wins).
function healWebAppUrl_(url) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('WEB_APP_URL')) return;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(String(url || ''))) return;
  // Never the owner's own address (Rafael, 2026-11-18): it is public, and a copy that saved it would count as the owner's copy
  // (Apple Pay, the WhatsApp card). The owner's copy has its address saved already, so it never needs this.
  if (String(url).indexOf('/s/' + OWNER_WEB_APP_ID_ + '/') !== -1) return;
  props.setProperty('WEB_APP_URL', String(url));
}

// What this copy can do, for the app to show or hide things.
// The backend version this copy was installed with: the installer writes INSTALL_BACKEND_REF (docs/setup/Install.gs) = the last
// commit that changed backend/ at install/update time. '' on the owner's own copy, which has no installer file. The app compares it with
// the newest one to offer "Update available" (More → Update).
function installedBackendRef_() {
  var ref = typeof INSTALL_BACKEND_REF === 'undefined' ? '' : String(INSTALL_BACKEND_REF || '');
  return ref.indexOf('__') === 0 ? '' : ref;
}

function getCapabilities_() {
  return {
    backendRef: installedBackendRef_(),
    // Dates are read in the Sheet's own time zone (2026-10-25). A server without this reads a Sheet in another zone a day early, and the app then
    // warns the person at once (REQUIRED_BACKEND_CAPS_ in app.js).
    sheetDates: true,
    // A save the phone kept (no connection, or the app was closed) is remembered 30 days, so it is never saved twice (KeptSaves.gs).
    keptSaves: true,
    // More → Apple Pay capture (ApplePay.gs; owner's copy first, 2026-11-15).
    applePay: applePayOffered_(),
    // More → My profile → WhatsApp bot (WhatsApp.gs): offered on the owner's copy and on copies he marks; on = the person turned it on
    // (the privacy card then has its WhatsApp section, owner 2026-11-16: privacy changes only for people who use the bot).
    whatsappBot: whatsappOffered_(),
    whatsappBotOn: whatsappBotOn_(),
    // Ever turned on (its relay key exists, kept when turned off): the privacy texts mention the bot only for people who used it
    // (owner, 2026-11-21), and still after it is off, because JP's relay keeps the number until JP removes it.
    whatsappBotUsed: whatsappBotUsed_(),
    whatsappInvite: true,                            // this backend takes invitation codes (useWhatsAppInvite)
    whatsappInviteMake: canMakeWhatsAppInvites_(),   // the owner's copy makes them (makeWhatsAppInvite)
    // Why Apple Pay is offered or not (owner's copy only; four yes/no answers, no address or key), shown in More → Performance log.
    applePayCheck: (isOwnerCopyByAddress_() || !isFriendCopy_()) ? applePayCheck_() : null,
    // Overview's summary blocks open the list behind them (listPeriodFlows, 2026-11-11); an older backend leaves the blocks as they were.
    periodFlows: true,
    // The Loans tab's "All loans and repayments" (listLoanMovements, 2026-11-11).
    loanMovements: true,
    emailExport: !!PropertiesService.getScriptProperties().getProperty('EXPORT_EMAIL'),
    bankEmails: featureOn_('gmail'),
    // Bank e-mails forwarded to this Gmail are read (ForwardedEmail.gs, 2026-11-22): More → Bank emails says so and keeps the person's other addresses.
    forwardedEmails: true,
    // ...and says whether bank e-mails from each of them get here (emailInfo.forwardSeen, 2026-12-22).
    forwardSeen: true,
    // An Outlook / Hotmail mailbox can be connected (OutlookMail.gs): only once the app is registered with Microsoft.
    outlookMail: outlookOffered_(),
    keepAwake: featureOn_('keepawake'),
    telegram: telegramCanSend_(),
    // More → My profile → Telegram bot (TelegramFriends.gs): offered on the owner's copy and by invitation; used = ever turned on
    // on a friend's copy (the privacy texts then mention it, as WhatsApp's).
    telegramBot: telegramOffered_(),
    telegramBotUsed: telegramBotUsed_(),
    telegramInvite: true,                            // this backend takes Telegram invitation codes (useTelegramInvite)
    telegramInviteMake: canMakeWhatsAppInvites_(),   // the owner's copy makes them (makeTelegramInvite)
    // A chat is actually linked (the token alone sends nothing): the app mentions Telegram in alert hints only then.
    telegramLinked: telegramLinked_(),
    // Its messages go through a Cloudflare relay (Telegram.gs): the privacy card says so only then (owner, 2026-11-18).
    telegramRelay: telegramLinked_() && (telegramViaRelay_() || !!PropertiesService.getScriptProperties().getProperty('TELEGRAM_RELAY_URL')),
    // setExtraOn: More → Feedback & privacy → Extra features turns an extra back on in the app; an older backend sends the person to the setup page
    extrasOn: true,
    // This backend keeps in-app alerts (Notices.gs); an older one lacks it and the app then never asks for them.
    notices: true,
    // This backend checks alerts when asked (checkAlertsNow), so a copy without a timer still gets them; an older one lacks it.
    alertCheck: true,
    // More → Performance log is a diagnostic for the owner only; a copy made by the installer never shows it.
    perfLog: !isFriendCopy_(),
    // createEntry accepts the phone's own id (client_id) and answers a repeat with the same entry, so the app can save a NEW entry in the background.
    clientEntryId: true,
    // addLoan, recordCurrencyExchange, forgiveLoan and the overpayment entries accept the phone's own id (client_id) and answer a repeat with what they already made, so the app can save them in the background; an older backend lacks it and the app then waits for the answer as before.
    clientMoneyId: true,
    forgiveAll: true,   // forgiveLoans: everything a person owes forgiven in one save (2026-12-31); an older backend: no such row
    currencyChangeCheck: true,   // checkEntryCurrencyChange: is the entry's debt already repaid in the old currency? (2026-12-30)
    discardPair: true,   // discardEntry takes `pair_id`: both halves of a currency exchange in one trip (speed audit 2026-12-16)
    saveMany: true,   // saveEntryAllMany: several Needs review confirms in one trip; busy answers carry code 'busy' (2026-12-03)
    exchangeInDate: true,   // recordCurrencyExchange takes `in_date`: the money that arrived on another day (2026-11-23); an older backend: no such button
    exchangeLink: true,   // listExchangeLinkCandidates + linkExchangeSides: a side is linked by hand to its other side (2026-11-23)
    exchangeEdit: true,   // updateCurrencyExchange: one form edits both sides of an exchange (2026-11-23); an older backend: side by side only
    bulkUndo: true,   // unconfirmEntries: the Undo of a "confirm many at once" (2026-11-18)
    repayIntent: true,   // a repayment kept waiting for its loans (RepayIntent.gs): confirmEntries `repay`, unconfirmEntries `repaid` (2026-11-23)
    bulkPlanLink: true,   // confirmEntries links items to their Programmed item (link_recurring_id), re-checked; an older backend: the phone promises no link
    // This backend can say which bank addresses it reads (listSupportedSenders), so the app can tell a friend "your bank is ready".
    bankReady: true,
    // This backend takes a rule pack from the phone (setRulePack, RulePack.gs); an older one lacks it and the app then never sends one.
    rulePack: true,
    practiceProgrammed: true,   // removePracticeProgrammed: the Programmed items practice is only offered where this exists
    practiceBudgets: true,   // removePracticeBudgets + the alert check skips the practice's budget: the Budgets practice is only offered where this exists
    practiceLoansMore: true,   // removePracticeLoans + the overdue check skips the practice's loans: the standalone-loan and bank-loan practices are only offered where this exists
    practiceInvestments: true,   // removePracticeInvestments: the Investments practice is only offered where this exists
    practiceAccounts: true,   // removePracticeAccounts + the automatic matchers (e-mail, statements, Telegram, Yape/Plin) skip the practice's account: the Accounts practice is only offered where this exists
    practiceTripsFind: true,   // createPracticeTripExpenses + removePracticeTrips finds them by marker: the Trips practice teaches "Find expenses in these dates"; an older backend gets no Trips practice offered
    practiceTrips: true,   // removePracticeTrips + suggestions/alerts skip the practice trip: the Trips & events practice is only offered where this exists
    practiceExchange: true,   // removePracticeExchange + the exchange-house / pairing / last-account memories skip the practice's legs: the Currency exchange practice is only offered where this exists
    pmRemove: true,   // removePaymentMethod (one Delete: unused = deleted, with history = hidden) + the built-in Cash account (settings.cash_account_id); an older backend keeps Delete + Hide
    getMany: true,   // getMany({ reads }): up to 6 looking reads in one call sharing one memory; _then reads share it too (Speed Batch 4)
    finishOnboarding: true,   // the welcome's answers in one call (Api.gs finishOnboarding_)
    thenReads: true,   // a save may carry payload._then (reads to answer in the same reply, runThenReads_ in Api.gs); an older backend never gets it
    entryRepeat: true,
    fastSaves: true,   // 2026-11-30: saves go to the Sheet half as often (withSaveMemo_, Api.gs); the What's new note on balances waits for it
    refunds: true,   // Refunds.gs: recordRefund / cancelExpectedRefund / applyRefundMatch, refund_of on entries; an older backend shows no Refund… button
    reviewTags: true,   // listPendingEntries carries each waiting entry's tagIds; Needs review's "Tags" button and Edit mode's "Tag (n)" save tags on waiting entries
    programPending: true,   // addRecurringExpense takes `pending_entry_id`: a waiting (Needs review) entry given a future date in the full form becomes that Programmed item, in the same call
    programSplitsEdit: true,   // updateRecurringExpense takes `splits` too ([] clears them): a Programmed item with a split saves in ONE call
    programSplits: true,   // addRecurringExpense takes `splits` (and saves them in the same call): a future-dated SHARED expense becomes a Programmed item; an older backend keeps it a normal entry
    recurringPayments: true,   // listRecurringPayments: the "Past payments" group of the Programmed item window    // saveEntryAll takes `repeat`: the entry form's "Repeat…" makes a Programmed item from the entry and links it
    incomeSplit: true,   // saveEntryAll / saveEntrySplits take splits on an INCOME (a friend's part becomes a debt the person owes, Loans.gs typeCanSplit_); an older backend refuses them, so the phone hides "Split with friends" on an income and What's new keeps its note for later
    purchaseParts: true,   // split by category: saveEntryAll takes `parts`, getPurchaseParts, one purchase = linked entries (PurchaseParts.gs)
    entrySaveOne: true,   // saveEntryAll: a new / edited / confirmed entry with its split, tags and bill in ONE call (was 2-4 trips to Google); an older backend gets the separate calls
    practiceRemove: true,   // removePracticeData: the first-use practice's cleanup in one call; an older backend makes the phone do it step by step
    startNotYet: true,
    startFix: true,      // statement check: startFix / startShift on balance checks, start_not_yet action, bank amount moves an inside balance (owner, 2026-11-11)   // listStartBalanceCandidates + not_yet on a starting balance: "Already in / Not yet" when saving one (owner, 2026-11-11)
    noAccountTidy: true,   // listNoAccountEntries + assignEntryAccounts + undoEntryAccounts: "Entries with no account" in Tidy my history
    practiceTidy: true,   // createPracticeTidy + removePracticeTidy + listTidyGroups({pinPractice}): the Tidy my history practice is only offered where this exists
    practiceBank: true,   // createPracticeBankAccount + removePracticeBank: the Bank statements practice is only offered where this exists
    importNewAccounts: true,   // Import / a bank's spreadsheet: a statement keyed NEW-… with newAccount creates that account with the save (StatementAccounts.gs)
    importDest: true,   // Import: a file's category can go to Loans or a move between the person's accounts (record_loan_line, record_move)
    practiceImport: true,   // removePracticeImport: the Import from another app practice is only offered where this exists
    practiceDeleted: true,   // createPracticeDeleted + removePracticeDeleted: the Recently deleted practice is only offered where this exists (and where entriesRestore + entriesBulk do)
    practiceReview: true,  // createPracticePending + removePracticeReview + the practice entries are ignored by learning / follow / guesses: the Needs review practice is only offered where this exists
    repayNothingOwed: true,   // recordRepayment answers ask_if_nothing_owed ({nothing_owed}) and takes opening_loan (a debt from before the app saved with its repayment); an older backend lacks them, so Home's "+" saves as before
    recurringPayor: true,   // Programmed items keep payor_id ("Received from" of an income item) and match / rank by it (owner, 2026-11-28); an older backend would drop it, so the phone hides the field
    convertLoanAllocations: true,   // convertLoanToRepayment takes allocations + limit (a loan's own entry turned into a repayment offers the loan list too); an older backend pays oldest first, so the phone hides the list there
    uberRides: true,   // Uber's receipt and the bank's e-mails become one entry (UberRides.gs, 2026-12-28); the What's new note on Uber waits for it
    repayOtherCurrency: true,   // recordRepayment / convertEntryToRepayment take paid_with (money in another currency at an agreed rate), reassignRepayment its rate; getRepayOtherCurrency (owner, 2026-12-28); an older backend would file it all as an extra, so the phone does not ask
    repayForgiveRest: true,   // recordRepayment (and the conversions into one) take forgive_rest: under 1.00 left on the loans picked is forgiven (owner, 2026-11-28); an older backend would leave it owed, so the phone hides the line
    repayLimit: true,   // recordRepayment and the conversions into a repayment take limit (pay ONLY the chosen loans; the rest is the extra); an older backend would spill it onto the other loans, so the phone hides the switch
    convertAllocations: true,   // convertEntryToRepayment / convertRepaymentToRepayment take allocations (the loans chosen, as recordRepayment); an older backend pays oldest first, so the phone hides the choice there
    openingLoan: true,   // addLoan understands `opening` (a debt from before the app: no money entry); an older backend would save a normal loan, so the app hides the switch
    incomeWaiting: true,   // an income can be saved as not received yet (IncomeWaiting.gs)
    peopleOneList: true,   // payors and friends are one list; applyPayorMerge answers the one-time question on the owner's copy
    friendsEdit: true,   // listMyFriends + updateFriend / deleteFriend for plain friends in any copy (More → Friends); an older backend lacks it, so the app hides the card
    friendPhone: true,   // setFriendPhone (the loan screen's "Remind on WhatsApp" remembers the number); an older backend lacks it, so the app does not offer to remember it
    remindTemplate: true,   // setFriendRemind (number + the language the reminder was written in) and setReminderTemplate (the person's own wording, Settings remind_template_en/es); an older backend lacks them, so the app hides "Change my template" and does not remember the language
    friendPhoneEdit: true,   // addFriend / updateFriend take `phone` and listMyFriends returns it (More → Friends shows and edits the number); an older backend ignores it, so the app hides the field
    friendsBulkDelete: true,   // deleteFriends (several at once, More → Friends → Edit); an older backend lacks it, so the app hides the Edit button
    programmedStop: true,   // stopRecurringAtLastPayment / deleteRecurringExpenses / previewProgrammedDelete / convertPausedProgrammedForOwnerOnce + `paid` on one-time items (Programmed items: Stop or Delete); an older backend lacks them, so the app keeps its plain Delete
    incomeVaries: true,     // income categories regular / varies (saveCategory income_kind), setPay, getPeriodSummary.incomeVaries (IncomeVaries.gs)
    occupation: true,       // applyProfile({occupation}): What fits me → These days…
    budgetHistory: true,    // budgets change forward only: addBudget({start}), endBudget(s), updateBudget({restart}) (Budgets.gs § Budget history)
    paceCategories: true,   // getMonthlyHistory({categoryIds}): the Spending pace screen's 'Which expenses' (an older backend would ignore it and draw all expenses)
    paceRanges: true,       // getSpendingPace({ranges}): the Spending pace card in the Week, Year and Custom views
    budgetsBulkDelete: true,   // deleteBudgets (several at once, Budgets → Edit); an older backend lacks it, so the app hides the Edit button
    categoryDivide: true,   // getCategoryDivision / divideCategory / undoDivideCategory (CategoryDivide.gs); an older backend lacks them, so the app offers nothing
    bulkShowAgain: true,   // restoreFriends / restorePaymentMethods / showCategories + `deletedRows` in deleteFriends / removePaymentMethods (Undo after a bulk delete or hide, and a bulk "Show again" in Edit mode); an older backend lacks them, so the app shows no Undo and no Show again button
    accountAddCurrency: true,
    exchangeOtherPending: true,   // listExchangeOtherPending + recordCurrencyExchange other_pending_id: both sides from Needs review (testers 2.68.2)   // addAccountCurrency: the exchange form's "Add USD to this account" (testers 2.68.2); older backends: no button
    accountMove: true,   // previewAccountMove / moveAccountHistory / undoAccountMove + Payment Methods.old_last_4 (AccountMove.gs); an older backend lacks them, so the account window hides "Move its history…"
    accountCci: true,   // Payment Methods cci_last_4 (a bank account's interbank code, last 4 per currency) and also_last_4 (numbers learned from Needs review; saveEntryAll `learn_digits`): AccountCci.gs
    accountNumbers: true,   // Payment Methods.last_4_more: a bank account in two currencies holds each one's last 4 digits; moveAccountHistory takes `merge` (AccountNumbers.gs)
    accountSplitAdd: true,   // previewAccountSplit / splitAccount take add_currencies: an account whose entries are in currencies it does not list can be separated (they are added first)
    accountSplit: true,   // previewAccountSplit / splitAccount: one currency of a bank account leaves for a new account with its number and history; Restore via restoreAccountMove (AccountNumbers.gs)
    stmtAcctLink: true,   // newAccounts[].matches + createStatementAccounts({accounts:[{id,…}]}): a statement for unknown digits asks "Is this your …?" about the person's accounts with no digits; an older backend sends no matches, so the app only offers a new account
    pmUse: true,   // getPaymentMethodUse: the account's Delete question says whether it will be deleted or hidden; an older backend keeps the old question
    pmBulkRemove: true,   // removePaymentMethods (several accounts at once, More → Accounts → Edit); an older backend lacks it, so the app hides the Edit button
    annualCleanup: true,   // listAnnualCleanup / applyAnnualCleanup / undoAnnualCleanup / finishAnnualCleanup: the owner's one-time move out of the old "Annual budget" category (AnnualCleanup.gs); the card shows only where this exists AND listAnnualCleanup says available
    annualHints: true,   // getAnnualHints: each category's usual month and this year's count of annual expenses, for the Annual expenses bubbles (2026-11-14); an older backend lacks it, so those two bubbles never show
    annualBudgets: true,   // "Everything marked Annual" yearly budgets (category_id ANNUAL) + one rule for what counts as annual (AnnualTag.gs); an older backend lacks it, so the budget form hides that choice
    tripOpenOnCreate: true,   // addTrip with _open brings the new trip's screen and its "Find expenses" list in the same answer (one call: save → link)
    tripBudgets: true,   // Trips.in_budgets ("In my budgets": as usual / left out / only in chosen budgets) counted by every budget sum; an older backend lacks it, so the trip pop-up hides the field
    tripDebtCurrency: true,   // Trips.debt_currency: the trip's group debts kept in one currency (2026-12-09); an older backend lacks it, so the trip pop-up hides the field
    tripsBulkDelete: true,   // deleteTrips (several trips / events at once, More → Trips & events → Edit); an older backend lacks it, so the app hides the Edit button
    unitsOwn: true,   // a unit belongs to its project and an entry carries unit_id (Units.gs, 2026-11-27); before, units were tags
    tagsBulkDelete: true,   // deleteTags: several tags in one call (More → Categories & tags → Edit, 2026-11-27)
    tagEntries: true,   // listEntries takes tagId: tapping a tag lists its entries (2026-11-27); an older backend would list everything
    tagsManage: true,   // getTagCounts + renameTag + deleteTag (the Tags part of More → Categories & tags); an older backend lacks them, so the app shows the list and Add only
    categoriesBulkDelete: true,   // previewCategoryDelete + deleteCategories (several categories at once: move into one, or hide; More → Categories → Edit); an older backend lacks them, so the app hides the Edit button
    businessBulkDelete: true,   // deleteBusinessItems + deleteBusinessPeople (several companies / projects / people at once, Edit on the Business screens); an older backend lacks them, so the app hides the Edit buttons
    reviewBulk: true,   // confirmEntries + discardEntries (several waiting entries at once, Home → Needs review → Edit); an older backend lacks them, so the app hides the Edit button
    entriesBulk: true,   // previewEntriesDelete + deleteEntries (several Home entries at once, Home / search → Edit); an older backend lacks them, so the app hides the Edit buttons
    unconfirmShared: true,   // Undo of a confirm also for an entry shared with friends (2026-11-28): their shares and debts go too
    unconfirmEntry: true,   // Undo of a Needs review Confirm (design review 2026-11-12): unconfirmEntry sends a plain confirmed entry back to waiting
    entriesRestore: true,   // a bulk delete keeps a 30-day safety copy: listDeletedEntries / restoreDeletedEntries / forgetDeletedEntries (Undo + More → Recently deleted); an older backend lacks them, so the app shows no Undo and no card
    entriesBulkSplit: true,   // setEntriesSplit / undoSetEntriesSplit (share several expenses with friends at once, owner 2026-12-10); an older backend lacks them, so the app hides "Split"
    entriesBulkLink: true,   // setEntriesTrip / setEntriesTag + their undo (link several Home entries to a trip or event, add / remove a tag); an older backend lacks them, so the app hides those two choices
    entriesBulkCategory: true,   // setEntriesCategory + undoSetEntriesCategory (change the category of several Home entries at once); an older backend lacks them, so the app hides the Category button
    ownName: true,   // answerOwnName + `ownNameAsk` in getMeta: the Home "Is this you?" card and the welcome name line; an older backend lacks them
    unreadHide: true,   // hideUnreadEmail + `unreadHidden` in getManualGaps: "Hide" on a row of "Bank emails I couldn't read" (2026-12-15)
    gapReasons: true,   // saveGapReason + `reasons` in getManualGaps: More → Bank emails → By transaction asks why no email came; an older backend lacks them, so the question is not shown
    accountCurrencyEdit: true,   // savePaymentMethod takes `currency` (More → Accounts); a card may be in one currency only ('credit_usd'); 2026-11-04
    accountCurrencyList: true,   // savePaymentMethod and saveOnboardingAccounts take `currencies`, a list: an account can have several (2026-11-06)
    plinMany: true,   // Plin on several accounts (saveRailLinks plin_pen_more)
    ratesUsdConvert: !isFriendCopy_(),   // previewRatesToUsd + convertRatesToUsd: store every rate as "1 USD = x" (RatesUsd.gs); the owner's copy only for now
    bankOpening: true,   // saveBankLoan takes opening + first_number: a bank loan from before the app (2026-11-08)
    chargeFill: true,   // an entry's charge and what was paid (Charges.gs): the form's box, Home's card
    accountCurrencySuggest: true,   // getAccountCurrencySuggestions + apply: older accounts, shown in More → Accounts on the owner's copy (2026-11-06)
    accountCurrencies: true,   // saveOnboardingAccounts takes any currency for a debit / salary account ('debit_eur', 'sueldo_usd'); an older backend gets only soles / dollars offered in the welcome
    profileState: true,   // getProfileState (which saved picks still have their category) + applyProfile brings a hidden / deleted pick's category back: More → My profile → What fits me; an older backend shows the saved picks as they are
    dateOrder: true,   // saveDateOrder: More → My profile → How I type dates (Settings `date_format`); an older backend lacks it, so the app hides that card
    programmedTags: true,   // a Programmed item's tags (tag_ids), Annual items counted as annual, the tag question after a matching save (tag_ask / tag_asks + addEntriesTags); 2026-11-16
    repayOtherCurrencyMany: true,   // getRepayOtherCurrency answers `debts` when several currencies are owed, and takes debt_currency (2026-12-29)
    recurringSkipMany: true,   // skipRecurringOccurrences: "Skip all" for earlier months still unpaid on Home (2026-12-29)
    navTabs: true,   // saveNavTabs: More → My profile → My tabs (Settings `nav_tabs`); an older backend lacks it, so the app hides that card
    profile: true,   // applyProfile: "What fits you?" category packs (Profile.gs); an older backend lacks it, so the app never asks
    // Business pack (Business.gs): off until the person chooses it; the app shows nothing business while false.
    business: businessOn_(),
    // Whether this copy may see the pack at all (the welcome question and the More row). False on a new person's copy until the owner opens it.
    businessOffered: businessOffered_(),
    // A company copy (CompanyCopy.gs): its welcome asks the sector, the company and its projects instead of "What fits you?".
    companyCopy: isCompanyCopy_(),
    personalApart: personalApartOn_(),   // a company copy with one company: personal money apart (PersonalApart.gs)
    payLoan: true,   // getLoansToPay + payLoan: one payment to a partner or lender from the "+" or Needs review (LoanPayments.gs)
    reviewBusiness: true,   // the company / project picked on a Needs review card is kept at once (CompanyCopy.gs setReviewBusiness)
    loanInterest: true,   // a company's loan that pays interest only (LoanInterest.gs): saveLoanInterest, stopLoanInterest, `interest` on the saves that make a loan
    partnerFromEntry: true,   // addPartnerMoney: a partner's money and profit distributions from the "+" (Partners.gs)
    // The app shows its welcome questions once, on a copy the installer made, until they are answered (Onboarding.gs).
    onboarding: isFriendCopy_() && String(getSettingsMap().onboarded || '') !== 'yes'
  };
}

// ---- Turning extras off again (More → Extra features; friends' copies only) ----
// The two optional extras can be switched off without deleting anything: the app stops using the ability at once
// (FEATURES loses it; the keep-awake timer is removed; the e-mail steps already check featureOn_). The name is also kept in
// FEATURES_OFF so a later "Update my app" (installApplyCode_ in docs/setup/Install.gs, which rewrites FEATURES from what the
// installer was built with) does not silently turn it back on. Turning one ON again: setExtraOn below while Google's permission is still
// there; otherwise the setup page (only Google can ask for an approval), whose approval visit clears the name from FEATURES_OFF.
var OPT_OUT_EXTRAS_ = ['keepawake', 'gmail'];

function csvList_(raw) {
  return String(raw || '').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
}

function requireFriendCopy_() {
  if (isFriendCopy_()) return;
  var denied = new Error(tr_('erase.ownerCopy'));
  denied.code = 'not_allowed';
  throw denied;
}

function setExtraOff(payload) {
  requireFriendCopy_();
  var name = String((payload && payload.name) || '');
  if (OPT_OUT_EXTRAS_.indexOf(name) === -1) {
    var bad = new Error(tr_('extras.unknown'));
    bad.code = 'bad_request';
    throw bad;
  }
  var props = PropertiesService.getScriptProperties();
  var on = csvList_(props.getProperty('FEATURES')).filter(function (f) { return f !== name && f !== 'base'; });
  props.setProperty('FEATURES', ['base'].concat(on).join(','));
  var off = csvList_(props.getProperty('FEATURES_OFF'));
  if (off.indexOf(name) === -1) off.push(name);
  props.setProperty('FEATURES_OFF', off.join(','));
  if (name === 'keepawake') removeKeepWarmPingTriggers_();
  return { capabilities: getCapabilities_() };
}

// Turning an extra ON again from the app (2026-11-04). Switching one off never removes Google's permission, so most of the time it can
// simply come back: first a harmless call proves Google still allows it (Gmail: the mailbox profile, no e-mail content; keep-awake: one
// outside request), then FEATURES gets the name, FEATURES_OFF loses it and the timer is (re)created. If Google says no (never approved at
// setup, or "Take back all permissions" was used), nothing changes and the answer says `needsApproval`: only Google's own page can ask,
// so the app then sends the person to the setup page as before.
function extraAllowedByGoogle_(name) {
  try {
    if (name === 'gmail') Gmail.Users.getProfile('me');
    else UrlFetchApp.fetch('https://www.google.com/generate_204', { muteHttpExceptions: true });
    return true;
  } catch (err) {
    Logger.log('extra ' + name + ' not allowed: ' + err);
    return false;
  }
}

function setExtraOn(payload) {
  requireFriendCopy_();
  var name = String((payload && payload.name) || '');
  if (OPT_OUT_EXTRAS_.indexOf(name) === -1) {
    var bad = new Error(tr_('extras.unknown'));
    bad.code = 'bad_request';
    throw bad;
  }
  if (!extraAllowedByGoogle_(name)) return { needsApproval: true, capabilities: getCapabilities_() };
  try {
    if (name === 'keepawake') {
      removeKeepWarmPingTriggers_();
      ScriptApp.newTrigger('pingWebApp_').timeBased().everyMinutes(5).create();
    } else if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'runAutomation'; })) {
      ScriptApp.newTrigger('runAutomation').timeBased().everyMinutes(15).create();
    }
  } catch (err) {
    Logger.log('extra ' + name + ' timer: ' + err);
    return { needsApproval: true, capabilities: getCapabilities_() };
  }
  var props = PropertiesService.getScriptProperties();
  var on = csvList_(props.getProperty('FEATURES')).filter(function (f) { return f !== name && f !== 'base'; });
  props.setProperty('FEATURES', ['base'].concat(on, [name]).join(','));
  props.setProperty('FEATURES_OFF', csvList_(props.getProperty('FEATURES_OFF')).filter(function (f) { return f !== name; }).join(','));
  return { capabilities: getCapabilities_() };
}

// "Take back all permissions, keep my data": every extra off, every timer stopped, and the app's own Google permission
// withdrawn (ScriptApp.invalidateAuth). The Sheet, the entries and the sign-ins stay; the app works again once the person
// approves it on the setup page.
function takeBackPermissions(payload) {
  requireFriendCopy_();
  if (!payload || payload.confirm !== true) {
    var unconfirmed = new Error(tr_('extras.notConfirmed'));
    unconfirmed.code = 'not_confirmed';
    throw unconfirmed;
  }
  var props = PropertiesService.getScriptProperties();
  props.setProperty('FEATURES', 'base');
  outlookForget_();   // the Outlook key too (OutlookMail.gs)
  // The bots answer through this copy: off as well (owner, 2026-12-28). The relay's key stays the same, so turning it on again is one tap.
  if (!getTelegramToken_()) {
    if (props.getProperty('TELEGRAM_FRIEND_BOT') === 'on') props.setProperty('TELEGRAM_FRIEND_BOT', 'off');
    props.deleteProperty('TELEGRAM_CHAT_ID');
    props.deleteProperty('TG_SEND_TICKET');
  }
  if (props.getProperty('WHATSAPP_BOT') === 'on') props.setProperty('WHATSAPP_BOT', 'off');
  props.setProperty('FEATURES_OFF', OPT_OUT_EXTRAS_.join(','));
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  var revoked = false;
  try { ScriptApp.invalidateAuth(); revoked = true; } catch (err) { Logger.log('invalidateAuth failed: ' + err); }
  return { permissionRevoked: revoked };
}
