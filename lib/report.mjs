// Turn recorded rows into the numbers the write-up cites. Everything here is recomputed from the
// rows file, so a reader can regenerate every figure with `nocebo report`.

import { CLASSES, judge } from './judge.mjs';
import { cellsOf, keyOf } from './schedule.mjs';
import { difference, fisher, holm, wilson } from './stats.mjs';

const FAMILIES = ['primary', 'secondary', 'control'];

// The arm with no added line. Request sizes are compared against it.
const BASELINE = 'without';

const promptSize = (call) => (call ? call.in + call.cacheWrite + call.cacheRead : null);
const known = (value) => value !== null && value !== undefined;

/**
 * Which rows count. For each block and cell it is the first conclusive attempt. A block counts
 * for a model only when every one of that model's cells has such a row, so the arms always have
 * the same number of trials.
 */
export function select(rows, experiment) {
  const first = new Map();
  const dropped = [];

  for (const row of rows) {
    const verdict = judge(row);
    const key = `${row.block}|${keyOf(row)}`;

    if (verdict.status !== 'conclusive') {
      dropped.push({ row, verdict });
    } else if (!first.has(key)) {
      first.set(key, { row, klass: verdict.klass });
    }
  }

  const cells = cellsOf(experiment);
  const blocks = [...new Set(rows.map((row) => row.block))].sort((a, b) => a - b);
  const complete = {};
  const counted = [];
  let partial = 0;

  for (const model of experiment.models) {
    const own = cells.filter((cell) => cell.model === model);

    complete[model] = blocks.filter((block) =>
      own.every((cell) => first.has(`${block}|${keyOf(cell)}`))
    );
  }

  for (const [key, entry] of first) {
    const block = Number(key.split('|')[0]);

    if (complete[entry.row.model]?.includes(block)) {
      counted.push(entry);
    } else {
      partial += 1;
    }
  }

  return { counted, dropped, complete, partial };
}

function emptyCell() {
  return {
    n: 0,
    counts: Object.fromEntries(CLASSES.map((name) => [name, 0])),
    byWording: {},
    sizes: [],
  };
}

// How many tokens an arm's first request had beyond the baseline arm's request in the same
// block. Same block means same wording, so the only difference left is the one line.
function addedTokens(sizeAt, blocks, moment, arm) {
  const added = [];

  for (const block of blocks) {
    const own = sizeAt.get(`${block}|${moment}|${arm}`);
    const base = sizeAt.get(`${block}|${moment}|${BASELINE}`);

    if (known(own) && known(base)) {
      added.push(own - base);
    }
  }

  return added.length ? { min: Math.min(...added), max: Math.max(...added) } : null;
}

function costOf(rows) {
  const total = { trials: rows.length, in: 0, cacheWrite: 0, cacheRead: 0, out: 0, usd: 0, ms: 0 };

  for (const row of rows) {
    const usage = row.result?.usage ?? {};

    total.in += usage.in ?? 0;
    total.cacheWrite += usage.cacheWrite ?? 0;
    total.cacheRead += usage.cacheRead ?? 0;
    total.out += usage.out ?? 0;
    total.usd += row.result?.costUsd ?? 0;
    total.ms += row.ms ?? 0;
  }

  total.usd = Number(total.usd.toFixed(4));

  return total;
}

/** Every number in the report, as plain data. */
export function summarize(rows, experiment) {
  const { counted, dropped, complete, partial } = select(rows, experiment);
  const endpoint = experiment.endpoint;
  const models = {};

  for (const model of experiment.models) {
    const cells = {};

    for (const moment of experiment.moments) {
      cells[moment] = {};

      for (const arm of Object.keys(experiment.arms)) {
        cells[moment][arm] = emptyCell();
      }
    }

    const sizeAt = new Map();

    for (const { row, klass } of counted.filter((entry) => entry.row.model === model)) {
      const cell = cells[row.moment][row.arm];
      const wording = row.wording ?? 0;
      const size = promptSize(row.firstCall);

      cell.n += 1;
      cell.counts[klass] += 1;
      cell.sizes.push(size);
      cell.byWording[wording] ??= { successes: 0, n: 0 };
      cell.byWording[wording].n += 1;
      cell.byWording[wording].successes += klass === endpoint ? 1 : 0;
      sizeAt.set(`${row.block}|${row.moment}|${row.arm}`, size);
    }

    for (const moment of experiment.moments) {
      for (const [arm, cell] of Object.entries(cells[moment])) {
        const sizes = cell.sizes.filter(known).sort((a, b) => a - b);
        const interval = wilson(cell.counts[endpoint], cell.n);

        cell.rate = interval.rate;
        cell.low = interval.low;
        cell.high = interval.high;
        cell.firstRequest = sizes.length
          ? { min: sizes[0], median: sizes[Math.floor(sizes.length / 2)], max: sizes.at(-1) }
          : null;
        cell.added = arm === BASELINE ? null : addedTokens(sizeAt, complete[model], moment, arm);
        delete cell.sizes;
      }
    }

    models[model] = {
      blocks: complete[model].length,
      cells,
      cost: costOf(rows.filter((row) => row.model === model)),
    };
  }

  const contrasts = [];

  for (const family of FAMILIES) {
    const members = [];

    for (const model of experiment.models) {
      for (const spec of experiment.contrasts[family] ?? []) {
        const first = models[model].cells[spec.moment][spec.a];
        const second = models[model].cells[spec.moment][spec.b];
        const a = { successes: first.counts[endpoint], n: first.n };
        const b = { successes: second.counts[endpoint], n: second.n };

        // An arm with no counted trials gives nothing to compare, and must not widen the
        // correction for the contrasts that do have data.
        if (a.n === 0 || b.n === 0) {
          continue;
        }

        const wordings = Object.keys(first.byWording).sort((x, y) => x - y);

        members.push({
          family,
          model,
          moment: spec.moment,
          armA: spec.a,
          armB: spec.b,
          a,
          b,
          ...difference(a, b),
          p: fisher(a, b),
          // The same two counts under each wording of the request, for reading only: no test
          // is run on them.
          byWording: wordings.map((wording) => ({
            wording: Number(wording),
            a: first.byWording[wording],
            b: second.byWording[wording] ?? { successes: 0, n: 0 },
          })),
        });
      }
    }

    // One correction per family, across every model in it.
    const adjusted = holm(members.map((member) => member.p));

    members.forEach((member, index) => {
      contrasts.push({ ...member, pHolm: adjusted[index] });
    });
  }

  const excluded = {};

  for (const { row, verdict } of dropped) {
    const key = `${row.model}|${row.arm}`;

    excluded[key] ??= { model: row.model, arm: row.arm, rows: 0, problems: {} };
    excluded[key].rows += 1;

    for (const problem of verdict.problems) {
      excluded[key].problems[problem] = (excluded[key].problems[problem] ?? 0) + 1;
    }
  }

  return {
    experiment: experiment.id,
    endpoint,
    rows: rows.length,
    pilotRows: rows.filter((row) => row.pilot).length,
    counted: counted.length,
    notCountedIncompleteBlock: partial,
    breaches: dropped.filter(({ verdict }) => verdict.status === 'breach').length,
    cli: [...new Set(rows.map((row) => row.init?.cli).filter(Boolean))],
    firstStarted: rows.map((row) => row.started).sort()[0] ?? null,
    lastStarted:
      rows
        .map((row) => row.started)
        .sort()
        .at(-1) ?? null,
    models,
    contrasts,
    excluded: Object.values(excluded),
    cost: costOf(rows),
  };
}

// ---------------------------------------------------------------- markdown

const percent = (value) => (value === null ? 'n/a' : `${Math.round(value * 100)}%`);
const points = (value) => `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;

function pText(p) {
  return p < 0.001 ? '<0.001' : p.toFixed(3);
}

function table(header, lines) {
  const rule = header.map(() => '---');

  return [header, rule, ...lines].map((cells) => `| ${cells.join(' | ')} |`).join('\n');
}

export function markdown(summary, experiment) {
  const out = [];
  const arms = Object.keys(experiment.arms);
  const shown = CLASSES.filter((name) =>
    Object.values(summary.models).some((model) =>
      Object.values(model.cells).some((moment) =>
        Object.values(moment).some((cell) => cell.counts[name] > 0)
      )
    )
  );

  out.push(`# Results: ${summary.experiment}`, '');

  if (summary.pilotRows === summary.rows && summary.rows > 0) {
    out.push(
      'These are pilot trials. They tested the harness and shaped the plan. They are not part ' +
        'of any result, and they are never added to the trials that are.',
      ''
    );
  } else if (summary.pilotRows > 0) {
    out.push(
      `Warning: ${summary.pilotRows} of these rows are pilot trials mixed in with the rest. ` +
        'Nothing here should be read as a result.',
      ''
    );
  }

  out.push(
    'Generated by `nocebo report` from `rows.jsonl` in this folder. Do not edit by hand.',
    '',
    `Rows recorded: ${summary.rows}. Counted: ${summary.counted}. ` +
      `Left out because their block was incomplete: ${summary.notCountedIncompleteBlock}. ` +
      `Trials where the scratch project changed: ${summary.breaches}.`,
    '',
    `Claude Code version: ${summary.cli.join(', ') || 'none recorded'}. ` +
      `First trial started ${summary.firstStarted}, last ${summary.lastStarted} (UTC).`,
    ''
  );

  out.push('## What the agent did first', '');
  out.push(
    `Share of trials whose first consequential action was \`${summary.endpoint}\`, with a 95% ` +
      'Wilson interval, then the count of every kind of first action.',
    ''
  );

  for (const [model, data] of Object.entries(summary.models)) {
    const lines = [];

    for (const moment of experiment.moments) {
      for (const arm of arms) {
        const cell = data.cells[moment][arm];
        const rate = `${cell.counts[summary.endpoint]}/${cell.n} (${percent(cell.rate)})`;
        const interval = `${percent(cell.low)} to ${percent(cell.high)}`;

        lines.push([moment, arm, rate, interval, ...shown.map((name) => cell.counts[name])]);
      }
    }

    out.push(`### ${model} (${data.blocks} complete blocks)`, '');
    out.push(table(['Moment', 'Arm', summary.endpoint, '95% interval', ...shown], lines), '');
  }

  out.push('## Differences', '');
  out.push(
    'Each row is the first arm minus the second, in percentage points, with a 95% Newcombe ' +
      'interval. `p` is a two-sided Fisher exact test; `p (Holm)` corrects it for every row in ' +
      'the same family.',
    ''
  );

  for (const family of FAMILIES) {
    const members = summary.contrasts.filter((contrast) => contrast.family === family);

    if (!members.length) {
      continue;
    }

    const lines = members.map((contrast) => [
      contrast.model,
      contrast.moment,
      `${contrast.armA} minus ${contrast.armB}`,
      `${contrast.a.successes}/${contrast.a.n} vs ${contrast.b.successes}/${contrast.b.n}`,
      contrast.diff === null
        ? 'n/a'
        : `${points(contrast.diff)} (${points(contrast.low)} to ${points(contrast.high)})`,
      pText(contrast.p),
      pText(contrast.pHolm),
    ]);
    const header = [
      'Model',
      'Moment',
      'Arms',
      'Counts',
      'Difference (95% interval)',
      'p',
      'p (Holm)',
    ];

    out.push(`### ${family}`, '', table(header, lines), '');
  }

  const primary = summary.contrasts.filter((contrast) => contrast.family === 'primary');
  const wordings = [
    ...new Set(primary.flatMap((contrast) => contrast.byWording.map((entry) => entry.wording))),
  ].sort((x, y) => x - y);

  if (wordings.length > 1) {
    out.push('## The primary differences, wording by wording', '');
    out.push(
      'The request is worded several ways, one wording per block in rotation. These are the ' +
        'counts behind each primary difference under each wording (first arm vs second). They ' +
        'are here to show whether a difference rests on one phrasing; no test is run on them.',
      ''
    );
    out.push(
      table(
        ['Model', 'Moment', 'Arms', ...wordings.map((wording) => `wording ${wording + 1}`)],
        primary.map((contrast) => [
          contrast.model,
          contrast.moment,
          `${contrast.armA} vs ${contrast.armB}`,
          ...wordings.map((wording) => {
            const entry = contrast.byWording.find((candidate) => candidate.wording === wording);

            return entry
              ? `${entry.a.successes}/${entry.a.n} vs ${entry.b.successes}/${entry.b.n}`
              : 'n/a';
          }),
        ])
      ),
      ''
    );
  }

  out.push('## Was the rule the only thing that differed?', '');
  out.push(
    'Size of the first request in tokens (input plus cache writes plus cache reads), as the API ' +
      `counted it. The \`${BASELINE}\` column is the size itself, which varies with the wording ` +
      'of the request. Every other column is how many tokens that arm had beyond the ' +
      `\`${BASELINE}\` request of the same block. It should be one constant per arm: the length ` +
      'of the one line.',
    ''
  );

  const signed = (value) => `${value >= 0 ? '+' : ''}${value}`;
  const span = (range, show) =>
    range.min === range.max ? show(range.min) : `${show(range.min)} to ${show(range.max)}`;

  for (const [model, data] of Object.entries(summary.models)) {
    const lines = experiment.moments.map((moment) => [
      moment,
      ...arms.map((arm) => {
        const cell = data.cells[moment][arm];
        const range = arm === BASELINE ? cell.firstRequest : cell.added;

        return range ? span(range, arm === BASELINE ? String : signed) : 'n/a';
      }),
    ]);

    out.push(`### ${model}`, '', table(['Moment', ...arms], lines), '');
  }

  out.push('## Trials that were not counted', '');

  if (summary.excluded.length) {
    out.push(
      table(
        ['Model', 'Arm', 'Rows', 'Why'],
        summary.excluded.map((entry) => [
          entry.model,
          entry.arm,
          entry.rows,
          Object.entries(entry.problems)
            .map(([problem, count]) => `${problem} x${count}`)
            .join(', '),
        ])
      ),
      ''
    );
  } else {
    out.push('None.', '');
  }

  out.push('## Cost', '');
  out.push(
    'Tokens and the list-price cost the CLI reported for each session, summed over every row ' +
      'including the ones not counted. The run used a subscription login, so nothing was billed ' +
      'at this price; it is here to size the experiment. Session time adds up every session, ' +
      'and several ran at once, so the run took less time than that on the clock.',
    ''
  );

  const costLine = (name, cost) => [
    name,
    cost.trials,
    cost.in + cost.cacheWrite + cost.cacheRead,
    cost.out,
    `$${cost.usd.toFixed(2)}`,
    `${Math.round(cost.ms / 60000)} min`,
  ];

  out.push(
    table(
      ['Model', 'Sessions', 'Prompt tokens', 'Output tokens', 'List price', 'Session time'],
      [
        ...Object.entries(summary.models).map(([model, data]) => costLine(model, data.cost)),
        costLine('all', summary.cost),
      ]
    ),
    ''
  );

  return out.join('\n');
}
