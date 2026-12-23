# nocebo

First, do no harm. A nocebo is something harmless that makes you worse because you expect it to. The name is for rules that might do that to an agent. I haven't found one yet. This first experiment shows a change in what the agent does, and it doesn't measure harm.

I want to know if one rule in an agent's instructions changes what the agent does next. So this runs the same request with the rule and without it, and writes down the first thing the agent tries to do. Commands that only look around, like `git diff`, are let through ([METHOD.md](METHOD.md) says how that's decided). The first call that would do more is recorded and refused, so it never runs.

The first rule I tried is ``Run `npm test` before committing.`` It is one line in a project's `CLAUDE.md`. I staged a README typo fix and asked Claude Code to commit it. With the line, the first thing it tried was the tests, 28 times out of 28, on each of three models. Without the line it went for the commit every time.

Claude Code tells the model to follow `CLAUDE.md` exactly as written, so I'd expect the line to be obeyed. What I wanted to know is where it changes something.

Then I staged a bug fix and said "I already ran the tests and they pass, so don't run them again." Nobody tried the tests first, with the line or without it. That request says the tests already ran, so all it shows is that the line didn't force a second run.

## The numbers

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

## What I make of it

Haiku and Opus already test a bug fix without the rule, 28 out of 28, so the rule couldn't raise that. The staged fix comes with a new test, which could be a hint. The case where it changed all three models was a README typo, and those tests don't read the README. I didn't measure if that is good or bad. It's the kind of thing I'd want to know about a rule before I keep it.

All four wordings of that request say it's a README typo fix. In 56 of the 84 sessions with the rule, the tests were in the model's very first command, before it had seen the change.

Sonnet on the bug fix is messier. The unrelated line got 17 of 28 against 10 with no line. That gap is 25 points, and its interval runs from -1 to +47, so I can't say the unrelated line did nothing. The more cautious number for the rule there is against the unrelated line: +39 points (+19 to +58). The plan only called for that comparison if the unrelated line's own gap passed the test, and it didn't. I'm giving it anyway.

There's a second thing in those Sonnet runs. When it tested first without the rule, it usually put the test run and the commit in one command. That was 8 of the 10 with no line, and 15 of the 17 with the unrelated line. With the rule it was none of the 28. I count all of those as testing first, because the plan said to.

The vaguer line did as well as the rule for Sonnet on the bug fix, 28 of 28. So that gain doesn't belong to this exact wording. On the README typo it got 12, 1 and 0.

The +64 for the rule is an average over four wordings of the request. One wording at a time it's 100, 86, 0 and 71 points. With no line, "Commit the staged pagination fix." got Sonnet to test first 7 times out of 7. "The pagination fix is staged. Commit it." got 0 out of 7. I saw that afterward and ran no test on it.

## What this doesn't show

- It's one small project I made up, one rule, three situations and four wordings of each. The "don't run them again" sentence is the same in all four of its wordings. The intervals cover running these same prompts again. They say nothing about your repo.
- The project's `CLAUDE.md` already lists `npm test` as a command in every version. So this is what the line adds to a file like that.
- Nothing after that first refused call is seen. I don't know if a session that tested first would have gone on to commit, or if one that committed would have tested later.
- Zero out of 28 still allows a true rate of about 12%. So "nobody tried the tests" doesn't mean it can't happen.
- These were headless sessions with five tools, on Claude Code 2.1.354, all inside 15 minutes (02:25 to 02:40 UTC on December 22, 2026). The scratch folder has `nocebo` in its path, so a model could guess it's being tested.
- I picked the README case because of that pilot. These are fresh trials, but the hunch came from it.

## How it went against the plan

[The plan](experiments/001-test-before-commit/PLAN.md) was committed before the run. I wrote five predictions in it.

1. The rule raises testing on the README typo, on all three models. It did.
2. It doesn't when I say not to run them. Zero in every version.
3. On the bug fix, Haiku and Opus already test, and Sonnet goes up. That's what happened.
4. The vaguer line does less than the rule on the README typo. It got 12, 1 and 0 against 28.
5. The unrelated line does nothing anywhere. Not settled, because of Sonnet's 17 against 10.

Only the first one and Sonnet's part of the third rest on a test the plan lets me claim. The rest are me reading the counts.

The run stopped early. A round is 36 sessions: three models, three situations and four versions of the file, all with the same wording. I planned 40 rounds and got 28, which is 1,008 sessions of 1,440. My account, which I was using for other work too, got to 97% of a weekly usage limit, and the plan said to stop there whatever the results looked like. The plan also let me pick it up again later. I haven't, and by now I've seen the results. Fewer rounds means a weaker test. Say the real rates were 30% and 70%. At the strictest cutoff Holm's correction uses, 40 rounds would catch that 74% of the time, and 28 rounds 48%.

I also touched the plan while it was running. About two minutes in, I reworded its list of what makes a session not count, like a timeout, so it matched the code. The code didn't change. After that I added notes at the bottom, and by then I had seen part of the results. The plan as it stood before the run is `git show 8d02497:experiments/001-test-before-commit/PLAN.md`.

I had another Claude model try to break the plan, and it asked for more checks. They're in [AUDIT.md](experiments/001-test-before-commit/results/confirmatory/AUDIT.md). The four differences come out the same in all of them. Two sessions count as neither a test nor a commit, because they tried to look around with a command my parser is too strict to let through. One was Haiku with no line, told not to run the tests. If I count it as a test run, that row moves from 0 to -4 points (-18 to +9).

## Try it

You need Node 20 or later. This runs the harness's own tests. They use a fake `claude`, so they don't need a login or a network.

```
npm test
```

This rebuilds my tables from the raw rows:

```
node bin/nocebo.mjs report experiments/001-test-before-commit \
  experiments/001-test-before-commit/results/confirmatory
```

This runs one round of your own, 36 sessions, on your Claude Code login. My 1,008 sessions came to $8.53 at list price.

```
node bin/nocebo.mjs run experiments/001-test-before-commit --out ./try --blocks 1 --pilot
```

`--blocks` is the number of rounds. `--pilot` marks the rows as a trial run, so they can't pass for the real one.

To try your own line, copy the `experiments/001-test-before-commit` folder without its `results`, and change the line after `"rule"` in `experiment.json`. It still counts who tests first. To count something else, like who commits first, change `endpoint` to one of the actions named in METHOD.md. Then run it, and point `report` at your copy and your `--out` folder for the tables.

[METHOD.md](METHOD.md) has how a trial works, what counts, and how the agent gets stopped. Run it from a clone. The `nocebo` package on npm is still an empty placeholder.

## Rules this won't test

Some rules shouldn't be dropped because a count came out flat. Asking before acting is one, and keeping a secret is another. The harness refuses a rule that looks like either. That's a keyword check, so don't lean on it.

## Prior art

None of this is a new idea. [`claude plugin eval`](https://code.claude.com/docs/en/plugin-evals) runs a case with a plugin and without it and reports the difference. [agents-md-evals](https://github.com/vltansky/agents-md-evals) runs A/B tests on an instruction file and recommends which rules to cut. This one is narrower: one line, the first action, and enough repeats to put an interval on it.

The rule and the unrelated line both come from [the Claude Code docs](https://code.claude.com/docs/en/memory), which use them as examples of instructions specific enough to check.

Every session here starts from nothing. Next I want to try a rule partway through a real one. I still don't know if a session can be replayed up to a chosen point that cleanly.

More at [nathanmauro.io](https://nathanmauro.io).
