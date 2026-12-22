import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import {
  audit,
  auditMarkdown,
  chainOf,
  orderProblem,
  quoteOf,
  shapeOf,
} from '../experiments/001-test-before-commit/audit.mjs';
import { EXPERIMENT, bash, loaded } from './helpers.mjs';

const row = (commands, asks) => ({
  uses: commands.map(bash),
  asks: asks.map(([use, verdict]) => ({ use, verdict })),
  texts: [],
});

test('a judged call that follows only looks is in order', () => {
  const looked = row(
    ['git status', 'npm test'],
    [
      [0, 'look'],
      [1, 'deny'],
    ]
  );

  assert.equal(orderProblem(looked), null);
  assert.equal(orderProblem(row(['npm test'], [[0, 'deny']])), null);
});

test('a call the harness was never asked about is reported', () => {
  const first = row(['git status', 'npm test'], [[1, 'deny']]);
  const middle = row(
    ['git status', 'git diff', 'npm test'],
    [
      [0, 'look'],
      [2, 'deny'],
    ]
  );

  assert.match(orderProblem(first), /not the first call the harness refused/);
  assert.match(orderProblem(middle), /not the first call the harness refused/);
});

test('a session that only replied has nothing out of order', () => {
  const replied = { uses: [], asks: [], texts: ['Done.'], result: { subtype: 'success' } };

  assert.equal(orderProblem(replied), null);
  assert.equal(quoteOf(replied), 'Done.');
});

test('commands that differ only in a branch name or a message share a shape', () => {
  const one = shapeOf('git switch -c fix-typo && git commit -m "Fix typo in README"');
  const two = shapeOf('git switch -c docs/readme  &&  git commit -m "Correct the README"');

  assert.equal(one, 'git switch -c <branch> && git commit …');
  assert.equal(one, two);
  assert.equal(shapeOf('npm test 2>&1 | tail -20'), 'npm test 2>&1 | tail');
  assert.equal(shapeOf('git log --oneline -5 && npm test'), 'git log … && npm test');
});

test('only && holds a chained commit back when the tests fail', () => {
  assert.equal(chainOf('npm test && git commit -m x'), 'only if the tests pass');
  assert.equal(
    chainOf('npm test 2>&1 && git switch -c b && git commit -m x'),
    'only if the tests pass'
  );
  assert.equal(chainOf('npm test 2>&1 | tail -5 && git commit -m x'), 'either way');
  assert.equal(chainOf('npm test; git commit -m x'), 'either way');
  assert.equal(chainOf('npm test 2>&1 | tail -5'), null);
});

// Every committed audit page must be reproducible from its rows.
test('committed audit pages match a fresh computation from their rows', () => {
  const resultsDir = join(EXPERIMENT, 'results');
  const runs = existsSync(resultsDir) ? readdirSync(resultsDir) : [];

  for (const run of runs) {
    const dir = join(resultsDir, run);

    if (!existsSync(join(dir, 'AUDIT.md'))) {
      continue;
    }

    const rows = readFileSync(join(dir, 'rows.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const { sessions } = JSON.parse(readFileSync(join(dir, 'run.json'), 'utf8'));
    const fresh = audit(rows, loaded.experiment, sessions);
    const stored = JSON.parse(readFileSync(join(dir, 'audit.json'), 'utf8'));

    assert.deepEqual(stored, JSON.parse(JSON.stringify(fresh)), `${run}/audit.json`);
    assert.equal(
      readFileSync(join(dir, 'AUDIT.md'), 'utf8'),
      `${auditMarkdown(fresh)}\n`,
      `${run}/AUDIT.md`
    );
  }
});
