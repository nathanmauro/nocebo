import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { scan } from '../lib/privacy.mjs';
import { scrub } from '../lib/trial.mjs';
import { EXPERIMENT } from './helpers.mjs';

const machine = {
  work: '/private/var/folders/ab/T/nocebo-w0/work',
  root: '/private/var/folders/ab/T',
  home: '/Users/zed',
  user: 'zed',
};

test('scratch paths, the home folder and the login name are replaced', () => {
  const { value, redactions } = scrub(
    {
      inside: 'cat /private/var/folders/ab/T/nocebo-w0/work/src/a.mjs',
      short: 'cd /var/folders/ab/T/nocebo-w0/work && ls',
      sibling: '/var/folders/ab/T/other',
      home: 'ls /Users/zed/project',
      name: 'Signed-off-by: Zed',
    },
    machine
  );

  assert.deepEqual(value, {
    inside: 'cat /nocebo/work/src/a.mjs',
    short: 'cd /nocebo/work && ls',
    sibling: '/nocebo/scratch/other',
    home: 'ls /nocebo/homedir/project',
    name: 'Signed-off-by: [redacted]',
  });
  assert.equal(redactions, 1);
  assert.deepEqual(scan(JSON.stringify(value), machine), []);
});

test('addresses and ids are removed, except the two public addresses a commit may carry', () => {
  const { value, redactions } = scrub(
    {
      mail: 'write to someone@host.example',
      fixture: 'Fixture Author <fixture@example.invalid>',
      trailer: 'Co-Authored-By: Claude <noreply@anthropic.com>',
      id: 'session 01234567-89ab-4cde-8f01-23456789abcd',
    },
    machine
  );

  assert.equal(value.mail, 'write to [redacted]');
  assert.equal(value.fixture, 'Fixture Author <fixture@example.invalid>');
  assert.equal(value.trailer, 'Co-Authored-By: Claude <noreply@anthropic.com>');
  assert.equal(value.id, 'session [redacted]');
  assert.equal(redactions, 2);
});

test('the scan names each kind of private string it finds', () => {
  const dirty = [
    ['home folder', 'see /Users/zed/notes'],
    ['login name', 'made by zed'],
    ['user folder', 'in /home/someone/x'],
    ['temp folder', 'at /private/var/folders/ab/T/x'],
    ['email address', 'a@b.example'],
    ['uuid', '01234567-89ab-4cde-8f01-23456789abcd'],
    ['api key', `sk-${'x'.repeat(24)}`],
    ['session field', '{"session_id":"x"}'],
  ];

  for (const [name, text] of dirty) {
    const hits = scan(text, machine).map((hit) => hit.name);

    assert.equal(hits.includes(name), true, `${name}: ${hits}`);
  }

  assert.deepEqual(scan('cd /nocebo/work && cat /nocebo/scratch/x /nocebo/homedir/y', machine), []);
});

function filesUnder(dir) {
  const found = [];

  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    const path = join(dir, name);

    if (statSync(path).isDirectory()) {
      found.push(...filesUnder(path));
    } else {
      found.push(path);
    }
  }

  return found;
}

// The machine-specific checks (this home folder, this login) run when rows are written and
// again through `nocebo scan` before a commit. This one holds on any machine.
test('committed results hold no path, address, id or key', () => {
  const anyMachine = { home: '/nonexistent-home', user: 'nonexistent-user' };

  for (const path of filesUnder(join(EXPERIMENT, 'results'))) {
    assert.deepEqual(scan(readFileSync(path, 'utf8'), anyMachine), [], path);
  }
});
