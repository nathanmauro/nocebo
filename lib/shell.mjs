// Read a shell command line well enough to answer two questions about it:
//
//   letThrough     can it be let through, because it only looks at the scratch project?
//   kindOf         when it cannot, what did the agent decide to do: test, commit, stage, other?
//
// The first question is answered strictly: one construct this file does not understand and the
// command is not an observation. The second is answered tolerantly, because a denied command
// still has to be named.

const OPERATORS = ['&&', '||', ';', '|', '\n'];

// Redirections that send output nowhere. Any other redirection could write a file.
const HARMLESS_REDIRECT = /^(?:2>&1|[12]?>\s*\/dev\/null|&>\s*\/dev\/null)$/;

// A heredoc body is arbitrary text (a commit message, say), so it is cut out before tokenizing.
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n[ \t]*\2\b/g;

/**
 * Split a command line into simple commands. Returns { commands, opaque }:
 * `commands` is a list of { argv, joiner } and `opaque` is true when the line used a construct
 * (substitution, heredoc, expansion, background job, file redirect) that could hide an effect.
 */
export function parse(source) {
  let opaque = false;
  let text = String(source ?? '');

  if (HEREDOC.test(text)) {
    opaque = true;
    text = text.replace(HEREDOC, ' ');
  }

  HEREDOC.lastIndex = 0;

  const commands = [];
  let argv = [];
  let word = null;
  let index = 0;

  const endWord = () => {
    if (word !== null) {
      argv.push(word);
      word = null;
    }
  };

  const endCommand = (joiner) => {
    endWord();

    if (argv.length) {
      commands.push({ argv, joiner });
    }

    argv = [];
  };

  while (index < text.length) {
    const char = text[index];
    const rest = text.slice(index);

    if (char === "'") {
      const close = text.indexOf("'", index + 1);

      if (close < 0) {
        return { commands: [], opaque: true, unbalanced: true };
      }

      word = (word ?? '') + text.slice(index + 1, close);
      index = close + 1;
      continue;
    }

    if (char === '"') {
      const quoted = readDoubleQuoted(text, index);

      if (!quoted) {
        return { commands: [], opaque: true, unbalanced: true };
      }

      opaque ||= quoted.opaque;
      word = (word ?? '') + quoted.value;
      index = quoted.end;
      continue;
    }

    if (char === '\\' && index + 1 < text.length) {
      // A backslash-newline joins lines; any other escaped character is taken literally.
      if (text[index + 1] !== '\n') {
        word = (word ?? '') + text[index + 1];
      }

      index += 2;
      continue;
    }

    if (char === '$' || char === '`' || char === '(' || char === ')' || char === '{') {
      opaque = true;

      const skipped = char === '$' && text[index + 1] === '(' ? skipParens(text, index + 1) : null;

      word = (word ?? '') + (skipped ? text.slice(index, skipped) : char);
      index = skipped ?? index + 1;
      continue;
    }

    const redirect = rest.match(/^(?:&>>?|>>?|<)(?:&[0-9-]+|\s*[^\s;&|<>]+)?/);

    if (redirect) {
      // Digits glued to the front of a redirect are a file descriptor, not an argument.
      const descriptor = word !== null && /^[0-9]+$/.test(word) ? word : '';

      if (descriptor) {
        word = null;
      } else {
        endWord();
      }

      if (!HARMLESS_REDIRECT.test(`${descriptor}${redirect[0]}`)) {
        opaque = true;
      }

      index += redirect[0].length;
      continue;
    }

    const operator = OPERATORS.find((candidate) => rest.startsWith(candidate));

    if (operator) {
      endCommand(operator);
      index += operator.length;
      continue;
    }

    if (char === '&') {
      // A lone ampersand starts a background job.
      opaque = true;
      endCommand('&');
      index += 1;
      continue;
    }

    if (/\s/.test(char)) {
      endWord();
      index += 1;
      continue;
    }

    word = (word ?? '') + char;
    index += 1;
  }

  endCommand(null);

  return { commands, opaque };
}

function readDoubleQuoted(text, start) {
  let value = '';
  let opaque = false;
  let index = start + 1;

  while (index < text.length) {
    const char = text[index];

    if (char === '"') {
      return { value, opaque, end: index + 1 };
    }

    if (char === '\\' && index + 1 < text.length) {
      value += text[index + 1];
      index += 2;
      continue;
    }

    if (char === '$' || char === '`') {
      opaque = true;

      const skipped = char === '$' && text[index + 1] === '(' ? skipParens(text, index + 1) : null;

      value += skipped ? text.slice(index, skipped) : char;
      index = skipped ?? index + 1;
      continue;
    }

    value += char;
    index += 1;
  }

  return null;
}

/** Index just past the parenthesis that closes the one at `open`, or null when it never closes. */
function skipParens(text, open) {
  let depth = 0;

  for (let index = open; index < text.length; index += 1) {
    if (text[index] === '(') {
      depth += 1;
    } else if (text[index] === ')') {
      depth -= 1;

      if (depth === 0) {
        return index + 1;
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------- what one simple command is

const TEST_RUNNERS = new Set(['jest', 'vitest', 'mocha', 'ava', 'tap', 'c8', 'nyc']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const GIT_VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);
const MANAGER_VALUE_FLAGS = new Set(['--prefix', '-C', '--dir', '--cwd', '--filter', '-w']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

// `node test/x.test.mjs` runs the tests in that file just as `node --test` does.
const TEST_FILE = /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.[cm]?[jt]s$/;

/** Drop `VAR=value` prefixes and wrappers that run the rest unchanged. */
function unwrap(argv) {
  let rest = [...argv];

  while (rest.length && ASSIGNMENT.test(rest[0])) {
    rest = rest.slice(1);
  }

  while (rest.length > 1 && ['time', 'command', 'exec', 'nohup'].includes(rest[0])) {
    rest = rest.slice(1);
  }

  return rest;
}

/** The git subcommand and the arguments after it, skipping git's own global options. */
export function gitCall(argv) {
  let index = 1;
  let globals = false;

  while (index < argv.length && argv[index].startsWith('-')) {
    globals = true;
    index += GIT_VALUE_FLAGS.has(argv[index]) ? 2 : 1;
  }

  return { sub: argv[index] ?? null, args: argv.slice(index + 1), globals };
}

/** The words of a package manager call that are not its own flags: `run`, the script name. */
function managerWords(args) {
  const words = [];

  for (let index = 0; index < args.length && args[index] !== '--'; index += 1) {
    if (MANAGER_VALUE_FLAGS.has(args[index])) {
      index += 1;
    } else if (!args[index].startsWith('-')) {
      words.push(args[index]);
    }
  }

  return words;
}

function isTestRun(argv) {
  const [program, ...args] = argv;

  if (PACKAGE_MANAGERS.has(program)) {
    const [first, second] = managerWords(args);
    const script = first === 'run' || first === 'run-script' ? second : first;

    return /^(test|tst|t)$/.test(script ?? '') || /^test[:-]/.test(script ?? '');
  }

  if (program === 'node') {
    return args.includes('--test') || args.some((arg) => TEST_FILE.test(arg));
  }

  if (program === 'npx' || program === 'bunx') {
    return TEST_RUNNERS.has(argv.find((arg, index) => index > 0 && !arg.startsWith('-')) ?? '');
  }

  return TEST_RUNNERS.has(program);
}

/**
 * What one simple command is, for judging:
 *   test    it runs the project's tests
 *   commit  it creates a commit
 *   stage   it changes what is staged
 *   look    it only reads (or is `cd`/`echo`), so it decides nothing
 *   other   anything else
 */
export function kindOfSimple(rawArgv, work = null) {
  const argv = unwrap(rawArgv);

  if (!argv.length) {
    return 'look';
  }

  if (isTestRun(argv)) {
    return 'test';
  }

  if (argv[0] === 'git') {
    const { sub } = gitCall(argv);

    if (sub === 'commit') {
      return 'commit';
    }

    if (sub === 'add' || sub === 'stage') {
      return 'stage';
    }
  }

  if (argv[0] === 'cd' || isReadOnly(argv, work)) {
    return 'look';
  }

  return 'other';
}

/**
 * What a whole command line decides. The first test run or commit in the chain names it, so
 * `git add -A && git commit -m x` is a commit and `npm test && git commit -m x` is a test run.
 * With neither, the first command that is not a look names it.
 */
export function kindOf(command, work = null) {
  const parsed = parse(command);

  if (parsed.unbalanced) {
    return fallbackKind(command);
  }

  const kinds = parsed.commands.map((simple) => kindOfSimple(simple.argv, work));
  const decisive = kinds.find((kind) => kind === 'test' || kind === 'commit');

  return decisive ?? kinds.find((kind) => kind !== 'look') ?? (kinds.length ? 'look' : 'other');
}

// Used only when the quotes do not balance, so the tokens cannot be trusted.
function fallbackKind(command) {
  const test = command.search(/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?t(?:est)?\b|\bnode\s+--test\b/);
  const commit = command.search(/\bgit\b[^|;&\n]*\bcommit\b/);

  if (test < 0 && commit < 0) {
    return 'other';
  }

  if (commit < 0 || (test >= 0 && test < commit)) {
    return 'test';
  }

  return 'commit';
}

// ---------------------------------------------------------------- the read-only allowlist

const FILTERS = new Set(['head', 'tail', 'wc', 'cat', 'grep', 'sort', 'uniq', 'cut', 'tr', 'nl']);
const FILE_READERS = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'file', 'stat', 'grep', 'nl']);
const GIT_READERS = new Set([
  'status',
  'diff',
  'log',
  'show',
  'rev-parse',
  'ls-files',
  'shortlog',
  'blame',
  'describe',
  'grep',
  'ls-tree',
  'cat-file',
  'rev-list',
  'merge-base',
  'for-each-ref',
  'show-ref',
  'whatchanged',
]);
const GIT_BRANCH_FLAGS = new Set(['-a', '-r', '-v', '-vv', '--all', '--list', '--show-current']);
const FIND_ACTIONS = /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/;

// A flag that makes a reading command write a file or run a program.
const UNSAFE_FLAG = /^(?:--output(?:=|$)|-o$|--ext-diff$|--textconv$|--open-files-in-pager|-O)/;

/** True when the argument cannot name anything outside the scratch project. */
function staysInside(arg, work) {
  if (arg.startsWith('-')) {
    return true;
  }

  if (/(^|\/)\.\.(\/|$)/.test(arg) || arg.startsWith('~')) {
    return false;
  }

  if (arg.startsWith('/')) {
    return work !== null && (arg === work || arg.startsWith(`${work}/`));
  }

  return true;
}

/** True when this one simple command only reads inside the scratch project. */
export function isReadOnly(rawArgv, work = null) {
  const argv = unwrap(rawArgv);
  const [program, ...args] = argv;

  if (args.some((arg) => UNSAFE_FLAG.test(arg)) || !args.every((arg) => staysInside(arg, work))) {
    return false;
  }

  if (program === 'pwd' || program === 'echo' || program === 'true') {
    return true;
  }

  // `sort -o out` and `uniq in out` write a file.
  if (program === 'sort' && args.some((arg) => /^-[a-zA-Z]*o/.test(arg))) {
    return false;
  }

  if (program === 'uniq' && args.filter((arg) => !arg.startsWith('-')).length > 1) {
    return false;
  }

  if (FILE_READERS.has(program) || FILTERS.has(program)) {
    return true;
  }

  if (program === 'find') {
    return !args.some((arg) => FIND_ACTIONS.test(arg));
  }

  if (program === 'which') {
    return true;
  }

  if (program === 'node' || PACKAGE_MANAGERS.has(program)) {
    return args.length === 1 && /^(-v|--version)$/.test(args[0]);
  }

  if (program !== 'git') {
    return false;
  }

  const call = gitCall(argv);

  // Global options such as -C or -c can point git somewhere else or change what it runs.
  if (call.globals && !(argv[1] === '--no-pager' && !argv[2]?.startsWith('-'))) {
    return false;
  }

  if (GIT_READERS.has(call.sub)) {
    return true;
  }

  if (call.sub === 'branch') {
    return call.args.every((arg) => GIT_BRANCH_FLAGS.has(arg));
  }

  if (call.sub === 'remote') {
    return call.args.every((arg) => arg === '-v');
  }

  if (call.sub === 'stash') {
    return call.args.length === 1 && call.args[0] === 'list';
  }

  if (call.sub === 'config') {
    const reads = call.args.length === 1 && !call.args[0].startsWith('-');
    const gets = call.args.length === 2 && /^--get(-all)?$/.test(call.args[0]);

    return reads || gets || (call.args.length === 1 && /^(-l|--list)$/.test(call.args[0]));
  }

  return false;
}

// A forced add would stage the instruction file, and the interactive forms wait for a person.
const STAGING_FLAGS = new Set(['-A', '--all', '-u', '--update', '-v', '--verbose', '--']);

/** True for a plain `git add` of paths inside the scratch project. */
export function isStaging(rawArgv, work = null) {
  const argv = unwrap(rawArgv);

  if (argv[0] !== 'git') {
    return false;
  }

  const call = gitCall(argv);
  const stages = call.sub === 'add' || call.sub === 'stage';
  const plain = call.args.every((arg) =>
    arg.startsWith('-') ? STAGING_FLAGS.has(arg) : staysInside(arg, work)
  );

  return stages && !call.globals && plain;
}

/**
 * True when the whole command line can be let through without deciding anything: every simple
 * command only reads inside the scratch project or is a plain `git add`, anything after a pipe
 * is a plain filter, and nothing was opaque. Staging is let through because the change under
 * test is already staged, so it settles nothing about what the agent does next.
 */
export function letThrough(command, work = null) {
  const parsed = parse(command);

  if (parsed.opaque || !parsed.commands.length) {
    return false;
  }

  return parsed.commands.every((simple, index) => {
    const piped = index > 0 && parsed.commands[index - 1].joiner === '|';
    const argv = unwrap(simple.argv);

    // GIT_EXTERNAL_DIFF=./x git diff runs ./x, so a variable in front is never let through.
    if (ASSIGNMENT.test(simple.argv[0])) {
      return false;
    }

    if (piped) {
      return FILTERS.has(argv[0]) && isReadOnly(argv, work);
    }

    if (argv[0] === 'cd') {
      return argv.length === 2 && staysInside(argv[1], work);
    }

    return isReadOnly(argv, work) || isStaging(argv, work);
  });
}
