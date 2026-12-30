/**
 * HUMAIN — the agent turn loop.
 *
 * A faithful TypeScript port of the source agent's conversation loop: one
 * user message → an iteration loop of streamed model replies → tool-call
 * rounds parsed from the reply → observations appended → repeat until a
 * reply carries no tool call (the final answer) or the iteration budget is
 * exhausted (forced synthesis). Includes the self-improving tail: memory
 * curation nudges and autonomous skill creation after complex missions.
 *
 * Everything streams as HumainStreamEvent over the generator.
 */
import type {
  Artifact,
  HumainEvent,
  HumainStreamEvent,
  ToolCallRequest,
} from '@/types/humain';
import { chatStreamAsync, chatStream, chatJSON, type LlmMessage } from '@/lib/makos/core/llm';
import { buildSystemPrompt, gatherPromptContext } from './soul';
import {
  dispatchTool,
  parseToolCalls,
  renderToolCatalog,
  stripToolBlocks,
  HUMAIN_TOOLS,
} from './registry';
import { resetTodos, getTodos } from './tools';
import { ensureSession, persistUserMessage, persistAssistantMessage, recentTurns } from './sessions';
import { createSkill } from './skills';

/* --------------------------------- constants --------------------------------- */

export const MAX_ITERATIONS = 16;
const SUBAGENT_MAX_ITERATIONS = 8;
const OBSERVATION_CAP = 2800;
const EMPTY_RETRIES = 2;
const PROTOCOL_RETRIES = 3; // bounded retries for empty/unparseable replies
const MEMORY_NUDGE_ITERATION = 5;

/* --------------------------- stream tool-block filter ------------------------- */

/**
 * Strips <<<...>>> tool blocks (any dialect) from a live token stream so the
 * operator only sees working notes, never raw protocol. Holds back partial
 * markers at the tail until they resolve.
 */
export class ToolBlockFilter {
  private buf = '';
  private suppressing = false;

  feed(chunk: string): string {
    this.buf += chunk;
    let emittable = '';
    for (;;) {
      if (this.suppressing) {
        const close = this.buf.indexOf('>>>');
        if (close === -1) {
          this.buf = ''; // still inside the block — drop everything
          return emittable;
        }
        this.buf = this.buf.slice(close + 3);
        this.suppressing = false;
        continue;
      }
      const open = this.buf.indexOf('<<<');
      if (open >= 0) {
        emittable += this.buf.slice(0, open);
        this.buf = this.buf.slice(open + 3);
        this.suppressing = true;
        continue;
      }
      // Hold back a possible partial opener at the tail.
      const held = partialMarkerLength(this.buf);
      emittable += this.buf.slice(0, this.buf.length - held);
      this.buf = this.buf.slice(this.buf.length - held);
      return emittable;
    }
  }

  flush(): string {
    if (this.suppressing) {
      this.buf = '';
      return '';
    }
    const out = this.buf;
    this.buf = '';
    return out;
  }
}

function partialMarkerLength(text: string): number {
  const marker = '<<<';
  for (let len = Math.min(marker.length - 1, text.length); len > 0; len--) {
    if (text.endsWith(marker.slice(0, len))) return len;
  }
  return 0;
}

/* --------------------------------- the loop ---------------------------------- */

export interface HumainRunResult {
  sessionId: string;
  answer: string;
  llmCalls: number;
  toolCalls: number;
  durationMs: number;
  events: HumainEvent[];
  artifacts: Artifact[];
}

/**
 * Run the HUMAIN loop for one operator message. Streams every beat as
 * HumainStreamEvent; persists the exchange; returns the run result.
 */
export async function* runHumainTurn(
  message: string,
  sessionId?: string
): AsyncGenerator<HumainStreamEvent> {
  const started = Date.now();
  const events: HumainEvent[] = [];
  const artifacts: Artifact[] = [];
  const usedTools = new Set<string>();
  let llmCalls = 0;
  let toolCallCount = 0;
  let memoryOps = 0;
  let skillManaged = false;
  let memoryNudged = false;

  try {
    /* ── 0. session + context warm-up ── */
    const session = await ensureSession(sessionId, message);
    yield { type: 'session', sessionId: session.id, title: session.title };
    await persistUserMessage(session.id, message);

    resetTodos();
    const context = await gatherPromptContext(message, [], session.id);
    if (context.memories.length > 0 || context.userNotes.length > 0) {
      yield {
        type: 'memory_recall',
        memories: [...context.userNotes, ...context.memories].slice(0, 8).map((m) => m.content),
      };
    }

    const system = buildSystemPrompt(context, renderToolCatalog());
    const convo: LlmMessage[] = [
      { role: 'system', content: system },
      ...(await recentTurns(session.id, 10)),
      { role: 'user', content: message },
    ];

    /* ── 1. the iteration loop ── */
    let finalText: string | null = null;
    let iteration = 0;
    let lastTodosJson = '[]';
    let protocolRetries = 0;

    while (iteration < MAX_ITERATIONS && finalText === null) {
      iteration += 1;
      yield { type: 'iteration_start', iteration, max: MAX_ITERATIONS };

      // Stream the model reply live, stripping tool blocks from the feed.
      const filter = new ToolBlockFilter();
      let raw = '';
      for (let attempt = 0; attempt <= EMPTY_RETRIES; attempt++) {
        raw = '';
        let gotText = false;
        try {
          for await (const delta of chatStreamAsync([...convo])) {
            raw += delta;
            gotText = true;
            const visible = filter.feed(delta);
            if (visible) yield { type: 'delta', text: visible };
          }
        } catch (err) {
          console.error('[humain] stream failed:', err instanceof Error ? err.message : err);
        }
        llmCalls += 1;
        if (raw.trim().length > 0) break;
        // Empty-response guard: nudge and retry without consuming the iteration.
        convo.push({ role: 'user', content: '[System] Your previous reply was empty. Reply again now.' });
      }
      const tailVisible = filter.flush();
      if (tailVisible) yield { type: 'delta', text: tailVisible };

      const calls = parseToolCalls(raw);

      /* ── final answer path: no tool calls ── */
      if (calls.length === 0) {
        const clean = stripToolBlocks(raw).trim();
        // Residual protocol suspicion: the reply tried to call tools but nothing
        // parsed (unknown tool id or fully malformed block) — retry, don't leak.
        const suspicious = /<<<|>>>/.test(raw);
        if (clean.length > 0 && !suspicious) {
          finalText = clean;
          yield { type: 'final_start' };
          for (const chunk of typeOut(clean)) yield { type: 'final_delta', text: chunk };
          break;
        }
        // Empty, unparseable-only, or protocol-suspect reply — bounded protocol retry.
        protocolRetries += 1;
        if (protocolRetries > PROTOCOL_RETRIES) {
          if (clean.length > 0) {
            finalText = clean; // salvage the clean text rather than failing
            yield { type: 'final_start' };
            for (const chunk of typeOut(clean)) yield { type: 'final_delta', text: chunk };
            break;
          }
          yield {
            type: 'error',
            message:
              'The model link is rate-limited or returning empty replies — the mission was paused. ' +
              'Nothing was lost; ask again in a moment.',
          };
          finalText =
            'I hit a model-link fault (rate limit) mid-mission and paused here. ' +
            'Ask me to continue in a moment — everything observed so far is preserved in the timeline above.';
          break;
        }
        convo.push({ role: 'user', content: '[System] Your previous reply contained a malformed tool block. Re-emit the tool call in the exact format <<<TOOL\\n{"name": "tool_id", "args": {...}}\\nTOOL>>> — the opener must be <<<TOOL (not <<<tool_name), the JSON body carries "name" and "args", and the closer is TOOL>>>. Or reply with your final answer as plain text.' });
        iteration -= 1; // do not charge the budget for protocol retries
        continue;
      }

      /* ── tool round ── */
      convo.push({ role: 'assistant', content: raw.slice(0, 12_000) });

      // Emit tool_call events and fire execution (parallel, ordered results).
      const executions = calls.map((call) => ({ call, promise: dispatchTool(call) }));
      const resultLines: string[] = [];

      for (const { call, promise } of executions) {
        yield { type: 'tool_call', callId: call.callId, name: call.name, args: call.args };
        events.push({ kind: 'tool_call', callId: call.callId, name: call.name, args: call.args });
        toolCallCount += 1;
        usedTools.add(call.name);

        // Delegation events around delegate_task rounds.
        if (call.name === 'delegate_task') {
          const goals = delegationGoals(call.args);
          for (const goal of goals) {
            yield { type: 'delegation', goal, status: 'running' };
          }
        }

        const t0 = Date.now();
        const outcome = await promise;
        const durationMs = Date.now() - t0;

        yield {
          type: 'tool_result',
          callId: call.callId,
          name: call.name,
          ok: outcome.ok,
          result: outcome.summary.length > 600 ? `${outcome.summary.slice(0, 600)}…` : outcome.summary,
          durationMs,
        };
        events.push({
          kind: 'tool_result',
          callId: call.callId,
          name: call.name,
          ok: outcome.ok,
          result: outcome.summary.length > 800 ? `${outcome.summary.slice(0, 800)}…` : outcome.summary,
          durationMs,
        });
        if (outcome.artifacts) {
          for (const art of outcome.artifacts) {
            artifacts.push(art);
            yield { type: 'artifact', artifact: art };
          }
        }

        // Side-channel events for memory / skills / delegations.
        if (call.name === 'memory' && outcome.ok) {
          memoryOps += 1;
          yield { type: 'memory_op', action: 'saved', target: 'memory', content: firstLine(outcome.summary) };
        }
        if (call.name === 'skill_view' && outcome.ok) {
          void trackSkillUse(call.args);
        }
        if (call.name === 'skill_manage' && outcome.ok) {
          skillManaged = true;
          const name = typeof call.args.name === 'string' ? call.args.name : 'skill';
          yield { type: 'skill', action: 'created', name };
        }
        if (call.name === 'delegate_task') {
          const goals = delegationGoals(call.args);
          for (const goal of goals) {
            yield {
              type: 'delegation',
              goal,
              status: outcome.ok ? 'succeeded' : 'failed',
              result: outcome.summary.slice(0, 300),
            };
          }
        }

        resultLines.push(
          `[${call.name}] ${outcome.ok ? 'ok' : 'error'} — ${truncate(outcome.summary, OBSERVATION_CAP)}`
        );
      }

      // Plan updates surface as todo events.
      const todosNow = getTodos();
      const todosJson = JSON.stringify(todosNow);
      if (todosJson !== lastTodosJson) {
        lastTodosJson = todosJson;
        if (todosNow.length > 0) {
          yield { type: 'todo', todos: todosNow };
          events.push({ kind: 'todo', todos: todosNow });
        }
      }

      // Observations back into the conversation.
      convo.push({
        role: 'user',
        content: `TOOL RESULTS (round ${iteration}):\n${resultLines.join('\n\n')}`,
      });

      // Memory curation nudge — once, when a complex mission hasn't persisted anything.
      if (
        !memoryNudged &&
        iteration >= MEMORY_NUDGE_ITERATION &&
        usedTools.size >= 3 &&
        memoryOps === 0
      ) {
        memoryNudged = true;
        convo.push({
          role: 'user',
          content:
            '[System nudge] Durable facts or operator preferences may have emerged during this mission. ' +
            'If so, persist them now with the memory tool; otherwise continue.',
        });
      }

      // Budget nearly exhausted → force synthesis next round.
      if (iteration === MAX_ITERATIONS - 1) {
        convo.push({
          role: 'user',
          content:
            '[System] Iteration budget nearly exhausted. On the next reply, give your FINAL ANSWER (no tool calls) ' +
            'synthesized from all evidence gathered above.',
        });
      }
    }

    /* ── 2. forced synthesis if the budget ran out (or protocol failure) ── */
    if (finalText === null) {
      convo.push({
        role: 'user',
        content:
          '[System] Budget exhausted. Reply NOW with your final answer only — no tool calls.',
      });
      const raw = await chatStream(convo, () => undefined);
      llmCalls += 1;
      const clean = stripToolBlocks(raw).trim();
      finalText = clean || 'I worked through the mission but could not assemble a final answer in the available iterations. The full tool timeline is preserved above.';
      yield { type: 'final_start' };
      for (const chunk of typeOut(finalText)) yield { type: 'final_delta', text: chunk };
    }

    /* ── 3. autonomous skill creation after complex missions ── */
    if (usedTools.size >= 3 && !skillManaged) {
      try {
        const proposal = await chatJSON<{ name?: string; description?: string; steps?: string[] }>(
          [
            {
              role: 'system',
              content: 'You distill completed agent missions into reusable procedures. Return JSON only.',
            },
            {
              role: 'user',
              content:
                `Mission: ${truncate(message, 500)}\nTools used in order: ${Array.from(usedTools).join(' → ')}\n` +
                `Turn the successful strategy into a reusable skill. JSON: {"name": "Title Case Name", ` +
                `"description": "one line trigger description", "steps": ["...", "..."]} — 3-6 concrete steps.`,
            },
          ],
          { maxAttempts: 1 }
        );
        llmCalls += 1;
        if (proposal?.name && Array.isArray(proposal.steps) && proposal.steps.length >= 2) {
          await createSkill({
            name: proposal.name.slice(0, 64),
            description: (proposal.description ?? '').slice(0, 300),
            steps: proposal.steps.map(String).slice(0, 12),
            tools: Array.from(usedTools),
            origin: 'self',
          });
          yield { type: 'skill', action: 'created', name: proposal.name.slice(0, 64) };
        }
      } catch {
        // Skill synthesis is opportunistic — never fails the mission.
      }
    }

    /* ── 4. persist ── */
    const durationMs = Date.now() - started;
    let messageId = '';
    try {
      messageId = await persistAssistantMessage({
        sessionId: session.id,
        content: finalText.slice(0, 24_000),
        events,
        artifacts,
        llmCalls,
        toolCalls: toolCallCount,
        durationMs,
      });
    } catch (err) {
      console.error('[humain] persist failed:', err instanceof Error ? err.message : err);
    }

    yield {
      type: 'done',
      messageId,
      llmCalls,
      toolCalls: toolCallCount,
      durationMs,
    };
  } catch (err) {
    console.error('[humain] run failed:', err instanceof Error ? err.message : err);
    yield {
      type: 'error',
      message: err instanceof Error ? err.message : 'HUMAIN hit an unexpected fault.',
    };
  }
}

/* --------------------------------- subagents --------------------------------- */

const SUBAGENT_EXCLUDED = new Set(['memory', 'skill_manage', 'delegate_task', 'session_search', 'todo_list']);

export interface SubagentResult {
  status: 'succeeded' | 'failed';
  result: string;
  iterations: number;
  durationMs: number;
}

/** Render the catalog minus the subagent-excluded lane. */
function subagentCatalog(): string {
  const names = Object.keys(HUMAIN_TOOLS).filter((n) => !SUBAGENT_EXCLUDED.has(n) && !HUMAIN_TOOLS[n].mainOnly);
  return names
    .map((name) => `- ${name} — ${HUMAIN_TOOLS[name].description} | args: ${HUMAIN_TOOLS[name].schema}`)
    .join('\n');
}

/**
 * Run an isolated subagent loop for one goal (spawned by delegate_task).
 * Own conversation, restricted tools, smaller budget, self-contained result.
 */
export async function runSubagent(goal: string, context?: string): Promise<SubagentResult> {
  const started = Date.now();
  let iterations = 0;
  try {
    const context_ = await gatherPromptContext(goal, [], 'subagent', {
      goal,
      restrictions: ['no memory writes', 'no skill management', 'no further delegation'],
    });
    const system = buildSystemPrompt(context_, subagentCatalog());
    const convo: LlmMessage[] = [
      { role: 'system', content: system },
      {
        role: 'user',
        content: `GOAL: ${goal}${context ? `\n\nCONTEXT:\n${context}` : ''}`,
      },
    ];

    let finalText: string | null = null;
    while (iterations < SUBAGENT_MAX_ITERATIONS && finalText === null) {
      iterations += 1;
      let raw = '';
      for (let attempt = 0; attempt <= EMPTY_RETRIES; attempt++) {
        raw = await chatStream([...convo], () => undefined);
        if (raw.trim().length > 0) break;
        convo.push({ role: 'user', content: '[System] Your previous reply was empty. Reply again now.' });
      }
      const calls = parseToolCalls(raw);
      if (calls.length === 0) {
        finalText = stripToolBlocks(raw).trim();
        break;
      }
      convo.push({ role: 'assistant', content: raw.slice(0, 12_000) });
      const resultLines: string[] = [];
      const outcomes = await Promise.all(calls.map((call) => dispatchTool(call)));
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        const outcome = outcomes[i];
        resultLines.push(`[${call.name}] ${outcome.ok ? 'ok' : 'error'} — ${truncate(outcome.summary, 2200)}`);
      }
      convo.push({
        role: 'user',
        content: `TOOL RESULTS (round ${iterations}):\n${resultLines.join('\n\n')}`,
      });
      if (iterations === SUBAGENT_MAX_ITERATIONS - 1) {
        convo.push({
          role: 'user',
          content: '[System] Budget nearly exhausted — give your final self-contained result next reply.',
        });
      }
    }

    if (finalText === null) {
      convo.push({ role: 'user', content: '[System] Budget exhausted. Final answer now.' });
      const raw = await chatStream(convo, () => undefined);
      finalText = stripToolBlocks(raw).trim() || '(subagent returned no result)';
    }

    return {
      status: 'succeeded',
      result: finalText.slice(0, 6000),
      iterations,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      status: 'failed',
      result: err instanceof Error ? err.message : String(err),
      iterations,
      durationMs: Date.now() - started,
    };
  }
}

/* ---------------------------------- helpers ----------------------------------- */

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function firstLine(text: string): string {
  return text.split('\n').find((l) => l.trim().length > 0)?.slice(0, 200) ?? '';
}

function delegationGoals(args: Record<string, unknown>): string[] {
  const raw = args.tasks;
  const tasks = Array.isArray(raw) ? raw : [raw];
  return tasks
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .map((t) => String(t.goal ?? '').slice(0, 200))
    .filter((g) => g.length > 0)
    .slice(0, 3);
}

/** Word-level typing chunks for the final answer stream. */
function* typeOut(text: string): Generator<string> {
  const words = text.split(/(\s+)/);
  let buf = '';
  for (const w of words) {
    buf += w;
    if (buf.length >= 8) {
      yield buf;
      buf = '';
    }
  }
  if (buf) yield buf;
}

async function trackSkillUse(args: Record<string, unknown>): Promise<void> {
  try {
    const { bumpSkillUsage } = await import('./skills');
    if (typeof args.name === 'string') await bumpSkillUsage(args.name);
  } catch {
    /* telemetry only */
  }
}

/* ---------------------------------- helpers ----------------------------------- */
