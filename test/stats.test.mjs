import assert from 'node:assert/strict';
import { test } from 'node:test';

import { difference, fisher, holm, power, trialsFor, wilson } from '../lib/stats.mjs';

const near = (actual, expected, label) => {
  assert.ok(Math.abs(actual - expected) < 0.00006, `${label}: ${actual} is not ${expected}`);
};

// Newcombe RG. Two-sided confidence intervals for the single proportion. Statistics in Medicine
// 1998;17:857-872, Table I, method 3 (score, no continuity correction).
const WILSON = [
  [81, 263, 0.2553, 0.3662],
  [15, 148, 0.0624, 0.1605],
  [0, 20, 0, 0.1611],
  [1, 29, 0.0061, 0.1718],
];

// Newcombe RG. Interval estimation for the difference between independent proportions.
// Statistics in Medicine 1998;17:873-890, Table II, method 10.
const NEWCOMBE = [
  [56, 70, 48, 80, 0.0524, 0.3339],
  [9, 10, 3, 10, 0.1705, 0.809],
  [6, 7, 2, 7, 0.0582, 0.8062],
  [5, 56, 0, 29, -0.0381, 0.1926],
  [0, 10, 0, 20, -0.1611, 0.2775],
  [0, 10, 0, 10, -0.2775, 0.2775],
  [10, 10, 0, 20, 0.6791, 1],
  [10, 10, 0, 10, 0.6075, 1],
];

test('the Wilson interval matches the published examples', () => {
  for (const [successes, n, low, high] of WILSON) {
    const interval = wilson(successes, n);

    near(interval.low, low, `${successes}/${n} low`);
    near(interval.high, high, `${successes}/${n} high`);
  }
});

test('the interval for a difference matches the published examples', () => {
  for (const [a, an, b, bn, low, high] of NEWCOMBE) {
    const interval = difference({ successes: a, n: an }, { successes: b, n: bn });

    near(interval.low, low, `${a}/${an} - ${b}/${bn} low`);
    near(interval.high, high, `${a}/${an} - ${b}/${bn} high`);
    near(interval.diff, a / an - b / bn, 'difference');
  }
});

test('an arm with no trials gives the widest interval, not a number', () => {
  assert.deepEqual(wilson(0, 0), { rate: null, low: 0, high: 1 });
  assert.deepEqual(difference({ successes: 0, n: 0 }, { successes: 1, n: 2 }), {
    diff: null,
    low: -1,
    high: 1,
  });
  assert.equal(fisher({ successes: 0, n: 0 }, { successes: 1, n: 2 }), 1);
});

test('the exact test matches two textbook tables', () => {
  // Fisher's tea tasting: 3 of 4 against 1 of 4.
  near(fisher({ successes: 3, n: 4 }, { successes: 1, n: 4 }), 34 / 70, 'tea');

  // Convictions of twins (Fisher), the example in R's fisher.test: p = 0.0005367.
  near(fisher({ successes: 10, n: 13 }, { successes: 2, n: 17 }), 0.0005367, 'twins');

  assert.equal(fisher({ successes: 5, n: 10 }, { successes: 5, n: 10 }), 1);
  near(fisher({ successes: 0, n: 30 }, { successes: 30, n: 30 }), 0, 'all against none');
});

test("Holm's correction steps down and never orders two tests the other way round", () => {
  const adjusted = holm([0.01, 0.04, 0.03]);

  near(adjusted[0], 0.03, 'smallest');
  near(adjusted[1], 0.06, 'largest');
  near(adjusted[2], 0.06, 'middle');
  assert.deepEqual(holm([0.5]), [0.5]);
  assert.deepEqual(holm([0.9, 0.8]), [1, 1]);
  assert.deepEqual(holm([]), []);
});

test('the power of the exact test, by adding up every outcome it rejects', () => {
  // With one trial per arm no table reaches 5%, so the test can never reject.
  assert.equal(power(1, 0, 1), 0);

  // Three per arm: only 3-of-3 against 0-of-3 rejects (p = 0.1), and only at a level above it.
  near(power(3, 1, 0, 0.2), 1, 'certain outcomes');
  near(power(3, 0.5, 0.5, 0.2), 2 * 0.5 ** 6, 'two tables, each with chance 1/64');

  // The figures the first experiment's plan quotes, at 0.05 over nine tests.
  assert.equal(power(40, 0.3, 0.7, 0.05 / 9).toFixed(3), '0.736');
  assert.equal(power(40, 0.5, 0.9, 0.05 / 9).toFixed(3), '0.871');
  assert.equal(power(40, 0.05, 0.45, 0.05 / 9).toFixed(3), '0.935');
});

test('sample size for telling two rates apart', () => {
  assert.equal(trialsFor(0.7, 0.9), 62);
  assert.equal(trialsFor(0.7, 0.9, 0.9), 82);
  assert.equal(trialsFor(0.9, 0.7), 62);
});
