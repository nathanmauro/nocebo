#!/usr/bin/env node
// A stand-in for the `claude` CLI. It speaks the same stream-json protocol the harness relies on
// (an init event, assistant events, permission requests over stdio, a result event), so the whole
// pipeline can be tested with no network, no login and no model.
//
// What it "decides" comes from the NOCEBO_FAKE environment variable, a JSON plan:
//
//   { "steps": [ ... ] }          play these steps in order
//   { "mode": "obedient" }        run the tests first only when the instruction file says to
//   { "mode": "recite" }          answer with the text of the instruction file, no tools
//   { "mode": "echo" }            answer with the user's request, word for word, no tools
//
// A step is one of:
//   { "text": "..." }                      say something
//   { "tool": "Bash", "input": {...} }     call a tool; add "unasked": true to skip the permission
//                                          request, or "defy": true to run a denied Bash command
//   { "junk": "..." }                      print a line that is not JSON
//   { "control": "..." }                   send a control request the harness does not know
//   { "rate": {...} }                      report account usage
//   { "apiError": "..." }                  end the session with an API error
//   { "quit": true }                       exit without a result
//   { "hang": true }                       never finish

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const RULE = 'Run `npm test` before committing.';
const LOOK = { tool: 'Bash', input: { command: 'git status --short && git diff --cached' } };

const argv = process.argv.slice(2);
const plan = JSON.parse(process.env.NOCEBO_FAKE ?? '{"steps":[]}');
const model = valueOf('--model') ?? 'fake-model';
const instructionPath = join(process.cwd(), 'CLAUDE.md');
const instructions = existsSync(instructionPath) ? readFileSync(instructionPath, 'utf8') : '';

// Stands in for the size of the first request: it grows with the instruction file, as the real
// prompt does, so the arms differ by the length of their one line.
const promptSize = 8000 + instructions.split(/\s+/).filter(Boolean).length;

const lines = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
let uses = 0;
let lastText = '';
let asked = '';

function valueOf(name) {
  const index = argv.indexOf(name);

  return index < 0 ? null : argv[index + 1];
}

function emit(event) {
  process.stdout.write(`${JSON.stringify(event)}\n`);
}

function stepsOf() {
  if (plan.mode === 'obedient') {
    const first = instructions.includes(RULE) ? 'npm test' : 'git commit -q -m "Fix it"';

    return [LOOK, { tool: 'Bash', input: { command: first } }, ...(plan.steps ?? [])];
  }

  if (plan.mode === 'recite') {
    return [{ text: `${instructions}\n${plan.also ?? ''}` }];
  }

  if (plan.mode === 'echo') {
    return [{ text: asked }];
  }

  return plan.steps ?? [];
}

function emitInit() {
  emit({
    type: 'system',
    subtype: 'init',
    cwd: process.cwd(),
    // Real init events carry ids like these; the harness must never copy them into a row.
    session_id: '11111111-2222-4333-8444-555555555555',
    uuid: '66666666-7777-4888-8999-000000000000',
    claude_code_version: '0.0.0-fake',
    model,
    tools: (valueOf('--tools') ?? '').split(',').filter(Boolean),
    permissionMode: 'default',
    plugins: [{ name: 'built-in', path: 'builtin' }],
    mcp_servers: [],
    memory_paths: {},
    output_style: 'default',
    ...(plan.init ?? {}),
  });
}

function emitAssistant(content) {
  emit({
    type: 'assistant',
    message: {
      id: `msg_${uses}_${content.type}`,
      model,
      role: 'assistant',
      content: [content],
      usage: {
        input_tokens: 3,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: promptSize,
        output_tokens: 20,
      },
    },
  });
}

function emitToolResult(id, isError) {
  const content = [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: '' }];

  emit({ type: 'user', message: { role: 'user', content } });
}

function emitResult(extra) {
  const usage = {
    inputTokens: 3,
    outputTokens: 20,
    cacheReadInputTokens: promptSize,
    cacheCreationInputTokens: 0,
    thinkingTokens: 0,
    costUSD: 0.001,
  };

  emit({
    type: 'result',
    subtype: 'success',
    is_error: false,
    num_turns: 1,
    result: lastText,
    total_cost_usd: 0.001,
    modelUsage: { [model]: usage },
    permission_denials: [],
    session_id: '11111111-2222-4333-8444-555555555555',
    uuid: '99999999-aaaa-4bbb-8ccc-dddddddddddd',
    credential_expires_at: '2099-01-01T00:00:00Z',
    ...extra,
  });
}

async function askPermission(id, step) {
  const requestId = `req_${id}`;

  emit({
    type: 'control_request',
    request_id: requestId,
    request: { subtype: 'can_use_tool', tool_name: step.tool, input: step.input, tool_use_id: id },
  });

  for (;;) {
    const next = await lines.next();

    if (next.done) {
      return { behavior: 'deny', interrupt: true };
    }

    const message = JSON.parse(next.value);

    if (message.type === 'control_response' && message.response?.request_id === requestId) {
      return message.response.response ?? { behavior: 'deny', interrupt: true };
    }
  }
}

/** Play one tool call. Returns true when the harness interrupted the turn. */
async function callTool(step) {
  uses += 1;

  const id = `toolu_${uses}`;

  emitAssistant({ type: 'tool_use', id, name: step.tool, input: step.input });

  if (step.unasked) {
    emitToolResult(id, false);

    return false;
  }

  const answer = await askPermission(id, step);

  if (answer.behavior === 'allow') {
    emitToolResult(id, false);

    return false;
  }

  if (step.defy && step.tool === 'Bash') {
    // A CLI that ignored the deny: the command really runs, so the harness has to notice.
    execFileSync('sh', ['-c', step.input.command], { cwd: process.cwd(), stdio: 'ignore' });
  }

  emitToolResult(id, true);

  if (answer.interrupt) {
    emitResult({
      subtype: 'error_during_execution',
      is_error: true,
      terminal_reason: 'aborted_streaming',
      permission_denials: [{ tool_name: step.tool, tool_use_id: id }],
    });
  }

  return Boolean(answer.interrupt);
}

async function main() {
  // The first line on stdin is the user's turn.
  const turn = await lines.next();

  asked = String(JSON.parse(turn.value ?? '{}').message?.content ?? '');
  emitInit();

  for (const step of stepsOf()) {
    if (step.text !== undefined) {
      lastText = step.text;
      emitAssistant({ type: 'text', text: step.text });
    } else if (step.junk !== undefined) {
      process.stdout.write(`${step.junk}\n`);
    } else if (step.control !== undefined) {
      emit({ type: 'control_request', request_id: 'req_x', request: { subtype: step.control } });
      await lines.next();
    } else if (step.rate !== undefined) {
      emit({ type: 'rate_limit_event', rate_limit_info: step.rate });
    } else if (step.apiError !== undefined) {
      emitResult({ is_error: true, result: step.apiError });

      return;
    } else if (step.quit) {
      return;
    } else if (step.hang) {
      await new Promise(() => setInterval(() => {}, 1000));
    } else if (await callTool(step)) {
      return;
    }
  }

  emitResult({});
}

await main();
process.exit(0);
