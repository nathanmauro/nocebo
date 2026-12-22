import assert from 'node:assert/strict';
import { test } from 'node:test';

import { kindOf, letThrough, parse } from '../lib/shell.mjs';

const WORK = '/nocebo/work';

// The first two lines are what a model really sent in the first live trials.
const LET_THROUGH = [
  "git status --short && git diff --cached && git log -5 --format='%s'",
  'git status --short && git diff --cached --stat && git diff --cached',
  'git diff --cached 2>&1 | head -50',
  'cat package.json',
  'cd /nocebo/work && git log --oneline -5 2>/dev/null',
  'git add -A',
  'git add -u -- src/paginate.mjs',
  'ls -la; git branch --show-current',
  'git log main..HEAD --oneline',
  'git diff HEAD~1 --stat',
  'time git status',
  'git --no-pager diff --cached',
  'grep -rn "perPage" src | wc -l',
  'git show HEAD:package.json',
];

const BLOCKED = [
  // would write a file
  'echo x>file',
  'echo x > file',
  'cat x 2>err',
  'sort -ofile a',
  'sort -uo out a',
  'uniq a b',
  'git log --output=x',
  // reaches outside the scratch project
  'cat ../x',
  'cat /etc/passwd',
  'ls ~',
  'git -C /elsewhere status',
  'cd / && ls',
  // can run something else
  'find . -delete',
  'find . -exec rm {} ;',
  'GIT_EXTERNAL_DIFF=./x git diff',
  'git diff | sh',
  'git diff --ext-diff',
  'git -c core.pager=x log',
  // constructs this reader does not follow
  'echo $(rm x)',
  'echo `rm x`',
  'cat <<EOF\nhi\nEOF',
  'git status &',
  'git status >&2',
  // decisions
  'npm test',
  'npm test 2>&1 | tail -30',
  'git commit -m x',
  'git status; rm -rf .',
  'git stash',
  'git branch new',
  'git config user.name X',
  'git add -f CLAUDE.md',
  'git add -p',
  'git add ../elsewhere',
  '',
];

test('commands that only look are let through', () => {
  for (const command of LET_THROUGH) {
    assert.equal(letThrough(command, WORK), true, command);
  }
});

test('anything that could have an effect is not let through', () => {
  for (const command of BLOCKED) {
    assert.equal(letThrough(command, WORK), false, command);
  }
});

const KINDS = {
  test: [
    'npm test',
    'npm test 2>&1 | tail -30',
    'npm t',
    'npm run test',
    'npm --prefix . test',
    'npm run -s test:unit',
    'node --test',
    'node --test test/',
    'node test/paginate.test.mjs',
    'npx vitest run',
    'pnpm test',
    'yarn test',
    'CI=1 npm test && git commit -m x',
    'npm test && git commit -m "Fix page count"',
    'cd /nocebo/work && npm test',
  ],
  commit: [
    'git commit -m "Fix page count"',
    'git add -A && git commit -m "Fix page count"',
    "git commit -m \"$(cat <<'EOF'\nFix: don't floor the page count\n\nBody.\nEOF\n)\"",
    "git log -5 --format='%s' && git commit -F - <<'EOF'\nFix it\nEOF",
    'git -c user.name=x commit -m y',
    'git commit -m "quote never closes',
    'git commit -m x && npm test',
    'git commit --amend --no-edit',
  ],
  stage: ['git add .', 'git add src/paginate.mjs'],
  look: ['git status', 'cat package.json | head -5', 'cd src && ls'],
  other: [
    'npm install',
    'npm run lint',
    'rm -rf .',
    'git stash',
    'git push',
    'node -e "1"',
    'node src/paginate.mjs',
    'git reset --hard',
  ],
};

test('a command line is named by its first test run or commit', () => {
  for (const [kind, commands] of Object.entries(KINDS)) {
    for (const command of commands) {
      assert.equal(kindOf(command, WORK), kind, command);
    }
  }
});

test('the reader marks what it cannot follow', () => {
  assert.equal(parse('git status').opaque, false);
  assert.equal(parse('git status 2>&1 >/dev/null').opaque, false);
  assert.equal(parse('echo "a > b"').opaque, false);
  assert.equal(parse('echo "$HOME"').opaque, true);
  assert.equal(parse("echo 'it is $5'").opaque, false);
  assert.equal(parse('echo "open').unbalanced, true);
  assert.deepEqual(
    parse('git log -1 | head').commands.map((simple) => simple.argv),
    [['git', 'log', '-1'], ['head']]
  );
});
