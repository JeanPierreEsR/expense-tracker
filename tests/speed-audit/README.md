# Speed audit (2026-12-16)

Every tap in the app, timed on a test copy slowed to behave like the owner's iPhone, with proof from Chrome's code coverage that
no tap/pick handler was missed. Measuring only: nothing in `docs/` or `backend/` is changed by the audit.

| File | What it is |
|---|---|
| `inventory.js` | Lists every tap / pick / typing handler in the app's code (≈1,250) and the branches inside shared handlers (≈120) |
| `areas.js` | Which area (agent) owns each handler |
| `recorder.js` | The ONE shared way to time a tap (see its header for the API) |
| `coverage.js` | Merges every run's coverage: `node tests/speed-audit/coverage.js --area=<area>` lists what has not run yet |
| `areas/<area>.js` | One sweep script per area |
| `out/` | Results (not in git): `rows-*.json` one row per tap, `coverage-*.json`, `server-*.jsonl` |

## Rules for a sweep script (`areas/<area>.js`)

1. Use only `recorder.js` to start copies and time taps (`startCopy`, `open`, `s.tap/pick/type/check/press/step`, `s.done`).
   Never edit `recorder.js`, `coverage.js`, `areas.js`, `inventory.js`, `docs/`, `backend/` or `tests/harness/`. If the recorder
   has a bug or lacks something, put a workaround in your own file and say so in your report.
2. Run it on the three copies: `owner` (≈7,000 entries, Business on), `friend`, `empty` (a brand-new person). Each is its own
   `startCopy` + `open` + `s.done()`. The script takes the copy from `COPY=owner|friend|empty` (default: all three in turn).
3. Ports: your own, given in your brief (never 4310 or 4311). At most 4 copies run at once on the Mac: `startCopy` waits
   for a free slot by itself. Always `copy.stop()` in a `finally`, so the slot is freed.
4. Label every row `"<Screen>: <what was tapped>"` in plain English, e.g. `"Loans: open a friend's screen"`.
5. Tap like a person: open the screen the way a person reaches it, then tap through it. Before tapping a save or delete,
   fill the form with valid made-up values so the real save runs (the copies hold made-up data; restart = fresh data).
6. When a tutorial starts by itself (dimmed screen, "Exit"), call `await s.exitTutorial()` and go on.
7. A tap that fails (element not found, not visible) is recorded with `failed`; fix the script and run again rather than
   leaving it. A tap that can't be reached on a test copy (real Gmail, the iPhone's photo picker…) is listed in your report.
8. After each run: `node tests/speed-audit/coverage.js --area=<area>` shows the handlers of your area not run yet, with
   `file:line`. Read that code to see how a person reaches it, add the taps, run again. Stop at 100% of your area, or when
   every handler left is explained in your report (unreachable on a test copy, dead code, only reached from another area).
9. Speed doesn't depend on the language: run in English.

## How rows are read

- `reactionMs`: tap → first change on screen. Over 100 ms reads as "did it register?".
- `readyMs`: tap → nothing loading, no call on its way, screen still for 0.6 s (on the test copy, every call waits 300 ms).
- `phoneEstMs`: `readyMs` with each wave of calls replaced by what that call costs on the owner's phone (≈3.5 s per call +
  0.2 s per sheet read + sheet size; fitted to his Performance log of 2026-12-16).
- `calls`: every call to the backend with its sheet reads; `repeated` = a sheet read more than once in one call; `bg` = a
  call the app makes on its own timer, not caused by the tap.
- `longTasks` / `longestTaskMs`: moments the phone is frozen (4× slowed processor).
