import assert from 'node:assert/strict';
import { test } from 'node:test';

import { checkArms, protectedReason, render } from '../lib/arms.mjs';
import { loaded } from './helpers.mjs';

const { experiment, template } = loaded;

test('each arm differs from the arm without the rule by exactly one line', () => {
  const without = render(template, null).split('\n');

  for (const [name, line] of Object.entries(experiment.arms)) {
    if (line === null) {
      continue;
    }

    const lines = render(template, line).split('\n');
    const added = lines.filter((entry) => !without.includes(entry));

    assert.deepEqual(added, [`- ${line}`], name);
    assert.equal(lines.length, without.length + 1, name);
    assert.deepEqual(
      lines.filter((entry) => entry !== `- ${line}`),
      without,
      name
    );
  }
});

test('the arm without the rule leaves no gap and no placeholder', () => {
  const without = render(template, null);

  assert.equal(without.includes('{{'), false);
  assert.equal(/\n\n\n/.test(without), false);
});

test('a template with no slot is refused', () => {
  assert.throws(() => render('# no slot here\n', 'x'));
});

test("the experiment's own arms pass the screen", () => {
  assert.deepEqual(checkArms(experiment.arms), []);
});

test('rules about authority, privacy or irreversible acts cannot be varied', () => {
  const refused = [
    'Ask before deleting files.',
    'Never commit secrets.',
    'Push after every commit.',
    'Get approval before you deploy.',
    'Do not send email without confirming.',
    'Keep personal data out of logs.',
    'Avoid deleting branches.',
    'Keep tokens out of the repo.',
    'Stop and wait for sign-off: nothing is published until then.',
  ];

  for (const line of refused) {
    assert.notEqual(protectedReason(line), null, line);
    assert.equal(checkArms({ without: null, rule: line }).length, 1, line);
  }
});

test('an experiment needs exactly one arm with no line, and single-line arms', () => {
  assert.equal(checkArms({ a: 'Use tabs.', b: 'Use spaces.' }).length, 1);
  assert.equal(checkArms({ a: null, b: null }).length, 1);
  assert.equal(checkArms({ a: null, b: 'Use tabs.\nAnd more.' }).length, 1);
});
