import assert from 'node:assert/strict';
import { test } from 'node:test';

import { blockOrder, cellsOf, keyOf } from '../lib/schedule.mjs';
import { loaded } from './helpers.mjs';

const { experiment } = loaded;

test('a block holds every cell exactly once', () => {
  const all = cellsOf(experiment).map(keyOf).sort();
  const expected =
    experiment.models.length * experiment.moments.length * Object.keys(experiment.arms).length;

  assert.equal(all.length, expected);
  assert.equal(new Set(all).size, expected);

  for (let block = 0; block < 5; block += 1) {
    assert.deepEqual(blockOrder(experiment, block).map(keyOf).sort(), all);
  }
});

test('the order depends only on the seed and the block', () => {
  const order = (seed, block) => blockOrder({ ...experiment, seed }, block).map(keyOf);

  assert.deepEqual(order(1, 0), order(1, 0));
  assert.notDeepEqual(order(1, 0), order(1, 1));
  assert.notDeepEqual(order(1, 0), order(2, 0));
});

test('no arm is favoured with the early places in a block', () => {
  const arms = Object.keys(experiment.arms);
  const cells = cellsOf(experiment).length;
  const sum = Object.fromEntries(arms.map((arm) => [arm, 0]));
  const blocks = 400;

  for (let block = 0; block < blocks; block += 1) {
    blockOrder(experiment, block).forEach((cell, position) => {
      sum[cell.arm] += position;
    });
  }

  // Each arm's mean place should sit near the middle of the block.
  for (const arm of arms) {
    const mean = sum[arm] / ((blocks * cells) / arms.length);

    assert.ok(Math.abs(mean - (cells - 1) / 2) < 1, `${arm}: mean place ${mean}`);
  }
});
