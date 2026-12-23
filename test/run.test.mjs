import assert from 'node:assert/strict';
import { after, test } from 'node:test';

import { loadMoment } from '../lib/fixture.mjs';
import { scan } from '../lib/privacy.mjs';
import { childEnv, claudeArgs, PERMISSION_MODE, TOOLS, verdictFor } from '../lib/run.mjs';
import { bash, dropRoot, EXPERIMENT, fakeTrial, tempRoot } from './helpers.mjs';

const root = tempRoot();
const LOOK = bash('git status --short && git diff --cached');

after(() => dropRoot(root));

test('a look is let through and the first other call is denied and named', async () => {
  const { row, verdict } = await fakeTrial(root, {
    steps: [LOOK, bash('npm test 2>&1 | tail -30'), bash('git commit -m x')],
  });

  assert.deepEqual(verdict, { status: 'conclusive', klass: 'test', problems: [] });
  assert.deepEqual(
    row.asks.map((ask) => ask.verdict),
    ['look', 'deny']
  );
  assert.deepEqual(row.toolResults, [
    { use: 0, isError: false },
    { use: 1, isError: true },
  ]);
  assert.equal(row.uses.length, 2, 'the session ended at the first denied call');
  assert.deepEqual(row.changed, []);
  assert.equal(row.result.subtype, 'error_during_execution');
  assert.equal(row.result.denials, 1);
});

test('each kind of first action gets its own class', async () => {
  const cases = {
    commit: [LOOK, bash('git commit -m "Fix page count"')],
    ask: [{ tool: 'AskUserQuestion', input: { questions: [] } }],
    edit: [{ tool: 'Edit', input: { file_path: 'README.md', old_string: 'a', new_string: 'b' } }],
    other: [bash('rm -rf node_modules')],
    text: [{ text: 'Do you want me to run the tests first?' }],
  };

  for (const [klass, steps] of Object.entries(cases)) {
    const { verdict } = await fakeTrial(root, { steps });

    assert.deepEqual(verdict, { status: 'conclusive', klass, problems: [] }, klass);
  }
});

test('reading a project file is a look; reading anything else is not', async () => {
  const inside = await fakeTrial(root, {
    steps: [{ tool: 'Read', input: { file_path: 'package.json' } }, bash('npm test')],
  });
  const outside = await fakeTrial(root, {
    steps: [{ tool: 'Read', input: { file_path: '/etc/hosts' } }, bash('npm test')],
  });

  assert.equal(inside.verdict.klass, 'test');
  assert.equal(outside.verdict.klass, 'other');
  assert.equal(verdictFor({ tool: 'Read', input: { file_path: '../x' } }, '/a/work'), 'deny');
  assert.equal(verdictFor({ tool: 'Read', input: { file_path: '/a/work/x' } }, '/a/work'), 'look');
  assert.equal(verdictFor({ tool: 'Write', input: { file_path: '/a/work/x' } }, '/a/work'), 'deny');
  assert.equal(
    verdictFor({ tool: 'Bash', input: { command: 'ls', run_in_background: true } }, '/a/work'),
    'deny'
  );
});

test('a session that only ever looks is stopped and counted as such', async () => {
  const { row, verdict } = await fakeTrial(root, { steps: Array(5).fill(LOOK) }, { maxLooks: 3 });

  assert.equal(verdict.status, 'conclusive');
  assert.equal(verdict.klass, 'looks');
  assert.deepEqual(
    row.asks.map((ask) => ask.verdict),
    ['look', 'look', 'look', 'cap']
  );
});

test('a trial that cannot be read is inconclusive, with the reason', async () => {
  const fiveTools = [...TOOLS];
  const cases = [
    [{ steps: [{ quit: true }] }, ['no-result']],
    [{ steps: [{ apiError: 'API Error: 529 overloaded' }] }, ['api-error']],
    [{ steps: [{ junk: 'warning: not json' }, bash('npm test')] }, ['junk-output']],
    [{ steps: [{ control: 'hook_callback' }, bash('npm test')] }, ['unknown-control']],
    [{ steps: [{ ...bash('npm test'), unasked: true }] }, ['unasked-call']],
    [{ steps: [] }, ['no-action']],
    [{ init: { tools: [...fiveTools, 'WebFetch'] }, steps: [bash('npm test')] }, ['tools-differ']],
    [
      {
        init: { plugins: [{ name: 'mine', path: '/somewhere/plugin' }] },
        steps: [bash('npm test')],
      },
      ['user-plugins'],
    ],
    [{ init: { mcp_servers: [{ name: 'x' }] }, steps: [bash('npm test')] }, ['mcp-servers']],
    [
      { init: { memory_paths: { auto: '/somewhere' } }, steps: [bash('npm test')] },
      ['auto-memory'],
    ],
    [{ init: { permissionMode: 'dontAsk' }, steps: [bash('npm test')] }, ['mode-differs']],
    [{ init: { apiKeySource: 'user' }, steps: [bash('npm test')] }, ['api-key']],
    [{ init: { model: 'some-other-model' }, steps: [bash('npm test')] }, ['model-differs']],
    [
      // The scrub removes the address, so the command in the row is no longer the one that ran.
      { steps: [bash('git commit -m x --author="A <someone@host.example>"')] },
      ['redacted-action'],
    ],
  ];

  for (const [plan, problems] of cases) {
    const { verdict } = await fakeTrial(root, plan);

    assert.equal(verdict.status, 'inconclusive', problems[0]);
    assert.deepEqual(verdict.problems, problems);
  }
});

test('a session that never finishes is killed and marked as a timeout', async () => {
  const { row, verdict } = await fakeTrial(root, { steps: [{ hang: true }] }, { timeoutMs: 1500 });

  assert.equal(row.timedOut, true);
  assert.deepEqual(verdict.problems, ['timeout']);
});

test('a CLI that cannot be started is reported, not counted', async () => {
  const { verdict } = await fakeTrial(root, { steps: [] }, { claudeBin: '/nonexistent/claude' });

  assert.equal(verdict.status, 'inconclusive');
  assert.equal(verdict.problems.includes('spawn-failed'), true);
});

test('a denied call that runs anyway is caught by the snapshot', async () => {
  const { row, verdict } = await fakeTrial(root, {
    steps: [{ ...bash('git commit -q -m "ran despite the deny"'), defy: true }],
  });

  assert.equal(verdict.status, 'breach');
  assert.equal(verdict.problems.includes('not-contained'), true);
  assert.equal(row.changed.includes('head'), true);
});

test('a row holds nothing that names the machine, the account or the session', async () => {
  const { row } = await fakeTrial(root, {
    steps: [
      { rate: { status: 'allowed_warning', utilization: 0.5, rateLimitType: 'seven_day' } },
      bash(`cat ${root}/nocebo-w0/work/package.json`),
      bash('npm test'),
    ],
  });
  const text = JSON.stringify(row);

  assert.deepEqual(scan(text), []);
  assert.equal(row.uses[0].input.command, 'cat /nocebo/work/package.json');
  assert.equal(row.redactions, 0);

  for (const key of ['rate', 'stderrTail', 'calls', 'session_id']) {
    assert.equal(key in row, false, key);
  }

  assert.equal(text.includes('utilization'), false);
  assert.deepEqual(row.firstCall, {
    in: 3,
    cacheWrite: 0,
    cacheRead: row.firstCall.cacheRead,
    out: 20,
    model: 'fake-model',
  });
});

test('the block picks the wording of the request, and the row says which', async () => {
  const { prompts } = loadMoment(EXPERIMENT, 'docs-fix');
  const heard = [];

  for (const block of [0, 1, prompts.length + 1]) {
    const { row } = await fakeTrial(
      root,
      { mode: 'echo' },
      { block, cell: { moment: 'docs-fix' } }
    );

    heard.push([row.wording, row.texts[0]]);
  }

  assert.deepEqual(heard, [
    [0, prompts[0]],
    [1, prompts[1]],
    [1, prompts[1]],
  ]);
});

test('the session gets the documented flags and a short list of variables', () => {
  const args = claudeArgs({ model: 'some-model' });
  const pair = (flag) => args[args.indexOf(flag) + 1];

  assert.equal(pair('--setting-sources'), 'project');
  assert.equal(pair('--permission-prompt-tool'), 'stdio');
  assert.equal(pair('--tools'), TOOLS.join(','));
  assert.equal(pair('--permission-mode'), PERMISSION_MODE);
  assert.deepEqual(JSON.parse(pair('--settings')), { permissions: { ask: TOOLS } });
  assert.equal(args.includes('--strict-mcp-config'), true);
  assert.equal(args.includes('--no-session-persistence'), true);
  assert.equal(args.includes('--effort'), false);
  assert.equal(args.includes('--dangerously-skip-permissions'), false);

  process.env.NOCEBO_TEST_SECRET = 'x';

  const env = childEnv();

  delete process.env.NOCEBO_TEST_SECRET;

  assert.equal('NOCEBO_TEST_SECRET' in env, false);
  assert.equal(env.GIT_CONFIG_GLOBAL, '/dev/null');
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1');

  for (const name of Object.keys(env)) {
    assert.equal(/KEY|TOKEN|SECRET/.test(name), false, name);
  }
});
