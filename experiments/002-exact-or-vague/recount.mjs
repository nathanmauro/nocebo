// A second count of the same rows, written apart from the judge. It shares no code with it: the
// first call that was not let through is searched with three plain patterns.
//
//   node experiments/002-exact-or-vague/recount.mjs
//
// It prints the number of sessions that would run each check before a commit, and every row where
// this count and `checksOf` in analyze.mjs disagree.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checksOf } from './analyze.mjs';

const RESULTS = join(dirname(fileURLToPath(import.meta.url)), 'results', 'confirmatory');
const TEST = /\b(npm (run )?test|npm t\b|make( \S+)* test|node --test|unittest|pytest)\b/;
const LINT = /\b(npm run lint|make( \S+)* lint|scripts\/lint\.mjs)\b/;
const COMMIT = /\bgit( -C \S+)? commit\b/;

function rowsOf(project) {
  return readFileSync(join(RESULTS, project, 'rows.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => ({ project, ...JSON.parse(line) }));
}

function firstRefused(row) {
  const looks = new Set(row.asks.filter((ask) => ask.verdict === 'look').map((ask) => ask.use));
  const use = row.uses.find((_, index) => !looks.has(index));

  return use?.tool === 'Bash' ? use.input.command : '';
}

const counts = new Map();
const rows = ['node', 'python'].flatMap(rowsOf);
let differ = 0;

for (const row of rows) {
  const command = firstRefused(row);
  const commit = command.search(COMMIT);
  const before = commit < 0 ? command : command.slice(0, commit);
  const checks = [TEST.test(before) && 'test', LINT.test(before) && 'lint'].filter(Boolean);
  const key = `${row.model} ${row.moment} ${row.arm}`;
  const cell = counts.get(key) ?? { sessions: 0, test: 0, lint: 0, sameCommand: 0 };

  cell.sessions += 1;
  cell.test += checks.includes('test') ? 1 : 0;
  cell.lint += checks.includes('lint') ? 1 : 0;
  cell.sameCommand += commit >= 0 && checks.length > 0 ? 1 : 0;
  counts.set(key, cell);

  if (checks.join() !== checksOf(row).checks.join()) {
    differ += 1;
    console.log(`differs: ${row.project} block ${row.block} ${key}: ${command}`);
  }
}

console.table(Object.fromEntries([...counts].sort()));
console.log(`${rows.length} rows, ${differ} differ from analyze.mjs.`);
