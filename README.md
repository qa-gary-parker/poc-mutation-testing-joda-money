# poc-mutation-testing-joda-money

PIT on a real open-source Java library: [joda-money](https://github.com/JodaOrg/joda-money) at a pinned commit, with its own JUnit suite unchanged. This is the demo repo for chapter 10 of [Mutation Testing for the AI Era](https://garyparker.dev/mutation-testing).

## Result

**TLDR:** joda-money's 1,495 tests score 81.83% on PIT 1.30.2: 941 mutants, 770 detected, 164 survived, 7 with no coverage. Both runs gave the same score. PIT's incremental history does not work in the open-source release, so this repo measures a scoped run instead.

Survivors in an OSS subject are suite gaps, not bugs. Each one is a change to the code that no test noticed.

| Scenario | Mutants | Killed | Survived | No coverage | Score | Test strength |
|---|---|---|---|---|---|---|
| `full` | 941 | 770 | 164 | 7 | 81.83% | 82.44% |
| `scoped` (7 classes, below) | 95 | 70 | 25 | 0 | 73.68% | 73.68% |

- Each scenario ran twice. Both runs gave the same counts and the same mutants (compared by file, line, mutator, method and description). The measure script fails if they differ.
- Score = detected / all mutants, and equals the "Killed" percentage PIT prints. Test strength leaves out no-coverage mutants. The script checks its numbers against PIT's console line.
- `full` survivors by mutator: `VoidMethodCallMutator` 73, `ConditionalsBoundaryMutator` 37, `MathMutator` 22, `NegateConditionalsMutator` 21, 11 more across four others.
- `full` survivors by file: `MoneyAmountStyle` 45, `BigMoney` 32, `AmountPrinterParser` 15, `DefaultCurrencyUnitDataProvider` 14, `Money` 14.

## Incremental analysis

- PIT's `withHistory` is the incremental mode: it reuses results for classes that did not change. In PIT 1.30.2 it fails at start-up with "History has been enabled but no history plugin has been installed". The open-source jar ships only a stub; the working history plugin is part of the commercial Arcmutate add-on.
- The `scoped` scenario is the open-source alternative: restrict `-DtargetClasses` to the classes a change touches. Output: [`results/scoped/`](results/scoped/summary.json).
- The pattern is `org.joda.money.format.MoneyFormatter*`. It matches 7 classes, listed in `mutatedClasses` in `results/scoped/summary.json`: `MoneyFormatter`, `MoneyFormatterBuilder` and its 5 nested classes. This is a slice of the `format` package, not one file.
- Cost: `full` mutates 941 mutants, `scoped` 95. Quote the run times only from CI.
- A scoped run does not know about the other classes, so it cannot be a repo-wide score.

## Run times

Run times are not a claim from this repo. Local runs are in `results/*/env.json`. Quote times only from the CI runs of [`measure.yml`](.github/workflows/measure.yml).

Limits: one library, one commit, PIT's default mutators, 4 threads.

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
- `results/<scenario>/`: `summary.json` (the numbers above), `mutants.json` (every undetected mutant), `test.txt`, `pit-1.txt`, `pit-2.txt` (PIT statistics), `env.json` (versions, machine, local run times).
- [`.github/workflows/measure.yml`](.github/workflows/measure.yml): runs both scenarios and fails if `summary.json` or `mutants.json` changes.

## Method

- Tools: PIT (pitest-maven) 1.30.2, pitest-junit5-plugin 1.2.3, JDK 21 Temurin in `maven:3-eclipse-temurin-21`, as recorded in `results/*/env.json`.
- The subject keeps its own runner (JUnit Jupiter 5.11.4 from its pom). The series spec pins 6.1.3; the subject's own version is used.
- PIT runs with `-Dthreads=4` and default mutators.

joda-money is Apache-2.0 licensed. This is a proof of concept and not a maintained library.
