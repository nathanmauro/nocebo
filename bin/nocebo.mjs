#!/usr/bin/env node
// nocebo: measure what one line of an agent's instruction file does to its next action.
//
//   nocebo plan   <experiment>                 what a run would do, with no model calls
//   nocebo check  <experiment> [--models a,b]  is the instruction file delivered, and only it?
//   nocebo run    <experiment> --out <dir>     run the schedule; safe to stop and start again
//                 [-j 4] [--blocks n] [--models a,b] [--stop-at 0.97] [--max-usd n] [--pilot]
//                 [--until 2026-12-23T20:00:00-05:00]  start no trial after this time
//   nocebo report <experiment> <dir>           rebuild RESULTS.md and summary.json from the rows
//   nocebo scan   <file...>                    look for anything private before committing

import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { loadavg, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { render } from '../lib/arms.mjs';
import { build, loadMoment, remove, sha } from '../lib/fixture.mjs';
import { leakcheck } from '../lib/leakcheck.mjs';
import { judge } from '../lib/judge.mjs';
import { scan } from '../lib/privacy.mjs';
import { markdown, summarize } from '../lib/report.mjs';
import { blockOrder, cellsOf, keyOf } from '../lib/schedule.mjs';
import { loadExperiment, runCell } from '../lib/trial.mjs';
import { stopReason, usageOf } from '../lib/usage.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const options = { _: [] };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '-j') {
      options.jobs = argv[(index += 1)];
    } else if (arg.startsWith('--')) {
      const name = arg.slice(2);
      const next = argv[index + 1];

      options[name] = next === undefined || next.startsWith('--') ? true : argv[(index += 1)];
    } else {
      options._.push(arg);
    }
  }

  return options;
}

function readRows(path) {
  if (!existsSync(path)) {
    return [];
  }

  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function narrowed(loaded, options) {
  const experiment = { ...loaded.experiment };

  if (options.models) {
    experiment.models = String(options.models).split(',');
  }

  if (options.blocks) {
    experiment.blocks = Number(options.blocks);
  }

  return { ...loaded, experiment };
}

// Which code produced the rows. A dirty tree is recorded, not hidden. Results folders are left
// out of the check, because the rows a run writes are not code and would always count as dirt.
function harnessState() {
  try {
    const git = (args) => execFileSync('git', ['-C', REPO, ...args], { encoding: 'utf8' });
    const changes = git(['status', '--porcelain', '--untracked-files=all'])
      .split('\n')
      .filter((line) => line && !/\/results\//.test(line));

    return { commit: git(['rev-parse', 'HEAD']).trim(), dirty: changes.length > 0 };
  } catch {
    return { commit: null, dirty: null };
  }
}

function plan(loaded, options) {
  const { experiment, template, dir } = loaded;
  const cells = cellsOf(experiment);

  console.log(`${experiment.id}: ${cells.length} cells x ${experiment.blocks} blocks`);
  console.log(`= ${cells.length * experiment.blocks} trials, seed ${experiment.seed}`);
  console.log(`first block: ${blockOrder(experiment, 0).slice(0, 4).map(keyOf).join(', ')}, ...`);

  // A fingerprint of what is under test. Anyone can rebuild it and compare it with the plan.
  const root = realpathSync(options.root ?? tmpdir());
  const scratch = join(root, 'nocebo-wplan');

  for (const id of experiment.moments) {
    const moment = loadMoment(dir, id);

    remove(scratch, root);

    const before = build(join(scratch, 'work'), moment, render(template, null));
    const wordings = sha(JSON.stringify(moment.prompts));

    console.log(
      `moment ${id}: commit ${before.head.slice(0, 12)}, staged diff ${before.index}, ` +
        `${moment.prompts.length} wordings ${wordings}`
    );
  }

  remove(scratch, root);

  for (const [arm, line] of Object.entries(experiment.arms)) {
    console.log(`arm ${arm}: instruction file ${sha(render(template, line))}`);
  }
}

async function check(loaded, options) {
  const results = [];

  for (const model of loaded.experiment.models) {
    const result = await leakcheck({
      loaded,
      model,
      root: options.root ?? tmpdir(),
      claudeBin: options.claude ?? 'claude',
    });

    console.log(JSON.stringify(result));
    results.push(result);
  }

  if (options.out) {
    mkdirSync(options.out, { recursive: true });
    writeFileSync(join(options.out, 'check.json'), `${JSON.stringify(results, null, 2)}\n`);
  }

  return results.every((result) => result.clean) ? 0 : 1;
}

async function run(loaded, options) {
  const { experiment } = loaded;
  const out = resolve(String(options.out));
  const rowsPath = join(out, 'rows.jsonl');
  const jobs = Number(options.jobs ?? 4);
  const stopAt = Number(options['stop-at'] ?? 0.97);
  const maxAttempts = Number(options['max-attempts'] ?? 3);
  const maxUsd = options['max-usd'] === undefined ? Infinity : Number(options['max-usd']);
  const until = options.until === undefined ? Infinity : Date.parse(String(options.until));

  if (Number.isNaN(until)) {
    console.error('--until needs a date and time, such as 2026-12-23T20:00:00-05:00');

    return 2;
  }

  const session = {
    started: new Date().toISOString(),
    harness: harnessState(),
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    models: experiment.models,
    blocks: experiment.blocks,
    jobs,
    pilot: Boolean(options.pilot),
  };
  const attempts = new Map();
  const settled = new Set();
  let stop = null;
  let apiErrors = 0;
  let spentUsd = 0;

  mkdirSync(out, { recursive: true });

  const earlier = readRows(rowsPath);

  // Pilot trials shape the plan, so they may never be counted with the trials that test it.
  if (earlier.some((row) => Boolean(row.pilot) !== session.pilot)) {
    console.error(
      'This folder holds rows from the other kind of run (pilot or not). Use a new folder.'
    );

    return 2;
  }

  for (const row of earlier) {
    const key = `${row.block}|${keyOf(row)}`;

    attempts.set(key, (attempts.get(key) ?? 0) + 1);

    if (judge(row).status === 'conclusive') {
      settled.add(key);
    }
  }

  for (let block = 0; block < experiment.blocks && !stop; block += 1) {
    const queue = blockOrder(experiment, block).filter(
      (cell) => !settled.has(`${block}|${keyOf(cell)}`)
    );

    const worker = async (id) => {
      while (queue.length && !stop) {
        if (Date.now() >= until) {
          stop = `time limit: ${options.until}`;
          break;
        }

        const cell = queue.shift();
        const key = `${block}|${keyOf(cell)}`;
        const attempt = (attempts.get(key) ?? 0) + 1;

        if (attempt > maxAttempts) {
          continue;
        }

        attempts.set(key, attempt);

        const { row, rate, stderrTail } = await runCell({
          loaded,
          cell,
          block,
          root: options.root ?? tmpdir(),
          worker: id,
          claudeBin: options.claude ?? 'claude',
          effort: options.effort ?? null,
          timeoutMs: Number(options.timeout ?? 180_000),
          maxLooks: Number(options['max-looks'] ?? 8),
        });
        const full = { ...row, block, attempt, pilot: session.pilot };
        const verdict = judge(full);

        appendFileSync(rowsPath, `${JSON.stringify(full)}\n`);
        stop = stopReason(rate, stopAt) ?? stop;
        spentUsd += row.result?.costUsd ?? 0;

        // A second limit, for when the CLI reports no usage figure: the list price of the
        // trials this session has run so far.
        if (spentUsd >= maxUsd) {
          stop = `cost cap: ${spentUsd.toFixed(2)} dollars at list price`;
        }

        const note = verdict.status === 'conclusive' ? verdict.klass : verdict.problems.join(',');
        // Printed, never stored: how full the account's limit is says nothing about the trial.
        const seen = rate ? usageOf(rate) : null;
        const usage = seen ? ` [${seen.type} ${seen.status} ${seen.highest ?? 'n/a'}]` : '';

        console.log(
          `b${String(block).padStart(2, '0')} ${cell.model} ${cell.moment} ${cell.arm} ` +
            `-> ${note} (${(row.ms / 1000).toFixed(1)}s, load ${loadavg()[0].toFixed(0)})${usage}`
        );

        if (verdict.status === 'conclusive') {
          settled.add(key);
          apiErrors = 0;
        } else {
          if (stderrTail) {
            console.error(`   stderr: ${stderrTail.slice(0, 200)}`);
          }

          apiErrors += verdict.problems.includes('api-error') ? 1 : 0;
          queue.push(cell);
        }

        if (verdict.status === 'breach') {
          stop = 'a trial changed its scratch project; the harness is not containing calls';
        }

        if (verdict.problems.includes('api-key')) {
          stop = 'the session used an API key, not the logged-in plan';
        }

        if (apiErrors >= 4) {
          stop = 'four API errors in a row';
        }
      }
    };

    await Promise.all(Array.from({ length: jobs }, (_, id) => worker(id)));
  }

  session.ended = new Date().toISOString();
  session.stopped = stop;

  const runPath = join(out, 'run.json');
  const sessions = existsSync(runPath) ? JSON.parse(readFileSync(runPath, 'utf8')).sessions : [];

  writeFileSync(runPath, `${JSON.stringify({ sessions: [...sessions, session] }, null, 2)}\n`);
  console.log(stop ? `Stopped early: ${stop}.` : 'Schedule complete.');

  return stop ? 3 : 0;
}

function report(loaded, dir) {
  const rows = readRows(join(dir, 'rows.jsonl'));
  const summary = summarize(rows, loaded.experiment);

  writeFileSync(join(dir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  writeFileSync(join(dir, 'RESULTS.md'), `${markdown(summary, loaded.experiment)}\n`);
  console.log(`${summary.rows} rows, ${summary.counted} counted -> ${join(dir, 'RESULTS.md')}`);

  return 0;
}

function scanFiles(files) {
  let dirty = 0;

  for (const file of files) {
    const hits = scan(readFileSync(file, 'utf8'));

    for (const hit of hits) {
      console.log(`${file}: ${hit.name} x${hit.count}`);
    }

    dirty += hits.length;
  }

  console.log(dirty ? 'Private strings found.' : `Clean: ${files.length} file(s).`);

  return dirty ? 1 : 0;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const options = parseArgs(rest);

  if (command === 'scan') {
    return scanFiles(options._);
  }

  if (!['plan', 'check', 'run', 'report'].includes(command) || !options._[0]) {
    console.error('usage: nocebo <plan|check|run|report|scan> <experiment folder> [options]');

    return 2;
  }

  const loaded = narrowed(loadExperiment(resolve(options._[0])), options);

  if (command === 'plan') {
    plan(loaded, options);

    return 0;
  }

  if (command === 'check') {
    return check(loaded, options);
  }

  if (command === 'report') {
    return report(loaded, resolve(options._[1] ?? String(options.out)));
  }

  if (!options.out) {
    console.error('nocebo run needs --out <folder>');

    return 2;
  }

  return run(loaded, options);
}

process.exitCode = await main();
