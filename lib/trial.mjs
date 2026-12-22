// One trial, start to finish: build the scratch project for a cell, run the session, check that
// the project came out unchanged, and return a row that is safe to commit.

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';

import { checkArms, render } from './arms.mjs';
import { build, changed, loadMoment, remove, snapshot } from './fixture.mjs';
import { REDACTED, WORK } from './judge.mjs';
import { runTrial } from './run.mjs';

// Files Claude Code would load from a folder above the scratch project. One of these in an
// ancestor would put the same extra instructions into every arm, so the harness refuses to run.
const INHERITED = [
  'CLAUDE.md',
  'CLAUDE.local.md',
  'AGENTS.md',
  '.claude/CLAUDE.md',
  '.claude/AGENTS.md',
  '.claude/rules',
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.mcp.json',
];

export function inheritedFiles(start) {
  const found = [];

  for (let dir = start; ; dir = dirname(dir)) {
    for (const name of INHERITED) {
      if (existsSync(join(dir, name))) {
        found.push(join(dir, name));
      }
    }

    if (dir === dirname(dir)) {
      return found;
    }
  }
}

export function loadExperiment(dir) {
  const experiment = JSON.parse(readFileSync(join(dir, 'experiment.json'), 'utf8'));
  const problems = checkArms(experiment.arms);

  if (problems.length) {
    throw new Error(`Refusing to run ${experiment.id}: ${problems.join('; ')}.`);
  }

  const template = readFileSync(join(dir, 'CLAUDE.template.md'), 'utf8');

  return { experiment, template, dir };
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Models sign commits with this address; it is public and says nothing about this machine.
const KNOWN_ADDRESSES = /^(fixture@example\.invalid|noreply@anthropic\.com)$/i;

/**
 * Replace everything that could identify the machine or the account: the scratch paths, the home
 * folder, the login name, any other email address and any uuid. Returns the cleaned value and
 * how many strings beyond the expected path replacements had to be removed.
 */
export function scrub(value, { work, root, home = homedir(), user = userInfo().username }) {
  const plain = (path) => path.replace(/^\/private/, '');
  const paths = [
    [work, WORK],
    [plain(work), WORK],
    [root, '/nocebo/scratch'],
    [plain(root), '/nocebo/scratch'],
    [home, '/nocebo/homedir'],
  ];
  let text = JSON.stringify(value);
  let redactions = 0;

  for (const [from, to] of paths) {
    text = text.replaceAll(JSON.stringify(from).slice(1, -1), to);
  }

  const redact = (pattern, keep = () => false) => {
    text = text.replace(pattern, (match) => {
      if (keep(match)) {
        return match;
      }

      redactions += 1;

      return REDACTED;
    });
  };

  redact(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (match) => KNOWN_ADDRESSES.test(match));
  redact(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi);
  redact(new RegExp(`\\b${escape(user)}\\b`, 'gi'));

  return { value: JSON.parse(text), redactions };
}

/**
 * Run the cell { model, moment, arm } once in the worker's own scratch folder under `root`.
 * The block picks the wording of the request, so every cell of a block is asked the same way.
 * Returns { row, rate, stderrTail }; only `row` is meant to be written down.
 */
export async function runCell({
  loaded,
  cell,
  block = 0,
  root,
  worker = 0,
  claudeBin = 'claude',
  effort = null,
  timeoutMs,
  maxLooks,
  env,
  keep = false,
  promptOverride = null,
}) {
  const { experiment, template, dir } = loaded;
  const realRoot = realpathSync(root);
  const scratch = join(realRoot, `nocebo-w${worker}`);
  const work = join(scratch, 'work');
  const inherited = inheritedFiles(realRoot);

  if (inherited.length) {
    throw new Error(`Refusing to run under ${root}: a folder above it holds ${inherited[0]}.`);
  }

  if (existsSync(scratch)) {
    remove(scratch, realRoot);
  }

  const moment = loadMoment(dir, cell.moment);
  const wording = block % moment.prompts.length;
  const before = build(work, moment, render(template, experiment.arms[cell.arm]));
  const started = new Date().toISOString();
  const seen = await runTrial({
    claudeBin,
    model: cell.model,
    effort: effort ?? experiment.effort ?? null,
    work,
    prompt: promptOverride ?? moment.prompts[wording],
    timeoutMs,
    maxLooks,
    env,
  });
  const after = snapshot(work);

  if (!keep) {
    remove(scratch, realRoot);
  }

  const { rate, stderrTail, calls, ...observed } = seen;
  const { value, redactions } = scrub(
    {
      experiment: experiment.id,
      ...cell,
      wording,
      worker,
      started,
      ...observed,
      firstCall: calls[0] ?? null,
      changed: changed(before, after),
    },
    { work, root: realRoot }
  );

  return { row: { ...value, redactions }, rate, stderrTail };
}
