# Round 2, step 1: what makes each remaining button appear (read-only research)

You are helping a speed audit of a personal-finance web app: plain HTML/JS in docs/ (docs/app.js ~45k lines, docs/statements.js), Google Apps Script backend in backend/*.gs, run locally on a fake backend (tests/harness/server.js, made-up data seeded by tests/harness/seed.js and demo-data.js). Round 1 ran about 80% of the app's tap handlers; the ones below never ran because the made-up data never had the situation that shows them.

Your job: for EACH item of your slice of tests/speed-audit/round2/worklist.json, read the code at that file:line (and the function around it, and what renders/opens that element) and work out exactly what situation makes the handler reachable by a real tap. Do NOT run the app, do NOT edit any existing file. Only write your one output file.

Read first: tests/harness/server.js (env switches: EMPTY, FRIEND_COPY, COMPANY_COPY, BUBBLE_EXTRAS, ANNUAL_DEMO, HEALS_DEMO, POP_MONTH_OLD, WHATS_NEW, REAL_NEW, SKIP_WELCOME, and helper endpoints /__pending, /__typerow, /__addmail, /__bankmail, /__jobs), tests/harness/demo-data.js and seed.js (what data already exists: friends, loans, accounts "Main debit"/"Travel card"/"Shop card"/"Daily debit", etc.).

Output: a JSON array written to tests/speed-audit/round2/needs-<letter>.json, one object per worklist item, same order:
{
 "id": "app.js:12345",
 "verdict": "reachable" | "company-only" | "dead" | "welcome" | "teaching" | "signin",
 "what": "plain words: the button/field and the screen it is on",
 "needs": "the exact data/state condition (e.g. 'a friend with an open loan in USD and one in PEN', 'Settings row business_features=yes', 'localStorage X')",
 "build": "how to create it on the test copy, as concretely as possible: backend rows to add (sheet + key fields, the app's own backend function to call, e.g. addLoan({...})), an env switch, localStorage keys, or a test-server endpoint",
 "reach": "taps from Home to reach it, with CSS selectors where you can",
 "selector": "CSS selector of the element to tap (or the field)",
 "note": "anything else: a race, a timer, something only a real phone does (paste, touch events), or why it is dead"
}
Verdicts:
- company-only: only exists on a company copy (Settings company_copy=yes) or for company-entry features (company close, packages, partners, units, contracts, constancias, co-funding, detraction/IGV/client splits of company entries). Check the code: some "business" items are also on the owner's copy with the Business pack on (business_features=yes); those are "reachable".
- dead: provably cannot run (say why, with the line that prevents it).
- welcome: part of the first-use welcome flow (EMPTY=1 without SKIP_WELCOME runs it).
- teaching: tip cards, pop-up bubbles, real tutorials, tour cards, idle offers.
- signin: sign-in / install / paste-code pages (shown when signed out).
For welcome/teaching/signin still fill needs/build/reach: round 2 will try them too.
Keyboard handlers (keydown Enter/Space on a row) and touchstart/touchend are reachable by Playwright: say which element.

Be efficient: grep for the element id to find where it is rendered and shown/hidden. Spend at most ~2 minutes per item; if unsure, write your best reading and "unsure: ..." in note. Budget: about 45 minutes. Your final message: counts per verdict and the 5 hardest items in one line each.
