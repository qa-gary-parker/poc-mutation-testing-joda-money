# poc-mutation-testing-joda-money

PIT on a real open-source Java library: [joda-money](https://github.com/JodaOrg/joda-money) at a pinned commit, with its own JUnit suite unchanged. This is the demo repo for chapter 10 of [Mutation Testing for the AI Era](https://garyparker.dev/mutation-testing).

## Result

**TLDR:** joda-money's 1,495 tests score 81.62% on PIT 1.30.2: 941 mutants, 768 detected, 166 survived, 7 with no coverage. Two runs gave the same score and the same undetected mutants with one JVM per mutant. PIT's default unit size and timeout did not. PIT's incremental history does not work in the open-source release, so this repo measures a scoped run instead.

A survivor is a change to the code that no test noticed. It is not a bug in joda-money. Some survivors may be equivalent mutants, which no test can detect. This repo does not sort them.

| Scenario | Mutants | Killed | Survived | No coverage | Score | Test strength |
|---|---|---|---|---|---|---|
| `full` | 941 | 768 | 166 | 7 | 81.62% | 82.23% |
| `scoped` (7 classes, below) | 95 | 70 | 25 | 0 | 73.68% | 73.68% |

- Each scenario ran twice. Both runs gave the same counts and the same list of undetected mutants (compared by file, line, mutator, method and description). Killed mutants are compared by count only. The measure script fails if the runs differ.
- Score = detected / all mutants, and equals the "Killed" percentage PIT prints. Test strength leaves out no-coverage mutants. The script checks its numbers against PIT's console line.
- `full` survivors by mutator: `VoidMethodCallMutator` 76, `ConditionalsBoundaryMutator` 37, `MathMutator` 22, `NegateConditionalsMutator` 20, 11 more across four others.
- `full` survivors by file: `MoneyAmountStyle` 45, `BigMoney` 32, `AmountPrinterParser` 15, `DefaultCurrencyUnitDataProvider` 14, `Money` 14.

## Why one JVM per mutant

PIT's default mutation unit size and timeout gave a different score on different runs. Those runs used `-Dthreads=4` and no other PIT setting. CI run 46637208368 produced 81.83% and 81.93% in one job. The PIT reports of both runs are in [`results/ci/run-46637208368/`](results/ci/run-46637208368/). [`diff.json`](results/ci/run-46637208368/diff.json), from `scripts/compare-default.py`, compares them with each other and with `results/full/`.

- One mutant flipped: `CurrencyUnit.registerCurrency`, line 229, `NegateConditionalsMutator`. It survived in the first run and was killed in the second by `test_registeredCurrency_nullCountry`.
- That test tries to register `TST` with a null country and expects `NullPointerException`. The mutant rejects any code that is not registered yet, with a different exception. So it survives only if `TST` is already in the static currency registry, left there by an earlier mutant in the same JVM. Without a mutation, no test registers `TST`, and no test resets the registry.
- Three mutants were killed in both default runs and survive with one JVM per mutant. Each removes a `checkNotNull` call in `CurrencyUnit` (lines 375, 416 and 435). The tests that killed them pass a non-null argument, so the removed call cannot be the reason they failed. State left in the JVM is.
- This is the whole difference between the first default run and the final result: 770 killed, minus these three, plus the line 229 mutant, is 768.

The fix is `-DmutationUnitSize=1` (a fresh JVM per mutant). The runs also set `-DtimeoutConstant=20000`, so that a slow machine does not turn a survivor into a timeout. No mutant timed out in the default CI runs or in the final results. Both scenarios use these settings and `-Dthreads=4`. They are recorded in `results/*/env.json`.

- Price: the second default run took 180 s, from the CI log timestamps. The `full` runs in CI with these settings took 2022 to 2256 s, about 11 to 13 times longer. The CPU of the default run was not recorded.
- The code and tests behind these points are in [`results/subject-excerpts.txt`](results/subject-excerpts.txt).

## Incremental analysis

- PIT's `withHistory` is the incremental mode: it reuses results for classes that did not change. In PIT 1.30.2 it fails at start-up with "History has been enabled but no history plugin has been installed/activated." Output: [`results/history/`](results/history/pit.txt), from `scripts/history.sh`. The open-source jar has the history interfaces and helper classes ([class list](results/history/history-classes.txt)), but the only history factory in it is `ErroringHistoryFactory`, which raises that error. [Arcmutate's docs](https://docs.arcmutate.com/docs/history.html) say history is provided by its `arcmutate-base` plugin. [pitest.org](https://pitest.org/quickstart/incremental_analysis/) still describes the feature as built in.
- The `scoped` scenario is the open-source alternative: restrict `-DtargetClasses` to the classes a change touches. Output: [`results/scoped/`](results/scoped/summary.json).
- The pattern is `org.joda.money.format.MoneyFormatter*`. It matches 7 classes, listed in `mutatedClasses` in `results/scoped/summary.json`: `MoneyFormatter`, `MoneyFormatterBuilder` and its 5 nested classes. This is a slice of the `format` package, not one file.
- Cost: `full` mutates 941 mutants, `scoped` 95. Both use the same settings, so their times are comparable. Quote the run times only from CI.
- CI times ([run 46861226464](https://github.com/qa-gary-parker/poc-mutation-testing-joda-money/actions/runs/46861226464), 2 vCPU): `full` 2059 s and 2022 s, `scoped` 227 s and 227 s. Push and pull request CI runs `scoped` only. `full` runs on manual dispatch.
- A scoped run does not know about the other classes, so it cannot be a repo-wide score.

## Run times

Local run times are in `results/*/env.json`. Quote times only from the CI runs of [`measure.yml`](.github/workflows/measure.yml).

Limits: one library, one commit, PIT's default mutators, 4 threads, one JVM per mutant.

## Run it again

```bash
scripts/setup.sh          # clones joda-money at the pinned commit, patches its pom, warms the Maven cache
scripts/measure.sh full   # rewrites results/full/
scripts/measure.sh scoped # rewrites results/scoped/
```

Needs Docker, git, `jq` and Python 3. Maven and the JDK run in `maven:3-eclipse-temurin-21`.

## Files

- [`scripts/setup.sh`](scripts/setup.sh): fetches joda-money at [`39d5bbf`](https://github.com/JodaOrg/joda-money/tree/39d5bbf91c01dcac8234cc2fb3ac167320df670c) into `subject/` (git-ignored) and applies the pom patch.
- [`config/pit-pom.patch`](config/pit-pom.patch): the only change to the subject. It adds pitest-maven 1.30.2 and pitest-junit5-plugin 1.2.3 to the build plugins. No source or test file changes.
- [`scripts/lib.sh`](scripts/lib.sh): the Docker `mvn` wrapper. It skips joda-money's release checks (rat, checkstyle, spotbugs, pmd, japicmp and others) so only the tests and PIT run.
- [`scripts/measure.sh`](scripts/measure.sh): runs the suite once, runs PIT twice, fails if the runs differ, writes `results/<scenario>/`.
- [`scripts/summarize.py`](scripts/summarize.py): turns PIT's `mutations.xml` into `summary.json` and `mutants.json`.
- `results/<scenario>/`: `summary.json` (the numbers above), `mutants.json` (every mutant that was not killed), `test.txt`, `pit-1.txt`, `pit-2.txt` (PIT statistics), `env.json` (versions, machine, local run times).
- [`scripts/compare-default.py`](scripts/compare-default.py): compares the two default CI runs with each other and with `results/full/`.
- [`scripts/excerpts.sh`](scripts/excerpts.sh): copies the joda-money lines explained above into `results/subject-excerpts.txt`.
- [`.github/workflows/measure.yml`](.github/workflows/measure.yml): runs `scoped` on push and both scenarios on manual dispatch, and fails if `summary.json` or `mutants.json` changes.

## Method

- Tools: PIT (pitest-maven) 1.30.2, pitest-junit5-plugin 1.2.3, JDK 21 Temurin in `maven:3-eclipse-temurin-21`, as recorded in `results/*/env.json`.
- The subject keeps its own runner (JUnit Jupiter 5.11.4 from its pom). The series spec pins 6.1.3; the subject's own version is used.
- PIT runs with `-Dthreads=4 -DmutationUnitSize=1 -DtimeoutConstant=20000` and default mutators.

joda-money is Apache-2.0 licensed. This is a proof of concept and not a maintained library.

<!-- links:start -->
## Links

- Write-up: [PIT on joda-money: 97% Line Coverage, 81.62% Mutation Score, and an Open-Source Limit](https://garyparker.dev/blog/pit-java-mutation-testing-joda-money)
- Video: [youtu.be/NiFcL-Fzz9Q](https://youtu.be/NiFcL-Fzz9Q)
- More experiments: [garyparker.dev/measured](https://garyparker.dev/measured)
- Newsletter: [garyparker.dev/newsletter](https://garyparker.dev/newsletter)
<!-- links:end -->
