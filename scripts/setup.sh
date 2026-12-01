#!/usr/bin/env bash
# Fetches joda-money at the pinned commit into subject/, adds the PIT plugin to its pom, and warms the Maven cache.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

if [ ! -d "$ROOT/subject/.git" ]; then
  git init -q "$ROOT/subject"
  git -C "$ROOT/subject" remote add origin https://github.com/JodaOrg/joda-money
fi
git -C "$ROOT/subject" fetch -q --depth 1 origin "$SHA"
reset_subject
[ "$(git -C "$ROOT/subject" rev-parse HEAD)" = "$SHA" ]
mvnd test-compile dependency:resolve-plugins org.pitest:pitest-maven:1.30.2:help > /dev/null
