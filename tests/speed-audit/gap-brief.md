You are a follow-up agent in a speed audit of a personal-finance web app (plain HTML/JS in docs/, Google Apps Script backend in backend/, run on a fake backend with made-up data). Ten agents already swept the app area by area; about 70% of the tap/pick handlers have run. Your job: reach the handlers still NOT run in your areas, time each tap with the shared recorder, and for each one you cannot reach give a precise reason.

Working folder: the repository root (run every command from it; a chat works in its own git worktree).

Read first: tests/speed-audit/README.md (rules), tests/speed-audit/agent-brief.md (the first round's brief; same hard rules apply), the header of tests/speed-audit/recorder.js. The first round's scripts are in tests/speed-audit/areas/<area>.js with helpers (<area>-lib.js etc.): REUSE them to get to a screen quickly (copy what you need into your own file; don't edit theirs).

What's left: `node tests/speed-audit/coverage.js --area=<area>` lists every handler not run yet with file:line, what it listens on and the function it sits in. Read the code at that line to learn what state makes the button appear, then set that state up on the test copy:
- through the app itself (save a refund, mark an income "Not received yet", add a friend owing in USD and PEN, create many tags…),
- or through the test server's helpers (tests/README.md: POST /__pending for waiting entries; env flags on startCopy such as BUBBLE_EXTRAS=1, PAUSE_DEMO=1, HEALS_DEMO=1, ANNUAL_DEMO=1, POP_MONTH_OLD=1, WHATS_NEW=1, REAL_NEW=1, SKIP_WELCOME="" for the welcome flow),
- or, only when nothing else works, by calling the app's own functions with page.evaluate to open the screen, then tapping the real button (say so in the row's label: "(opened by script)").
- Bubbles, tip cards, idle offers and real tutorials need `R.open(copy, { teach: true })` (the default switches teaching off).

Do NOT spend time on (already classified, leave them):
- `if (e.target.id === "…-backdrop")` branches: unreachable, the app's global outside-tap handler presses ✕ first.
- Company-copy-only handlers (company close, packages, partners, units, contracts, constancias, co-funding, detraction/IGV/client splits of company entries): out of scope by the owner's choice.
- Practice tutorials (PRACTICES_PAUSED_ in app.js: hidden by the owner).

Hard rules: only create files under tests/speed-audit/areas/ named gap-<letter>*.js. Don't edit anything else, don't commit, don't push. Never touch ports 4310/4311; never kill processes you didn't start (no pkill/killall). One copy at a time, stopped in a finally. s.done("gap-<letter>-<copy>").

Budget: about 75 minutes. Breadth first: one quick attempt at each handler, then go back for the hard ones.

Your final message is your report to the coordinator (under ~50 lines):
1. Coverage of your areas before and after (handlers x/y per area).
2. Every handler still not run: file:line — one-line reason (what state it needs and why you couldn't make it; or "dead code: <why>").
3. Any newly timed tap with phoneEstMs over 10 s, 2+ waves, a sheet read twice in one call, or a frozen moment over 200 ms (label + numbers).
