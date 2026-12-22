#!/usr/bin/env bash
# Copies the joda-money lines that the README and the post explain into results/subject-excerpts.txt. Needs scripts/setup.sh first.
set -euo pipefail
source "$(dirname "$0")/lib.sh"
cd "$ROOT/subject"
[ "$(git rev-parse HEAD)" = "$SHA" ]
show() { echo "== $1:$2-$3"; git show "$SHA:$1" | sed -n "$2,$3p"; echo; }
M=src/main/java/org/joda/money T=src/test/java/org/joda/money
{
  show $M/MoneyUtils.java 31 35
  show $M/MoneyUtils.java 117 125
  show $M/BigMoney.java 78 93
  show $T/TestBigMoney.java 101 105
  show $M/CurrencyUnit.java 63 71
  show $M/CurrencyUnit.java 228 246
  show $M/CurrencyUnit.java 374 376
  show $M/CurrencyUnit.java 415 422
  show $M/CurrencyUnit.java 434 441
  show $T/TestCurrencyUnit.java 149 153
  show $T/TestCurrencyUnit.java 397 401
  show $T/TestCurrencyUnit.java 425 429
  show $T/format/TestMoneyFormatterBuilder.java 160 170
} > "$ROOT/results/subject-excerpts.txt"
