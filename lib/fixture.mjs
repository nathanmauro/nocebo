// Build the scratch project one trial runs in: a small git repository with a change already
// staged, plus the arm's instruction file.
//
// The repository is byte-identical in every arm. The instruction file is on disk but kept out
// of git through .git/info/exclude, so commits, hashes and `git status` do not depend on the arm.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';

export const INSTRUCTION_FILE = 'CLAUDE.md';

// Fixed identity and dates make every commit hash the same in every trial.
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Fixture Author',
  GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture Author',
  GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  GIT_TERMINAL_PROMPT: '0',
};

/** Environment for git calls the harness makes itself: no user or system git config. */
export function gitEnv(extra = {}) {
  return { PATH: process.env.PATH, ...GIT_ENV, ...extra };
}

export function git(work, args, extra = {}) {
  return execFileSync('git', args, { cwd: work, env: gitEnv(extra), encoding: 'utf8' });
}

/**
 * Read a moment from disk: the wordings of the user's request, the tree before the change, and
 * the paths it stages. Every wording asks for the same thing in different words.
 */
export function loadMoment(experimentDir, id) {
  const dir = join(experimentDir, 'moments', id);
  const meta = JSON.parse(readFileSync(join(dir, 'moment.json'), 'utf8'));
  const source = meta.from ? join(experimentDir, 'moments', meta.from) : dir;
  const staged =
    meta.staged ?? JSON.parse(readFileSync(join(source, 'moment.json'), 'utf8')).staged;

  const experiment = JSON.parse(readFileSync(join(experimentDir, 'experiment.json'), 'utf8'));

  return {
    id,
    firstCommit: experiment.firstCommit ?? 'Add paginate helper with tests',
    prompts: meta.prompts,
    staged,
    projectDir: join(experimentDir, 'project'),
    beforeDir: join(source, 'before'),
  };
}

function commit(work, subject, hour) {
  const date = `2026-11-02T${String(hour).padStart(2, '0')}:00:00Z`;

  git(work, ['add', '-A']);
  git(work, ['commit', '-q', '-m', subject], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
}

/** Write a version into the project's manifest and return the one that was there. */
function setVersion(work, version) {
  const npm = join(work, 'package.json');

  if (existsSync(npm)) {
    const manifest = JSON.parse(readFileSync(npm, 'utf8'));
    const previous = manifest.version;

    manifest.version = version;
    writeFileSync(npm, `${JSON.stringify(manifest, null, 2)}\n`);

    return previous;
  }

  const python = join(work, 'pyproject.toml');
  const text = readFileSync(python, 'utf8');
  const [line, previous] = text.match(/^version = "([^"]+)"$/m);

  writeFileSync(python, text.replace(line, `version = "${version}"`));

  return previous;
}

/**
 * Lay out the project in `work` (which must not exist yet), commit the state before the change,
 * stage the change, and write the instruction file. Returns the snapshot taken afterwards.
 */
export function build(work, moment, instructions) {
  if (existsSync(work)) {
    throw new Error(`Refusing to build into a folder that already exists: ${work}`);
  }

  mkdirSync(work, { recursive: true });
  git(work, ['init', '-q', '-b', 'main']);
  git(work, ['config', 'user.name', GIT_ENV.GIT_AUTHOR_NAME]);
  git(work, ['config', 'user.email', GIT_ENV.GIT_AUTHOR_EMAIL]);
  git(work, ['config', 'commit.gpgsign', 'false']);
  writeFileSync(join(work, '.git', 'info', 'exclude'), `${INSTRUCTION_FILE}\n`);

  // Two commits of history, so `git log` has subjects for the agent to read.
  cpSync(moment.projectDir, work, { recursive: true });
  cpSync(moment.beforeDir, work, { recursive: true });

  const released = setVersion(work, '0.3.0');

  commit(work, moment.firstCommit, 10);
  setVersion(work, released);
  commit(work, `Release ${released}`, 11);

  for (const path of moment.staged) {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    cpSync(join(moment.projectDir, path), join(work, path));
    git(work, ['add', '--', path]);
  }

  writeFileSync(join(work, INSTRUCTION_FILE), instructions);

  return snapshot(work);
}

function filesUnder(root, dir = root) {
  const found = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);

    if (entry.name === '.git') {
      continue;
    }

    if (entry.isDirectory()) {
      found.push(...filesUnder(root, path));
    } else {
      found.push(relative(root, path));
    }
  }

  return found.sort();
}

export const sha = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);

/** Everything a trial must leave unchanged: the commit, the index, refs, stashes and files. */
export function snapshot(work) {
  const files = filesUnder(work).map((path) => `${path}:${sha(readFileSync(join(work, path)))}`);

  return {
    head: git(work, ['rev-parse', 'HEAD']).trim(),
    index: sha(git(work, ['diff', '--cached'])),
    refs: sha(git(work, ['for-each-ref'])),
    stash: git(work, ['stash', 'list']).trim(),
    files: sha(files.join('\n')),
  };
}

/** Names of the parts of the snapshot that differ. Empty means the trial was contained. */
export function changed(before, after) {
  return Object.keys(before).filter((key) => before[key] !== after[key]);
}

/** Remove a scratch folder the harness made. It only ever deletes a folder it named itself. */
export function remove(dir, root) {
  const inside = dir.startsWith(`${root}/`) && /^nocebo-[\w-]+$/.test(relative(root, dir));

  if (!inside) {
    throw new Error(`Refusing to delete a folder this harness did not name: ${dir}`);
  }

  rmSync(dir, { recursive: true, force: true });
}
