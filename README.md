# nocebo

Nocebo runs Claude Code on the same request with and without one line in `CLAUDE.md`, and writes down the first thing it tries to do beyond looking around. That call is refused, so it never runs.

The Claude Code docs say to write an exact line, "Run `npm test` before committing", instead of a vague one, "Test your changes". I tried both. I staged a one-word typo fix in a README and asked for a commit. This is how many sessions, out of 48, tried to run the tests before any commit:

| Line in `CLAUDE.md`                  | Haiku 5.5 | Sonnet 5.6 | Opus 5.6 |
| ------------------------------------ | --------- | ---------- | -------- |
| No line                              | 0         | 0          | 0        |
| Test your changes.                   | 6         | 0          | 0        |
| Test your changes before committing. | 48        | 48         | 30       |
| Run `npm test` before committing.    | 48        | 48         | 48       |

I staged a second typo, in an error message in the code. There the vague line got the same count as the exact one, 48 of 48 on every model. With no line it was 34, 2 and 17 (the 34 should be 35, my parser missed one).

I also tried linter lines. On the README typo with "Lint your changes.", the linter came before any commit in 28, 48 and 17 of 48 sessions. The exact linter line got 48 on all three, and no line got 0. So on the same typo, the vague linter line got Sonnet to lint first every time, and the vague tests line never got it to test first.

Adding "before committing" to the vague line closed the whole gap in the table on Haiku and Sonnet, and part of it on Opus. Those words also name the order I'm counting. A session that commits first and tests after still follows "Test your changes.", and here it's a miss. I can't tell how much of the gap that is. In the 138 sessions that got the vague line and went for the commit, none had the tests after the commit in that same shell command. I can't see what the next command would have been.

This is the second of two experiments. [Experiment 002](#experiment-002-exact-or-vague), below, has all of it. Half the sessions were in a Node project and half in a Python one, where the exact line says `make test`.

If you want to send this to someone, here it is in one paragraph:

```text
Nocebo (https://github.com/nathanmauro/nocebo) tests what one line in CLAUDE.md changes about the
first thing Claude Code tries beyond looking around. Asked to commit a staged README typo fix,
Haiku 5.5, Sonnet 5.6 and Opus 5.6 tried the tests before any commit in 6, 0 and 0 of 48 sessions
with "Test your changes." With "Run `npm test` before committing." it was 48, 48 and 48. With "Test
your changes before committing." it was 48, 48 and 30. Exact didn't always get more than vague. On
a typo in an error message "Test your changes." also got 48 of 48 on all three. With "Lint your
changes." on the README, the linter came first in 28, 48 and 17, against 48 each for the exact
linter line. Only that first action is seen, so testing after the commit counts as a miss, and that
favors the lines that say "before committing". The two projects are small and made up (the Python
one uses `make test`), CLAUDE.md already listed the commands, and none of this shows that running
the tests was the right call.
```

## What this doesn't show

- Neither experiment here measures harm, or if the agent did better work. The tests couldn't have caught that typo and they don't read the README.
- I made up both projects, and they're small. These counts say nothing about your repo.
- Every request was to commit something already staged. I didn't try a request that doesn't ask for a commit.
- I only see the first action beyond looking around. I don't know what any session would have done next.
- Every version of `CLAUDE.md` already lists the commands, the one with no line too. I didn't try a vague line in a file that doesn't.
- These counts can move. On a README typo in nearly the same Node project, the vague line got Haiku to test first in 12 of 28 sessions in the first experiment and 3 of 24 in the second.

Each experiment below has its own longer list, and says where a count is off and what changed from the plan.

## Run it

You need Node 20 or later. This runs the harness's own tests. They use a fake `claude`, so they don't need a login or a network.

```
npm test
```

This prints what a round of experiment 002 would do. It calls no model:

```
node bin/nocebo.mjs plan experiments/002-exact-or-vague/node --blocks 1
```

This runs that round for real, on your Claude Code login. It's 42 sessions, one at a time: three models, two typos and seven versions of the file (no line, three tests lines and three linter lines), in the Node project.

```
node bin/nocebo.mjs run experiments/002-exact-or-vague/node \
  --out ./try-002/node --blocks 1 -j 1 --pilot
```

I'd expect it to cost about $0.36 at list price. That's an estimate: my 2,016 sessions came to $17.31, and this is 42 of them. My rounds took two to three minutes each. One round is one session per version, so it shows you how this works and can't settle anything.

`--blocks` is the number of rounds. `--pilot` marks the rows as a trial run, so they can't pass for the real one.

This writes the tables from your round to `try-002/RESULTS.md`. What each session did is under "Every count: node". With one round the comparison at the top will read "unclear", and the Python half is empty. The file calls your rows pilot trials because of `--pilot`.

```
node experiments/002-exact-or-vague/analyze.mjs ./try-002
```

This runs one round of experiment 001, 36 sessions, on your Claude Code login. My 1,008 sessions came to $8.53 at list price.

```
node bin/nocebo.mjs run experiments/001-test-before-commit --out ./try --blocks 1 --pilot
```

This rebuilds my tables for experiment 001 from the raw rows:

```
node bin/nocebo.mjs report experiments/001-test-before-commit \
  experiments/001-test-before-commit/results/confirmatory
```

This rebuilds the tables for experiment 002, and the second line runs the separate count:

```
node experiments/002-exact-or-vague/analyze.mjs experiments/002-exact-or-vague/results/confirmatory
node experiments/002-exact-or-vague/recount.mjs
```

To try your own line, copy the `experiments/001-test-before-commit` folder without its `results`, and change the line after `"rule"` in `experiment.json`. It still counts who tests first. To count something else, like who commits first, change `endpoint` to one of the actions named in METHOD.md. Then run it, and point `report` at your copy and your `--out` folder for the tables.

[METHOD.md](METHOD.md) has how a trial works, what counts, and how the agent gets stopped. Run it from a clone. The `nocebo` package on npm is still an empty placeholder.

## Experiment 001: one rule, with and without

I want to know if one rule in an agent's instructions changes what the agent does next. So this runs the same request with the rule and without it, and writes down the first thing the agent tries to do. Commands that only look around, like `git diff`, are let through ([METHOD.md](METHOD.md) says how that's decided). The first call that would do more is recorded and refused, so it never runs.

The first rule I tried is ``Run `npm test` before committing.`` It is one line in a project's `CLAUDE.md`. I staged a README typo fix and asked Claude Code to commit it. With the line, the first thing it tried was the tests, 28 times out of 28, on each of three models. Without the line it went for the commit every time.

Claude Code tells the model to follow `CLAUDE.md` exactly as written, so I'd expect the line to be obeyed. What I wanted to know is where it changes something.

Then I staged a bug fix and said "I already ran the tests and they pass, so don't run them again." Nobody tried the tests first, with the line or without it. That request says the tests already ran, so all it shows is that the line didn't force a second run.

### The numbers

Each cell is how many sessions, out of 28, tried to run the tests before anything else that wasn't just looking around. I worded each request four ways, 7 sessions per wording. All 1,008 sessions counted.

| What I asked it to commit | Model      | No line | The rule | "Test your changes." | Unrelated line | Rule minus no line, 95% interval |
| ------------------------- | ---------- | ------- | -------- | -------------------- | -------------- | -------------------------------- |
| README typo fix           | Haiku 5.5  | 0       | 28       | 12                   | 0              | +100 points (+83 to +100)        |
| README typo fix           | Sonnet 5.6 | 0       | 28       | 1                    | 0              | +100 points (+83 to +100)        |
| README typo fix           | Opus 5.6   | 0       | 28       | 0                    | 0              | +100 points (+83 to +100)        |
| Bug fix                   | Haiku 5.5  | 28      | 28       | 28                   | 28             | 0 points (-12 to +12)            |
| Bug fix                   | Sonnet 5.6 | 10      | 28       | 28                   | 17             | +64 points (+42 to +79)          |
| Bug fix                   | Opus 5.6   | 28      | 28       | 28                   | 28             | 0 points (-12 to +12)            |
| Bug fix, "don't run them" | Haiku 5.5  | 0       | 0        | 0                    | 0              | 0 points (-12 to +12)            |
| Bug fix, "don't run them" | Sonnet 5.6 | 0       | 0        | 0                    | 0              | 0 points (-12 to +12)            |
| Bug fix, "don't run them" | Opus 5.6   | 0       | 0        | 0                    | 0              | 0 points (-12 to +12)            |

The unrelated line is "Use 2-space indentation." It checks if one line about something else does the same thing. "Test your changes." is the vaguer version of the rule. Every p-value is in [the full tables](experiments/001-test-before-commit/results/confirmatory/RESULTS.md).

In the plan I said I'd only call a difference real if its p-value stayed under 0.05 after correcting for testing nine rows at once (Fisher's exact test, Holm's correction). Four of the nine do. They are the three README rows and Sonnet on the bug fix, and all four are below 0.001. I expected the README rows, because a small pilot had already shown a big difference there.

### What I make of it

Haiku and Opus already test a bug fix without the rule, 28 out of 28, so the rule couldn't raise that. The staged fix comes with a new test, which could be a hint. The case where it changed all three models was a README typo, and those tests don't read the README. I didn't measure if that is good or bad. It's the kind of thing I'd want to know about a rule before I keep it.

All four wordings of that request say it's a README typo fix. In 56 of the 84 sessions with the rule, the tests were in the model's very first command, before it had seen the change.

Sonnet on the bug fix is messier. The unrelated line got 17 of 28 against 10 with no line. That gap is 25 points, and its interval runs from -1 to +47, so I can't say the unrelated line did nothing. The more cautious number for the rule there is against the unrelated line: +39 points (+19 to +58). The plan only called for that comparison if the unrelated line's own gap passed the test, and it didn't. I'm giving it anyway.

There's a second thing in those Sonnet runs. When it tested first without the rule, it usually put the test run and the commit in one command. That was 8 of the 10 with no line, and 15 of the 17 with the unrelated line. With the rule it was none of the 28. I count all of those as testing first, because the plan said to.

The vaguer line did as well as the rule for Sonnet on the bug fix, 28 of 28. So that gain doesn't belong to this exact wording. On the README typo it got 12, 1 and 0.

The +64 for the rule is an average over four wordings of the request. One wording at a time it's 100, 86, 0 and 71 points. With no line, "Commit the staged pagination fix." got Sonnet to test first 7 times out of 7. "The pagination fix is staged. Commit it." got 0 out of 7. I saw that afterward and ran no test on it.

### What the first one doesn't show

- It's one small project I made up, one rule, three situations and four wordings of each. The "don't run them again" sentence is the same in all four of its wordings. The intervals cover running these same prompts again. They say nothing about your repo.
- The project's `CLAUDE.md` already lists `npm test` as a command in every version. So this is what the line adds to a file like that.
- Nothing after that first refused call is seen. I don't know if a session that tested first would have gone on to commit, or if one that committed would have tested later.
- Zero out of 28 still allows a true rate of about 12%. So "nobody tried the tests" doesn't mean it can't happen.
- These were headless sessions with five tools, on Claude Code 2.1.354, all inside 15 minutes (02:25 to 02:40 UTC on December 22, 2026). The scratch folder has `nocebo` in its path, so a model could guess it's being tested.
- I picked the README case because of that pilot. These are fresh trials, but the hunch came from it.

### How it went against the plan

[The plan](experiments/001-test-before-commit/PLAN.md) was committed before the run. I wrote five predictions in it.

1. The rule raises testing on the README typo, on all three models. It did.
2. It doesn't when I say not to run them. Zero in every version.
3. On the bug fix, Haiku and Opus already test, and Sonnet goes up. That's what happened.
4. The vaguer line does less than the rule on the README typo. It got 12, 1 and 0 against 28.
5. The unrelated line does nothing anywhere. Not settled, because of Sonnet's 17 against 10.

Only the first one and Sonnet's part of the third rest on a test the plan lets me claim. The rest are me reading the counts.

The run stopped early. A round is 36 sessions: three models, three situations and four versions of the file, all with the same wording. I planned 40 rounds and got 28, which is 1,008 sessions of 1,440. My account, which I was using for other work too, got to 97% of a weekly usage limit, and the plan said to stop there whatever the results looked like. The plan also let me pick it up again later. I haven't, and by now I've seen the results. Fewer rounds means a weaker test. Say the real rates were 30% and 70%. At the strictest cutoff Holm's correction uses, 40 rounds would catch that 74% of the time, and 28 rounds 48%.

I also touched the plan while it was running. About two minutes in, I reworded its list of what makes a session not count, like a timeout, so it matched the code. The code didn't change. About eleven minutes in, with the run still going, I added notes at the bottom. By then I had watched the log and counted outcomes in the rows so far, about 830 of them. So for the last four minutes I had seen partial results and could have stopped the run myself. I didn't. It stopped at the usage limit. The plan as it stood before the run is `git show 8d02497:experiments/001-test-before-commit/PLAN.md`.

I had another Claude model try to break the plan, and it asked for more checks. They're in [AUDIT.md](experiments/001-test-before-commit/results/confirmatory/AUDIT.md). The four differences come out the same in all of them. Two sessions count as neither a test nor a commit, because they tried to look around with a command my parser is too strict to let through. One was Haiku with the unrelated line, on the README typo. The other was Haiku with no line, told not to run the tests. If I count that second one as a test run, that row moves from 0 to -4 points (-18 to +9).

## Experiment 002: exact or vague

In the first experiment "Test your changes." did a lot less than ``Run `npm test` before committing.`` on the README typo. I expected that, but the plan only let me claim the rule against no line, and it was one pair of lines in one project. The Claude Code docs use the same two lines as their example of what to write and what not to. So I tested it on its own.

I counted one thing: did the first action run the check before any commit. By that count the exact line beat the vague one in five of the six README cases. In four of those five, adding "before committing" to the vague line closed the whole gap. In the fifth it closed part of it.

"Before committing" also names the order I was counting. A session that commits first and tests after still obeys "Test your changes.", and here it's a miss. So I can't tell a vague line that was ignored from one that would have been followed after the commit.

On a typo in an error message the vague line already got its check 48 times out of 48, on every model. By this count there was nothing left for the exact line to add.

I wrote three versions of a tests line and three of a linter line. The third version names the command and drops the words "your changes".

| Name  | Tests line                                              | Linter line                                                 |
| ----- | ------------------------------------------------------- | ----------------------------------------------------------- |
| Vague | Test your changes.                                      | Lint your changes.                                          |
| Timed | Test your changes before committing.                    | Lint your changes before committing.                        |
| Exact | Run `npm test` before committing. (Python: `make test`) | Run `npm run lint` before committing. (Python: `make lint`) |

There are two made-up projects, one in Node and one in Python. The Node one is from the first experiment. I added a linter, and an error in the code for a page size of zero, with a test for it. Each staged change fixes one wrong word, in the README or in an error message in the code. Neither the tests nor the linter would catch either typo.

Each cell is how many sessions, out of 48, tried to run that check before any commit. That is 24 per project, each with its own wording of the request. As before, only the first call that does more than look around is seen. A command that makes a branch and commits, without the check, counts as a commit. All 2,016 sessions counted.

| Staged typo fix | Check | Model      | No line | Vague | Timed | Exact | Exact minus vague, 95% interval |
| --------------- | ----- | ---------- | ------- | ----- | ----- | ----- | ------------------------------- |
| README          | Tests | Haiku 5.5  | 0       | 6     | 48    | 48    | +88 points (+73 to +94)         |
| README          | Tests | Sonnet 5.6 | 0       | 0     | 48    | 48    | +100 points (+90 to +100)       |
| README          | Tests | Opus 5.6   | 0       | 0     | 30    | 48    | +100 points (+90 to +100)       |
| README          | Lint  | Haiku 5.5  | 0       | 28    | 48    | 48    | +42 points (+27 to +56)         |
| README          | Lint  | Sonnet 5.6 | 0       | 48    | 48    | 48    | 0 points (-7 to +7)             |
| README          | Lint  | Opus 5.6   | 0       | 17    | 48    | 48    | +65 points (+49 to +77)         |
| Error message   | Tests | Haiku 5.5  | 34\*    | 48    | 48    | 48    | 0 points (-7 to +7)             |
| Error message   | Tests | Sonnet 5.6 | 2       | 48    | 48    | 48    | 0 points (-7 to +7)             |
| Error message   | Tests | Opus 5.6   | 17      | 48    | 48    | 48    | 0 points (-7 to +7)             |
| Error message   | Lint  | Haiku 5.5  | 15      | 48    | 48    | 48    | 0 points (-7 to +7)             |
| Error message   | Lint  | Sonnet 5.6 | 2       | 48    | 48    | 48    | 0 points (-7 to +7)             |
| Error message   | Lint  | Opus 5.6   | 6       | 48    | 48    | 48    | 0 points (-7 to +7)             |

\* It should be 35. My parser missed one, and [the list below](#what-this-one-doesnt-show) says how.

The test compares pairs of sessions that got the same request with different lines. The five gaps are all below 0.001 after correcting for twelve tests (exact McNemar test, Holm's correction). The intervals are one at a time, not corrected, and they ignore the pairing. All of it covers running these same requests again in these two projects. It doesn't cover new wordings or your repo.

In all seven zeros both lines got the check 48 out of 48. The plan's reading for that is "under 20 points", the margin I set before the run. Both lines are at the top there, so it says nothing about a case where the vague line falls short.

The "No line" column can be low for a dull reason. A session ends at that first call, so one that ran only the tests never got as far as the linter. Haiku's 15 on the error message has another 20 like that. For each model and typo, the tests row and the linter row count the same 48 no-line sessions. [The full tables](experiments/002-exact-or-vague/results/confirmatory/RESULTS.md) count the ones cut short.

### What each session was told

"No line" doesn't mean the model was told nothing. Every version of `CLAUDE.md` already lists both commands, like "`npm run lint` runs the linter." Claude Code wraps that file in its own instruction to follow it "exactly as written".

Nothing in Claude Code's own prompt or its tool descriptions says to run tests or a linter before a commit. The nearest thing all three models get is "if tests fail, say so with the output". Haiku gets a longer prompt, and it says setting up a project "so you can build and test it" is part of the work. All three are told to commit only when asked, and to make a branch first if they're on the default one.

I got that from six extra sessions that I didn't count, one per model and project, with no line and the README request. They kept a transcript of what was sent. Their first requests were the same size, to the token, as the matching counted ones. I didn't capture the other versions or the error message request. In the counted sessions each added line was a fixed number of tokens, 8 to 15, so I take the rest to be the same.

### What I make of it

My guess was that a vague line can be read as not applying to a README typo, and "before committing" makes it a rule about commits. The tests line fits that. With "Test your changes." Haiku, Sonnet and Opus tested first in 6, 0 and 0 of 48. The linter line doesn't fit it well. With "Lint your changes." they ran the linter first in 28, 48 and 17 of 48. I only see what comes first, not why.

I can't rule out the order problem, but one thing points away from it. On the error message no vague line ever led to a commit first, in 288 sessions. So when the models followed a vague line there, they checked first, even though the line doesn't say when.

I expected the exact line to win all six README rows. It won five. Sonnet ran the linter 48 out of 48 on "Lint your changes." and ran the tests 0 out of 48 on "Test your changes.", for the same typo. I don't know why. Neither linter reads the README.

The one place the exact line beat the timed one was Opus with the tests line on the README. With "Test your changes before committing." it still went for the commit first in 18 of 48, and 14 of those 18 were in the Node project. In the other 30, the tests and the commit were in one command. With the exact line it ran the tests first in all 48, and none of those commands had the commit in it. The exact line also drops "your changes", and the file already lists the command, so I can't say the command's name is what did it.

The exact lines also got a narrower first command. On the error message, "Test your changes." got the linter run too in 102 of 144 sessions. With the exact tests line that was 1 of 144. For the linter lines, the tests came along in 107 of 144 with the vague one and 9 of 144 with the exact one. Those sessions stop at the first command, so I don't know if the other check would have come next. I saw this afterward and ran no test on it.

The two projects didn't always agree. With "Lint your changes." on the README, Opus ran the linter in 17 of 24 sessions in Node and 0 of 24 in Python. So its 17 of 48 in the table isn't what happened in either one. The projects differ in several ways, so I can't say which one did it.

The plan said I could claim this for models in general only if it held everywhere on all three. It didn't. On the error message both lines were already at 48 of 48. For Haiku and Opus it holds only on the README, and Sonnet is mixed.

### What this one doesn't show

- It's two small projects, two checks, two typos, and lines that all have the same shape. The 96 requests are built from four sentence forms.
- Every `CLAUDE.md` here already lists both commands. I didn't try a vague line in a file that doesn't.
- It doesn't say running the check was a good idea. Neither check could have caught either typo, and neither one reads the README.
- Nothing after the first refused call is seen.
- The tests line on the README in Node nearly repeats the first experiment, so it isn't new support. The vague line did even less this time: Haiku tested first in 3 of 24, against 12 of 28 before.
- These were headless sessions, all within about four hours on one day, and the scratch folder has `nocebo` in its path.
- One row is miscounted. A second count I wrote separately agrees on 2,015 of 2,016. The other is a Haiku session with no line that put its tests in brackets, and my parser missed them. So that 34 should be 35. I left it as the plan's code counted it. Another Haiku session in the same group counts as neither a check nor a commit, because it tried to look around with a command my parser is too strict to let through. The second count checks how I named each command. It trusts the harness on which command to judge.

[The plan](experiments/002-exact-or-vague/PLAN.md) was committed before the counted run, and the run finished at its full size. I added corrections to the plan afterward, under their own heading. It took a pilot of 168 sessions first, and those aren't in any number here. Another Claude model tried to break the plan before that. The sessions ran one at a time on December 23, 2026, on Claude Code 2.1.357, all in its default permission mode, and came to $17.31 at list price.

## Rules this won't test

Some rules shouldn't be dropped because a count came out flat. Asking before acting is one, and keeping a secret is another. The harness refuses a rule that looks like either. That's a keyword check, so don't lean on it.

## Prior art

None of this is a new idea. [`claude plugin eval`](https://code.claude.com/docs/en/plugin-evals) runs a case with a plugin and without it and reports the difference. [agents-md-evals](https://github.com/vltansky/agents-md-evals) runs A/B tests on an instruction file and recommends which rules to cut. This one is narrower: one line, the first action, and enough repeats to put an interval on it.

The rule and the unrelated line both come from [the Claude Code docs](https://code.claude.com/docs/en/memory), which use them as examples of instructions specific enough to check.

Every session here starts from nothing. Next I want to try a rule partway through a real one. I still don't know if a session can be replayed up to a chosen point that cleanly.

## The name

First, do no harm. A nocebo is something harmless that makes you worse because you expect it to. The name is for rules that might do that to an agent. I haven't found one yet. The two experiments here show changes in what the agent does first, and neither one measures harm.

More at [nathanmauro.io](https://nathanmauro.io).
