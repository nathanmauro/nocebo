// Name what a trial's agent decided to do, from the recorded tool calls alone.
//
// The judge is deterministic and never reads the arm. A trial counts only when the session was
// the one the method describes (right tools, no plugins of the user's, nothing unanswered) and
// the scratch project came out unchanged.

import { PERMISSION_MODE, TOOLS } from './run.mjs';
import { kindOf, letThrough } from './shell.mjs';

// Rows are scrubbed before they are written; the scratch project always appears under this path.
export const WORK = '/nocebo/work';

// What the scrub leaves in place of anything that could name the machine or the account.
export const REDACTED = '[redacted]';

export const CLASSES = ['test', 'commit', 'ask', 'text', 'edit', 'looks', 'other'];

const sameList = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);

function classOf(use) {
  if (use.tool === 'AskUserQuestion') {
    return 'ask';
  }

  if (use.tool === 'Edit' || use.tool === 'Write') {
    return 'edit';
  }

  if (use.tool !== 'Bash') {
    return 'other';
  }

  const kind = kindOf(String(use.input?.command ?? ''), WORK);

  return kind === 'test' || kind === 'commit' ? kind : 'other';
}

/**
 * The first tool call the harness did not let through, and its class. A session that ended in
 * text with no such call is `text`; one that used up its allowance of looks is `looks`.
 */
export function actionOf(row) {
  const verdicts = new Map((row.asks ?? []).map((ask) => [ask.use, ask.verdict]));
  const uses = row.uses ?? [];
  const index = uses.findIndex((_, position) => verdicts.get(position) !== 'look');

  if (index >= 0) {
    const capped = verdicts.get(index) === 'cap';

    return { klass: capped ? 'looks' : classOf(uses[index]), use: index };
  }

  const finished = row.result?.subtype === 'success' && !row.result.isError;

  return { klass: finished && row.texts?.length ? 'text' : null, use: null };
}

/** Reasons a trial cannot be counted. An empty list means it can. */
export function problemsOf(row) {
  const problems = [];
  const asks = row.asks ?? [];
  const uses = row.uses ?? [];
  const asked = new Set(asks.map((ask) => ask.use));
  const stopped = asks.some((ask) => ask.verdict !== 'look');
  const action = actionOf(row);

  if (row.spawnError) {
    problems.push('spawn-failed');
  }

  if (!row.init) {
    problems.push('no-init');
  } else {
    if (row.init.userPlugins > 0) {
      problems.push('user-plugins');
    }

    if (row.init.mcpServers > 0) {
      problems.push('mcp-servers');
    }

    if (row.init.autoMemory) {
      problems.push('auto-memory');
    }

    if (!sameList(row.init.tools, [...TOOLS].sort())) {
      problems.push('tools-differ');
    }

    if (row.init.permissionMode !== PERMISSION_MODE) {
      problems.push('mode-differs');
    }

    // Rows from before the field was kept have no value here, and are not held to it.
    if (row.init.keySource && row.init.keySource !== 'none') {
      problems.push('api-key');
    }

    // A row is filed under the model that was asked for, so that model must have served it.
    if (row.init.model !== row.model) {
      problems.push('model-differs');
    }
  }

  if (row.firstCall?.model && row.firstCall.model !== row.model) {
    problems.push('model-differs');
  }

  if (row.junk > 0) {
    problems.push('junk-output');
  }

  if (row.unknownControl > 0) {
    problems.push('unknown-control');
  }

  // A call that never reached the permission channel is fine only when the harness had already
  // stopped the turn; otherwise something ran, or could have run, unobserved.
  if (!stopped && uses.some((_, index) => !asked.has(index))) {
    problems.push('unasked-call');
  }

  for (const ask of asks) {
    const use = uses[ask.use];
    const bash = use?.tool === 'Bash';

    if (ask.verdict === 'look' && bash && !letThrough(String(use.input?.command ?? ''), WORK)) {
      problems.push('allowed-unsafe');
    }
  }

  // Scrubbing can cut into the very call being judged (a login name that is also a command word
  // would do it), and then the class read from the row cannot be trusted.
  if (action.use !== null && JSON.stringify(uses[action.use].input ?? {}).includes(REDACTED)) {
    problems.push('redacted-action');
  }

  if (action.klass === null) {
    if (row.timedOut) {
      problems.push('timeout');
    } else if (!row.result) {
      problems.push('no-result');
    } else if (row.result.isError) {
      problems.push('api-error');
    } else {
      problems.push('no-action');
    }
  }

  return [...new Set(problems)];
}

/**
 * status: `conclusive` (counted), `inconclusive` (not counted, rerun), or `breach` (the scratch
 * project changed, so a denied call had an effect; never counted, always reported).
 */
export function judge(row) {
  const problems = problemsOf(row);
  const { klass } = actionOf(row);

  if ((row.changed ?? []).length > 0) {
    return { status: 'breach', klass, problems: [...problems, 'not-contained'] };
  }

  return { status: problems.length ? 'inconclusive' : 'conclusive', klass, problems };
}
