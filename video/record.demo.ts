// Records the walkthrough from results/ on stage.html, timed to the narration.
import { test, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const outDir = path.join(here, 'out');
const SPEED = process.env.SPEED ?? '1.15';
const VOICE = process.env.VOICE ?? '';
// Narration clips: NARRATE renders one line (`NARRATE [-v VOICE] -s SPEED -o out.wav "line"`), NARRATE_CHECK checks them all.
// The hash of NARRATE_KEY_FILE joins the clip cache key, so a change to that file renders every line again.
const NARRATE = process.env.NARRATE ?? '';
const NARRATE_CHECK = process.env.NARRATE_CHECK ?? '';
const keyFile = process.env.NARRATE_KEY_FILE ?? '';
const VOICE_KEY = VOICE && keyFile && fs.existsSync(keyFile) ? `${VOICE}:${crypto.createHash('sha1').update(fs.readFileSync(keyFile)).digest('hex').slice(0, 8)}` : VOICE;
// HQ=1: 2x-DPR CDP screencast instead of recordVideo, voice chain, -14 LUFS, variable pauses, room tone
const HQ = !!process.env.HQ;
const GAP = 550;
const GAP_IN = 380; // HQ: pause within a chapter
const GAP_OUT = 1000; // HQ: pause before a new chapter
// A step whose actions outlast its narration still shows its final state this long before the next step
const HOLD = 1200;
// A line may start this many seconds late. More is silence on a still screen, so the take fails.
const MAX_LATE = 1.5;
// FAST=1: no narration, one screenshot per step in out/frames, no video
const FAST = !!process.env.FAST;
// PLAN=1: render the narration, write the predicted out/narration.tsv and out/chapters.txt, no recording
const PLAN = !!process.env.PLAN;

const read = (...p: string[]) => fs.readFileSync(path.join(root, ...p), 'utf8');
const json = (...p: string[]) => JSON.parse(read('results', ...p));

type Summary = {
  scenario: string; subject: { repo: string; sha: string }; mutatedClasses: string[];
  mutants: number; killed: number; timedOut: number; survived: number; noCoverage: number; score: number;
  survivedByMutator: Record<string, number>; survivedByFile: Record<string, number>;
};
type Mutant = { status: 'SURVIVED' | 'NO_COVERAGE'; mutator: string; file: string; method: string; line: number; description: string };
type Flip = { method: string; line: number; mutator: string; killingTests: string[]; run1: { status: string }; run2: { status: string } };
type Diff = { flippedBetweenDefaultRuns: Flip[]; defaultVsFinal: { statuses: Record<string, number>; survivesOnlyInFinal: Flip[]; survivesOnlyInDefault: Flip[] }[] };
type CiRun = { pitSeconds: { full: number[]; scoped: number[] } };
const F = json('full', 'summary.json') as Summary;
const P = json('scoped', 'summary.json') as Summary;
const MUT = json('full', 'mutants.json') as Mutant[];
const ENV = json('full', 'env.json') as { jdk: string; pitest: string; threads: number; mutationUnitSize: number };
const DIFF = json('ci', 'run-46637208368', 'diff.json') as Diff;
const DEF = json('ci', 'run-46637208368.json') as { full: string[]; note: string; runSecondsFromLog: { run2: number } };
const CI_A = json('ci', 'run-50501448080.json') as CiRun;
const CI_B = json('ci', 'run-46861226464.json') as CiRun;
const PIT_F = read('results', 'full', 'pit-1.txt');
const PIT_P = read('results', 'scoped', 'pit-1.txt');
const TEST_TXT = read('results', 'full', 'test.txt');
const HISTORY = read('results', 'history', 'pit.txt').trim();
const HISTORY_CLASSES = read('results', 'history', 'history-classes.txt').trim();
const EXCERPTS = read('results', 'subject-excerpts.txt').replaceAll('\r', '');
const POM = read('config', 'pit-pom.patch');
const MEASURE = read('scripts', 'measure.sh');
const README = read('README.md');

const only = <T>(xs: T[], what: string) => { if (xs.length !== 1) throw new Error(`${xs.length} matches for ${what}`); return xs[0]; };
const num = (n: number) => n.toLocaleString('en-US');
const fx = (n: number, digits = 2) => n.toFixed(digits);
const short = (f: string) => path.basename(f, '.java');
const line = (text: string, needle: string) => only(text.split('\n').filter((l) => l.includes(needle)), needle);
const dedent = (ls: string[]) => { const n = Math.min(...ls.filter(Boolean).map((l) => l.length - l.trimStart().length)); return ls.map((l) => l.slice(n)); };
// Lines from..to of a joda-money file, from results/subject-excerpts.txt
const excerpt = (file: string, from: number, to: number) => {
  const m = only([...EXCERPTS.matchAll(/^== (\S+):(\d+)-(\d+)\n((?:(?!== ).*\n)*)/gm)].filter((x) => path.basename(x[1]) === file && +x[2] <= from && +x[3] >= to), `${file}:${from}-${to}`);
  return dedent(m[4].split('\n').slice(from - +m[2], to - +m[2] + 1));
};
const lineCoverage = (pit: string) => /Line Coverage \(for mutated classes only\): (\d+)\/(\d+) \((\d+)%\)/.exec(pit)!.slice(1).map(Number);

const SURV = MUT.filter((m) => m.status === 'SURVIVED');
const UNDETECTED = F.survived + F.noCoverage;
const MISSED_PCT = Math.round((100 * UNDETECTED) / F.mutants);
const TESTS = Number(/Tests run: (\d+), Failures: 0/.exec(TEST_TXT)![1]);
const [LINES_RUN, LINES, LINE_PCT] = lineCoverage(PIT_F);
const [, , SCOPED_LINE_PCT] = lineCoverage(PIT_P);
const NULL_CHECKS = SURV.filter((m) => m.mutator === 'VoidMethodCallMutator' && m.description.endsWith('::checkNotNull'));
const [VOID, BOUNDARY, MATH, NEGATE] = ['VoidMethodCallMutator', 'ConditionalsBoundaryMutator', 'MathMutator', 'NegateConditionalsMutator'].map((m) => F.survivedByMutator[m]);
const REST = F.survived - VOID - BOUNDARY - MATH - NEGATE;
const FILES = Object.entries(F.survivedByFile);
const HASH = SURV.filter((m) => m.file.endsWith('/MoneyAmountStyle.java') && m.mutator === 'MathMutator' && m.method === 'hashCode');
const DEF_SCORES = DEF.full.map((l) => Number(/score ([\d.]+)%/.exec(l)![1]));
const FLIP = only(DIFF.flippedBetweenDefaultRuns, 'mutant that flipped between the default runs');
const FALSE_KILLS = [...DIFF.defaultVsFinal[0].survivesOnlyInFinal].sort((a, b) => a.line - b.line);
const FULL_S = [...CI_A.pitSeconds.full, ...CI_B.pitSeconds.full];
const FULL_MIN = Math.min(...FULL_S);
const FULL_MAX = Math.max(...FULL_S);
const DEF_S = DEF.runSecondsFromLog.run2;
const FULL_1 = CI_A.pitSeconds.full[0];
const SCOPED_1 = CI_A.pitSeconds.scoped[0];
const OF = excerpt('BigMoney.java', 78, 82);
const NULL_TEST = excerpt('TestBigMoney.java', 101, 105);
const TST_TEST = excerpt('TestCurrencyUnit.java', 150, 152);
const PIT_FLAGS = line(MEASURE, 'PIT_FLAGS=(');
const SCENARIOS = MEASURE.split('\n').filter((l) => /^ {2}(full|scoped)\)/.test(l));

// Every number the narration says, checked against the data before recording
const SPOKEN: [string, number, number][] = [
  ['lines run, %', LINE_PCT, 97],
  ['lines run / lines, %', Math.round((100 * LINES_RUN) / LINES), 97],
  ['undetected / mutants, %', MISSED_PCT, 18],
  ['mutants', F.mutants, 941],
  ['killed', F.killed, 768],
  ['survived', F.survived, 166],
  ['no coverage', F.noCoverage, 7],
  ['mutation score, %', F.score, 81.62],
  ['killed / mutants, %', Math.round((10000 * F.killed) / F.mutants) / 100, 81.62],
  ['score as PIT prints it, %', Number(/Killed \d+ \((\d+)%\)/.exec(PIT_F)![1]), 82],
  ['tests', TESTS, 1495],
  ['removed method calls', VOID, 76],
  ['removed null checks', NULL_CHECKS.length, 64],
  ['MoneyAmountStyle survivors', FILES[0][1], 45],
  ['hashCode arithmetic survivors', HASH.length, 16],
  ['default score, run 1', DEF_SCORES[0], 81.83],
  ['default score, run 2', DEF_SCORES[1], 81.93],
  ['killed in default run 1', DIFF.defaultVsFinal[0].statuses.KILLED, 770],
  ['kills that do not repeat', FALSE_KILLS.length, 3],
  ['mutation unit size', ENV.mutationUnitSize, 1],
  ['default run, minutes', DEF_S / 60, 3],
  ['fastest full run, minutes', Math.round(FULL_MIN / 60), 34],
  ['slowest full run, minutes', Math.round(FULL_MAX / 60), 38],
  ['scoped classes', P.mutatedClasses.length, 7],
  ['scoped mutants', P.mutants, 95],
  ['scoped run, minutes', Math.round(SCOPED_1 / 60), 4],
  ['full / scoped', Math.round(FULL_1 / SCOPED_1), 9],
  ['scoped score, %', P.score, 73.68],
  ['scoped line coverage, %', SCOPED_LINE_PCT, 99],
];
for (const [what, got, said] of SPOKEN) if (got !== said) throw new Error(`narration says ${said} for ${what}, data has ${got}`);
const has = (ls: Mutant[], method: string, n: number, mutator: string) => ls.some((m) => m.method === method && m.line === n && m.mutator === mutator);
const checks: [string, boolean][] = [
  ['nothing timed out in the default runs, so the timeout setting did not change the score', DIFF.defaultVsFinal.every((d) => !d.statuses.TIMED_OUT)],
  ['joda-money at 39d5bbf in both scenarios', F.subject.sha.startsWith('39d5bbf') && P.subject.sha === F.subject.sha && F.subject.repo === 'JodaOrg/joda-money'],
  ['PIT 1.30.2 on JDK 21', ENV.pitest === '1.30.2' && ENV.jdk.includes('"21.') && POM.includes('<version>1.30.2</version>')],
  ['the counts add up and nothing timed out', F.killed + F.survived + F.noCoverage === F.mutants && F.timedOut + P.timedOut === 0 && SURV.length === F.survived],
  ['BigMoney.of line 80 is a removed null check that survives', SURV.some((m) => m.file.endsWith('/BigMoney.java') && m.line === 80 && m.description.endsWith('::checkNotNull')) && OF[2].includes('checkNotNull(amount')],
  ['getClass is called on the amount two lines after the check', OF[4].includes('amount.getClass()')],
  ['the null test expects only a NullPointerException', NULL_TEST[2].includes('NullPointerException.class') && NULL_TEST[3].includes('BigMoney.of(GBP, (BigDecimal) null)') && !NULL_TEST.join().includes('Message')],
  ['two runs, same counts, same undetected mutants', README.includes('Each scenario ran twice. Both runs gave the same counts and the same list of undetected mutants')],
  ['the default runs changed no PIT setting but the threads', DEF.note.includes("default mutation unit size and timeout with -Dthreads=4") && ENV.threads === 4],
  ['line 229 survived, then was killed', FLIP.line === 229 && FLIP.run1.status === 'SURVIVED' && FLIP.run2.status === 'KILLED'],
  ['line 229 is killed with a fresh JVM', !MUT.some((m) => m.file.endsWith('/CurrencyUnit.java') && m.line === 229 && m.mutator === FLIP.mutator)],
  ['the three false kills are the same in both default runs and survive with a fresh JVM', FALSE_KILLS.map((m) => m.line).join() === '375,416,435' && DIFF.defaultVsFinal.every((d) => d.survivesOnlyInFinal.length === 3 && d.survivesOnlyInFinal.every((m) => has(SURV, m.method, m.line, m.mutator)))],
  ['first default run: killed - 3 + 1 = final', DIFF.defaultVsFinal[0].statuses.KILLED - FALSE_KILLS.length + DIFF.defaultVsFinal[0].survivesOnlyInDefault.length === F.killed],
  ['the killing tests pass a non-null argument', README.includes('The tests that killed them pass a non-null argument')],
  ['line 229 survives only with TST left in the registry', README.includes('it survives only if `TST` is already in the static currency registry, left there by an earlier mutant in the same JVM') && TST_TEST[2].includes('"TST"')],
  ['the repeatable score is lower than both default scores', DEF_SCORES.every((s) => s > F.score)],
  ['history stops with an error', HISTORY.includes('BUILD FAILURE') && HISTORY.includes('no history plugin has been installed/activated')],
  ['one history factory class besides the interface', HISTORY_CLASSES.split('\n').filter((l) => l.endsWith('HistoryFactory.class')).map((l) => path.basename(l)).join() === 'HistoryFactory.class,ErroringHistoryFactory.class'],
  ['Arcmutate has the working one', README.includes('provided by its `arcmutate-base` plugin')],
  ['the scoped run sets targetClasses', SCENARIOS[1].includes('-DtargetClasses=')],
];
for (const [what, ok] of checks) if (!ok) throw new Error(`narration says: ${what}`);

function speech(text: string) {
  if (FAST) return { wav: '', seconds: 0.3 };
  const dir = path.join(outDir, 'audio');
  fs.mkdirSync(dir, { recursive: true });
  const wav = path.join(dir, crypto.createHash('sha1').update(VOICE_KEY + SPEED + text).digest('hex').slice(0, 12) + '.wav');
  if (!fs.existsSync(wav)) {
    if (!NARRATE) throw new Error(`no clip for "${text}" and no NARRATE command`);
    execFileSync(NARRATE, [...(VOICE ? ['-v', VOICE] : []), '-s', SPEED, '-o', wav, text]);
  }
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav], { encoding: 'utf8' }));
  return { wav, seconds };
}

type Stage = (fn: string, ...args: unknown[]) => Promise<void>;
// until(f): wait until f of the step's line has been spoken, so a second change lands mid-line
type Step = { ch?: string; cap: string; say: string; act?: (S: Stage, until: (f: number) => Promise<void>) => Promise<unknown> };

const li = (text: string, note = '', cls = '') => `<li><b${cls ? ` class="${cls}"` : ''}>›</b>${text}${note ? `<span>${note}</span>` : ''}</li>`;
const change = (n: number, text: string, note: string) => `<li><b>${n}</b>${text}<span>${note}</span></li>`;
const say = (html: string) => `<div class="say">${html}</div>`;
const KEY: [string, string][] = [[`${F.killed} killed`, 'pass'], [`${F.survived} survived`, 'fail'], [`${F.noCoverage} no coverage`, 'warn']];
// One square per mutant: killed, then survived, then no coverage
const TILE_COLS = 86;
const tileMarks = (k: string, s: string, n: string) => k.repeat(F.killed) + s.repeat(F.survived) + n.repeat(F.noCoverage);
const cell = (status: string): [string, string] => (status === 'KILLED' ? ['killed', 'pass'] : ['survived', 'fail']);
const FLIP_LABEL = `line ${FLIP.line}`;
const STATES: [string, string[]][] = [
  [FLIP_LABEL, [FLIP.run1.status, FLIP.run2.status, 'KILLED']],
  ...FALSE_KILLS.map((m): [string, string[]] => [`line ${m.line}, null check`, ['KILLED', 'KILLED', 'SURVIVED']]),
];
const states = async (S: Stage, title: string, sub: string, cols: number, rows: number) => {
  await S('chart', title, sub, 'states');
  await S('append', '.chart', `<div class="seq head"><span class="lab"></span>${['default run 1', 'default run 2', 'fresh JVM'].slice(0, cols).map((h) => `<i>${h}</i>`).join('')}</div>`);
  for (const [label, st] of STATES.slice(0, rows)) await S('seqrow', label, st.slice(0, cols).map(cell));
};

const steps: Step[] = [
  {
    ch: '97% of lines, 18% missed',
    cap: `Lines the tests run: ${LINE_PCT}% · changes they miss: ${MISSED_PCT}%`,
    say: 'These Java tests run ninety-seven percent of the lines, but miss eighteen percent of the small changes PIT makes to the code.',
    act: async (S, until) => {
      await S('tiles', `${num(TESTS)} Java tests, all passing`, `joda-money · PIT ${ENV.pitest} · each square is one small change PIT made to the code`, '.'.repeat(F.mutants), 'hero', TILE_COLS);
      await S('bar', 'Lines they run', LINE_PCT, 100, 'pass', '%');
      await until(0.45);
      await S('retile', tileMarks('K', 'S', 'S'));
      await S('bar', 'Changes they miss', MISSED_PCT, 100, 'fail', '%');
    },
  },
  {
    cap: 'Covered code can change and every test still passes',
    say: 'So covered code can change, and every test still passes.',
    act: async (S) => {
      await S('retile', tileMarks('k', 'S', 's'));
      await S('append', '.chart', say(`<b>${F.survived}</b> of these ${F.mutants} changes: the tests run that code, and none of them fails`));
    },
  },
  {
    cap: 'BigMoney.of, line 80: PIT deletes the null check',
    say: 'Here is one of those changes. PIT deletes the check that an amount is not null.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 'c', 'BigMoney.java', 'fail', 'big code');
      await S('code', 'c', OF.map((l) => `  ${l}`).join('\n'));
      await until(0.35);
      await S('wipe', 'c');
      for (const [i, l] of OF.entries()) await S('code', 'c', `${i === 2 ? '-' : ' '} ${l}`, i === 2 ? 'del' : 'o');
      await S('mark', 'c', 'checkNotNull(amount');
      await S('label', 'c', 'line 80 · deleted', 'fail');
    },
  },
  {
    cap: 'The test still passes: getClass() throws the same exception',
    say: 'The test for a null amount still passes. It only expects a null pointer exception, and two lines later, get class throws one anyway.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 't', 'TestBigMoney.java', 'pass', 'big code');
      await S('code', 't', NULL_TEST.join('\n'));
      await S('label', 't', 'still passes', 'pass');
      await until(0.32);
      await S('mark', 't', 'NullPointerException');
      await until(0.62);
      await S('clear');
      await S('term', 'c', 'BigMoney.java', 'fail', 'big code');
      for (const [i, l] of OF.entries()) await S('code', 'c', `${i === 2 ? '-' : ' '} ${l}`, i === 2 ? 'del' : 'o');
      await S('mark', 'c', 'amount.getClass()');
      await S('label', 'c', 'line 82 · NullPointerException', 'warn');
    },
  },
  {
    cap: 'What else do these tests miss?',
    say: 'So what else do tests with ninety-seven percent coverage miss?',
    act: async (S) => {
      await S('clear');
      await S('tiles', `${UNDETECTED} changes missed`, `${F.mutants} changes: ${F.survived} survived + ${F.noCoverage} on lines no test runs`, tileMarks('k', 'S', 'S'), 'hero', TILE_COLS);
      await S('append', '.chart', '<div class="q">What else do they miss?</div>');
    },
  },
  {
    ch: 'The mutation score',
    cap: 'killed = a test failed · survived = tests ran it, none failed',
    say: 'PIT calls each change a mutant. If a test fails, the mutant is killed. If the tests run it and all pass, it survives.',
    act: async (S, until) => {
      await S('clear');
      await S('card', `<h1>Mutant = one small change</h1><ul></ul>`);
      await until(0.3);
      await S('append', '.card ul', li('Killed: a test failed'));
      await until(0.6);
      await S('append', '.card ul', li('Survived: tests ran the changed line, and all of them passed', '', 'r'));
    },
  },
  {
    cap: `${F.mutants} mutants: ${F.killed} killed · ${F.survived} survived · ${F.noCoverage} no coverage`,
    say: 'PIT made nine hundred and forty-one. The tests killed seven hundred and sixty-eight, and one hundred and sixty-six survived. The last seven are on lines that no test runs.',
    act: async (S, until) => {
      await S('clear');
      await S('tiles', `${F.mutants} mutants`, 'every class in the library', '.'.repeat(F.mutants), 'top', TILE_COLS);
      await until(0.22);
      await S('retile', tileMarks('K', '.', '.'));
      await until(0.5);
      await S('retile', tileMarks('K', 'S', '.'));
      await until(0.74);
      await S('retile', tileMarks('K', 'S', 'N'));
      await S('key', KEY);
    },
  },
  {
    cap: `Mutation score: ${F.killed} ÷ ${F.mutants} = ${fx(F.score)}%`,
    say: 'Killed divided by all of them is the mutation score: eighty-one point six two percent. PIT prints it rounded, as eighty-two.',
    act: async (S, until) => {
      await S('append', '.chart', `<div class="eq">${F.killed} ÷ ${F.mutants} = <span class="g">${fx(F.score)}%</span></div>`);
      await until(0.62);
      await S('clear');
      await S('term', 'r', 'results/full/pit-1.txt', 'pass', 'big');
      await S('code', 'r', [line(PIT_F, 'Line Coverage'), line(PIT_F, 'Generated')].join('\n'));
      await S('mark', 'r', 'Generated');
    },
  },
  {
    cap: 'Line coverage says a line ran, not that a test checked it',
    say: 'The same report has the line coverage, ninety-seven percent. That says a line ran. It does not say that any test checked what the line did.',
    act: async (S, until) => {
      await S('mark', 'r', 'Line Coverage');
      await until(0.4);
      await S('label', 'r', `${num(LINES_RUN)} of ${num(LINES)} lines ran`, 'pass');
      await until(0.65);
      await S('code', 'r', '\ncoverage: the line ran\nmutation score: a test failed when the line changed', 'add');
    },
  },
  {
    ch: 'The setup',
    cap: `joda-money at ${F.subject.sha.slice(0, 7)} · its own ${num(TESTS)} tests, unchanged`,
    say: 'The library is open source, and handles amounts of money in Java. The commit is fixed, and the tests are its own: one thousand four hundred and ninety-five of them.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 't', 'results/full/test.txt', 'pass', 'big');
      await S('code', 't', TEST_TXT.trim());
      await S('label', 't', `joda-money @ ${F.subject.sha.slice(0, 7)}`, 'muted');
      await until(0.42);
      await S('code', 't', `\njoda-money at one fixed commit: ${F.subject.sha.slice(0, 7)}`, 'add');
      await S('mark', 't', 'one fixed commit');
      await until(0.7);
      await S('mark', 't', `Tests run: ${TESTS}`);
    },
  },
  {
    cap: `PIT ${ENV.pitest} · JDK 21 · default mutators · 2 runs, the same score`,
    say: 'PIT runs on Java twenty-one, with its default kinds of change. This is the result of two runs, and the tests missed the same changes in both.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 'p', 'config/pit-pom.patch', 'pass', 'big');
      await S('code', 'p', dedent(POM.split('\n').filter((l) => l.startsWith('+ ')).slice(0, 4).map((l) => l.slice(1))).join('\n'));
      await S('mark', 'p', '1.30.2');
      await until(0.35);
      await S('code', 'p', `\nJDK 21, PIT's default mutators`, 'add');
      await S('mark', 'p', 'default mutators');
      await until(0.65);
      await S('code', 'p', `2 runs: the same ${UNDETECTED} changes missed`, 'ins');
      await S('mark', 'p', '2 runs');
    },
  },
  {
    ch: 'What the tests miss',
    cap: `${VOID} of ${F.survived} survivors: a deleted method call · ${NULL_CHECKS.length} are null checks`,
    say: 'The largest group of survivors is seventy-six deleted method calls. Sixty-four of those are null checks, like the first example.',
    act: async (S, until) => {
      await S('clear');
      await S('chart', `${F.survived} survivors by kind of change`, 'full run · PIT default mutators', 'wide');
      await Promise.all(([['method call deleted', VOID], ['boundary moved, such as < to <=', BOUNDARY], ['arithmetic changed', MATH], ['condition negated', NEGATE], ['four other kinds', REST]] as const)
        .map(([l, n]) => S('bar', l.replace(/</g, '&lt;'), n, VOID, 'fail', '', false, 0)));
      await until(0.5);
      for (const i of [1, 2, 3, 4]) await S('dimrow', i);
      await S('append', '.chart', say(`<b>${NULL_CHECKS.length}</b> of the ${VOID} deleted calls are <b>checkNotNull</b>`));
    },
  },
  {
    cap: 'A surviving null check is not always a missing test',
    say: 'That does not mean nobody tests for null. In that example there was a test. The exception just came from another line.',
    act: async (S, until) => {
      await S('drop', '.chart .say');
      await S('append', '.chart', '<div class="ex">null amount → <span class="r">check deleted</span> → getClass() throws → <span class="g">test passes</span></div>');
      await until(0.55);
      await S('append', '.chart', say('<b>BigMoney.of:</b> the null case has a test, and it still passes'));
    },
  },
  {
    cap: FILES.slice(0, 3).map(([f, n]) => `${short(f)} ${n}`).join(' · '),
    say: 'By file, one class stands out: money amount style, with forty-five survivors. It holds the settings for how an amount is printed.',
    act: async (S, until) => {
      await S('clear');
      await S('chart', `${F.survived} survivors by file`, `the top five of ${FILES.length} files`, 'wide');
      await Promise.all(FILES.slice(0, 5).map(([f, n]) => S('bar', short(f), n, FILES[0][1], 'fail', '', false, 0)));
      await until(0.55);
      for (const i of [1, 2, 3, 4]) await S('dimrow', i);
    },
  },
  {
    cap: `${HASH.length} of the ${FILES[0][1]}: arithmetic inside hashCode()`,
    say: 'Sixteen of those are changes to the arithmetic in its hash code method. PIT can swap a plus for a minus there, and no test fails.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 'h', 'MoneyAmountStyle.hashCode(), from mutants.json', 'fail', 'big');
      await S('code', 'h', HASH.slice(0, 6).map((m) => `line ${m.line}  ${m.description}`).join('\n'));
      await S('label', 'h', `${HASH.length} arithmetic survivors`, 'fail');
      await S('code', 'h', `… ${HASH.length - 6} more`, 'm');
      await until(0.55);
      await S('mark', 'h', 'addition with subtraction');
    },
  },
  {
    cap: 'Some survivors may be equivalent: no test can detect them',
    say: 'So a survivor is a question, not a bug. Some of these changes may be ones that no test could ever catch. I did not sort them.',
    act: async (S, until) => {
      await S('clear');
      await S('card', '<h1>A survivor is a question</h1><ul></ul>');
      await until(0.22);
      await S('append', '.card ul', li('It is not a bug in joda-money', '', 'r'));
      await until(0.42);
      await S('append', '.card ul', li('It may be an equivalent mutant: a change no test can detect', '', 'w'));
      await until(0.8);
      await S('append', '.card ul', li(`So ${F.survived} is not a count of missing tests`, '', 'm'));
    },
  },
  {
    ch: 'The score that moved',
    cap: `Same code, PIT's default settings: ${fx(DEF_SCORES[0])}%, then ${fx(DEF_SCORES[1])}%`,
    say: "Now the trap. Before those two runs, I had used PIT's default settings, and the score moved: eighty-one point eight three, then eighty-one point nine three. The code had not changed.",
    act: async (S, until) => {
      await S('clear');
      await S('card', `<h1>Same code, same tests</h1><p>PIT defaults, ${ENV.threads} threads · two runs in one CI job</p><div class="cols"></div>`);
      await until(0.45);
      await S('append', '.cols', `<div class="col"><b>${fx(DEF_SCORES[0])}%</b><span>default run 1</span></div>`);
      await until(0.65);
      await S('append', '.cols', `<div class="col"><b class="w">${fx(DEF_SCORES[1])}%</b><span>default run 2</span></div>`);
    },
  },
  {
    cap: `CurrencyUnit, line ${FLIP.line}: survived, then killed`,
    say: 'One mutant had changed sides. It survived the first run, and was killed in the second.',
    act: async (S) => {
      await S('clear');
      await states(S, 'CurrencyUnit.java', 'the only mutant that differs between the two default runs', 2, 1);
    },
  },
  {
    cap: 'The registry is static: what one mutant leaves, the next one sees',
    say: 'The test for that line tries to register a made-up currency. The mutant survives only when an earlier mutant left that currency in memory, because PIT reuses the same Java process.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 't', 'TestCurrencyUnit.java', 'warn', 'big');
      await S('code', 't', TST_TEST.join('\n'));
      await until(0.3);
      await S('mark', 't', '"TST"');
      await S('label', 't', 'TST: a made-up currency', 'warn');
      await until(0.6);
      await S('code', 't', '\nearlier mutant registers TST\n→ TST stays in the static registry\n→ the line 229 mutant survives', 'add');
    },
  },
  {
    cap: `${FALSE_KILLS.length} more kills came from leftovers: lines ${FALSE_KILLS.map((m) => m.line).join(', ')}`,
    say: 'Three more were killed in both of those runs. Each one only deletes a null check, and the tests that killed them never pass a null. So something else broke those tests.',
    act: async (S, until) => {
      await S('clear');
      await states(S, 'CurrencyUnit.java', 'default settings', 2, 4);
      await until(0.35);
      await S('append', '.chart', say('the killing tests pass a real value, so the deleted null check cannot be why they failed'));
      await until(0.75);
      await S('append', '.chart', say('<b>what is left:</b> state from an earlier mutant'));
    },
  },
  {
    cap: '-DmutationUnitSize=1: a fresh Java process for every mutant',
    say: 'The fix is one setting: mutation unit size, set to one. Every mutant gets a fresh Java process, and both runs then score eighty-one point six two.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 'm', 'scripts/measure.sh', 'pass', 'big');
      await S('code', 'm', PIT_FLAGS);
      await until(0.2);
      await S('mark', 'm', 'mutationUnitSize=1');
      await until(0.45);
      await S('code', 'm', '\none fresh Java process (JVM) per mutant', 'add');
      await until(0.7);
      await S('code', 'm', `run 1: ${fx(F.score)}%\nrun 2: ${fx(F.score)}%`, 'ins');
      await S('mark', 'm', 'run 2');
    },
  },
  {
    cap: `Default run 1 killed ${DIFF.defaultVsFinal[0].statuses.KILLED} · fresh JVM per mutant: ${F.killed}, or ${fx(F.score)}%`,
    say: 'The first default run killed seven hundred and seventy mutants. With fresh processes, those three survive, and the one that moved is killed. That makes seven hundred and sixty-eight, so the score that repeats is lower than both default scores.',
    act: async (S, until) => {
      await S('clear');
      await states(S, 'CurrencyUnit.java', 'default settings, then one fresh JVM per mutant', 3, 4);
      await until(0.05);
      await S('append', '.chart', say(`<b>${DIFF.defaultVsFinal[0].statuses.KILLED} killed</b> in default run 1`));
      await until(0.4);
      await S('append', '.chart .say', ` · ${FALSE_KILLS.length} of them now survive · line ${FLIP.line} is now killed`);
      await until(0.72);
      await S('append', '.chart', `<div class="eq">${DIFF.defaultVsFinal[0].statuses.KILLED} − ${FALSE_KILLS.length} + 1 = <span class="g">${F.killed} killed</span></div>`);
    },
  },
  {
    cap: `Default: ${DEF_S} s · fresh JVM per mutant: ${num(FULL_MIN)} to ${num(FULL_MAX)} s`,
    say: 'The price is time. A default run took three minutes. With a fresh process for every mutant, a full run took thirty-four to thirty-eight.',
    act: async (S, until) => {
      await S('clear');
      await S('chart', 'Full run on CI, seconds', `${F.mutants} mutants · GitHub Actions`, 'wide');
      await until(0.15);
      await S('bar', 'default settings', DEF_S, FULL_MAX, 'pass', 's', false, 0);
      await until(0.5);
      await S('range', 'fresh JVM per mutant', FULL_MIN, FULL_MAX, FULL_MAX, 'warn');
      await until(0.8);
      await S('append', '.chart', say(`about <b>${Math.round(FULL_MIN / DEF_S)} to ${Math.round(FULL_MAX / DEF_S)} times</b> as long; the CPU of the default run was not recorded`));
    },
  },
  {
    ch: 'The open-source limit',
    cap: `withHistory in open-source PIT ${ENV.pitest}: BUILD FAILURE`,
    say: 'At that price, you would rather skip the classes that did not change. There is a mode for that, called with history. In the open-source release, it stops with this error.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 'h', 'results/history/pit.txt', 'fail', 'big');
      await S('code', 'h', HISTORY);
      await until(0.42);
      await S('label', 'h', '-DwithHistory=true', 'warn');
      await until(0.6);
      await S('mark', 'h', 'no history plugin');
    },
  },
  {
    cap: 'Only factory implementation: ErroringHistoryFactory · the real one is paid',
    say: "The only history factory in the free jar is one that raises that error. The one that works is in a commercial plugin.",
    act: async (S, until) => {
      await S('clear');
      await S('term', 'j', 'results/history/history-classes.txt', 'warn', 'big');
      await S('code', 'j', HISTORY_CLASSES.split('\n').map((l) => path.basename(l)).join('\n'));
      await until(0.25);
      await S('mark', 'j', 'ErroringHistoryFactory');
      await until(0.6);
      await S('label', 'j', 'working history: arcmutate-base plugin, commercial', 'warn');
    },
  },
  {
    cap: `-DtargetClasses: ${P.mutants} mutants in ${SCOPED_1} s · full run: ${F.mutants} in ${num(FULL_1)} s`,
    say: 'The free way is to limit the run. Set target classes to the ones your change touches. I measured seven classes, also with a fresh process for every mutant: ninety-five mutants, in about four minutes. That is about nine times faster than the full run with the same setting.',
    act: async (S, until) => {
      await S('clear');
      await S('term', 'm', 'scripts/measure.sh', 'pass', 'big');
      await S('code', 'm', dedent(SCENARIOS).join('\n'));
      await until(0.13);
      await S('mark', 'm', '-DtargetClasses');
      await until(0.32);
      await S('clear');
      await S('chart', 'One run on CI, seconds', `fresh JVM per mutant in both · scoped = ${P.mutatedClasses.length} classes`, 'wide');
      await S('bar', `full, ${F.mutants} mutants`, FULL_1, FULL_1, 'warn', 's', false, 0);
      await until(0.57);
      await S('bar', `scoped, ${P.mutants} mutants`, SCOPED_1, FULL_1, 'pass', 's', false, 0);
      await until(0.78);
      await S('append', '.chart', say(`about <b>${Math.round(FULL_1 / SCOPED_1)} times</b> faster`));
    },
  },
  {
    cap: `The ${P.mutatedClasses.length} classes: ${SCOPED_LINE_PCT}% line coverage, ${fx(P.score)}% mutation score`,
    say: 'Those seven classes have ninety-nine percent coverage, and a mutation score of only seventy-three point six eight. The higher coverage has the lower score.',
    act: async (S, until) => {
      await S('clear');
      await S('chart', 'Coverage and mutation score', `the whole library, and the ${P.mutatedClasses.length} MoneyFormatter classes`, 'wide');
      await S('bar', 'line coverage, full', LINE_PCT, 100, 'pass', '%', true, 0);
      await S('bar', 'line coverage, 7 classes', SCOPED_LINE_PCT, 100, 'pass', '%', false, 0);
      await until(0.42);
      await S('group', 'mutation score');
      await S('bar', 'mutation score, full', F.score, 100, 'warn', '%', true, 2);
      await S('bar', 'mutation score, 7 classes', P.score, 100, 'warn', '%', false, 2);
      await until(0.76);
      for (const i of [0, 2]) await S('dimrow', i);
    },
  },
  {
    ch: 'What to do',
    cap: 'Read the mutation score next to line coverage',
    say: 'So read the mutation score next to line coverage. Coverage shows what ran. The score shows what the tests would notice.',
    act: async (S, until) => {
      await S('clear');
      await S('card', `<h1>What to do</h1><ul>${change(1, 'Read the mutation score next to line coverage', `here: ${LINE_PCT}% of lines run, ${fx(F.score)}% of changes caught`)}</ul>`);
      await until(0.5);
      await S('on', '.card li');
    },
  },
  {
    cap: 'Pull request: only the changed classes · nightly: the full run',
    say: 'On a pull request, limit PIT to the classes you changed. Run the whole library every night.',
    act: async (S, until) => {
      await S('append', '.card ul', change(2, 'On a pull request, set -DtargetClasses', 'to the classes the change touches'));
      await until(0.6);
      await S('append', '.card li:last-child span', ' · full run: nightly');
      await S('on', '.card li:last-child');
    },
  },
  {
    cap: 'Score moves with no code change? Set -DmutationUnitSize=1',
    say: 'And if the result moves with no change to the code, set mutation unit size to one, and expect a slower run.',
    act: async (S, until) => {
      await S('append', '.card ul', change(3, 'If the score moves, set -DmutationUnitSize=1', 'a fresh JVM for every mutant'));
      await until(0.65);
      await S('append', '.card li:last-child span', ` · about ${Math.round(FULL_MIN / DEF_S)} to ${Math.round(FULL_MAX / DEF_S)} times as long here`);
      await S('on', '.card li:last-child');
    },
  },
];

const END_SECONDS = 10;
const END_SAY = 'The setup, every result and the CI runs are linked in the description.';

test('record the walkthrough', async ({ browser }, testInfo) => {
  const says = [...steps.map((s) => s.say), END_SAY];
  let clips = says.map(speech);
  if (NARRATE_CHECK && !FAST) {
    const tsv = path.join(outDir, 'narration-pre.tsv');
    fs.writeFileSync(tsv, says.map((s) => `0\t${s}`).join('\n') + '\n');
    execFileSync(NARRATE_CHECK, [tsv, path.join(outDir, 'audio'), VOICE, SPEED, '4'], { stdio: 'inherit' });
    clips = says.map(speech);
  }
  if (PLAN) {
    // The same timing as an HQ recording whose actions fit inside the narration
    let t = 0.4;
    const tsv: string[] = [];
    const chapters: string[] = [];
    for (const [i, step] of steps.entries()) {
      if (step.ch) chapters.push(`${chapters.length ? `${Math.floor(t / 60)}:${String(Math.floor(t) % 60).padStart(2, '0')}` : '0:00'} ${step.ch}`);
      tsv.push(`${t.toFixed(2)}\t${step.say}`);
      t += clips[i].seconds + (steps[i + 1]?.ch || i === steps.length - 1 ? GAP_OUT : GAP_IN) / 1000;
    }
    tsv.push(`${t.toFixed(2)}\t${END_SAY}`);
    fs.writeFileSync(path.join(outDir, 'narration.tsv'), tsv.join('\n') + '\n');
    fs.writeFileSync(path.join(outDir, 'chapters.txt'), chapters.join('\n') + '\n');
    console.log(`predicted ${(t + END_SECONDS).toFixed(1)} s\n${chapters.join('\n')}`);
    return;
  }
  const viewport = testInfo.project.use.viewport!;
  const context = await browser.newContext(HQ
    ? { viewport, deviceScaleFactor: 2 }
    : { viewport, recordVideo: { dir: testInfo.outputDir, size: viewport } });
  const page: Page = await context.newPage();
  const frames: { t: number; file: string }[] = [];
  const frameDir = path.join(outDir, 'hq-frames');
  let cdp: Awaited<ReturnType<typeof context.newCDPSession>> | undefined;
  if (HQ && !FAST) {
    fs.rmSync(frameDir, { recursive: true, force: true });
    fs.mkdirSync(frameDir, { recursive: true });
    cdp = await context.newCDPSession(page);
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      const file = path.join(frameDir, `${String(frames.length).padStart(6, '0')}.jpg`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      frames.push({ t: metadata.timestamp! * 1000, file });
      cdp!.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
  }
  await page.goto('file://' + path.join(here, 'stage.html'));
  await page.evaluate(() => document.fonts.ready);
  const S: Stage = (fn, ...args) => page.evaluate(([f, a]) => (window as any).S[f as string](...(a as unknown[])), [fn, args] as const);

  if (cdp) await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: viewport.width, maxHeight: viewport.height, everyNthFrame: 1 });
  const start = Date.now();
  const at = () => (Date.now() - start) / 1000;
  const cues: { at: number; wav: string; say: string }[] = [];
  const gapAfter = (i: number) => (HQ ? (steps[i + 1]?.ch || i === steps.length - 1 ? GAP_OUT : GAP_IN) : GAP);
  const cue = (i: number, say: string) => {
    const now = at();
    const late = i && !FAST ? now - cues[i - 1].at - clips[i - 1].seconds - gapAfter(i - 1) / 1000 : 0;
    if (late > MAX_LATE) throw new Error(`line ${i + 1} starts ${late.toFixed(1)} s late ("${say.slice(0, 50)}"): shorten the actions of the step before it, or record again if the take stalled`);
    cues.push({ at: now, wav: clips[i].wav, say });
  };
  const chapters: string[] = [];
  let chapter = 0;
  // A system sleep freezes the take but not the clock, which leaves a silent gap in the video: fail the take instead
  let tick = Date.now();
  let stalled = 0;
  const watch = setInterval(() => { stalled = Math.max(stalled, Date.now() - tick); tick = Date.now(); }, 250).unref();
  const noStall = (where: string) => {
    if (stalled > 10000) throw new Error(`the take stalled ${(stalled / 1000).toFixed(1)} s at ${where} (system sleep?): record again`);
  };
  if (FAST) {
    fs.rmSync(path.join(outDir, 'frames'), { recursive: true, force: true });
    fs.mkdirSync(path.join(outDir, 'frames'), { recursive: true });
  }
  await page.waitForTimeout(400);
  const wrapped: string[] = [];
  const clipped: string[] = [];
  for (const [i, step] of steps.entries()) {
    if (step.ch) {
      await S('chapter', ++chapter, step.ch);
      const t = Math.floor(at());
      chapters.push(`${chapter === 1 ? '0:00' : `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`} ${step.ch}`);
    }
    const began = Date.now();
    cue(i, step.say);
    await S('caption', step.cap);
    if (await page.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.getElementById('cap')!); return r.getClientRects().length > 1; })) wrapped.push(`step ${i + 1}: ${step.cap}`);
    await S('fresh');
    const until = async (f: number) => { if (!FAST) await page.waitForTimeout(Math.max(0, f * clips[i].seconds * 1000 - (Date.now() - began))); };
    await step.act?.(S, until);
    // The screencast can skip the last paint before the page goes idle, which holds a stale frame
    if (cdp) {
      const t = Date.now();
      const file = path.join(frameDir, `settled-${String(i).padStart(3, '0')}.jpg`);
      await page.screenshot({ path: file, type: 'jpeg', quality: 92, scale: 'css' });
      frames.push({ t, file });
    }
    // A line that the edge of its pane cuts through reads as a broken frame
    const cutLines = await page.evaluate(() => [...document.querySelectorAll('.pane .body')].flatMap((body) => {
      const box = body.getBoundingClientRect();
      return [...body.children].filter((l) => {
        const r = l.getBoundingClientRect();
        return l.textContent && r.bottom > box.top + 1 && r.top < box.bottom - 1 && (r.top < box.top - 1 || r.bottom > box.bottom + 1);
      }).map((l) => l.textContent!.trim());
    }));
    if (cutLines.length) clipped.push(`step ${i + 1} (${step.cap}): ${cutLines.join(' | ')}`);
    if (!FAST) await page.waitForTimeout(Math.max(HOLD, clips[i].seconds * 1000 + gapAfter(i) - (Date.now() - began)));
    noStall(`step ${i + 1}`);
    if (FAST) {
      await page.waitForTimeout(1000);
      await page.screenshot({ path: path.join(outDir, 'frames', `${String(i + 1).padStart(2, '0')}.png`) });
    }
  }
  if (wrapped.length) throw new Error(`captions wider than one line:\n${wrapped.join('\n')}`);
  if (clipped.length) throw new Error(`lines cut by the edge of their pane:\n${clipped.join('\n')}`);
  const endRows = [
    ['write-up', 'garyparker.dev/blog/\npit-java-mutation-testing-joda-money'],
    ['source', 'github.com/qa-gary-parker/\npoc-mutation-testing-joda-money'],
  ];
  const endSum = `PIT ${ENV.pitest} · joda-money: ${LINE_PCT}% line coverage, ${fx(F.score)}% mutation score`;
  await S('end', endRows.slice(0, 1), '');
  cue(steps.length, END_SAY);
  if (FAST) {
    await S('end', endRows, endSum);
    await page.screenshot({ path: path.join(outDir, 'frames', 'end.png') });
    await context.close();
    return;
  }
  // The end card fills in over its time on screen, so no frame holds for 5 s
  await page.waitForTimeout(END_SECONDS * 1000 / 3);
  await S('end', endRows, '');
  await page.waitForTimeout(END_SECONDS * 1000 / 3);
  await S('end', endRows, endSum);
  await page.waitForTimeout(END_SECONDS * 1000 / 3);
  noStall('the end card');
  clearInterval(watch);
  const length = at();

  const webm = path.join(outDir, 'walkthrough.webm');
  let videoIn: string[];
  if (HQ) {
    await cdp!.send('Page.stopScreencast');
    await context.close();
    // Frames arrive only when the page changes: hold each until the next one.
    frames.sort((a, b) => a.t - b.t);
    const list = frames.map((f, i) => {
      const end = i + 1 < frames.length ? frames[i + 1].t : start + length * 1000;
      return `file '${f.file}'\nduration ${(Math.max(1, end - Math.max(f.t, start)) / 1000).toFixed(4)}`;
    });
    const concat = path.join(frameDir, 'list.txt');
    fs.writeFileSync(concat, list.join('\n') + `\nfile '${frames[frames.length - 1].file}'\n`);
    const firstAt = Math.max(0, (frames[0].t - start) / 1000);
    videoIn = ['-f', 'concat', '-safe', '0', '-i', concat];
    if (firstAt > 0.01) videoIn = ['-itsoffset', firstAt.toFixed(3), ...videoIn];
  } else {
    const video = page.video()!;
    await context.close();
    await video.saveAs(webm);
    videoIn = ['-i', webm];
  }
  fs.writeFileSync(path.join(outDir, 'chapters.txt'), chapters.join('\n') + '\n');
  fs.writeFileSync(path.join(outDir, 'narration.tsv'), cues.map((c) => `${c.at.toFixed(2)}\t${c.say}`).join('\n') + '\n');

  const inputs = cues.flatMap((c) => ['-i', c.wav]);
  const delays = cues.map((c, i) => `[${i + 1}:a]adelay=${Math.round(c.at * 1000)}:all=1[a${i}]`).join(';');
  const mix = cues.map((_, i) => `[a${i}]`).join('');
  // HQ voice chain: rumble cut, less boxiness, presence, de-ess, gentle compression, faint room tone, -14 LUFS (YouTube)
  const voice = HQ
    ? 'highpass=f=80,equalizer=f=300:t=q:w=1:g=-2,equalizer=f=3500:t=q:w=1.2:g=2.5,deesser=i=0.4,acompressor=threshold=-20dB:ratio=3:attack=5:release=120:makeup=2'
    : 'anull';
  const room = HQ ? `;anoisesrc=colour=brown:amplitude=0.0035:sample_rate=48000:duration=${length.toFixed(3)},lowpass=f=3000[room]` : '';
  const voiceMix = `${mix}amix=inputs=${cues.length}:normalize=0:duration=longest,apad,${voice}`;
  const audio = HQ
    ? `${delays}${room};${voiceMix}[v];[v][room]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-14:TP=-1:LRA=11[aout]`
    : `${delays};${voiceMix},loudnorm=I=-16:TP=-1.5:LRA=11[aout]`;
  const video = HQ ? ['-vf', 'fps=30', '-c:v', 'libx264', '-crf', '14', '-preset', 'slow', '-tune', 'stillimage'] : ['-c:v', 'libx264', '-crf', '20', '-preset', 'medium'];
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...videoIn, ...inputs,
    '-filter_complex', audio,
    '-map', '0:v', '-map', '[aout]', ...video, '-pix_fmt', 'yuv420p', '-r', '30',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-t', length.toFixed(3), '-movflags', '+faststart', path.join(outDir, 'walkthrough.mp4')]);
  if (HQ) {
    const LIMIT = 'alimiter=limit=0.5:attack=3:release=60:level=false';
    // Loudness passes: measure the mix, then apply linear gain to -14 LUFS / -1 dBTP.
    // One pass can leave the AAC true peak above -0.9 dBFS; a second pass brings it under.
    const mp4 = path.join(outDir, 'walkthrough.mp4');
    const tmp = path.join(outDir, 'walkthrough.pre-loudnorm.mp4');
    for (let pass = 0; pass < 2; pass++) {
      fs.renameSync(mp4, tmp);
      const err = spawnSync('ffmpeg', ['-hide_banner', '-i', tmp, '-af', `${LIMIT},loudnorm=I=-14:TP=-1:LRA=11:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
      const m = JSON.parse(err.slice(err.lastIndexOf('{'), err.lastIndexOf('}') + 1));
      execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', tmp, '-c:v', 'copy', '-af',
        `${LIMIT},loudnorm=I=-14:TP=-1:LRA=11:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,aresample=48000`,
        '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', mp4]);
      fs.rmSync(tmp);
    }
  }
  console.log(`walkthrough.mp4 ${length.toFixed(1)} s, ${cues.length} lines, ${clips.reduce((a, l) => a + l.seconds, 0).toFixed(1)} s of speech`);
  console.log(chapters.join('\n'));
});
