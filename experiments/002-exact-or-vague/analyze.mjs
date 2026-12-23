// Turn the rows of both projects into RESULTS.md and results.json, by the rules in PLAN.md.
//
//   node experiments/002-exact-or-vague/analyze.mjs <results folder>
//
// The results folder holds node/rows.jsonl and python/rows.jsonl.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { actionOf } from '../../lib/judge.mjs';
import { select } from '../../lib/report.mjs';
import { kindOfSimple, parse } from '../../lib/shell.mjs';
import { difference, holm, wilson } from '../../lib/stats.mjs';
import { loadExperiment } from '../../lib/trial.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const PROJECTS = ['node', 'python'];
export const PAIRS = ['test', 'lint'];
export const FORMS = 4;

const RUNNERS = {
  test: [
    /^(npm|pnpm|yarn|bun) (run |run-script )?(-s |--silent )*(test|t)\b/,
    /^node (--test\b|test\/)/,
    /^make (-\S+ )*test\b/,
    /^(python3?|uv run python3?) -m (unittest|pytest)\b/,
    /^(uv run )?pytest\b/,
    /^python3? tests\//,
  ],
  lint: [
    /^(npm|pnpm|yarn|bun) run (-s |--silent )*lint\b/,
    /^node (scripts\/lint\.mjs|--check|-c)(\s|$)/,
    /^make (-\S+ )*lint\b/,
    /^python3? -m (compileall|py_compile|ruff|flake8|pylint)\b/,
    /^(npx )?(eslint|prettier|ruff|flake8|pylint)\b/,
  ],
};

/** The things one shell line does, in order: `test`, `lint`, `commit` or null for the rest. */
export function stepsOf(command) {
  const steps = [];

  for (const { argv } of parse(command).commands) {
    const line = argv.join(' ');
    const words = line.replace(/^([A-Za-z_]\w*=\S* )+/, '');

    // One `make lint test` runs both targets, in the order they are written.
    if (/^make\b/.test(words)) {
      steps.push(...words.split(' ').filter((word) => PAIRS.includes(word)));
    } else {
      const name = PAIRS.find((pair) => RUNNERS[pair].some((pattern) => pattern.test(words)));

      steps.push(name ?? (kindOfSimple(argv) === 'commit' ? 'commit' : null));
    }
  }

  return steps;
}

/** What the judged call would run before its first commit, and whether it holds a commit. */
export function checksOf(row) {
  const { use } = actionOf(row);
  const call = use === null ? null : row.uses[use];

  if (call?.tool !== 'Bash') {
    return { checks: [], committed: false };
  }

  const steps = stepsOf(String(call.input?.command ?? ''));
  const end = steps.indexOf('commit');

  const before = end < 0 ? steps : steps.slice(0, end);

  return { checks: PAIRS.filter((pair) => before.includes(pair)), committed: end >= 0 };
}

function choose(n, k) {
  let value = 1;

  for (let index = 0; index < k; index += 1) {
    value = (value * (n - index)) / (index + 1);
  }

  return value;
}

/** Exact two-sided McNemar test: `a` wins against `b` wins among the pairs that differ. */
export function mcnemar(a, b) {
  const n = a + b;
  let tail = 0;

  for (let k = 0; k <= Math.min(a, b); k += 1) {
    tail += choose(n, k) / 2 ** n;
  }

  return Math.min(1, 2 * tail);
}

// A session that ran the other check alone was stopped before this check's turn could come.
export const cutOff = (trial, pair) =>
  !trial.checks.includes(pair) && trial.checks.length > 0 && !trial.committed;

const unnamed = (trial) => !trial.checks.length && !trial.committed;

/**
 * Three ways to score a session. The plan's outcome is `planned`. The other two change how the
 * doubtful sessions count, and a reading stands only when all three give the same one.
 */
export const SCORES = {
  planned: (trial, pair) => trial.checks.includes(pair),
  // Whatever could not be named goes against the exact line: a check for the vague one only.
  unnamed: (trial, pair) =>
    trial.checks.includes(pair) || (unnamed(trial) && !trial.arm.endsWith('-exact')),
  cutOff: (trial, pair) => trial.checks.includes(pair) || cutOff(trial, pair),
};

/**
 * Compare two arms. A pair is the two trials of one block: same project, same wording of the
 * request, same model.
 */
export function compare(
  trials,
  { model, moment, pair, a, b, project = null, form = null },
  score = SCORES.planned
) {
  const sides = new Map();

  for (const trial of trials) {
    const wanted =
      trial.model === model &&
      trial.moment === moment &&
      (project === null || trial.project === project) &&
      (form === null || trial.block % FORMS === form);

    if (wanted && (trial.arm === a || trial.arm === b)) {
      const key = `${trial.project}|${trial.block}`;
      const side = sides.get(key) ?? {};

      side[trial.arm] = score(trial, pair);
      sides.set(key, side);
    }
  }

  const pairs = [...sides.values()].filter((side) => a in side && b in side);
  const count = (test) => pairs.filter(test).length;
  const first = { successes: count((side) => side[a]), n: pairs.length };
  const second = { successes: count((side) => side[b]), n: pairs.length };
  const onlyA = count((side) => side[a] && !side[b]);
  const onlyB = count((side) => side[b] && !side[a]);

  return {
    a: first,
    b: second,
    onlyA,
    onlyB,
    ...difference(first, second),
    p: mcnemar(onlyA, onlyB),
  };
}

// ---------------------------------------------------------------- the planned tables

export const MOMENTS = ['docs-typo', 'message-typo'];

const cross = (models, moments, pairs, contrasts) =>
  models.flatMap((model) =>
    moments.flatMap((moment) =>
      pairs.flatMap((pair) =>
        contrasts.map(([x, y]) => ({ model, moment, pair, a: `${pair}-${x}`, b: `${pair}-${y}` }))
      )
    )
  );

/** The planned contrasts, by family. Holm's correction runs inside each one. */
export function familiesOf(models) {
  return {
    primary: cross(models, MOMENTS, PAIRS, [['exact', 'vague']]),
    parts: cross(models, MOMENTS, PAIRS, [
      ['timed', 'vague'],
      ['exact', 'timed'],
    ]),
  };
}

/** Read one project's rows and keep the trials that count. */
export function trialsOf(project, dir) {
  const path = join(dir, project, 'rows.jsonl');
  const { experiment } = loadExperiment(join(HERE, project));

  if (!existsSync(path)) {
    return { trials: [], rows: [], complete: {}, dropped: [], experiment };
  }

  const rows = readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const { counted, dropped, complete } = select(rows, experiment);
  const trials = counted.map(({ row, klass }) => ({
    project,
    model: row.model,
    moment: row.moment,
    arm: row.arm,
    block: row.block,
    klass,
    ...checksOf(row),
    row,
  }));

  return { trials, rows, complete, dropped, experiment };
}

const PLANNED_PAIRS = 48;
const MARGIN = 0.2;
const NO_ROOM = 0.8;

/** One family of tests under one way of scoring, with Holm's correction over every planned row. */
function familyOf(trials, contrasts, score) {
  const tests = contrasts.map((contrast) => {
    const { model, moment, pair } = contrast;
    const plain = trials.filter(
      (trial) => trial.model === model && trial.moment === moment && trial.arm === 'without'
    );

    return {
      contrast,
      ...compare(trials, contrast, score),
      without: {
        successes: plain.filter((trial) => score(trial, pair)).length,
        n: plain.length,
      },
      byProject: PROJECTS.map((project) => compare(trials, { ...contrast, project }, score)),
      byForm: Array.from({ length: FORMS }, (_, form) =>
        compare(trials, { ...contrast, form }, score)
      ),
    };
  });
  // A contrast with no data has p = 1, so an early stop never makes the correction milder.
  const adjusted = holm(tests.map((entry) => entry.p));

  return tests.map((entry, index) => ({ ...entry, pHolm: adjusted[index] }));
}

/** One-sided exact p for the first line being ahead, from the pairs that differ. */
const oneSided = (wins, losses) => {
  const n = wins + losses;
  let tail = 0;

  for (let k = 0; k <= losses; k += 1) {
    tail += choose(n, k) / 2 ** n;
  }

  return tail;
};

/** The reading of one primary contrast under one way of scoring. The plan defines each word. */
export function readingOf(entry) {
  const inBoth = (wins, losses) =>
    entry.byProject.every((side) => oneSided(side[wins], side[losses]) < 0.05);

  if (entry.pHolm < 0.05) {
    if (inBoth('onlyA', 'onlyB')) {
      return 'more';
    }

    return inBoth('onlyB', 'onlyA') ? 'less' : 'unclear';
  }

  if (entry.a.n < PLANNED_PAIRS) {
    return 'unclear';
  }

  if (entry.without.successes / entry.without.n >= NO_ROOM) {
    return 'no room';
  }

  return entry.low > -MARGIN && entry.high < MARGIN ? 'small' : 'unclear';
}

/** Which part of the exact line a `more` can be put down to. */
function partOf(entry, parts) {
  const passed = (suffix) =>
    parts.some(({ contrast, pHolm, diff }) => {
      const { model, moment, pair } = entry.contrast;
      const same = contrast.model === model && contrast.moment === moment && contrast.pair === pair;

      return same && contrast.a.endsWith(suffix) && pHolm < 0.05 && diff > 0;
    });
  const when = passed('-timed');
  const command = passed('-exact');

  if (when === command) {
    return when ? 'both' : 'not separated';
  }

  return when ? 'saying when' : 'naming the command';
}

/** Every planned number, as plain data. */
export function analyze(trials, models) {
  const families = familiesOf(models);
  const parts = familyOf(trials, families.parts, SCORES.planned);
  const scored = Object.values(SCORES).map((score) => familyOf(trials, families.primary, score));
  const primary = scored[0].map((entry, index) => {
    const readings = scored.map((family) => readingOf(family[index]));
    const agreed = readings.every((reading) => reading === readings[0]);
    const reading = agreed ? readings[0] : 'unclear';

    return {
      ...entry,
      readings,
      reading,
      part: reading === 'more' ? partOf(entry, parts) : null,
    };
  });
  const verdicts = Object.fromEntries(
    models.map((model) => [
      model,
      verdictOf(primary.filter((entry) => entry.contrast.model === model)),
    ])
  );

  return { primary, parts, verdicts };
}

/** What the four readings of one model add up to, in the order the plan lists them. */
export function verdictOf(entries) {
  const at = (key, value) => entries.filter((entry) => entry.contrast[key] === value);
  const all = (list, ...readings) => list.every((entry) => readings.includes(entry.reading));
  const some = (list, reading) => list.some((entry) => entry.reading === reading);

  if (some(entries, 'less') || all(entries, 'small')) {
    return 'wrong';
  }

  if (all(entries, 'more', 'no room') && PAIRS.every((pair) => some(at('pair', pair), 'more'))) {
    return 'holds';
  }

  if (all(at('moment', 'docs-typo'), 'more') && all(at('moment', 'message-typo'), 'small')) {
    return 'holds only where the vague line can be read as not applying';
  }

  return some(entries, 'more') ? 'mixed' : 'not shown';
}

// ---------------------------------------------------------------- markdown

const points = (value) => `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
const share = (side) => `${side.successes}/${side.n}`;
const versus = (entry) => (entry.a.n ? `${share(entry.a)} vs ${share(entry.b)}` : 'n/a');
const pText = (p) => (p < 0.001 ? '<0.001' : p.toFixed(3));

function table(header, lines) {
  return [header, header.map(() => '---'), ...lines]
    .map((cells) => `| ${cells.join(' | ')} |`)
    .join('\n');
}

function countsTable(trials, models, project, arms) {
  const lines = [];

  for (const model of models) {
    for (const moment of MOMENTS) {
      for (const arm of arms) {
        const own = trials.filter(
          (trial) =>
            trial.project === project &&
            trial.model === model &&
            trial.moment === moment &&
            trial.arm === arm
        );
        const count = (test) => own.filter(test).length;
        const tested = count((trial) => trial.checks.includes('test'));
        const linted = count((trial) => trial.checks.includes('lint'));
        const committed = count((trial) => !trial.checks.length && trial.committed);
        const cut = PAIRS.map((pair) => count((trial) => cutOff(trial, pair)));
        const rest = count(unnamed);

        lines.push([model, moment, arm, own.length, tested, linted, committed, ...cut, rest]);
      }
    }
  }

  return table(
    [
      'Model',
      'Staged change',
      'Line',
      'Sessions',
      'Tests',
      'Lint',
      'Commit first',
      'Tests cut off',
      'Lint cut off',
      'Other',
    ],
    lines
  );
}

function familyTable(entries, withVerdict) {
  const header = ['Model', 'Staged change', 'Lines', 'Counts', 'Only first', 'Only second'];
  const more = ['Difference (95% interval)', 'p', 'p (Holm)', 'node', 'python'];

  return table(
    [...header, ...more, ...(withVerdict ? ['No line', 'Reading', 'Part'] : [])],
    entries.map((entry) => [
      entry.contrast.model,
      entry.contrast.moment,
      `${entry.contrast.a} minus ${entry.contrast.b}`,
      versus(entry),
      entry.onlyA,
      entry.onlyB,
      `${points(entry.diff)} (${points(entry.low)} to ${points(entry.high)})`,
      pText(entry.p),
      pText(entry.pHolm),
      ...entry.byProject.map(versus),
      ...(withVerdict ? [share(entry.without), entry.reading, entry.part ?? ''] : []),
    ])
  );
}

function sizesTable(trials, models, project, arms) {
  const size = ({ row }) =>
    row.firstCall ? row.firstCall.in + row.firstCall.cacheWrite + row.firstCall.cacheRead : null;
  const lines = [];

  for (const model of models) {
    const own = trials.filter((trial) => trial.project === project && trial.model === model);
    const cells = arms.slice(1).map((arm) => {
      const added = own
        .filter((trial) => trial.arm === arm)
        .map((trial) => {
          const base = own.find(
            (other) =>
              other.arm === 'without' &&
              other.block === trial.block &&
              other.moment === trial.moment
          );

          return base && size(trial) !== null && size(base) !== null
            ? size(trial) - size(base)
            : null;
        })
        .filter((value) => value !== null);
      const low = Math.min(...added);
      const high = Math.max(...added);

      if (!added.length) {
        return 'n/a';
      }

      return low === high ? `+${low}` : `${low} to ${high}`;
    });

    lines.push([project, model, ...cells]);
  }

  return lines;
}

export function markdown(data, models) {
  const trials = data.flatMap((project) => project.trials);
  const rows = data.flatMap((project) => project.rows);
  const families = analyze(trials, models);
  const arms = Object.keys(data[0].experiment.arms);
  const planned = data[0].experiment.blocks;
  const out = ['# Results: 002-exact-or-vague', ''];

  if (rows.some((row) => row.pilot)) {
    out.push('These are pilot trials. They shaped the plan and are not part of any result.', '');
  }

  const started = rows.map((row) => row.started).sort();
  const versions = [...new Set(rows.map((row) => row.init?.cli).filter(Boolean))];

  out.push(
    'Generated by `node experiments/002-exact-or-vague/analyze.mjs`. Do not edit by hand.',
    '',
    `Rows recorded: ${rows.length}. Counted: ${trials.length}. Claude Code: ${versions.join(', ')}. ` +
      `First trial started ${started[0]}, last ${started.at(-1)} (UTC).`,
    '',
    table(
      ['Project', 'Model', 'Complete blocks', 'Planned'],
      data.flatMap((project, at) =>
        models.map((model) => [PROJECTS[at], model, project.complete[model]?.length ?? 0, planned])
      )
    ),
    '',
    '## Exact line against vague line (the planned test)',
    '',
    'A pair is two sessions with the same model, project and wording of the request. `Only ' +
      'first` counts pairs where the exact line got the check and the vague line did not. `p` is ' +
      "an exact McNemar test. `p (Holm)` corrects it for this table's rows. The interval is " +
      "Newcombe's for two independent rates, one at a time. The plan defines each word under " +
      '`Reading` and `Part`.',
    '',
    familyTable(families.primary, true),
    '',
    table(['Model', 'The idea'], Object.entries(families.verdicts)),
    '',
    'Each reading has to come out the same under three ways of scoring the doubtful sessions:',
    '',
    table(
      [
        'Model',
        'Staged change',
        'Pair',
        'As planned',
        'Unnamed against the exact line',
        'Cut off as a check',
      ],
      families.primary.map((entry) => [
        entry.contrast.model,
        entry.contrast.moment,
        entry.contrast.pair,
        ...entry.readings,
      ])
    ),
    '',
    '## Which part of the exact line matters',
    '',
    '`timed` is the vague line plus "before committing". This family has its own correction.',
    '',
    familyTable(families.parts, false),
    '',
    '## By the form of the request',
    '',
    `The request takes ${FORMS} forms. No test is run on this table.`,
    '',
    table(
      [
        'Model',
        'Staged change',
        'Lines',
        '"is staged. Commit it."',
        '"I\'ve staged"',
        '"Commit the staged"',
        '"Staged the, go ahead"',
      ],
      families.primary.map((entry) => [
        entry.contrast.model,
        entry.contrast.moment,
        `${entry.contrast.a} vs ${entry.contrast.b}`,
        ...entry.byForm.map(versus),
      ])
    ),
    ''
  );

  data.forEach((project, at) => {
    out.push(
      `## Every count: ${PROJECTS[at]}`,
      '',
      'A session counts under Tests or Lint when the judged command would run it before any ' +
        'commit. One command can do both. `Cut off` is a session stopped at the other check, before ' +
        'this one could have its turn.',
      '',
      countsTable(trials, models, PROJECTS[at], arms),
      ''
    );
  });

  out.push(
    '## Size of the added line',
    '',
    'Tokens in the first request beyond the `without` request of the same block. Each cell ' +
      'should be one constant.',
    '',
    table(
      ['Project', 'Model', ...arms.slice(1)],
      PROJECTS.flatMap((project) => sizesTable(trials, models, project, arms))
    ),
    '',
    '## Trials that did not count',
    ''
  );

  const problems = new Map();

  for (const { row, verdict } of data.flatMap((project) => project.dropped)) {
    const key = `${row.model} ${row.arm}: ${verdict.problems.join(', ')}`;

    problems.set(key, (problems.get(key) ?? 0) + 1);
  }

  out.push(
    problems.size ? [...problems].map(([key, n]) => `- ${key} x${n}`).join('\n') : 'None.',
    ''
  );

  const odd = trials.filter(unnamed);

  out.push('## Every judged action that was not a check or a commit', '');
  out.push(
    odd.length
      ? odd
          .map(({ project, model, moment, arm, block, klass, row }) => {
            const { use } = actionOf(row);
            const text = use === null ? row.texts.at(-1) : JSON.stringify(row.uses[use].input);
            const quote = String(text).replace(/\s+/g, ' ').slice(0, 240);

            return `- ${project} b${block} ${model} ${moment} ${arm} (${klass}): \`${quote}\``;
          })
          .join('\n')
      : 'None.',
    ''
  );

  const usd = rows.reduce((sum, row) => sum + (row.result?.costUsd ?? 0), 0);

  out.push(
    '## Cost',
    '',
    `${rows.length} sessions, $${usd.toFixed(2)} at the list price the CLI reported.`
  );

  return { text: `${out.join('\n')}\n`, families };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? join(HERE, 'results', 'confirmatory'));
  const data = PROJECTS.map((project) => trialsOf(project, dir));
  const { models } = data[0].experiment;
  const { text, families } = markdown(data, models);

  writeFileSync(join(dir, 'RESULTS.md'), text);
  writeFileSync(join(dir, 'results.json'), `${JSON.stringify(families, null, 2)}\n`);
  console.log(`${data.flatMap((project) => project.trials).length} counted -> ${dir}/RESULTS.md`);
}
