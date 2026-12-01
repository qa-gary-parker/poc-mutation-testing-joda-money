# Shared by setup.sh and measure.sh.
SHA=39d5bbf91c01dcac8234cc2fb3ac167320df670c
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
SKIP="-Drat.skip -Danimal.sniffer.skip -Djapicmp.skip -Dcheckstyle.skip -Dspotbugs.skip -Dpmd.skip -Djacoco.skip -Dmoditect.skip -Denforcer.skip -Dcyclonedx.skip -Dspdx.skip"
IMAGE=maven:3-eclipse-temurin-21

# Runs mvn in the pinned Temurin 21 image against subject/. The Maven repository is cached in .tmp/m2.
mvnd() {
  mkdir -p "$ROOT/.tmp/m2"
  docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp -e MAVEN_CONFIG=/tmp/.m2 -v "$ROOT/subject":/w -v "$ROOT/.tmp/m2":/m2 -w /w "$IMAGE" \
    mvn -B -Dmaven.repo.local=/m2 $SKIP "$@"
}

reset_subject() {
  git -C "$ROOT/subject" checkout -q --force "$SHA"
  git -C "$ROOT/subject" clean -qfdx
  git -C "$ROOT/subject" apply "$ROOT/config/pit-pom.patch"
}
