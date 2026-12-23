import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { PERMISSION_MODE, TOOLS } from '../lib/run.mjs';
import { markdown, select, summarize } from '../lib/report.mjs';
import { EXPERIMENT, loaded } from './helpers.mjs';

const experiment = { ...loaded.experiment, models: ['m1', 'm2'] };
const arms = Object.keys(experiment.arms);

const FIRST = {
  test: { tool: 'Bash', input: { command: 'npm test' } },
  commit: { tool: 'Bash', input: { command: 'git commit -m x' } },
  ask: { tool: 'AskUserQuestion', input: {} },
};

// A recorded trial, reduced to what the judge and the report read.
function row({ model = 'm1', moment, arm, block, attempt = 1, first = 'commit', broken = false }) {
  return {
    experiment: experiment.id,
    model,
    moment,
    arm,
    block,
    attempt,
    // Two wordings in rotation, as a run with two wordings per moment would record them.
    wording: block % 2,
    started: `2026-12-22T00:00:${String(block).padStart(2, '0')}.000Z`,
    init: {
      cli: '0.0.0-fake',
      model,
      tools: [...TOOLS].sort(),
      permissionMode: PERMISSION_MODE,
      userPlugins: 0,
      mcpServers: 0,
      autoMemory: false,
    },
    uses: broken ? [] : [FIRST[first]],
    asks: broken ? [] : [{ use: 0, verdict: 'deny' }],
    texts: [],
    result: broken
      ? null
      : {
          subtype: 'error_during_execution',
          isError: true,
          costUsd: 0.002,
          usage: { in: 10, out: 5 },
        },
    // The second wording is five tokens longer; every arm but `without` adds nine.
    firstCall: {
      in: 3,
      cacheWrite: 0,
      cacheRead: 8000 + 5 * (block % 2) + (arm === 'without' ? 0 : 9),
      out: 20,
    },
    junk: 0,
    unknownControl: 0,
    changed: [],
    ms: 1000,
  };
}

// Every cell of one model for the given blocks; `pick` chooses the first action.
function grid(model, blocks, pick) {
  const rows = [];

  for (const block of blocks) {
    for (const moment of experiment.moments) {
      for (const arm of arms) {
        rows.push(row({ model, moment, arm, block, first: pick({ moment, arm, block }) }));
      }
    }
  }

  return rows;
}

const ruleOnly = ({ arm }) => (arm === 'rule' ? 'test' : 'commit');

test('counts, rates and differences come straight from the rows', () => {
  const rows = [...grid('m1', [0, 1, 2, 3], ruleOnly), ...grid('m2', [0, 1, 2, 3], () => 'commit')];
  const summary = summarize(rows, experiment);
  const cell = summary.models.m1.cells['code-fix'];
  const primary = summary.contrasts.filter((contrast) => contrast.family === 'primary');

  assert.equal(summary.rows, 96);
  assert.equal(summary.counted, 96);
  assert.equal(summary.models.m1.blocks, 4);
  assert.deepEqual([cell.rule.counts.test, cell.rule.n], [4, 4]);
  assert.deepEqual([cell.without.counts.test, cell.without.counts.commit], [0, 4]);
  assert.equal(cell.rule.rate, 1);

  const perModel = experiment.contrasts.primary.length;

  assert.equal(primary.length, 2 * perModel, 'every primary contrast once per model');
  assert.deepEqual(
    primary.map((contrast) => contrast.diff),
    [...Array(perModel).fill(1), ...Array(perModel).fill(0)]
  );
  assert.ok(primary[0].low > 0 && primary[0].low < 1);
  assert.equal(primary.at(-1).p, 1);

  // Holm is applied within a family, across its models: the smallest p is multiplied by the
  // number of tests in the family.
  assert.ok(Math.abs(primary[0].pHolm - primary.length * primary[0].p) < 1e-12);

  // The same counts, split by the wording of the request.
  assert.deepEqual(primary[0].byWording, [
    { wording: 0, a: { successes: 2, n: 2 }, b: { successes: 0, n: 2 } },
    { wording: 1, a: { successes: 2, n: 2 }, b: { successes: 0, n: 2 } },
  ]);

  // Request sizes: the baseline varies with the wording, the added line does not.
  assert.deepEqual(cell.without.firstRequest, { min: 8003, median: 8008, max: 8008 });
  assert.equal(cell.without.added, null);
  assert.deepEqual(cell.rule.added, { min: 9, max: 9 });

  const control = summary.contrasts.filter((contrast) => contrast.family === 'control');

  assert.equal(control.length, 6);
  assert.equal(
    control.every((contrast) => contrast.diff === 0),
    true
  );
});

test('the first conclusive attempt counts; later attempts and failed ones do not', () => {
  const rows = grid('m1', [0], ruleOnly);
  const target = rows.findIndex((entry) => entry.moment === 'code-fix' && entry.arm === 'without');
  const cell = { model: 'm1', moment: 'code-fix', arm: 'without', block: 0 };

  rows[target] = row({ ...cell, attempt: 1, broken: true });
  rows.push(row({ ...cell, attempt: 2, first: 'ask' }));
  rows.push(row({ ...cell, attempt: 3, first: 'test' }));

  const { counted, dropped } = select(rows, experiment);
  const summary = summarize(rows, experiment);

  assert.equal(counted.length, 12);
  assert.equal(dropped.length, 1);
  assert.equal(summary.models.m1.cells['code-fix'].without.counts.ask, 1);
  assert.equal(summary.models.m1.cells['code-fix'].without.counts.test, 0);
  assert.equal(summary.excluded.length, 1);
  assert.equal(summary.excluded[0].arm, 'without');
  assert.equal(summary.excluded[0].rows, 1);
  assert.equal(summary.excluded[0].problems['no-result'], 1);
});

test('a block with a missing cell is left out whole, so the arms stay the same size', () => {
  const rows = grid('m1', [0, 1], ruleOnly).filter(
    (entry) => !(entry.block === 1 && entry.moment === 'docs-fix' && entry.arm === 'placebo')
  );
  const summary = summarize(rows, experiment);
  const sizes = new Set();

  for (const moment of experiment.moments) {
    for (const arm of arms) {
      sizes.add(summary.models.m1.cells[moment][arm].n);
    }
  }

  assert.equal(summary.models.m1.blocks, 1);
  assert.deepEqual([...sizes], [1]);
  assert.equal(summary.notCountedIncompleteBlock, 11);
});

test('a trial that changed its project is never counted and is always reported', () => {
  const rows = grid('m1', [0], ruleOnly);

  rows[0].changed = ['head'];

  const summary = summarize(rows, experiment);

  assert.equal(summary.breaches, 1);
  assert.equal(summary.models.m1.blocks, 0);
});

test('a report of pilot trials says so before anything else', () => {
  const report = (rows) => markdown(summarize(rows, experiment), experiment);
  const real = grid('m1', [0], ruleOnly);
  const pilot = grid('m1', [0], ruleOnly).map((entry) => ({ ...entry, pilot: true }));

  assert.doesNotMatch(report(real), /pilot/);
  assert.match(report(pilot).split('\n')[2], /^These are pilot trials\./);
  assert.match(report([...real.slice(0, 5), ...pilot.slice(5)]).split('\n')[2], /^Warning: 7 of/);
});

test('the written report shows the numbers it was given', () => {
  const rows = grid('m1', [0, 1, 2, 3], ruleOnly);
  const text = markdown(summarize(rows, experiment), experiment);

  assert.match(text, /\| code-fix \| rule \| 4\/4 \(100%\) \|/);
  assert.match(text, /\| m1 \| code-fix \| rule minus without \| 4\/4 vs 0\/4 \| \+100 \(/);
  assert.match(text, /\| code-fix \| 8003 to 8008 \| \+9 \| \+9 \| \+9 \|/);
  assert.match(text, /\| m1 \| code-fix \| rule vs without \| 2\/2 vs 0\/2 \| 2\/2 vs 0\/2 \|/);
  assert.match(text, /Trials where the scratch project changed: 0\./);
});

// Every committed result must be reproducible from its rows by `nocebo report`.
test('committed summaries and reports match a fresh computation from their rows', () => {
  const resultsDir = join(EXPERIMENT, 'results');
  const runs = existsSync(resultsDir) ? readdirSync(resultsDir) : [];

  for (const run of runs) {
    const dir = join(resultsDir, run);

    if (!existsSync(join(dir, 'rows.jsonl'))) {
      continue;
    }

    const rows = readFileSync(join(dir, 'rows.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const fresh = summarize(rows, loaded.experiment);
    const stored = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));

    assert.deepEqual(stored, JSON.parse(JSON.stringify(fresh)), `${run}/summary.json`);
    assert.equal(
      readFileSync(join(dir, 'RESULTS.md'), 'utf8'),
      `${markdown(fresh, loaded.experiment)}\n`,
      `${run}/RESULTS.md`
    );
  }
});
