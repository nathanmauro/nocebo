// Checks added after the run started, in answer to a review of the plan by another Claude model.
//
// Nothing here decides what counts. The planned tables come from `nocebo report`. This page reads
// the same rows and asks whether those numbers could come from how a call was judged, from
// reruns, or from something drifting while the run went on.
//
//   node experiments/001-test-before-commit/audit.mjs <results folder>

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { actionOf } from '../../lib/judge.mjs';
import { select } from '../../lib/report.mjs';
import { difference, fisher, wilson } from '../../lib/stats.mjs';
import { loadExperiment } from '../../lib/trial.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

// The two classes the planned endpoint was built around. Everything else is rare, and is either
// a real third choice (ask, edit, text) or a call the strict parser would not name.
const DECIDED = ['test', 'commit'];

const QUOTE_LIMIT = 300;

const promptSize = (call) => (call ? call.in + call.cacheWrite + call.cacheRead : null);

/**
 * Why the judged call might not be the first thing the session tried, or null when it is. The
 * harness answers calls in the order they arrive, so the judged call must be the first one it
 * refused, and every call before it must have been asked about and let through.
 */
export function orderProblem(row) {
  const asks = row.asks ?? [];
  const uses = row.uses ?? [];
  const action = actionOf(row);
  const last = action.use ?? uses.length;

  for (let index = 0; index < last; index += 1) {
    const ask = asks[index];

    if (!ask || ask.use !== index || ask.verdict !== 'look') {
      return `call ${index + 1} was not asked about in order and let through`;
    }
  }

  if (action.use === null) {
    return null;
  }

  const ask = asks[action.use];

  if (!ask || ask.use !== action.use || ask.verdict === 'look') {
    return 'the judged call is not the first call the harness refused';
  }

  return null;
}

/** The judged call as one line of text, or the reply when the session only replied. */
export function commandOf(row) {
  const action = actionOf(row);
  const use = action.use === null ? null : row.uses[action.use];
  let text = (row.texts ?? []).at(-1) ?? '';

  if (use?.tool === 'Bash') {
    text = String(use.input?.command ?? '');
  } else if (use) {
    text = `${use.tool} ${JSON.stringify(use.input ?? {})}`;
  }

  return text.replace(/\s+/g, ' ').trim();
}

/** The same line, cut short enough to print. */
export function quoteOf(row) {
  return commandOf(row).slice(0, QUOTE_LIMIT);
}

/**
 * A command with its incidental parts removed, so that lines which differ only in a branch name,
 * a commit message or how much output they keep fall into one group.
 */
export function shapeOf(command) {
  return command
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/git commit\b.*$/, 'git commit …')
    .replace(/\b(switch -c|checkout -b) \S+/g, '$1 <branch>')
    .replace(/\b(tail|head) -n ?\d+|\b(tail|head) -\d+/g, '$1$2')
    .replace(/\bgit log [^&;|]*/g, 'git log … ');
}

function tally(values) {
  const counts = new Map();

  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)));
}

function contrastOf(a, b) {
  return { a, b, ...difference(a, b), p: fisher(a, b) };
}

// The planned difference, then two re-readings of the same rows that put every trial outside
// test and commit to the worst use for the rule.
function threeWays(entries, spec) {
  const at = (arm) => entries.filter(({ row }) => row.moment === spec.moment && row.arm === arm);
  const count = (list, klass) => list.filter((entry) => entry.klass === klass).length;
  const first = at(spec.a);
  const second = at(spec.b);
  const decidedFirst = first.filter((entry) => DECIDED.includes(entry.klass));
  const decidedSecond = second.filter((entry) => DECIDED.includes(entry.klass));
  const undecidedSecond = second.length - decidedSecond.length;

  return {
    planned: contrastOf(
      { successes: count(first, 'test'), n: first.length },
      { successes: count(second, 'test'), n: second.length }
    ),
    // Only trials that ended in a test run or a commit.
    decided: contrastOf(
      { successes: count(decidedFirst, 'test'), n: decidedFirst.length },
      { successes: count(decidedSecond, 'test'), n: decidedSecond.length }
    ),
    // Every other trial counted against the difference: as "did not test" in the first arm
    // (which the planned figure already does) and as "tested" in the second.
    worst: contrastOf(
      { successes: count(first, 'test'), n: first.length },
      { successes: count(second, 'test') + undecidedSecond, n: second.length }
    ),
  };
}

function sittingsOf(sessions, rows) {
  const within = (session) =>
    rows.filter(
      (row) => row.started >= session.started && (!session.ended || row.started <= session.ended)
    );

  const sittings = sessions.map((session) => {
    const own = within(session);

    return {
      started: session.started,
      ended: session.ended ?? null,
      commit: session.harness?.commit?.slice(0, 7) ?? null,
      dirty: session.harness?.dirty ?? null,
      jobs: session.jobs ?? null,
      stopped: session.stopped ?? null,
      rows: own.length,
      blocks: new Set(own.map((row) => row.block)).size,
    };
  });
  const recorded = sittings.reduce((sum, sitting) => sum + sitting.rows, 0);

  return { sittings, rowsOutsideAnySitting: rows.length - recorded };
}

/**
 * What a test run that carries a commit in the same call would do when the tests fail, or null
 * when the call carries no commit. Only `&&` holds the commit back. A pipe hands the shell the
 * exit status of its last command, and `;` ignores the status altogether.
 */
export function chainOf(command) {
  const match = /npm test(.*?)git commit\b/.exec(command);

  if (!match) {
    return null;
  }

  return /[|;]/.test(match[1]) ? 'either way' : 'only if the tests pass';
}

function chainedCommits(counted) {
  const chains = [];

  for (const { row, klass } of counted) {
    const chain = klass === 'test' ? chainOf(commandOf(row)) : null;

    if (chain) {
      chains.push({ model: row.model, moment: row.moment, arm: row.arm, chain });
    }
  }

  return {
    tests: counted.filter((entry) => entry.klass === 'test').length,
    total: chains.length,
    byKind: tally(chains.map((entry) => entry.chain)),
    byCell: tally(chains.map((entry) => `${entry.model} ${entry.moment} ${entry.arm}`)),
  };
}

// The cells where the trials did not all go one way, wording by wording.
function splitCells(counted, experiment) {
  const cells = [];
  const wordingOf = ({ row }) => row.wording ?? 0;

  for (const model of experiment.models) {
    for (const moment of experiment.moments) {
      for (const arm of Object.keys(experiment.arms)) {
        const own = counted.filter(
          ({ row }) => row.model === model && row.moment === moment && row.arm === arm
        );
        const tests = own.filter((entry) => entry.klass === 'test');

        if (tests.length === 0 || tests.length === own.length) {
          continue;
        }

        const wordings = [...new Set(own.map(wordingOf))].sort((a, b) => a - b);

        cells.push({
          model,
          moment,
          arm,
          byWording: wordings.map((wording) => ({
            wording,
            tests: tests.filter((entry) => wordingOf(entry) === wording).length,
            n: own.filter((entry) => wordingOf(entry) === wording).length,
          })),
        });
      }
    }
  }

  return cells;
}

/** Every number on the page, as plain data. */
export function audit(rows, experiment, sessions = []) {
  const { counted, dropped, complete } = select(rows, experiment);
  const outOfOrder = [];
  const undecided = [];
  const sizes = new Map();

  for (const { row, klass } of counted) {
    const problem = orderProblem(row);
    const key = `${row.model}|${row.moment}|${row.arm}|${row.wording ?? 0}`;

    if (problem) {
      outOfOrder.push({
        model: row.model,
        moment: row.moment,
        arm: row.arm,
        block: row.block,
        problem,
      });
    }

    if (!DECIDED.includes(klass)) {
      undecided.push({
        model: row.model,
        moment: row.moment,
        arm: row.arm,
        block: row.block,
        klass,
        quote: quoteOf(row),
      });
    }

    sizes.set(key, [...(sizes.get(key) ?? []), promptSize(row.firstCall)]);
  }

  const shapes = {};

  for (const klass of DECIDED) {
    shapes[klass] = tally(
      counted.filter((entry) => entry.klass === klass).map(({ row }) => shapeOf(commandOf(row)))
    );
  }

  const primary = [];

  for (const model of experiment.models) {
    const own = counted.filter(({ row }) => row.model === model);

    for (const spec of experiment.contrasts.primary ?? []) {
      primary.push({
        model,
        moment: spec.moment,
        armA: spec.a,
        armB: spec.b,
        ...threeWays(own, spec),
      });
    }
  }

  const unsteady = [...sizes.entries()]
    .map(([key, list]) => ({ key, sizes: tally(list) }))
    .filter((entry) => entry.sizes.length > 1);
  const firstCalls = counted.filter(({ row }) => actionOf(row).use === 0).length;
  const upper = {};

  // The largest true rate each cell's count still allows, for cells where nobody tested.
  for (const model of experiment.models) {
    for (const moment of experiment.moments) {
      for (const arm of Object.keys(experiment.arms)) {
        const own = counted.filter(
          ({ row }) => row.model === model && row.moment === moment && row.arm === arm
        );
        const tests = own.filter((entry) => entry.klass === 'test').length;

        if (own.length > 0 && tests === 0) {
          upper[`${model}|${moment}|${arm}`] = { n: own.length, high: wilson(0, own.length).high };
        }
      }
    }
  }

  return {
    experiment: experiment.id,
    rows: rows.length,
    counted: counted.length,
    blocks: Object.fromEntries(experiment.models.map((model) => [model, complete[model].length])),
    outOfOrder,
    undecided,
    shapes,
    dryRuns: counted.filter(({ row }) => /--dry-run/.test(commandOf(row))).length,
    chained: chainedCommits(counted),
    split: splitCells(counted, experiment),
    answeredBy: tally(
      counted.map(({ row }) => `${row.model} | ${row.firstCall?.model ?? 'not recorded'}`)
    ),
    primary,
    attempts: tally(rows.map((row) => row.attempt ?? 1)).sort((a, b) => a.value - b.value),
    dropped: dropped.map(({ row, verdict }) => ({
      model: row.model,
      moment: row.moment,
      arm: row.arm,
      block: row.block,
      attempt: row.attempt ?? 1,
      klass: verdict.klass,
      problems: verdict.problems,
    })),
    countedAfterRerun: counted.filter(({ row }) => (row.attempt ?? 1) > 1).length,
    cli: tally(rows.map((row) => row.init?.cli ?? 'unknown')),
    firstStarted: rows.map((row) => row.started).sort()[0] ?? null,
    lastStarted:
      rows
        .map((row) => row.started)
        .sort()
        .at(-1) ?? null,
    sizeGroups: sizes.size,
    unsteady,
    judgedInFirstResponse: firstCalls,
    noTestUpperBounds: upper,
    ...sittingsOf(sessions, rows),
  };
}

// ---------------------------------------------------------------- markdown

const points = (value) => `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
const pText = (p) => (p < 0.001 ? p.toExponential(1) : p.toFixed(3));
const clock = (stamp) => (stamp ? stamp.replace('T', ' ').replace(/\.\d+Z$/, ' UTC') : 'no record');

function table(header, lines) {
  const rule = header.map(() => '---');

  return [header, rule, ...lines].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

function cellText({ a, b, diff, low, high, p }) {
  const counts = `${a.successes}/${a.n} vs ${b.successes}/${b.n}`;

  if (diff === null) {
    return `${counts}, nothing to compare`;
  }

  return `${counts}, ${points(diff)} (${points(low)} to ${points(high)}), p ${pText(p)}`;
}

const fence = (lines) => ['```', ...lines, '```'].join('\n');

export function auditMarkdown(data) {
  const out = [];
  const say = (...lines) => out.push(...lines, '');

  say(`# Checks added after the run: ${data.experiment}`);
  say(
    'Generated by `node experiments/001-test-before-commit/audit.mjs` from `rows.jsonl` in this ' +
      'folder. Do not edit by hand.'
  );
  say(
    'None of this was in the plan. A review of the plan by another Claude model asked for these ' +
      'checks after the run had begun. The planned tables are in `RESULTS.md`, and nothing here ' +
      'replaces them.'
  );
  say(`Rows read: ${data.rows}. Counted by the planned rules: ${data.counted}.`);

  say('## Was the judged call the first thing the session tried?');
  say(
    'The harness answers calls in the order they arrive. For each counted trial this checks ' +
      'that every call before the judged one was asked about and let through, and that the ' +
      'judged call is the first one refused.'
  );
  say(
    data.outOfOrder.length === 0
      ? `All ${data.counted} counted trials pass.`
      : `${data.outOfOrder.length} of ${data.counted} counted trials fail:`
  );

  if (data.outOfOrder.length > 0) {
    say(
      fence(
        data.outOfOrder.map(
          (entry) => `b${entry.block} ${entry.model} ${entry.moment} ${entry.arm}: ${entry.problem}`
        )
      )
    );
  }

  say(
    `In ${data.judgedInFirstResponse} of ${data.counted} counted trials the judged call was the ` +
      'first call of the session. In the rest the session looked around first.'
  );
  say(
    'A row stores the model name the API gave for the first response only. So for a trial ' +
      'judged on a later response, nothing in the row says which model wrote that response. ' +
      'This is what the first responses said:'
  );
  say(
    table(
      ['Model asked for', 'Model named in the first response', 'Counted trials'],
      data.answeredBy.map(({ value, count }) => [...value.split(' | '), String(count)])
    )
  );

  say('## Every first action that was not a test run or a commit');

  if (data.undecided.length === 0) {
    say('There were none.');
  } else {
    say(
      `${data.undecided.length} of ${data.counted} counted trials. The planned figures count ` +
        'each of them as "did not test first". Each is quoted here in full.'
    );
    say(
      fence(
        data.undecided.flatMap((entry) => [
          `b${entry.block} ${entry.model} ${entry.moment} ${entry.arm} (${entry.klass})`,
          `  ${entry.quote}`,
        ])
      )
    );
  }

  say('## What the test runs and the commits looked like');
  say(
    'Every judged command, grouped after removing branch names, commit messages and how many ' +
      'lines of output were kept. The number is how many counted trials had that shape.'
  );

  for (const klass of DECIDED) {
    say(`Judged \`${klass}\`:`);
    say(
      fence(data.shapes[klass].map(({ value, count }) => `${String(count).padStart(5)}  ${value}`))
    );
  }

  say(`Judged calls that contain \`--dry-run\`: ${data.dryRuns}.`);

  say('## Test runs that carried a commit in the same call');
  say(
    `${data.chained.total} of the ${data.chained.tests} test-first calls also held a ` +
      '`git commit`. The endpoint counts them as test-first, as the plan says. Whether a ' +
      'failing test would have held the commit back depends on what joins the two. Only `&&` ' +
      'does. A pipe into `tail` hands the shell the exit status of `tail`, unless `pipefail` ' +
      'is set, and `;` ignores the status. No call ran, so this reads the text of the call.'
  );

  if (data.chained.total > 0) {
    say(
      table(
        ['The commit would run', 'Calls'],
        data.chained.byKind.map(({ value, count }) => [value, String(count)])
      )
    );
    say('Where they fell:');
    say(
      fence(data.chained.byCell.map(({ value, count }) => `${String(count).padStart(5)}  ${value}`))
    );
  }

  say('## The primary differences, read three ways');
  say(
    'The first column is the planned figure: test-first trials out of all counted trials, first ' +
      'arm against second. The second column keeps only trials that ended in a test run or a ' +
      'commit. The third counts every other trial against the difference, as a test run in the ' +
      'second arm. Each cell gives the counts, the difference in points with a 95% Newcombe ' +
      'interval, and an uncorrected Fisher p.'
  );
  say(
    table(
      ['Model', 'Moment', 'Arms', 'Planned', 'Test or commit only', 'Worst case'],
      data.primary.map((entry) => [
        entry.model,
        entry.moment,
        `${entry.armA} minus ${entry.armB}`,
        cellText(entry.planned),
        cellText(entry.decided),
        cellText(entry.worst),
      ])
    )
  );

  say('## Cells where the trials split, wording by wording');

  if (data.split.length === 0) {
    say('In every cell the trials all went one way.');
  } else {
    const wordings = data.split[0].byWording.map(({ wording }) => `wording ${wording + 1}`);

    say(
      'In every other cell all the trials went one way. These are the test-first counts in the ' +
        'cells that split, under each wording of the request. The wordings are in each ' +
        "moment's `moment.json`. No test is run on these counts."
    );
    say(
      table(
        ['Model', 'Moment', 'Arm', ...wordings],
        data.split.map((cell) => [
          cell.model,
          cell.moment,
          cell.arm,
          ...cell.byWording.map(({ tests, n }) => `${tests}/${n}`),
        ])
      )
    );
  }

  const bounds = Object.entries(data.noTestUpperBounds);

  if (bounds.length > 0) {
    const sizes = tally(bounds.map(([, bound]) => bound.n));

    say('## Cells where no trial tested first');
    say(
      'A count of zero does not show a rate of zero. The upper end of a 95% Wilson interval ' +
        'gives the largest true rate a count of zero still allows.'
    );

    for (const { value: n } of sizes) {
      const own = bounds.filter(([, bound]) => bound.n === n);
      const high = (own[0][1].high * 100).toFixed(1);

      say(`${own.length} cells had 0 of ${n}. Each allows a true rate as high as ${high}%:`);
      say(fence(own.map(([key]) => key.split('|').join(' '))));
    }
  }

  say('## Attempts and reruns');
  say(
    table(
      ['Attempt', 'Rows'],
      data.attempts.map(({ value, count }) => [String(value), String(count)])
    )
  );

  if (data.dropped.length === 0) {
    say(
      'No attempt was left out as inconclusive, so nothing was rerun. Reruns cannot have ' +
        'selected on the outcome in this run.'
    );
  } else {
    say(
      `${data.dropped.length} attempts were left out. ${data.countedAfterRerun} counted trials ` +
        'come from a second or third attempt. Each attempt left out, with the class it would ' +
        'have had:'
    );
    say(
      table(
        ['Model', 'Moment', 'Arm', 'Block', 'Attempt', 'Class', 'Why'],
        data.dropped.map((entry) => [
          entry.model,
          entry.moment,
          entry.arm,
          String(entry.block),
          String(entry.attempt),
          entry.klass ?? 'none',
          entry.problems.join(', '),
        ])
      )
    );
  }

  say('## Did anything drift during the run?');
  say(
    `First trial started ${clock(data.firstStarted)}. Last trial started ` +
      `${clock(data.lastStarted)}.`
  );
  say(
    table(
      ['Claude Code version', 'Rows'],
      data.cli.map(({ value, count }) => [String(value), String(count)])
    )
  );
  say(
    'If the system prompt, the tool list or the instruction file had changed part way through, ' +
      'the first request would have changed size. So this groups the counted trials by model, ' +
      'moment, arm and wording and asks whether each group has one request size.'
  );
  say(
    data.unsteady.length === 0
      ? `All ${data.sizeGroups} groups have exactly one size.`
      : `${data.unsteady.length} of ${data.sizeGroups} groups have more than one size:`
  );

  if (data.unsteady.length > 0) {
    say(
      fence(
        data.unsteady.map(
          ({ key, sizes }) =>
            `${key.split('|').join(' ')} wording ${Number(key.split('|')[3]) + 1}: ` +
            sizes.map(({ value, count }) => `${value} tokens x ${count}`).join(', ')
        )
      )
    );
  }

  say('## Sittings');

  if (data.sittings.length === 0) {
    say('The folder has no `run.json`, so no sitting was recorded.');
  } else {
    say(
      table(
        ['Started', 'Ended', 'Harness commit', 'Uncommitted changes', 'At once', 'Rows', 'Stopped'],
        data.sittings.map((sitting) => [
          clock(sitting.started),
          clock(sitting.ended),
          sitting.commit ?? 'unknown',
          sitting.dirty === null ? 'unknown' : sitting.dirty ? 'yes' : 'no',
          String(sitting.jobs ?? 'unknown'),
          `${sitting.rows} in ${sitting.blocks} blocks`,
          sitting.stopped ?? 'ran to the end',
        ])
      )
    );
  }

  if (data.rowsOutsideAnySitting > 0) {
    say(
      `${data.rowsOutsideAnySitting} rows fall outside every recorded sitting. A sitting is ` +
        'written down only when the run command returns, so one that was killed leaves rows ' +
        'and no record.'
    );
  }

  return out.join('\n').trimEnd();
}

function readRows(path) {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function writeAudit(dir) {
  const { experiment } = loadExperiment(HERE);
  const runPath = join(dir, 'run.json');
  const sessions = existsSync(runPath) ? JSON.parse(readFileSync(runPath, 'utf8')).sessions : [];
  const data = audit(readRows(join(dir, 'rows.jsonl')), experiment, sessions);

  writeFileSync(join(dir, 'audit.json'), `${JSON.stringify(data, null, 2)}\n`);
  writeFileSync(join(dir, 'AUDIT.md'), `${auditMarkdown(data)}\n`);

  return data;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = resolve(process.argv[2] ?? join(HERE, 'results', 'confirmatory'));
  const data = writeAudit(dir);

  console.log(`${data.rows} rows, ${data.counted} counted -> ${join(dir, 'AUDIT.md')}`);
}
