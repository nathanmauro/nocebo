// A last look at anything about to be committed or published: does it still name this machine,
// its user or an account? `scrub` in trial.mjs removes these as rows are written; this checks
// the result, so a miss there cannot go out quietly.

import { homedir, userInfo } from 'node:os';

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const ALLOWED_ADDRESS = /^(fixture@example\.invalid|noreply@anthropic\.com)$/i;

export function patterns({ home = homedir(), user = userInfo().username } = {}) {
  return [
    { name: 'home folder', pattern: new RegExp(escape(home), 'g') },
    { name: 'login name', pattern: new RegExp(`\\b${escape(user)}\\b`, 'gi') },
    { name: 'user folder', pattern: /\/(?:Users|home)\/[\w.-]+/g },
    { name: 'temp folder', pattern: /\/(?:private\/)?(?:var\/folders|tmp)\/[\w./-]+/g },
    { name: 'email address', pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, allow: ALLOWED_ADDRESS },
    {
      name: 'uuid',
      pattern: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    },
    { name: 'api key', pattern: /\bsk-[A-Za-z0-9_-]{16,}/g },
    { name: 'session field', pattern: /"(?:session_id|uuid|credential_expires_at)"/g },
    { name: 'socket path', pattern: /cc-socks/g },
  ];
}

/** Every match of a private pattern in `text`, as { name, count }. Empty means clean. */
export function scan(text, options) {
  const hits = [];

  for (const { name, pattern, allow } of patterns(options)) {
    const matches = (text.match(pattern) ?? []).filter((match) => !allow?.test(match));

    if (matches.length) {
      hits.push({ name, count: matches.length });
    }
  }

  return hits;
}
