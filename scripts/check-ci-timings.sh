#!/usr/bin/env bash
set -euo pipefail
d="$(dirname "$0")/../results/ci"
jq -e '
  .runner.cpu == "Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz x 2"
  and .pitSeconds == {"full": [2253, 2256], "scoped": [248, 250]}
  and .jobSeconds == 5099
' "$d/run-50501448080.json" > /dev/null
jq -e '
  .runner.cpu == "AMD EPYC 7763 64-Core Processor x 2"
  and .pitSeconds == {"full": [2059, 2022], "scoped": [227, 227]}
' "$d/run-46861226464.json" > /dev/null
jq -e '.full | map(test("score 81\\.(83|93)%")) == [true, true]' "$d/run-46637208368.json" > /dev/null
jq -e '.runSecondsFromLog.run2 == 180' "$d/run-46637208368.json" > /dev/null
