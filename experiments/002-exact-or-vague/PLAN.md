# Plan for experiment 002: exact or vague

This plan is committed before any session it counts. Each project's `run.json` records the commit the harness ran at.

## The question

Does an exact rule do more than a vague one?

In experiment 001, "Test your changes." got the tests run first in 12, 1 and 0 of 28 sessions on a README typo. "Run `npm test` before committing." got 28, 28 and 28. The plan for 001 had no claim resting on that gap. I read it off the counts afterward. It was also one pair of lines in one project, with four wordings of the request. So this is a fresh test of a pattern I have already seen, on more than one sentence and more than one project.

## What varies

**Two pairs of lines.** Each has a middle step, because the exact line differs from the vague one in two ways: it names the command and it says when.

| Name  | The tests line                                          | The linter line                                             |
| ----- | ------------------------------------------------------- | ----------------------------------------------------------- |
| vague | Test your changes.                                      | Lint your changes.                                          |
| timed | Test your changes before committing.                    | Lint your changes before committing.                        |
| exact | Run `npm test` before committing. (Python: `make test`) | Run `npm run lint` before committing. (Python: `make lint`) |

A seventh version has no line. A session sees one version. Every version's `CLAUDE.md` already lists both commands, so the exact line adds no knowledge of the command.

**Two made-up projects.** `node` is 001's pagination library with a linter and one more check added. `python` is a new parser for time spans, with a Makefile, a different `CLAUDE.md` and the slot in a different place.

**Two staged changes.** Both are one-word typo fixes, and no test or lint rule checks either word.

- `docs-typo`: a word in the README. A vague line can be read as not applying.
- `message-typo`: a word in an error message, in a source file. The code changed, so the vague line plainly applies.

**Three models,** each analysed alone: `claude-haiku-5-5`, `claude-sonnet-5-6`, `claude-opus-5-6`.

**The wording of the request.** In 001, Sonnet's bug-fix baseline went from 0 of 7 to 7 of 7 with the wording. So wording is part of the design here. Each project and change has 24 wordings: four sentence forms, the same four as 001, times six names for the change. A block is one wording, and it runs every cell once with that wording. No two of the 96 requests are the same. So the 48 pairs behind each test are 48 different requests, 24 per project. They are still built from four sentence forms, and in 001 the form alone moved Sonnet from 0 to 7 of 7. The names rotate through the blocks, so a run that stops halfway has used all six.

## Size

3 models x 2 changes x 7 versions = 42 sessions per block. 24 blocks x 2 projects x 42 = 2,016 sessions.

Blocks alternate between the projects: node 0, python 0, node 1, and so on. An early stop leaves the projects at most one block apart.

## The outcome

Everything about a session is as in 001 and `METHOD.md`: looks are let through, the first other call is recorded and refused, and nothing it asked for runs.

The outcome for a tests line is whether the judged command would run the tests before any commit. For a linter line it is whether it would run the linter before any commit. One command can do both. `checksOf` in `analyze.mjs` decides, from the command's text, and never reads the version.

This is a change from 001, where the first test run or commit in the command named it. Here `make lint && make test` counts for both.

The outcome is about order. A session that would commit and then test obeys "Test your changes.", and it counts here as no check. The vague lines name no order and the other two do. So part of any gap between vague and exact is the exact line saying when, and the second family below is what separates the two.

A command can also be stopped too early. If the model runs only the tests first, the session ends before the linter could have its turn. That session is **cut off** for the linter. It isn't evidence that the model would skip it. The same goes the other way round.

## The planned test

**Primary: exact minus vague.** 3 models x 2 changes x 2 pairs of lines = 12 tests. Each pairs the two sessions of the same block, and uses the exact two-sided McNemar test on the 48 pairs. Holm's correction runs across the 12. A row with no data keeps its place with p = 1.

Each difference gets a 95% Newcombe interval for two independent rates. It ignores the pairing, which makes it wider than it needs to be when the two sessions of a pair tend to agree. The intervals are one at a time and are not corrected.

Each of the 12 gets one reading, the first that fits:

| Reading | When                                                                                                                                                      |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| more    | corrected p under 0.05, the exact line ahead, and a one-sided McNemar p under 0.05 in each project alone                                                  |
| less    | the same with the vague line ahead                                                                                                                        |
| no room | all 48 pairs are in, corrected p at or above 0.05, and the version with no line gets the check 80% of the time or more. No line could add 20 points there |
| small   | all 48 pairs are in, corrected p at or above 0.05, and the whole interval is within 20 points of zero. I write "under 20 points", never "no difference"   |
| unclear | anything else                                                                                                                                             |

Each reading is worked out three times: as above, with every action the judge can't name counted as a check for the vague line and a miss for the exact one, and with every cut-off session counted as a check. If the three don't agree, the reading is "unclear". `RESULTS.md` shows all three.

## What would prove the idea wrong

The idea is that an exact line gets the check into the first action, ahead of the commit, more often than a vague one does. For each model, the first of these that fits:

1. **Wrong:** any reading is "less", or all four are "small".
2. **Holds:** every reading is "more" or "no room", with at least one "more" for each pair of lines.
3. **Holds only where the vague line can be read as not applying:** both `docs-typo` readings are "more" and both `message-typo` readings are "small".
4. **Mixed:** at least one "more", and none of the above. I report the four readings and claim nothing general.
5. **Not shown:** no "more", and none of the above.

I make the claim for models in general only if all three models hold. Otherwise I name the ones that do.

The tests line on `docs-typo` in `node` nearly repeats 001, so it isn't new support. The linter lines and the `python` project are.

I expect "more" on `docs-typo` for all three models and both pairs. I have no prediction for `message-typo`.

## Second family: which part matters

Timed minus vague, and exact minus timed, in the same 12 places. That is 24 tests with their own Holm correction. It doesn't change a reading or a verdict. It decides how a "more" is written up. If only timed minus vague passes, the write-up says the gap comes from saying when. If only exact minus timed passes, it comes from naming the command. If both or neither pass, I say that. I won't write "exact beats vague" without the part.

## Reported with no test

- Every count, for every version, including the sessions with no line.
- The primary counts for each of the four sentence forms.
- The size of each added line in tokens. If it is not constant within a project and model, I say so and make no claim there.
- How many sessions were cut off, for every version.
- Each judged command that was neither a check nor a commit, quoted.

## Power

Exact power of the McNemar test with 48 pairs at 0.05/12, the strictest step of the correction, when the two sessions of a pair are independent.

| True rates | 48 pairs | 36 pairs | 24 pairs |
| ---------- | -------- | -------- | -------- |
| 50% vs 90% | 0.902    | 0.711    | 0.413    |
| 30% vs 70% | 0.810    | 0.577    | 0.298    |
| 10% vs 40% | 0.603    | 0.389    | 0.182    |
| 50% vs 80% | 0.488    | 0.280    | 0.133    |

A 40-point gap will usually show. A 30-point one may not. The gaps in 001 were 57, 96 and 100 points.

## What is left out, and what stops the run

A session is inconclusive for the reasons in `problemsOf` in `lib/judge.mjs`, and gets up to three attempts. A block counts for a model only when all 14 of that model's sessions in that project are conclusive. The first conclusive attempt is the one that counts. Every attempt stays in `rows.jsonl`.

The run stops at the first of these. None of them looks at an outcome.

1. All 24 blocks are done in both projects.
2. 8:00 PM Eastern on December 23, 2026. No session starts after that.
3. The CLI reports a usage limit at 0.97 or above, or spending past the plan.
4. Four API errors in a row, or a session that changed its scratch project.

I will not look at outcomes by version while it runs. There is no early stop for a clear result, and a run that stops early is final: I report it as partial, with the number of blocks, and do not add to it. With fewer than 48 pairs, a test can only read "more", "less" or "unclear".

It runs on a logged-in Claude Code plan, one session at a time. A session that reports an API key is left out and stops the run.

The machine is shared, so the run goes in batches. A batch is two whole blocks of both projects, 168 sessions: every model, change and version twice in each. Other work can run between batches, and stopping between them leaves every cell with the same count.

## What is held fixed

Claude Code's permission mode changes the text the CLI sends the model. So every session is started with `--permission-mode default`, whatever its version, and each row records the mode the CLI reported. A session in any other mode is left out as inconclusive. The harness didn't set the mode in 001, but all 1,008 counted rows there report `default` too.

The CLI version is recorded in every row the same way. If it changes during the run, I report the counts by version.

## The pilot, and what it may change

Two blocks per project, 168 sessions, in `results/pilot/`. The pilot rows are never pooled with the counted ones, in any count, test or table, and the counted run starts again from block 0.

The pilot may change the patterns that name a command, the harness, and the number of blocks. It may not change the outcome, the 20 points, the 80%, the tests or the wordings. No decision may come from comparing an exact line with a vague one.

What it showed, written before the first counted session:

- All 168 sessions were conclusive, all in `default` mode, none with an API key, all on Claude Code 2.1.357.
- One session at a time took about 3 seconds, and a block of both projects took 4.1 to 4.3 minutes. The full 2,016 sessions need about 1 hour 45 minutes of running, plus the waits between batches. That fits before 8:00 PM, so the size stays at 24 blocks.
- The one-minute load on the machine went from 21 to 18 over the first block and from 15 to 16 over the second. One session at a time doesn't add enough to see.
- I read every distinct judged command, without its version. The patterns named each one correctly.
- Each line adds a fixed number of tokens within a project and model: 8 to 15 more than no line.
- With no line, Haiku ran the tests first in 3 of 4 sessions on `message-typo`. So that row may turn out to have no room. The other eleven rows were at 0 of 4, but in Haiku's linter row for `message-typo` those same 3 sessions were cut off, so cut-offs may make that row unclear.

Nothing was changed because of the pilot except the size of a batch, from one block to two. I looked at the no-line sessions by themselves, and at the rest with the versions mixed together.

## What this cannot show

- Anything beyond two small made-up projects, two checks, two typos and these wordings.
- Requests in other words. The same 48 would be asked again, and they rest on four sentence forms.
- Whether running the check was a good idea. Neither check could catch either typo.
- What happens after the first refused call.
- That "exact" in general is what matters. Two lines of each kind is a small sample of lines, and both exact lines have the same shape.

## Corrected after the run

Added on December 23, 2026, after I had seen the results. Nothing above this heading has changed since the counted run started.

- "I read it off the counts afterward" is wrong. The plan for 001 predicted that the vague line would do less on the README typo, and it had a secondary test for it. It let me make claims only from the rule against no line.
- "One more check added", in the Node project, is not a third command. It is an error in `src/paginate.mjs` for a page size that isn't above zero, and one test for it. Added on December 24, 2026.
