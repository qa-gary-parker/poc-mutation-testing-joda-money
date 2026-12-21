#!/usr/bin/env bash
# Runs the scoped scenario with PIT's withHistory and writes results/history/pit.txt.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
OUT=$ROOT/results/history
rm -rf "$OUT"; mkdir -p "$OUT"
reset_subject
mvnd test-compile org.pitest:pitest-maven:mutationCoverage -DwithHistory=true \
  "-DtargetClasses=org.joda.money.format.MoneyFormatter*" > "$OUT/pit.raw" 2>&1 && exit 1 || true
grep -E "pitest-maven:[0-9.]+:mutationCoverage|History has been enabled|BUILD" "$OUT/pit.raw" \
  | sed -E 's/ \(default-cli\)//; s/^\[ERROR\] Failed to execute goal ([^ ]+).*/[ERROR] Failed to execute goal \1/' | sort -u > "$OUT/pit.txt"
rm "$OUT/pit.raw"
grep -q "History has been enabled but no history plugin has been installed" "$OUT/pit.txt"
unzip -Z1 "$ROOT/.tmp/m2/org/pitest/pitest-entry/1.30.2/pitest-entry-1.30.2.jar" | grep -E 'History.*\.class$' | sort > "$OUT/history-classes.txt"
grep -qx "org/pitest/mutationtest/incremental/ErroringHistoryFactory.class" "$OUT/history-classes.txt"
