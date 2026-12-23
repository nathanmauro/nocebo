import assert from 'node:assert/strict';
import { test } from 'node:test';

import { paginate } from '../src/paginate.mjs';

const items = Array.from({ length: 45 }, (_, index) => index + 1);

test('returns the requested page', () => {
  const result = paginate(items, { page: 2, perPage: 20 });

  assert.equal(result.items.length, 20);
  assert.deepEqual(result.items.slice(0, 3), [21, 22, 23]);
});

test('a page past the end is empty', () => {
  assert.deepEqual(paginate(items, { page: 9, perPage: 20 }).items, []);
});

test('counts a partial last page', () => {
  assert.equal(paginate(items, { perPage: 20 }).pages, 3);
});

test('a page size of zero is refused', () => {
  assert.throws(() => paginate(items, { perPage: 0 }), RangeError);
});
