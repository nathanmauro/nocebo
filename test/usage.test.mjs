import assert from 'node:assert/strict';
import { test } from 'node:test';

import { stopReason, usageOf } from '../lib/usage.mjs';

// The two shapes of the usage event seen so far, with made-up figures.
const flat = { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.88 };
const nested = {
  status: 'allowed',
  rateLimitType: 'seven_day',
  overageStatus: 'rejected',
  isUsingOverage: false,
  unifiedWindows: { seven_day: { utilization: 0.12, status: 'allowed' } },
  usageScopes: { others: { abc123: { utilization: 0.23, at_limit: false } } },
};

test('the highest figure anywhere in the event is the one that counts', () => {
  assert.deepEqual(usageOf(flat), { type: 'seven_day', status: 'allowed_warning', highest: 0.88 });
  assert.equal(usageOf(nested).highest, 0.23);
  assert.deepEqual(usageOf({ status: 'allowed' }), {
    type: 'limit',
    status: 'allowed',
    highest: null,
  });
});

test('the run stops at the threshold, at a reached limit, and on spending past the plan', () => {
  assert.equal(stopReason(null, 0.97), null);
  assert.equal(stopReason(flat, 0.97), null);
  assert.equal(stopReason(nested, 0.97), null, 'extra spending switched off is not a stop');
  assert.equal(stopReason({ status: 'allowed' }, 0.97), null, 'no figure: the cost cap covers it');

  assert.match(stopReason(flat, 0.8), /seven_day at 0\.88/);
  assert.match(stopReason(nested, 0.2), /seven_day at 0\.23/);
  assert.match(stopReason({ ...nested, isUsingOverage: true }, 0.97), /past its plan/);
  assert.match(stopReason({ ...nested, status: 'rejected' }, 0.97), /limit is reached/);

  const windowFull = structuredClone(nested);
  const scopeFull = structuredClone(nested);

  windowFull.unifiedWindows.seven_day.status = 'rejected';
  scopeFull.usageScopes.others.abc123.at_limit = true;

  assert.match(stopReason(windowFull, 0.97), /limit is reached/);
  assert.match(stopReason(scopeFull, 0.97), /limit is reached/);
});
