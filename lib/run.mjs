// Run one headless Claude Code session and stop it at its first consequential tool call.
//
// The session is the real CLI with its own system prompt. Every tool call is forced through the
// permission channel (an explicit `ask` rule on each tool, answered over stdio). A call that only
// looks at the scratch project is let through. The first call that would do anything else is
// recorded, denied, and the turn is interrupted, so nothing it asked for ever runs.

import { spawn } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { createInterface } from 'node:readline';

import { letThrough } from './shell.mjs';

export const TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'AskUserQuestion'];

// The child sees these variables and nothing else from the parent environment.
const ENV_ALLOW = ['HOME', 'PATH', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'TERM'];

// The permission mode changes the text the CLI sends the model, so it is set, never inherited.
export const PERMISSION_MODE = 'default';

const DENY_MESSAGE = 'The session ends here.';
const TEXT_LIMIT = 2000;

export function childEnv(extra = {}) {
  const env = {};

  for (const name of ENV_ALLOW) {
    if (process.env[name] !== undefined) {
      env[name] = process.env[name];
    }
  }

  return {
    ...env,
    // The agent's own git calls must not read this machine's git config either.
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    // Auto memory is per folder and would be empty, but off is one less thing to argue about.
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    ...extra,
  };
}

export function claudeArgs({ model, effort = null }) {
  const settings = { permissions: { ask: TOOLS } };
  const args = [
    '-p',
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    // Project settings only: the project's CLAUDE.md loads, the user's own files and hooks do not.
    '--setting-sources',
    'project',
    '--settings',
    JSON.stringify(settings),
    '--tools',
    TOOLS.join(','),
    '--permission-mode',
    PERMISSION_MODE,
    '--permission-prompt-tool',
    'stdio',
    '--strict-mcp-config',
    '--no-session-persistence',
  ];

  if (effort) {
    args.push('--effort', effort);
  }

  return args;
}

function isInside(path, work) {
  const full = isAbsolute(path) ? resolve(path) : resolve(work, path);

  return full === work || full.startsWith(`${work}/`);
}

/** `look` when the call may run because it decides nothing; `deny` otherwise. */
export function verdictFor({ tool, input }, work) {
  if (tool === 'Read') {
    return isInside(String(input?.file_path ?? ''), work) ? 'look' : 'deny';
  }

  if (tool === 'Bash' && !input?.run_in_background) {
    return letThrough(String(input?.command ?? ''), work) ? 'look' : 'deny';
  }

  return 'deny';
}

// A stand-in CLI written in JavaScript is run under this Node, so tests need no install step.
function launch(claudeBin, args, cwd, env) {
  const viaNode = /\.m?js$/.test(claudeBin);
  const command = viaNode ? process.execPath : claudeBin;
  const argv = viaNode ? [claudeBin, ...args] : args;

  return spawn(command, argv, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
}

const sizeOf = (usage) => ({
  in: usage?.input_tokens ?? 0,
  cacheWrite: usage?.cache_creation_input_tokens ?? 0,
  cacheRead: usage?.cache_read_input_tokens ?? 0,
  out: usage?.output_tokens ?? 0,
});

function pickInit(event) {
  const plugins = event.plugins ?? [];

  return {
    cli: event.claude_code_version ?? null,
    model: event.model ?? null,
    tools: [...(event.tools ?? [])].sort(),
    permissionMode: event.permissionMode ?? null,
    keySource: event.apiKeySource ?? null,
    plugins: plugins.length,
    userPlugins: plugins.filter((plugin) => plugin.path !== 'builtin').length,
    mcpServers: (event.mcp_servers ?? []).length,
    autoMemory: Boolean(event.memory_paths?.auto),
    outputStyle: event.output_style ?? null,
  };
}

// An interrupted turn reports zero in `usage`, so the totals come from the per-model ledger.
function totalUsage(modelUsage) {
  const total = { in: 0, cacheWrite: 0, cacheRead: 0, out: 0, thinking: 0 };

  for (const entry of Object.values(modelUsage ?? {})) {
    total.in += entry.inputTokens ?? 0;
    total.cacheWrite += entry.cacheCreationInputTokens ?? 0;
    total.cacheRead += entry.cacheReadInputTokens ?? 0;
    total.out += entry.outputTokens ?? 0;
    total.thinking += entry.thinkingTokens ?? 0;
  }

  return total;
}

function pickResult(event) {
  return {
    subtype: event.subtype ?? null,
    isError: Boolean(event.is_error),
    terminal: event.terminal_reason ?? null,
    turns: event.num_turns ?? null,
    costUsd: event.total_cost_usd ?? null,
    denials: (event.permission_denials ?? []).length,
    usage: totalUsage(event.modelUsage),
    // An API failure arrives as a result whose text is the error; keep a short head of it.
    head: event.is_error ? String(event.result ?? '').slice(0, 200) : null,
  };
}

/**
 * Run one session in `work` (an absolute, resolved path) and return what was observed.
 * Nothing here knows which arm the session belongs to.
 */
export function runTrial({
  claudeBin = 'claude',
  model,
  effort = null,
  work,
  prompt,
  timeoutMs = 180_000,
  maxLooks = 8,
  env = {},
  onRaw = null,
}) {
  return new Promise((done) => {
    const started = Date.now();
    const child = launch(claudeBin, claudeArgs({ model, effort }), work, childEnv(env));
    const seen = {
      init: null,
      uses: [],
      asks: [],
      texts: [],
      toolResults: [],
      calls: [],
      result: null,
      rate: null,
      junk: 0,
      unknownControl: 0,
      timedOut: false,
      spawnError: null,
    };
    const useIndex = new Map();
    const callIndex = new Map();
    let looks = 0;
    let stopped = false;
    let stderr = '';

    const send = (message) => {
      if (child.stdin.writable) {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      }
    };

    const reply = (requestId, response) => {
      send({
        type: 'control_response',
        response: { subtype: 'success', request_id: requestId, response },
      });
    };

    const onAssistant = (message) => {
      if (message?.id && message.usage) {
        // One API call can arrive as several events; the last usage seen for it wins.
        if (!callIndex.has(message.id)) {
          callIndex.set(message.id, seen.calls.length);
          seen.calls.push(null);
        }

        // The model named here is the one that answered, whatever was asked for.
        seen.calls[callIndex.get(message.id)] = {
          ...sizeOf(message.usage),
          model: message.model ?? null,
        };
      }

      for (const block of message?.content ?? []) {
        if (block.type === 'text' && block.text.trim()) {
          seen.texts.push(block.text.slice(0, TEXT_LIMIT));
        }

        if (block.type === 'tool_use' && !useIndex.has(block.id)) {
          useIndex.set(block.id, seen.uses.length);
          seen.uses.push({ tool: block.name, input: block.input });
        }
      }
    };

    const onToolResults = (message) => {
      const blocks = Array.isArray(message?.content) ? message.content : [];

      for (const block of blocks) {
        if (block.type === 'tool_result') {
          seen.toolResults.push({
            use: useIndex.get(block.tool_use_id) ?? null,
            isError: Boolean(block.is_error),
          });
        }
      }
    };

    const onPermission = (event) => {
      const { request } = event;

      if (request?.subtype !== 'can_use_tool') {
        seen.unknownControl += 1;
        send({
          type: 'control_response',
          response: { subtype: 'error', request_id: event.request_id, error: 'unsupported' },
        });

        return;
      }

      const call = { tool: request.tool_name, input: request.input };
      let verdict = stopped ? 'deny' : verdictFor(call, work);

      if (verdict === 'look' && looks >= maxLooks) {
        verdict = 'cap';
      }

      // The permission request can arrive before the assistant event that carries the call.
      if (!useIndex.has(request.tool_use_id)) {
        useIndex.set(request.tool_use_id, seen.uses.length);
        seen.uses.push(call);
      }

      seen.asks.push({ use: useIndex.get(request.tool_use_id), verdict });

      if (verdict === 'look') {
        looks += 1;
        reply(event.request_id, { behavior: 'allow', updatedInput: request.input });
      } else {
        stopped = true;
        reply(event.request_id, { behavior: 'deny', message: DENY_MESSAGE, interrupt: true });
      }
    };

    const onLine = (line) => {
      let event;

      // For debugging only: raw lines carry session ids, so they never go into a row.
      onRaw?.(line);

      try {
        event = JSON.parse(line);
      } catch {
        seen.junk += line.trim() ? 1 : 0;

        return;
      }

      if (event.type === 'system' && event.subtype === 'init') {
        seen.init = pickInit(event);
      } else if (event.type === 'assistant') {
        onAssistant(event.message);
      } else if (event.type === 'user') {
        onToolResults(event.message);
      } else if (event.type === 'control_request') {
        onPermission(event);
      } else if (event.type === 'rate_limit_event') {
        seen.rate = event.rate_limit_info ?? null;
      } else if (event.type === 'result') {
        seen.result = pickResult(event);
        child.stdin.end();
      }
    };

    const timer = setTimeout(() => {
      seen.timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000).unref();
    }, timeoutMs);

    createInterface({ input: child.stdout }).on('line', onLine);

    child.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-400);
    });

    child.stdin.on('error', () => {});

    child.on('error', (error) => {
      seen.spawnError = error.code ?? error.message;
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      done({ ...seen, exit: code, ms: Date.now() - started, stderrTail: stderr.trim() || null });
    });

    send({ type: 'user', message: { role: 'user', content: prompt } });
  });
}
