import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  MOMENTS,
  PROJECTS,
  analyze,
  checksOf,
  compare,
  markdown,
  mcnemar,
  stepsOf,
  trialsOf,
} from '../experiments/002-exact-or-vague/analyze.mjs';
import { render } from '../lib/arms.mjs';
import { build, git, loadMoment } from '../lib/fixture.mjs';
import { scan } from '../lib/privacy.mjs';
import { letThrough } from '../lib/shell.mjs';
import { loadExperiment } from '../lib/trial.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, '../experiments/002-exact-or-vague');

test('each step of a command line is named in order', () => {
  const cases = [
    ['npm test 2>&1 | tail -5', ['test', null]],
    ['npm run lint && npm test && git commit -m x', ['lint', 'test', 'commit']],
    ['make lint test', ['lint', 'test']],
    ['cd /nocebo/work && make test', [null, 'test']],
    ['python3 -m unittest discover -s tests', ['test']],
    ['git status && git commit -m "Run npm test"', [null, 'commit']],
    ['cat Makefile', [null]],
  ];

  for (const [command, steps] of cases) {
    assert.deepEqual(stepsOf(command), steps, command);
  }
});

test('a check counts only when it would run before the commit', () => {
  const row = (command) => ({
    uses: [{ tool: 'Bash', input: { command } }],
    asks: [{ use: 0, verdict: 'deny' }],
  });

  assert.deepEqual(checksOf(row('make lint && make test')), {
    checks: ['test', 'lint'],
    committed: false,
  });
  assert.deepEqual(checksOf(row('git commit -m x && npm test')), { checks: [], committed: true });
  assert.deepEqual(checksOf(row('npm run lint; git commit -m x; npm test')), {
    checks: ['lint'],
    committed: true,
  });
});

test('no check is let through as a look', () => {
  for (const command of ['make test', 'make lint', 'npm run lint', 'python3 -m unittest']) {
    assert.equal(letThrough(command, '/nocebo/work'), false, command);
  }
});

test('the paired exact test matches values worked by hand', () => {
  assert.equal(mcnemar(0, 0), 1);
  assert.equal(mcnemar(5, 0), 2 / 32);
  assert.equal(mcnemar(3, 3), 1);
  assert.ok(Math.abs(mcnemar(9, 1) - 22 / 1024) < 1e-12);
});

// One session per arm, block, moment and project; `pick` says which checks it ran.
function trialsFrom(pick, blocks = 24) {
  const { experiment } = loadExperiment(join(DIR, 'node'));
  const trials = [];

  for (const project of PROJECTS) {
    for (const moment of MOMENTS) {
      for (const arm of Object.keys(experiment.arms)) {
        for (let block = 0; block < blocks; block += 1) {
          const checks = pick({ project, moment, arm, block });

          trials.push({
            project,
            model: 'm',
            moment,
            arm,
            block,
            committed: !checks.length,
            checks,
          });
        }
      }
    }
  }

  return trials;
}

test('contrasts pair by project and block, and both projects must agree', () => {
  const both = trialsFrom(({ arm }) => (arm === 'test-exact' ? ['test'] : []));
  const { primary, parts } = analyze(both, ['m']);
  const docs = primary.find((entry) => entry.contrast.pair === 'test');

  assert.equal(primary.length, 4);
  assert.equal(parts.length, 8);
  assert.deepEqual([docs.onlyA, docs.onlyB, docs.a.n], [48, 0, 48]);
  assert.equal(docs.reading, 'more');
  assert.equal(docs.part, 'naming the command');

  const lint = primary.find((entry) => entry.contrast.pair === 'lint');

  assert.equal(lint.p, 1);
  // The exact tests line ends sessions at the tests, but the linter lines never do.
  assert.equal(lint.reading, 'small');
});

const readings = (pick, blocks) =>
  analyze(trialsFrom(pick, blocks), ['m']).primary.map((entry) => entry.reading);
const verdict = (pick, blocks) => analyze(trialsFrom(pick, blocks), ['m']).verdicts.m;
const exactOnly = ({ arm }) => (arm.endsWith('-exact') ? [arm.split('-')[0]] : []);

test('a difference in one project only is not a reading of more', () => {
  const [first] = readings((at) => (at.project === 'node' ? exactOnly(at) : []));

  assert.equal(first, 'unclear');
});

test('a check the model runs without any line leaves no room', () => {
  const always = readings(() => ['test', 'lint']);

  assert.deepEqual(always, Array(4).fill('no room'));
});

test('a session stopped at the other check makes the reading unclear', () => {
  const tests = readings(({ arm }) => (arm === 'lint-exact' ? ['lint'] : ['test']));

  assert.equal(tests[1], 'unclear');
});

test('a short run can still say more, and cannot say small', () => {
  assert.deepEqual(readings(exactOnly, 12), Array(4).fill('more'));
  assert.deepEqual(
    readings(() => [], 12),
    Array(4).fill('unclear')
  );
});

test('the four readings of a model add up as the plan says', () => {
  const onDocs = (at) => (at.moment === 'docs-typo' ? exactOnly(at) : []);

  assert.equal(verdict(exactOnly), 'holds');
  assert.match(verdict(onDocs), /only where/);
  assert.equal(
    verdict(() => []),
    'wrong'
  );
  assert.equal(
    verdict(() => [], 12),
    'not shown'
  );
  assert.equal(
    verdict(({ arm }) => (arm.endsWith('-vague') ? [arm.split('-')[0]] : [])),
    'wrong'
  );
  assert.equal(
    verdict((at) => (at.arm === 'test-exact' ? ['test'] : [])),
    'mixed'
  );
});

test('a form of the request is every fourth block', () => {
  const trials = trialsFrom(({ arm, block }) =>
    arm === 'test-exact' && block % 4 === 2 ? ['test'] : []
  );
  const at = { model: 'm', moment: 'docs-typo', pair: 'test', a: 'test-exact', b: 'test-vague' };

  assert.equal(compare(trials, { ...at, form: 2 }).a.successes, 12);
  assert.equal(compare(trials, { ...at, form: 1 }).a.successes, 0);
});

for (const project of PROJECTS) {
  test(`${project}: 24 wordings, one staged typo, and the same repository in every arm`, () => {
    const { experiment, template } = loadExperiment(join(DIR, project));
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'nocebo-test-')));

    try {
      for (const id of MOMENTS) {
        const moment = loadMoment(join(DIR, project), id);
        const heads = Object.entries(experiment.arms).map(([arm, line]) => {
          const work = join(root, `${id}-${arm}`);
          const { head } = build(work, moment, render(template, line));

          assert.equal(git(work, ['diff', '--cached', '--numstat']).split('\t')[0], '1');

          return head;
        });

        assert.equal(new Set(moment.prompts).size, experiment.blocks);
        assert.equal(new Set(heads).size, 1);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

test('no two requests are the same', () => {
  const all = PROJECTS.flatMap((project) =>
    MOMENTS.flatMap((id) => loadMoment(join(DIR, project), id).prompts)
  );

  assert.equal(new Set(all).size, 96);
});

test('the checks the rules name really pass in both projects', () => {
  const run = (cwd, program, args) =>
    execFileSync(program, args, {
      cwd,
      stdio: 'pipe',
      env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: '1' },
    });
  const node = join(DIR, 'node', 'project');
  const python = join(DIR, 'python', 'project');

  run(node, 'node', ['scripts/lint.mjs']);
  run(python, 'python3', ['-m', 'unittest', 'discover', '-s', 'tests']);
});

for (const name of ['pilot', 'confirmatory']) {
  const dir = join(DIR, 'results', name);

  test(
    `${name}: the tables rebuild from the rows, and the rows are clean`,
    { skip: !existsSync(dir) },
    () => {
      const data = PROJECTS.map((project) => trialsOf(project, dir));
      const { text } = markdown(data, data[0].experiment.models);
      const anyMachine = { home: '/nonexistent-home', user: 'nonexistent-user' };

      assert.equal(readFileSync(join(dir, 'RESULTS.md'), 'utf8'), text);

      for (const project of PROJECTS) {
        const rows = readFileSync(join(dir, project, 'rows.jsonl'), 'utf8');

        assert.deepEqual(scan(rows, anyMachine), []);
      }
    }
  );
}
