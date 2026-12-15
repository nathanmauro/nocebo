# nocebo

First, do no harm.

There is nothing to run here yet. This repo and the `nocebo` package on npm (0.0.0) hold the name.

The question I want this to answer: does one rule in an agent's instructions change what the
agent does next? To find out, I need three things to work on a real session, not a made-up
prompt.

1. Isolate one rule. Run the same moment with the rule and without it, with nothing else changed.
2. Judge the next action. Check the tool call the agent makes right after that moment.
3. Block its effects. Record the call and refuse it, so a test never runs the command.

I don't know yet whether a session can be replayed to a chosen moment that cleanly. That is the
first thing to find out.

Prior art I start from: `claude plugin eval` already runs with/without arms
(`--ablation with-without`) from a seeded history (`history_file`), with several runs per case.

One pass in each arm is evidence on one case, not a verdict. Before a rule is dropped, it needs
repeat trials and the uncertainty shown. Rules about authority and privacy are not dropped on
this kind of evidence at all.

Written up at [nathanmauro.io](https://nathanmauro.io).
