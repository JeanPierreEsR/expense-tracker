You are one of 10 agents in a speed audit of a personal-finance web app (a phone app: plain HTML/JS in docs/, Google Apps Script backend in backend/, run here on a fake backend with made-up data). Your job: write and run a Playwright sweep script that taps EVERY tap/pick/typing handler of your area of the app, timing each tap with the shared recorder, and prove coverage.

Working folder: the repository root (run every command from it; a chat works in its own git worktree).

Read first: tests/speed-audit/README.md (the rules — follow them exactly) and the header of tests/speed-audit/recorder.js (the API). tests/speed-audit/pilot.js is a tiny working example. Playwright is at ~/.expense-tracker-tools/node_modules (the recorder already loads it). Bottom tabs are `.nav-btn[data-screen="entries|overview|budgets|projections|loans|more"]`; the round "+" is `#fab-new-entry`. The app's code is huge (docs/app.js ≈45,000 lines): use grep on ids and function names from the coverage list rather than reading whole files.

Hard rules:
- Only create files under tests/speed-audit/areas/ (your script: tests/speed-audit/areas/<AREA>.js, plus helpers named <AREA>-*.js). Do not edit anything else. Do not git commit, push, or run ship.sh. Never touch ports 4310/4311 and never kill processes you did not start (no pkill/killall).
- The test copies hold made-up data only; saving, deleting and editing there is fine and expected (each startCopy is fresh data).
- Results go to tests/speed-audit/out/ automatically (s.done("<AREA>-<copy>") — pass that exact name so files don't collide with other agents).
- Run `node tests/speed-audit/coverage.js --area=<AREA>` after each run and keep adding taps until your area is at 100% or every remaining handler is explained. Coverage merges ALL agents' runs, so a handler another agent already ran counts too.
- Budget: aim to finish within about 2.5 hours. Rerun only what you need (e.g. COPY=owner) while iterating; do one final full run on all three copies at the end.

Your final message is your report to the coordinator (it is not shown to the owner). Keep it under ~60 lines, plain text:
1. Coverage of your area at the end (handlers x/y, branches x/y) and the list of handlers still not run, each with file:line and one-line reason.
2. The 15 slowest taps by phoneEstMs across copies (label, copy, phoneEstMs, readyMs, fg calls/waves, the calls with their reads).
3. Every row with: repeated sheet reads, 2+ waves of calls, a longest frozen moment over 200 ms, reaction over 150 ms, loadingSeen on a screen that was already loaded, errors, timedOut. One line each, label + what.
4. Anything odd you noticed about speed (a call made twice for one tap, a save that keeps the form open waiting for the server, a screen drawn twice) with the row label. Facts only; say "not verified" for guesses.
5. Recorder problems you hit and the workaround you used.
