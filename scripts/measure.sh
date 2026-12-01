#!/usr/bin/env bash
# Runs PIT twice for one scenario and writes results/<scenario>/.
# full:   every class in joda-money.
# scoped: only classes named MoneyFormatter* (MoneyFormatter, MoneyFormatterBuilder, ...), what a PR gate runs for a one-file change.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
SCENARIO=${1:?usage: measure.sh full|scoped}
RUNS=2
case "$SCENARIO" in
  full) FLAGS=() ;;
  scoped) FLAGS=("-DtargetClasses=org.joda.money.format.MoneyFormatter*") ;;
  *) echo "unknown scenario $SCENARIO" >&2; exit 1 ;;
esac

# One JVM per mutant: joda-money's tests share static state (the currency registry), so results depend on test order otherwise.
PIT_FLAGS=(-Dthreads=4 -DmutationUnitSize=1 -DtimeoutConstant=20000)
OUT=$ROOT/results/$SCENARIO
rm -rf "$OUT"; mkdir -p "$OUT"
reset_subject
clean() { sed -E "s#$ROOT#.#g; s#$HOME#~#g; s#/w/#./#g; /^\[INFO\] (Total time|Finished at)/d; /^Time: |^\[INFO\] Download/d"; }

mvnd test > "$OUT/test.raw" 2>&1
clean < "$OUT/test.raw" | grep -E "Tests run:.*Fail|BUILD" | tail -2 > "$OUT/test.txt"; rm "$OUT/test.raw"
grep -q "BUILD SUCCESS" "$OUT/test.txt"

times=()
for i in $(seq "$RUNS"); do
  rm -rf "$ROOT/subject/target/pit-reports"
  start=$(date +%s)
  mvnd test-compile org.pitest:pitest-maven:mutationCoverage "${PIT_FLAGS[@]}" ${FLAGS[@]+"${FLAGS[@]}"} > "$OUT/pit-$i.raw" 2>&1
  times+=($(( $(date +%s) - start )))
  mkdir -p "$OUT/run-$i"
  cp "$ROOT/subject/target/pit-reports/mutations.xml" "$OUT/run-$i/mutations.xml"
  python3 -I "$ROOT/scripts/summarize.py" "$SCENARIO" "$SHA" "$OUT/run-$i/mutations.xml" "$OUT/pit-$i.raw" "$OUT/run-$i"
  clean < "$OUT/pit-$i.raw" | sed -n '/^- Statistics/,/^Enhanced/p' > "$OUT/pit-$i.txt"
  rm "$OUT/pit-$i.raw"
done

for f in summary.json mutants.json; do
  cmp -s "$OUT/run-1/$f" "$OUT/run-2/$f" || { echo "the $RUNS PIT runs differ in $f, see $OUT/run-*/" >&2; exit 1; }
done
mv "$OUT/run-1/summary.json" "$OUT/run-1/mutants.json" "$OUT/"
rm -rf "$OUT/run-1" "$OUT/run-2"

jq -n --arg date "$(date +%F)" --arg os "$(uname -sr) $(uname -m)" --arg times "${times[*]}" \
  --arg cpu "$(sysctl -n machdep.cpu.brand_string 2>/dev/null || grep -m1 'model name' /proc/cpuinfo | cut -d: -f2 | xargs) x $(getconf _NPROCESSORS_ONLN)" \
  --arg jdk "$(docker run --rm "$IMAGE" java -version 2>&1 | head -1)" \
  '{date: $date, jdk: $jdk, pitest: "1.30.2", pitestJunit5Plugin: "1.2.3", threads: 4, mutationUnitSize: 1, timeoutConstantMs: 20000, os: $os, cpu: $cpu, pitSeconds: ($times | split(" ") | map(tonumber)), note: "Local run. Quote run times only from CI."}' > "$OUT/env.json"
jq -r '"\(.scenario): \(.mutants) mutants, score \(.score)%, survived \(.survived), no coverage \(.noCoverage)"' "$OUT/summary.json"
