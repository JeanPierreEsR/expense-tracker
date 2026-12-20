#!/bin/sh
# coverage.js trips over out/coverage-summary.json (its own output name); run it on a folder of links without that file.
D=/tmp/ov-cov-out; rm -rf $D; mkdir -p $D
O="$(cd "$(dirname "$0")/../out" && pwd)"
for f in "$O"/coverage-*.json; do case "$f" in *coverage-summary.json) ;; *) ln -s "$f" $D/ ;; esac; done
ln -s "$O/served" $D/served
AUDIT_OUT=$D node "$(dirname "$0")/../coverage.js" "$@"
