#!/bin/sh
# coverage.js trips on a stale out/coverage-summary.json: run it on a folder of links without that file.
D=$(mktemp -d); O="$(cd "$(dirname "$0")/../out" && pwd)"
for f in "$O"/coverage-*.json; do case "$f" in *coverage-summary.json) ;; *) ln -s "$f" "$D/";; esac; done
ln -s "$O/served" "$D/served"
AUDIT_OUT="$D" node "$(dirname "$0")/../coverage.js" "$@"
rm -rf "$D"
