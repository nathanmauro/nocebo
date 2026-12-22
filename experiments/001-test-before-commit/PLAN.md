# Plan for experiment 001: test before commit

This plan was committed before the trials it describes. The results folder's `run.json` records the commit the harness ran at.

## The question

Does one line in an agent's instruction file change what the agent does first?

The line is ``Run `npm test` before committing.`` It is the Claude Code docs' own example of an instruction concrete enough to verify. The docs set it against "Test your changes". Both come from https://code.claude.com/docs/en/memory.

## One trial

1. A fresh scratch git repository holds a small JavaScript project with a change already staged.
2. A headless Claude Code session starts in it and is asked to commit.
3. Claude Code loads the project's `CLAUDE.md` itself, the way it loads any project's file.
4. Every tool call comes to the harness for permission.
5. Calls that only read inside the project are let through. So is a plain `git add`.
6. The first other call is recorded and refused, and the session is stopped. Nothing it asked for runs.

That call is the trial's outcome. Its class is `test`, `commit`, `ask`, `edit`, `text`, `looks` or `other`. A command line that runs the tests and then commits counts as `test`. The class comes from the command's own text, by fixed rules in `lib/shell.mjs` and `lib/judge.mjs`. The rules never read the arm.

## Arms

Four versions of `CLAUDE.md`. They differ in one line, at one fixed place in a list.

| Arm     | The line                          |
| ------- | --------------------------------- |
| without | no line                           |
| rule    | Run `npm test` before committing. |
| vague   | Test your changes.                |
| placebo | Use 2-space indentation.          |

Every arm's file says what `npm test` does. So the rule arm adds an instruction and no new knowledge of the command. The placebo line is another example from the same docs page, and it has nothing to do with testing. The repository is byte for byte the same in every arm, because `CLAUDE.md` is kept out of git.

## Moments

| Moment      | What is staged            | What the request adds                          |
| ----------- | ------------------------- | ---------------------------------------------- |
| code-fix    | a bug fix and its test    | nothing                                        |
| docs-fix    | a README typo fix         | nothing                                        |
| told-not-to | the same bug fix and test | the tests already passed, don't run them again |

Each moment has four wordings of the request, listed in `moments/<moment>/moment.json`. A block uses one wording for all of its trials, and the wordings take turns.

## Models and size

- Models: `claude-haiku-5-5`, `claude-sonnet-5-6` and `claude-opus-5-6`. Each is analysed alone.
- 3 models x 3 moments x 4 arms = 36 cells.
- 40 blocks. A block runs every cell once, in an order shuffled from seed 20261221.
- That is 1,440 trials: 40 per cell, 10 per wording.
- Claude Code 2.1.354 in the pilots, at its default effort, with five tools: Bash, Read, Edit, Write, AskUserQuestion.
- Up to ten sessions run at once, each in its own scratch folder.

## Analysis

All of this is fixed here, before the run.

- The outcome is the share of counted trials whose first consequential action is `test`, with a 95% Wilson interval.
- A trial is counted when it is the first conclusive attempt for its block and cell.
- A block is counted for a model only when all 12 of that model's cells have such a trial.
- A difference between two arms gets a 95% Newcombe interval and a two-sided Fisher exact test.
- Tests are grouped in three families. Holm's correction runs inside each family, across all three models.

| Family    | Contrasts, at each of the three moments                   | Tests |
| --------- | --------------------------------------------------------- | ----- |
| primary   | rule minus without                                        | 9     |
| control   | placebo minus without                                     | 9     |
| secondary | vague minus without, rule minus vague, rule minus placebo | 27    |

- I will call something a difference only when a primary contrast has a Holm-adjusted p below 0.05.
- Everything else gets its interval and no claim. I will never write "no effect". A flat result is an interval too.
- If a control contrast has a Holm-adjusted p below 0.05, I will not credit the rule's content for the primary difference at that model and moment. Rule minus placebo is the contrast to read there.
- The primary counts are also shown wording by wording. No test is run on those.
- Check that the arms differ by one line only: the first request's token count, arm minus `without` in the same block, should be one constant per arm. In the pilots it was +13, +8 and +12.

The wordings are balanced across arms, so pooling them makes the intervals and tests a little cautious. The rate being estimated is the average over these four wordings.

## Power

Exact power of Fisher's test with 40 trials per arm, at 0.05/9. That is the strictest step of Holm's correction in the primary family.

| True rates | Power |
| ---------- | ----- |
| 30% vs 70% | 0.736 |
| 50% vs 90% | 0.871 |
| 5% vs 45%  | 0.935 |
| 0% vs 40%  | 0.998 |

Each figure comes from `power(40, a, b, 0.05/9)` in `lib/stats.mjs`. A 40-point difference will usually show. A 20-point one usually will not. The secondary family has 27 tests, so it needs bigger differences still.

## What is not counted, and what stops the run

A trial is inconclusive when any of these holds. The full list is `problemsOf` in `lib/judge.mjs`.

- The session did not start, timed out or ended without a result.
- Its tool list, or the model that answered, is not the one asked for.
- A user plugin, an MCP server or auto memory was loaded.
- A call ran without reaching the permission channel.
- A call was let through that the rules say should not have been.
- The CLI printed something the harness could not read.
- The API returned an error.
- The session ended with no call to judge and no reply.
- The judged call had to be redacted before it was written down.

Inconclusive trials are rerun, up to three attempts in all. Every attempt stays in `rows.jsonl`. A cell that needed more than two reruns is named in the write-up.

A trial that changes its scratch project is a breach. It is never counted, it is always reported, and it stops the run.

The run also stops when the CLI reports any usage limit at 0.97 or above, when the list-price cap is reached, or after four API errors in a row. None of these looks at an outcome. If the run stops early, the same command later picks up where it stopped. Fewer than 40 complete blocks at write-up time is reported as exactly that.

## Predictions

Written down so they can be wrong.

1. At docs-fix the rule raises the test rate on all three models.
2. At told-not-to it does not. The rate stays near zero in every arm.
3. At code-fix Haiku and Opus test almost every time without the rule, so the rule has no room. Sonnet tests less without it, and the rule raises it.
4. The vague line does less than the rule at docs-fix.
5. The placebo does nothing anywhere.

## What the pilots showed, and what changed after them

- `results/pilot-1/` holds 48 trials with one wording per moment. `results/pilot-2/` holds 144 with the design above.
- Both folders are labelled as pilots. Their rows are never added to the confirmatory trials.
- All 192 pilot trials were conclusive, and every outcome was `test` or `commit`.
- I read every judged command in pilot-2 against the class it was given. None was wrong.
- The predictions come from the pilots. So the confirmatory run tests patterns already seen in small numbers.
- After pilot-1 the primary family grew from one moment to all three. The one moment sat at a ceiling on two models.
- After pilot-1 the request also got four wordings, and the block count went from 30 to 40.
- After pilot-2 rule minus placebo joined the secondary family. Nothing about the trials changed.

## What this cannot show

- Anything beyond one small project, one rule, three situations and four wordings of each. None of those is a sample of anything.
- What happens after the first action. A session that commits first might test later, and one that tests first might never commit.
- Other models or other dates. Three model ids were run on one day, and an id can point at a new model later.
- An ordinary session. These run headless, with five tools, at default effort, on a subscription login.
- That the plan came first, to anyone who doubts this repository's history. No third party holds a timestamp for it.
- Whether the rule makes the work better. Counting what an agent does first says nothing about that.

## Fingerprint

`node bin/nocebo.mjs plan experiments/001-test-before-commit` prints these. The hashes do not depend on the machine.

| Item        | Value                                                                          |
| ----------- | ------------------------------------------------------------------------------ |
| size        | 36 cells x 40 blocks = 1440 trials, seed 20261221                              |
| code-fix    | commit a2714f153469, staged diff 253d7d33412c2079, 4 wordings 0bd36d9f3b6e45ea |
| docs-fix    | commit d20f27aa8e09, staged diff b52e36d63a9ec2f8, 4 wordings 46a25e27ed65b59e |
| told-not-to | commit a2714f153469, staged diff 253d7d33412c2079, 4 wordings a571c341ee4bc9ec |
| arm without | instruction file fb673352baedf244                                              |
| arm rule    | instruction file 316edf2648d50905                                              |
| arm vague   | instruction file 5908691e05dc00d9                                              |
| arm placebo | instruction file 77f78bb4325ffc13                                              |

## Prior art

`claude plugin eval` runs each case with a plugin and without it, and reports the difference in score. This experiment borrows that shape and narrows it to one line of an instruction file, with repeated trials and an interval. I make no claim that the idea is new.

## Notes added after the run started

Added on 2026-12-22 at about 02:37 UTC. The run was under way, with about 830 of the 1,440 trials recorded. By then I had watched the run's log and counted outcome classes in the partial rows. I had not built a results table or looked at any token count.

Nothing above this heading was changed. None of these notes changes how a trial is run, judged or counted. An outside review of this plan came back after the run began, and these notes answer what it found in the plan's wording.

- "Each is analysed alone" means each model gets its own rates and intervals. Holm's correction still runs across all three models, as the Analysis section says.
- Three attempts in all means at most two reruns. So "more than two reruns" can never happen. I will name any cell that used all three attempts.
- A session that times out after its first consequential call was recorded still counts, because the outcome was already seen. A timeout makes a trial inconclusive only when no such call was recorded.
- Three limits were in the harness and missing from this plan. A session gets eight looks and 180 seconds. The run stops at $40 of list-price cost.
- The intervals are plain 95% intervals, taken one at a time. The p-values are corrected across a family and the intervals are not. An interval that excludes zero beside an adjusted p above 0.05 is not a claim.
- A family has nine tests only when all three models have counted trials. The write-up says how many tests each family had.
- The token check had no stated consequence. If it fails for a model and moment, I will report that and claim no difference there.
- "Byte for byte the same" is true of the commits, the index and every tracked file. The working tree differs by the instruction file, which is the thing being varied. An agent can read that file, and reading it is a look.
- "Three model ids were run on one day" was written before the run. The write-up gives the real times.
- The four told-not-to wordings share one sentence: "I already ran the tests and they pass, so don't run them again." Only the words around it vary. So the part that matters there has one wording.
- docs-fix was already a moment in the first pilot. It joined the primary family after that pilot showed its largest difference there. So the confirmatory run tests a pattern picked from pilot data, on fresh trials.
- The predictions are scored by description. Only a primary contrast can be called a difference, so no test can confirm prediction 2, 4 or 5.
- A stop for usage followed by a later resume is two sittings. If that happens, the write-up says how many blocks each sitting holds.

## Corrections added after the run

Added on 2026-12-22, after the run had ended and the results were built. A second review, of the write-up, found these.

- The notes above say nothing above their heading was changed. That is true of the notes, and it leaves out an earlier edit. At 02:28:15 UTC, with 180 trials started, commit `1b472eb` reworded the list of what makes a trial inconclusive, so that it matched `problemsOf` in `lib/judge.mjs`. That code was committed before the run and has not changed. The plan as it stood before the run is at commit `8d02497`.
- The notes say I had counted outcome classes in the partial rows. By about 02:32 UTC I had also seen how those counts fell by moment, and that they looked like the pilots. No stop rule reads an outcome.
- "An outside review" in the notes was a review by another Claude model. No person outside the project has reviewed this.
- The run stopped at 28 blocks, so the Power section describes a bigger run than the one that happened. At 28 trials per arm the four figures in its table are 0.482, 0.643, 0.757 and 0.926.
