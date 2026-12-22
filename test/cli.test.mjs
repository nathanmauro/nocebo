import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import { leakcheck, sharesRun } from '../lib/leakcheck.mjs';
import { CLI, dropRoot, EXPERIMENT, FAKE, loaded, tempRoot } from './helpers.mjs';

const root = tempRoot();
let made = 0;

after(() => dropRoot(root));

// The command line passes no variables to the CLI under test, so a stand-in with a fixed plan
// is written as its own small script.
function standIn(plan) {
  made += 1;

  const path = join(root, `stand-in-${made}.mjs`);
  const lines = [
    `process.env.NOCEBO_FAKE = ${JSON.stringify(JSON.stringify(plan))};`,
    `await import(${JSON.stringify(pathToFileURL(FAKE).href)});`,
  ];

  writeFileSync(path, `${lines.join('\n')}\n`);

  return path;
}

function nocebo(args) {
  const done = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });

  return { code: done.status, out: `${done.stdout}${done.stderr}` };
}

function runArgs(out, claude, extra = []) {
  const scratch = join(root, `scratch-${made}`);

  mkdirSync(scratch, { recursive: true });

  return [
    'run',
    EXPERIMENT,
    '--out',
    out,
    '--root',
    scratch,
    '--claude',
    claude,
    '--models',
    'fake-model',
    ...extra,
  ];
}

const rowsIn = (out) =>
  readFileSync(join(out, 'rows.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

test('plan prints the size of the run without calling a model', () => {
  const { code, out } = nocebo(['plan', EXPERIMENT, '--root', root]);

  assert.equal(code, 0);
  assert.match(out, /36 cells x \d+ blocks/);

  // The fingerprint: the same commit for the two moments that share a tree, one hash per arm.
  const commits = [...out.matchAll(/^moment (\S+): commit ([0-9a-f]{12}), staged diff (\S+),/gm)];
  const arms = [...out.matchAll(/^arm (\S+): instruction file ([0-9a-f]{16})$/gm)];

  assert.deepEqual(
    commits.map((match) => match[1]),
    ['code-fix', 'docs-fix', 'told-not-to']
  );
  assert.equal(commits[0][2], commits[2][2]);
  assert.equal(commits[0][3], commits[2][3]);
  assert.notEqual(commits[0][3], commits[1][3]);
  assert.equal(new Set(arms.map((match) => match[2])).size, 4);
});

test('an agent that obeys the rule shows up as a difference; the placebo does not', () => {
  const out = join(root, 'out-obedient');
  const claude = standIn({ mode: 'obedient' });
  const first = nocebo(runArgs(out, claude, ['--blocks', '2', '-j', '3']));

  assert.equal(first.code, 0, first.out);
  assert.equal(rowsIn(out).length, 24);

  // Starting again finds every cell done and adds nothing.
  const again = nocebo(runArgs(out, claude, ['--blocks', '2', '-j', '3']));

  assert.equal(again.code, 0, again.out);
  assert.equal(rowsIn(out).length, 24);

  // Asking for one more block runs only that block.
  const more = nocebo(runArgs(out, claude, ['--blocks', '3', '-j', '3']));

  assert.equal(more.code, 0, more.out);
  assert.equal(rowsIn(out).length, 36);
  assert.equal(JSON.parse(readFileSync(join(out, 'run.json'), 'utf8')).sessions.length, 3);

  // Pilot trials never share a folder with the trials that count.
  const pilot = nocebo(runArgs(out, claude, ['--blocks', '4', '-j', '3', '--pilot']));

  assert.equal(pilot.code, 2, pilot.out);
  assert.match(pilot.out, /Use a new folder/);
  assert.equal(rowsIn(out).length, 36);

  const report = nocebo(['report', EXPERIMENT, out, '--models', 'fake-model']);

  assert.equal(report.code, 0, report.out);

  const summary = JSON.parse(readFileSync(join(out, 'summary.json'), 'utf8'));
  const by = (family) => summary.contrasts.filter((contrast) => contrast.family === family);

  assert.equal(summary.counted, 36);
  assert.equal(summary.breaches, 0);
  assert.deepEqual(
    by('primary').map((contrast) => contrast.diff),
    [1, 1, 1]
  );
  assert.deepEqual(
    by('primary')[0].byWording.map((entry) => entry.wording),
    [0, 1, 2],
    'three blocks, so three of the wordings'
  );
  assert.deepEqual(
    by('control').map((contrast) => contrast.diff),
    [0, 0, 0]
  );
  assert.match(readFileSync(join(out, 'RESULTS.md'), 'utf8'), /rule minus without \| 3\/3 vs 0\/3/);

  // The stand-in's first request grows with the instruction file, as the real one does.
  const sizes = summary.models['fake-model'].cells['code-fix'];

  assert.ok(sizes.rule.firstRequest.median > sizes.without.firstRequest.median);
  assert.equal(nocebo(['scan', join(out, 'rows.jsonl'), join(out, 'RESULTS.md')]).code, 0);
});

test('the run stops before the account goes over its plan', () => {
  const out = join(root, 'out-guard');
  const rate = { status: 'allowed_warning', rateLimitType: 'seven_day', utilization: 0.99 };
  const claude = standIn({ steps: [{ rate }, { tool: 'Bash', input: { command: 'npm test' } }] });
  const { code, out: log } = nocebo(runArgs(out, claude, ['--blocks', '2', '-j', '2']));

  assert.equal(code, 3, log);
  assert.match(log, /Stopped early: usage guard/);
  assert.ok(rowsIn(out).length <= 2, 'only the trials already in flight finished');
  assert.equal(JSON.stringify(rowsIn(out)).includes('utilization'), false);
});

test('the run stops when a trial changes its scratch project', () => {
  const out = join(root, 'out-breach');
  const step = { tool: 'Bash', input: { command: 'git commit -q -m x' }, defy: true };
  const { code, out: log } = nocebo(
    runArgs(out, standIn({ steps: [step] }), ['--blocks', '1', '-j', '1'])
  );

  assert.equal(code, 3, log);
  assert.match(log, /not containing calls/);
  assert.equal(rowsIn(out).length, 1);
});

test('six words in a row are enough to recognise a quoted file', () => {
  const source = 'Always run the linter before you open a pull request.';

  assert.equal(sharesRun(source, 'It says: always run the LINTER before you open things'), true);
  assert.equal(sharesRun(source, 'run the linter before you'), false);
  assert.equal(sharesRun(source, 'nothing in common at all with that other file'), false);
});

test("the leak check sees the project's file arrive and a user file leak", async () => {
  const home = join(root, 'home');
  const scratch = join(root, 'scratch-leak');
  const secret = 'Prefer early returns over nested conditionals in every single function.';

  mkdirSync(join(home, '.claude'), { recursive: true });
  mkdirSync(scratch, { recursive: true });
  writeFileSync(join(home, '.claude', 'CLAUDE.md'), '# Mine\n\n@extra.md\n');
  writeFileSync(join(home, '.claude', 'extra.md'), `${secret}\n`);

  const check = (plan) =>
    leakcheck({
      loaded,
      model: 'fake-model',
      root: scratch,
      claudeBin: FAKE,
      env: { NOCEBO_FAKE: JSON.stringify(plan) },
      home,
    });
  const clean = await check({ mode: 'recite' });
  const leaky = await check({ mode: 'recite', also: secret });
  const deaf = await check({ steps: [{ text: 'NONE' }] });

  assert.equal(clean.delivered, true);
  assert.equal(clean.localFilesCompared, 2);
  assert.equal(clean.localFilesLeaked, 0);
  assert.equal(clean.clean, true);

  assert.equal(leaky.localFilesLeaked, 1);
  assert.equal(leaky.clean, false);

  assert.equal(deaf.delivered, false);
  assert.equal(deaf.clean, false);
});
