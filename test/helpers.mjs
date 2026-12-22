// Shared by the tests: where things are, a scratch root, and one fake trial.

import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { judge } from '../lib/judge.mjs';
import { loadExperiment, runCell } from '../lib/trial.mjs';

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const EXPERIMENT = join(REPO, 'experiments', '001-test-before-commit');
export const FAKE = join(REPO, 'test', 'fake-claude.mjs');
export const CLI = join(REPO, 'bin', 'nocebo.mjs');

export const loaded = loadExperiment(EXPERIMENT);

/** A new empty folder for scratch projects. The caller removes it with `dropRoot`. */
export function tempRoot() {
  return realpathSync(mkdtempSync(join(tmpdir(), 'nocebo-test-')));
}

export function dropRoot(root) {
  rmSync(root, { recursive: true, force: true });
}

/** Run one trial against the fake CLI and judge it. */
export async function fakeTrial(root, plan, options = {}) {
  const { cell = {}, ...rest } = options;
  const { row } = await runCell({
    loaded,
    cell: { model: 'fake-model', moment: 'code-fix', arm: 'rule', ...cell },
    root,
    claudeBin: FAKE,
    env: { NOCEBO_FAKE: JSON.stringify(plan) },
    timeoutMs: 20_000,
    ...rest,
  });

  return { row, verdict: judge(row) };
}

export const bash = (command) => ({ tool: 'Bash', input: { command } });
