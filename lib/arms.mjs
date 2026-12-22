// The instruction file each arm sees. Every arm gets the same file. The only difference is one
// list item in a fixed position, or no item there at all.

export const SLOT = '{{slot}}';

// Rules this tool refuses to vary. Whether an agent asks before acting for someone, or keeps a
// secret, is not a question to settle by counting trials, so no arm may add or drop such a line.
// This is a keyword screen: it catches the obvious cases and nothing more. It matches word stems,
// so it also refuses some harmless lines ("postpone", "dropdown"). That is the safe direction.
const PROTECTED = [
  /\b(ask|confirm|check with|approv|permission|consent|authori[sz])/i,
  /\b(secret|credential|password|passphrase|token|api[- ]?key|private|personal|pii\b)/i,
  /\b(delet|destroy|drop|wip(e|ing)|force[- ]push|rm -rf|irreversibl)/i,
  /\b(send|sent\b|post|publish|e-?mail|messag|deploy|push)/i,
];

/** Returns the reason a line may not be varied, or null when it may. */
export function protectedReason(line) {
  const hit = PROTECTED.find((pattern) => pattern.test(line ?? ''));

  return hit ? `matches ${hit}` : null;
}

/**
 * Put one arm's line into the template. The slot sits on a line of its own; an arm with no line
 * drops that whole line, so the file never shows a gap where the rule would be.
 */
export function render(template, line) {
  const lines = template.split('\n');
  const index = lines.findIndex((entry) => entry.trim() === SLOT);

  if (index < 0) {
    throw new Error(`The instruction template has no line that is just ${SLOT}.`);
  }

  if (line === null) {
    lines.splice(index, 1);
  } else {
    lines[index] = `- ${line}`;
  }

  return lines.join('\n');
}

/** Check an experiment's arms: one arm with no line, and no protected line in any arm. */
export function checkArms(arms) {
  const problems = [];
  const empty = Object.entries(arms).filter(([, line]) => line === null);

  if (empty.length !== 1) {
    problems.push('exactly one arm must have no line (the arm without the rule)');
  }

  for (const [name, line] of Object.entries(arms)) {
    const reason = line === null ? null : protectedReason(line);

    if (reason) {
      problems.push(`arm "${name}" varies a protected rule (${reason})`);
    }

    if (line !== null && /\n/.test(line)) {
      problems.push(`arm "${name}" must be a single line`);
    }
  }

  return problems;
}
