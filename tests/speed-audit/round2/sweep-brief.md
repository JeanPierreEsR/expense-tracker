# Speed audit round 2: sweep (time every remaining tap)

You are a sweep agent in a speed audit of a personal-finance web app (plain HTML/JS in docs/, Google Apps Script backend in backend/, run on a fake backend with made-up data; nothing real). Round 1 timed ~80% of the app's tap handlers. Your lane file lists the rest: for each item, what the button is, the situation that shows it, how to reach it and a CSS selector (written by a code-reading pass: a good guide, not gospel).

Working folder: the repository root (run every command from it).

Read first: tests/speed-audit/README.md and agent-brief.md (round 1 rules, still in force), the header of tests/speed-audit/recorder.js (the ONLY way to time a tap), tests/speed-audit/round2/states.js (the situations now built into the test copy), tests/speed-audit/round2/files.js (made-up files). Round 1's area scripts in tests/speed-audit/areas/ have working helpers for getting to every screen: copy what you need into your own file.

## The test copy now has the missing situations
Start copies with them: `R.startCopy({ agent: "r2-<lane>", copy: "owner"|"friend"|"empty", port, env: { AUDIT_STATES: "1" } })`. Proven present on the owner copy:
- Home: a JPY entry with no rate (red card "Add the rate"); two lone exchange halves 6 and 5 days ago (open the PEN "Currency exchange" one → "Link to the other side"); "Zzz Audit Bakery" habit (type it in a new expense in ANOTHER category → payee suggestion "Do that"); "Audit paid by a friend" (paid by a friend); "AUDIT TRANSFER MONTHLY" uncategorised last month and this month (friend copies: Home suggestion "It is a loan"); "Audit streaming paid" linked to the Demo Streaming Programmed item (edit it → "Remove link"); "Audit split way A/B" (Home Edit: tick both → bulk split lists two ways); Main debit has currency list PEN.
- Trips: Demo Beach weekend has a JPY expense (Set the rate), a USD expense shared with its group (settle form currency), an estimate payment outside the trip (Add to trip).
- Business (owner copy): Demo Studio has IGV on; Demo House 2 has client "Audit Client"; clients "Audit Client", "Audit Client Two"; "Audit Project debtor" owes on Demo House 1.
- My data: Tidy groups "YAPE AUDIT MARIA PEREZ" (a person: Open the entry) and "AUDIT DEMO MARKET" (has a suggestion: Apply all); "AUDIT TAXI RIDE" 2026-11-14 PEN 31.50 with NO account (a statement line of that day and amount matches it); accounts "Audit card no digits" (Add digits), "Audit Broker" (investment platform), "Audit BCP soles"/"Audit BCP dollars" (Move or join → Join), "Audit old savings"→"Audit new savings" (Move with both starting balances → balance choice); an open balance difference on Main debit (Mark resolved); an "Audit yearly insurance" expense tagged Annual in a monthly-budget category (budget drill-down link). Statement Inbox: 3 Diners statement e-mails (one plain, one older, one LOCKED with password `audit123`): scan with POST `${copy.base}/__jobs` or the app's own check button, then Bank statements shows them. A locked PDF to upload: `require("./files").lockedPdf([[{x:40,str:"AUDIT"}]], "audit123")`; dates the app must ask about: `ambiguousCsv()`; transfer-like lines: `transferCsv()`.
- Loans: Demo Owes me owes in PEN and USD; Demo Repays more has a kept extra and a new loan (Apply to a loan); "Audit Small rest" owes 48.40 (repay 48.00 → Forgive the small rest); "Audit Many loans" has 3 loans (forgive list); "Audit Typed in Sheet" (Loans warning link); "Audit Bank" bank loan with 6 installments (its row → schedule).
- Settings: 3 e-mails from alerts@audit-bank.example (Bank emails → teach the app my bank: pick an e-mail, Back, "I don't have one").
- Opt-in only: `AUDIT_STATES: "1,payors"` adds the forced "Your people are now one list" question (it blocks every other tap until answered: use it in a copy of its own, first thing).
- Existing switches still work (env): BUBBLE_EXTRAS=1, ANNUAL_DEMO=1 (owner copy: Annual clean-up card), HEALS_DEMO=1, POP_MONTH_OLD=1, WHATS_NEW=1, REAL_NEW=1; copy "empty" = brand-new person; SKIP_WELCOME: "" (empty string) runs the welcome flow.

## Practical notes from round 1 and the coordinator's checks
- Friend/empty copies open with an "update ready" window: close it first (`.currency-modal-backdrop:not([hidden]) .currency-modal-close`).
- On friend/empty copies the first statement/import file starts a real tutorial whose intro covers the page: press its Exit (`s.exitTutorial()`) or use teach:true deliberately when that tutorial is your target.
- A tap that reloads the app (language, sign out, main currency, date order): call `await s.holdReload()` just before it, so the tap is timed and the coverage kept.
- Teaching items (bubbles, tour cards, tutorials, What's new): `R.open(copy, { teach: true })`, and the switches above.
- Sign-in items: open a fresh page/context yourself (see the item's note: iPhone Safari user agent, empty storage, clipboard permission); still use the recorder for the timed tap if you can (`R.open` then `page.context().clearCookies()` + `localStorage.clear()` via evaluate and goto `${copy.base}/`); if the recorder can't drive it, say so.
- A real tap that opens the browser's file chooser: `Promise.all([page.waitForEvent("filechooser"), locator.click()])` inside `s.step`.
- Keyboard items: focus the element, then `s.press("Enter", label)`.
- Last resort only: open a screen by calling the app's own function with page.evaluate, then tap the REAL button; put "(opened by script)" in the label.
- Already known: the per-sheet `if (e.target.id === "…-backdrop")` branches are unreachable (skip); company-copy-only and PRACTICES_PAUSED_ items are excluded already.

## Hard rules
- Only create files named tests/speed-audit/round2/sweep-<lane>*.js and your result file. Do not edit anything else (not recorder.js, not states.js, not the app), don't commit, don't push.
- Never touch ports 4310/4311; your ports are given below. Never kill processes you didn't start (no pkill/killall). One copy at a time, stopped in a finally.
- `s.done("r2-<lane>-<what>")`: always a new, unique tag (never reuse one: it would overwrite rows). Never set AUDIT_OUT (the coordinator merges out/). Never delete anything in tests/speed-audit/out.
- Timings: run with the recorder's default cpu: 4. Don't trust a reaction time over 300 ms that you measured while other things ran: just report it, the coordinator re-measures alone.

## Proof and result
After your runs, `node tests/speed-audit/coverage.js` (rewrites out/uncovered.json) tells which of your ids still did not run. Write tests/speed-audit/round2/result-<lane>.json: one object per lane item {id, status: "ran" | "not-run", label (the row label that ran it), reason (for not-run: exactly what blocked it)}.

Budget: about 80 minutes. Breadth first. Your final message (under ~50 lines): items ran x/y; every not-run id with a one-line reason; any new tap with phoneEstMs > 10 s, 2+ waves, a sheet read twice in one call, a frozen moment over 200 ms, or no visible reaction at all before the server answered (loadingSeen false and the screen did not change until the call ended); anything that looked like a real bug (a wrong number, an error message, a phone dialog).
