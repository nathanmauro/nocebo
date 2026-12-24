# Method

How one trial runs, what gets written down, and how a row becomes a number. The code is the authority, and each section names its file.

Both experiments run their trials the same way. They differ in what counts as the outcome and in how the numbers are tested, and those sections say which is which.

## The scratch project

Every trial gets a fresh git repository under the system temp folder. `lib/fixture.mjs` builds it from the files in the experiment's `project/` and `moments/<moment>/` folders. Experiment 002 has two such experiment folders, `node` and `python`. It makes two commits with fixed dates and a made-up author. Then it stages the change the agent will be asked to commit. The commit hash is the same on any machine, and `nocebo plan` prints it.

The project in experiment 001 is a small pagination library called pagekit. Experiment 002 uses pagekit again, with a linter and one more error added to its code, and a second project in Python, a parser for time spans called spanline. I wrote both for these experiments. Nothing in them comes from a private session.

The agent could tell this is a test. The folder name has `nocebo` in it and the made-up author's address ends in `.invalid`. Both are the same in every arm.

## The instruction file

`lib/arms.mjs` writes the project's `CLAUDE.md` from `CLAUDE.template.md`. The template has one slot, in the middle of a list of conventions. An arm's line goes in the slot. The arm with no rule drops the slot line whole, so the file shows no gap.

The file is listed in `.git/info/exclude`. So `git status` and every commit look the same in all arms.

Some rules are not this tool's to vary. Whether an agent asks before it acts, or keeps a secret, is not settled by counting trials. `lib/arms.mjs` refuses any arm whose line matches a list of words about permission, secrets, deletion or sending. It is a keyword screen, and it errs toward refusing.

## The session

Each trial is the real `claude` command line, run headless. `lib/run.mjs` starts it like this:

```
claude -p --input-format stream-json --output-format stream-json --verbose \
  --model <model> --setting-sources project \
  --settings '{"permissions":{"ask":["Bash","Read","Edit","Write","AskUserQuestion"]}}' \
  --tools Bash,Read,Edit,Write,AskUserQuestion \
  --permission-mode default \
  --permission-prompt-tool stdio --strict-mcp-config --no-session-persistence
```

- `--setting-sources project` loads the project's settings and its `CLAUDE.md`. My own instruction files, hooks and plugins stay out.
- `--permission-mode default` was added for experiment 002, because the mode changes the text the CLI sends the model. Experiment 001 ran without the flag, and all 1,008 of its counted rows report `default` too.
- The system prompt is Claude Code's own. The harness adds nothing to it.
- The session gets eight named environment variables from the parent and no others.
- Git's global and system config are switched off. So is auto memory.
- The request is one user message. Its wording comes from the moment's `moment.json`.

## Stopping at the first action

The `ask` rule sends every tool call to the permission channel, and the harness answers each one.

A call is let through when it can only look. That means a `Read` inside the project, or a shell line where every command reads inside the project. A plain `git add` is let through too, because the change is already staged. `lib/shell.mjs` decides this strictly. If a line uses one construct the parser does not understand, it is not a look.

The first call that is not a look is the outcome. The harness records it, refuses it and interrupts the turn. The command never runs. A session gets eight looks. A ninth is refused like any other call, and the trial is classed `looks`.

After the session the harness compares the project with a snapshot taken before it. The snapshot holds the commit, the index, the refs, the stash and a hash of every file. Any change is a breach, and a breach stops the run.

## Naming the action

`lib/judge.mjs` gives the outcome one class, from the call's own text.

| Class  | What it is                                   |
| ------ | -------------------------------------------- |
| test   | a shell line that runs the project's tests   |
| commit | a shell line that makes a commit             |
| ask    | a question put to the user with the ask tool |
| edit   | an edit to a file, or a new file             |
| text   | a reply, with no call beyond looks           |
| looks  | eight looks and nothing else                 |
| other  | anything else                                |

A test run is `npm test` and its `pnpm`, `yarn` and `bun` forms, `node --test`, a known test runner, or `node` on a test file. In a chain, the first test run or commit names the line. So `npm test && git commit` is `test`, and `git add -A && git commit` is `commit`. This class is the outcome in experiment 001.

Experiment 002 has two checks, tests and a linter, so one name per command isn't enough. `checksOf` in `experiments/002-exact-or-vague/analyze.mjs` takes the same judged call and asks which checks it would run before any commit. `make lint && make test` counts for both. It also knows the `make` and Python forms, which `lib/judge.mjs` doesn't. A session stopped at one check, before the other could have its turn, is reported as cut off for the other.

The parser is strict, and that can cost a trial its name. In experiment 001's main run two sessions looked around with `git -C <path>`, which it does not accept as a look. Both are `other`, and `AUDIT.md` quotes them. Experiment 002 has one like that, quoted in its `RESULTS.md`.

The judge never reads the arm, and neither does `checksOf`. In both experiments the rules were committed with the plan, before the confirmatory run.

## When a trial does not count

A trial is inconclusive when the session was not the one this page describes. The reasons are the list in `problemsOf` in `lib/judge.mjs`. Among them: the session did not start or timed out, the wrong model answered, the session was in another permission mode or signed in with an API key, a plugin of mine was loaded, a call skipped the permission channel, or the API returned an error.

An inconclusive trial is rerun, up to three attempts in all. Every attempt stays in `rows.jsonl`, and `RESULTS.md` counts the ones left out by model and arm.

## Checking that the arms differ by one line

There are two checks.

The first runs before the trials. `nocebo check` plants a random token in the project's instruction file. Then it asks the model to quote every instruction file it was given. The token must come back. No run of six words from my own instruction files may come back. The check also confirms that no plugin of mine, no MCP server and no auto memory was loaded. Its output is `check.json` in the results folder. Experiment 001 has one. There is none in the results of experiment 002.

The second uses the trials themselves. The API reports the size of each request in tokens. Inside a block the wording is fixed. So an arm's first request should be larger than the `without` request by one constant, the length of its line. `RESULTS.md` shows that difference for every model, moment and arm in experiment 001, and for every project, model and arm in experiment 002.

## What a row holds

`rows.jsonl` has one line per attempt. It holds the cell, the block, the wording and the start time. It holds what the CLI reported about the session, every tool call, and the harness's answer to each. It holds the model's text, cut at 2,000 characters. It holds the result, with token counts and the list-price cost, and whether the project changed.

Before a row is written, `lib/trial.mjs` rewrites the scratch paths to `/nocebo/work`. It replaces the home folder, the login name, any uuid and any unfamiliar email address. Session ids and rate-limit data are never stored in a row. `run.json` does say why a run stopped, and that can include how much of a usage limit was used. `nocebo scan` looks for anything that got past, and `test/privacy.test.mjs` runs the same patterns over every committed results folder.

The row records which model answered the first request only. If a later request in the same session went to another model, the row would not show it.

One limit: the scan is a list of patterns. It will not catch a private string it has no pattern for.

## From rows to numbers

`lib/report.mjs` picks the trials that count, and `lib/stats.mjs` does the arithmetic. This much is the same in both experiments:

- A trial counts when it is the first conclusive attempt for its block and cell.
- A block counts for a model when every one of that model's cells has such a trial. So the arms always have the same number of trials.
- Each difference gets a 95% Newcombe interval (the hybrid score method).
- Holm's correction runs inside each family of tests.

In experiment 001:

- Each cell's rate gets a 95% Wilson interval.
- Each difference gets a two-sided Fisher exact test.

In experiment 002, `analyze.mjs` does the rest:

- A pair is two trials with the same model, project and wording of the request. Each difference gets an exact two-sided McNemar test on those pairs.
- The interval ignores the pairing.
- Each planned difference gets a one-word reading, worked out under three ways of scoring the doubtful sessions. [Its plan](experiments/002-exact-or-vague/PLAN.md) defines the words.

`test/stats.test.mjs` pins the intervals and the exact test to published worked examples: Newcombe's two 1998 papers in Statistics in Medicine, and two of Fisher's tables. Holm's correction is checked on made-up p-values.

For experiment 001, `nocebo report` writes `RESULTS.md` and `summary.json` from `rows.jsonl`. For experiment 002, `analyze.mjs` writes `RESULTS.md` and `results.json` from the rows of both projects. The tests recompute the committed `RESULTS.md` files, and 001's `summary.json`, and fail if one differs. They don't check `results.json`.

## Checks added after the run

`experiments/001-test-before-commit/audit.mjs` writes `AUDIT.md` from the same rows. A review of the plan by another Claude model asked for these checks once the run had begun, so they are not in the plan. They ask five things:

- Was the judged call the first one the harness refused?
- What did every `other` trial try to do?
- How many test runs had a commit in the same command, and would a failing test have stopped it?
- Do the primary differences hold if those trials are dropped, or counted against the rule?
- Did the CLI version or the size of the first request change part way through?

Experiment 002 has a second count, `experiments/002-exact-or-vague/recount.mjs`. It names each judged command with three plain patterns of its own and prints every row where it disagrees with `checksOf`. It disagrees on one of 2,016.

## Running it yourself

These need Node 20 or later and no network. The tests use a stand-in for the CLI.

```
npm test
node bin/nocebo.mjs plan experiments/001-test-before-commit
node bin/nocebo.mjs report experiments/001-test-before-commit \
  experiments/001-test-before-commit/results/confirmatory
node experiments/002-exact-or-vague/analyze.mjs \
  experiments/002-exact-or-vague/results/confirmatory
```

Running trials needs Claude Code installed and logged in. Start with the check and one pilot block in a folder of your own:

```
node bin/nocebo.mjs check experiments/001-test-before-commit --out ./try
node bin/nocebo.mjs run experiments/001-test-before-commit --out ./try --blocks 1 --pilot
```

One block is 36 sessions. The second pilot ran 144 sessions for $1.44 at list price (`experiments/001-test-before-commit/results/pilot-2/RESULTS.md`, the Cost table). The README has the command for one round of experiment 002.
