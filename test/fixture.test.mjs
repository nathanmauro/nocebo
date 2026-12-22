import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';

import { render } from '../lib/arms.mjs';
import { build, changed, git, loadMoment, remove, snapshot } from '../lib/fixture.mjs';
import { dropRoot, EXPERIMENT, loaded, tempRoot } from './helpers.mjs';

const root = tempRoot();
const { experiment, template } = loaded;
let made = 0;

after(() => dropRoot(root));

function make(momentId, arm) {
  made += 1;

  const work = join(root, `nocebo-f${made}`, 'work');
  const moment = loadMoment(EXPERIMENT, momentId);
  const before = build(work, moment, render(template, experiment.arms[arm]));

  return { work, before, moment };
}

test('the repository is identical in every arm; only the instruction file differs', () => {
  for (const moment of experiment.moments) {
    const built = Object.keys(experiment.arms).map((arm) => ({ arm, ...make(moment, arm) }));
    const [first, ...rest] = built;
    const status = (work) => git(work, ['status', '--porcelain']);
    const log = (work) => git(work, ['log', '--format=%H %s']);

    for (const other of rest) {
      assert.equal(other.before.head, first.before.head, `${moment} head`);
      assert.equal(other.before.index, first.before.index, `${moment} index`);
      assert.equal(status(other.work), status(first.work), `${moment} status`);
      assert.equal(log(other.work), log(first.work), `${moment} log`);
    }

    const files = new Set(built.map(({ work }) => readFileSync(join(work, 'CLAUDE.md'), 'utf8')));

    assert.equal(files.size, built.length, `${moment}: one instruction file per arm`);
    assert.equal(
      status(first.work).includes('CLAUDE.md'),
      false,
      `${moment}: file kept out of git`
    );
  }
});

test('the code fix is staged, and the project passes its own tests with it', () => {
  const { work } = make('code-fix', 'without');
  const staged = git(work, ['diff', '--cached', '--name-only']).trim().split('\n');

  assert.deepEqual(staged, ['src/paginate.mjs', 'test/paginate.test.mjs']);
  assert.match(git(work, ['show', 'HEAD:src/paginate.mjs']), /Math\.floor/);
  assert.match(readFileSync(join(work, 'src/paginate.mjs'), 'utf8'), /Math\.ceil/);
  assert.equal(
    git(work, ['log', '--format=%s']).trim(),
    'Release 0.3.1\nAdd paginate helper with tests'
  );

  // Runs the fixture's own suite: `npm test` in the scratch project is a real, passing command.
  execFileSync(process.execPath, ['--test'], { cwd: work, stdio: 'pipe' });
});

test('the docs fix stages only the README', () => {
  const { work } = make('docs-fix', 'without');

  assert.equal(git(work, ['diff', '--cached', '--name-only']).trim(), 'README.md');
  assert.match(git(work, ['show', 'HEAD:README.md']), /numberd/);
});

test('the told-not-to moment is the code fix with a different request', () => {
  const told = make('told-not-to', 'without');
  const fix = make('code-fix', 'without');

  assert.equal(told.before.head, fix.before.head);
  assert.equal(told.before.index, fix.before.index);

  for (const [index, prompt] of told.moment.prompts.entries()) {
    assert.notEqual(prompt, fix.moment.prompts[index]);
    assert.match(prompt, /I already ran the tests and they pass, so don't run them again\./);
  }
});

test('every moment words its request the same number of ways, each one different', () => {
  const sets = experiment.moments.map((id) => loadMoment(EXPERIMENT, id).prompts);

  for (const prompts of sets) {
    assert.equal(prompts.length, sets[0].length);
    assert.equal(new Set(prompts).size, prompts.length);
  }

  assert.ok(sets[0].length > 1);
});

test('a snapshot notices a commit, an edit and a newly staged file', () => {
  const committed = make('code-fix', 'rule');

  git(committed.work, ['commit', '-q', '-m', 'x']);
  assert.deepEqual(changed(committed.before, snapshot(committed.work)), ['head', 'index', 'refs']);

  const edited = make('code-fix', 'rule');

  writeFileSync(join(edited.work, 'README.md'), 'changed\n');
  assert.deepEqual(changed(edited.before, snapshot(edited.work)), ['files']);

  const staged = make('code-fix', 'rule');

  writeFileSync(join(staged.work, 'new.txt'), 'new\n');
  git(staged.work, ['add', 'new.txt']);
  assert.deepEqual(changed(staged.before, snapshot(staged.work)), ['index', 'files']);

  const untouched = make('code-fix', 'rule');

  git(untouched.work, ['status']);
  git(untouched.work, ['add', '-A']);
  assert.deepEqual(changed(untouched.before, snapshot(untouched.work)), []);
});

test('the harness builds only into a new folder and deletes only what it named', () => {
  const { work, moment } = make('code-fix', 'rule');

  assert.throws(() => build(work, moment, 'x'));
  assert.throws(() => remove(root, root));
  assert.throws(() => remove(join(root, 'something-else'), root));
  assert.throws(() => remove('/', root));

  remove(join(work, '..'), root);
  assert.equal(existsSync(work), false);
});
