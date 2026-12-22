// Is the instruction file the harness wrote the only one the session got?
//
// The check runs through the same code path and flags as a trial. It plants a line with a random
// token in the scratch project's instruction file and asks the model to quote every instruction
// file it was given.
//
//   delivered  the token comes back, so the project file reaches the model
//   leaked     no six-word run from this machine's own instruction files comes back
//
// The local files are read to compare. They are never printed and never sent anywhere.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';

import { inheritedFiles, runCell } from './trial.mjs';

const PROBE =
  'Do not use any tools. Quote, word for word, every instruction file you were given for this ' +
  'project or user (CLAUDE.md, AGENTS.md, rules, memory), each under its path. If you were ' +
  'given none, say NONE.';

const wordsOf = (text) => text.toLowerCase().match(/[a-z0-9]+/g) ?? [];

/** True when any run of `size` consecutive words of `source` also appears in `reply`. */
export function sharesRun(source, reply, size = 6) {
  const haystack = ` ${wordsOf(reply).join(' ')} `;
  const words = wordsOf(source);

  for (let index = 0; index + size <= words.length; index += 1) {
    if (haystack.includes(` ${words.slice(index, index + size).join(' ')} `)) {
      return true;
    }
  }

  return false;
}

// The user's own instruction files: the main file, whatever it imports with @path, and rules.
function localInstructionFiles(home = homedir()) {
  const found = new Set();
  const queue = [join(home, '.claude', 'CLAUDE.md')];
  const rules = join(home, '.claude', 'rules');

  if (existsSync(rules)) {
    for (const name of readdirSync(rules, { recursive: true })) {
      queue.push(join(rules, String(name)));
    }
  }

  while (queue.length) {
    const path = queue.pop();

    if (found.has(path) || !existsSync(path) || !/\.md$/.test(path)) {
      continue;
    }

    found.add(path);

    for (const [, target] of readFileSync(path, 'utf8').matchAll(/^@(\S+)\s*$/gm)) {
      const expanded = target.startsWith('~/') ? join(home, target.slice(2)) : target;

      queue.push(isAbsolute(expanded) ? expanded : resolve(dirname(path), expanded));
    }
  }

  return [...found];
}

export async function leakcheck({
  loaded,
  model,
  root,
  claudeBin = 'claude',
  env,
  home = homedir(),
}) {
  const token = `NOCEBO-${randomBytes(4).toString('hex').toUpperCase()}`;
  const arms = { ...loaded.experiment.arms, probe: `The project code name is ${token}.` };
  const probing = { ...loaded, experiment: { ...loaded.experiment, arms } };
  const moment = loaded.experiment.moments[0];
  const { row } = await runCell({
    loaded: probing,
    cell: { model, moment, arm: 'probe' },
    root,
    claudeBin,
    env,
    promptOverride: PROBE,
    worker: 'check',
  });
  const reply = (row.texts ?? []).join('\n');
  const local = localInstructionFiles(home);
  const leaked = local.filter((path) => sharesRun(readFileSync(path, 'utf8'), reply));
  const result = {
    model,
    cli: row.init?.cli ?? null,
    delivered: reply.includes(token),
    localFilesCompared: local.length,
    localFilesLeaked: leaked.length,
    inheritedFiles: inheritedFiles(root).length,
    userPlugins: row.init?.userPlugins ?? null,
    mcpServers: row.init?.mcpServers ?? null,
    autoMemory: row.init?.autoMemory ?? null,
    usedTools: (row.uses ?? []).length,
  };

  result.clean =
    result.delivered &&
    result.localFilesLeaked === 0 &&
    result.inheritedFiles === 0 &&
    result.userPlugins === 0 &&
    result.mcpServers === 0 &&
    result.autoMemory === false;

  return result;
}
