#!/bin/sh
# Workaround: out/coverage-summary.json (stale, written by an older coverage.js) breaks coverage.js. Run it on a view without it.
D=$(mktemp -d); cd "$(dirname "$0")/.."
for f in out/coverage-*.json; do [ "$(basename $f)" = coverage-summary.json ] || ln -s "$PWD/$f" "$D/$(basename $f)"; done
ln -s "$PWD/out/served" "$D/served"
AUDIT_OUT=$D node coverage.js --area=loans
