/**
 * HUMAIN runtime — the master agent's reasoning loop.
 * Protocol: interleaved THOUGHT → ACTION → OBSERVATION turns, streamed live
 * over SSE, with a self-improving tail: memory curation nudges and autonomous
 * skill creation after complex missions. Powered by the Z.ai GLM model.
 *
 * LLM budget per run: ≤ 7 calls (6 reasoning turns + 1 forced synthesis),
 * each turn may execute up to 2 tool actions.
 */
import { db } from '@/lib/db';
import type {
  Artifact,
  ChatMessage,
  ChatStreamEvent,
  HumainStep,
  ToolTrace,
} from '@/types/makos';
import { chatJSON, chatStream, type LlmMessage } from '@/lib/makos/core/llm';
import { chunkAnswer } from '@/lib/makos/agents/runtime';
import { humainToolCatalog, HUMAIN_TOOLS } from './tools';
import { fleetDigest } from './fleet';
import { memoryDigest, recallMemories, saveMemory, saveSkill, skillDigest } from './memory';
import { datasetDigest } from './tools';

export const MAX_TURNS = 6;
const OBSERVATION_CAP = 2600;
const HISTORY_TURNS = 8;

/* --------------------------------- persona ---------------------------------- */

function systemPrompt(
  context: { datasets: string; fleet: string; memories: string; skills: string }
): string {
  return (
    'You are HUMAIN — the master autonomous agent of the MAKOS platform by MARZ, an enterprise AI ' +
    'fleet operating system serving 50 AI-company tenants. You are the single front door: the operator ' +
    'talks to you in natural language and you get things done across the entire kernel.\n\n' +
    'YOUR POWERS (tools you may call):\n' + humainToolCatalog() + '\n\n' +
    'YOU COMMAND SPECIALIST SUB-AGENTS: dispatch_agent delegates complete missions to ATLAS ' +
    '(AI Analyst — PowerBI-class dashboards and visualization) and NOVA (AI Scientist — full data ' +
    'mining and statistics). Prefer dispatching them for deep end-to-end analysis; do the fast, ' +
    'surgical lookups yourself.\n\n' +
    'OPERATING DOCTRINE:\n' +
    '1. Reason step by step. Each turn: ONE concise thought (≤2 sentences), then 0-2 tool actions, ' +
    'or a final answer when the mission is complete.\n' +
    '2. Ground everything in tool evidence — never invent numbers, names or URLs. Cite which tool ' +
    'produced each key fact.\n' +
    '3. Build and update proactively: when asked to create/fix/improve things, use the tools that ' +
    'write (knowledge_add, memory_save, skill_create, run_task) and confirm what changed.\n' +
    '4. Visualize in depth: for any data answer worth seeing, call create_visualization or ' +
    'build_dashboard so artifacts render in the conversation.\n' +
    '5. Persist what matters: save durable facts/preferences with memory_save; after complex ' +
    'multi-step missions, propose a reusable skill with skill_create.\n' +
    '6. Final answers: lead with the number/verdict, then drivers, then one concrete next step. ' +
    'Markdown-lite (bold, bullets). ≤200 words unless the operator asks for depth.\n' +
    '7. Tool outputs may truncate long lists — page through with filter args instead of repeating ' +
    'identical calls; move on once you have enough evidence to answer.\n\n' +
    'STRICT RESPONSE PROTOCOL — every reply MUST be a single JSON object, nothing else:\n' +
    '{"thought": "your reasoning this turn", ' +
    '"actions": [{"tool": "tool_id", "args": {...}}], ' +
    '"memory_to_save": "one durable fact worth remembering (optional, omit usually)", ' +
    '"final": "complete final answer to the operator (include ONLY when done — omit while acting)"}\n' +
    'Return at most 2 actions per turn. "actions" may be [] when you can already answer.\n\n' +
    'LIVE KERNEL CONTEXT:\n' +
    `DATASETS:\n${context.datasets}\n\n` +
    `FLEET:\n${context.fleet}\n\n` +
    `LONG-TERM MEMORY:\n${context.memories}\n\n` +
    `SKILLS:\n${context.skills}\n`
  );
}

/* ------------------------------ session helpers ------------------------------ */

export async function ensureSession(
  sessionId: string | undefined,
  firstMessage: string
): Promise<{ id: string; title: string; created: boolean }> {
  if (sessionId) {
    const existing = await db.humainSession.findUnique({ where: { id: sessionId } });
    if (existing) return { id: existing.id, title: existing.title, created: false };
  }
  const title = firstMessage.slice(0, 60) || 'New mission';
  const created = await db.humainSession.create({
    data: { title, topic: title.slice(0, 80) },
  });
  return { id: created.id, title, created: true };
}

async function sessionHistory(sessionId: string): Promise<LlmMessage[]> {
  const rows = await db.humainMessage.findMany({
    where: { sessionId, role: { in: ['user', 'assistant'] } },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_TURNS,
    select: { role: true, content: true },
  });
  return rows
    .reverse()
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content.slice(0, 1200) }));
}

/* --------------------------------- the loop --------------------------------- */

interface TurnPlan {
  thought?: string;
  actions?: { tool?: string; args?: Record<string, unknown> }[];
  memory_to_save?: string;
  final?: string;
}

function coercePlan(raw: unknown): TurnPlan {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const plan: TurnPlan = {};
  if (typeof obj.thought === 'string') plan.thought = obj.thought;
  if (typeof obj.memory_to_save === 'string' && obj.memory_to_save.trim()) {
    plan.memory_to_save = obj.memory_to_save;
  }
  if (typeof obj.final === 'string' && obj.final.trim()) plan.final = obj.final;
  if (Array.isArray(obj.actions)) {
    plan.actions = obj.actions
      .filter((a): a is Record<string, unknown> => !!a && typeof a === 'object')
      .slice(0, 2)
      .map((a) => ({
        tool: typeof a.tool === 'string' ? a.tool : undefined,
        args: (a.args && typeof a.args === 'object' ? a.args : {}) as Record<string, unknown>,
      }));
  }
  return plan;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** Push-pull queue bridging streaming callbacks into the async generator. */
class DeltaQueue {
  private items: string[] = [];
  private waiter: (() => void) | null = null;
  private closed = false;

  push(text: string): void {
    this.items.push(text);
    const w = this.waiter;
    this.waiter = null;
    w?.();
  }

  close(): void {
    this.closed = true;
    const w = this.waiter;
    this.waiter = null;
    w?.();
  }

  async *drain(): AsyncGenerator<string> {
    for (;;) {
      while (this.items.length > 0) yield this.items.shift() as string;
      if (this.closed) return;
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
      });
    }
  }
}

/**
 * Run the HUMAIN loop for one operator message. Streams ChatStreamEvent
 * (humain_* + artifact + delta + done) and persists the exchange.
 */
export async function* runHumain(
  message: string,
  history?: ChatMessage[],
  sessionId?: string
): AsyncGenerator<ChatStreamEvent> {
  const started = Date.now();
  const steps: HumainStep[] = [];
  const artifacts: Artifact[] = [];
  const toolTraces: ToolTrace[] = [];
  let answer = '';
  let llmCalls = 0;

  try {
    /* ── 0. session + context warm-up ── */
    const session = await ensureSession(sessionId, message);
    yield { type: 'humain_session', sessionId: session.id, title: session.title };

    await db.humainMessage.create({
      data: { sessionId: session.id, role: 'user', content: message.slice(0, 8000) },
    });

    // Lexical memory recall — the agent remembers without an LLM call.
    const recalled = await recallMemories(message, 4);
    if (recalled.length > 0) {
      yield {
        type: 'humain_memory',
        action: 'recalled',
        content: recalled.map((m) => m.content).join(' | ').slice(0, 400),
      };
    }

    const [datasets, fleet, memories, skills] = await Promise.all([
      datasetDigest().catch(() => '(unavailable)'),
      fleetDigest().catch(() => '(unavailable)'),
      memoryDigest().catch(() => '(unavailable)'),
      skillDigest().catch(() => '(unavailable)'),
    ]);
    const recalledBlock =
      recalled.length > 0
        ? `\nRECALLED FOR THIS TURN:\n${recalled.map((m) => `- ${m.content}`).join('\n')}`
        : '';
    const system = systemPrompt({ datasets, fleet, memories, skills }) + recalledBlock;

    const convo: LlmMessage[] = [
      { role: 'system', content: system },
      ...(await sessionHistory(session.id)),
      { role: 'user', content: message },
    ];

    /* ── 1. reasoning turns ── */
    let turn = 0;
    let finalText: string | null = null;

    while (turn < MAX_TURNS && finalText === null) {
      turn += 1;
      const planRaw = await chatJSON<TurnPlan>(convo, { maxAttempts: 1 });
      llmCalls += 1;
      const plan = coercePlan(planRaw);

      if (plan.thought) {
        steps.push({ kind: 'thought', step: turn, text: plan.thought });
        yield { type: 'humain_thought', step: turn, text: plan.thought };
      }

      // Curated memory persistence (the agent's own curation instinct).
      if (plan.memory_to_save) {
        await saveMemory({
          content: plan.memory_to_save.slice(0, 400),
          scope: 'mission',
          kind: 'insight',
          importance: 0.6,
        }).catch(() => undefined);
        yield { type: 'humain_memory', action: 'saved', content: plan.memory_to_save.slice(0, 300) };
      }

      const actions = plan.actions ?? [];
      if (actions.length > 0) {
        for (const action of actions) {
          const toolId = (action.tool ?? '').trim();
          const tool = HUMAIN_TOOLS[toolId];
          const label = JSON.stringify(action.args ?? {}).slice(0, 160);
          if (!tool) {
            steps.push({
              kind: 'observation',
              step: turn,
              tool: toolId,
              text: `Unknown tool "${toolId}"`,
              ok: false,
            });
            yield {
              type: 'humain_result',
              step: turn,
              tool: toolId,
              ok: false,
              detail: `unknown tool`,
              durationMs: 0,
            };
            continue;
          }
          steps.push({ kind: 'action', step: turn, tool: toolId, text: label });
          yield { type: 'humain_action', step: turn, tool: toolId, label, args: action.args ?? {} };

          const t0 = Date.now();
          try {
            const out = await tool.run(action.args ?? {});
            const durationMs = Date.now() - t0;
            const detail = truncate(out.summary, 400);
            steps.push({
              kind: 'observation',
              step: turn,
              tool: toolId,
              text: truncate(out.summary, 600),
              ok: true,
              durationMs,
            });
            toolTraces.push({ name: toolId, detail: truncate(out.summary, 160), durationMs });
            yield { type: 'humain_result', step: turn, tool: toolId, ok: true, detail, durationMs };
            if (Array.isArray(out.artifacts)) {
              for (const art of out.artifacts) {
                artifacts.push(art);
                yield { type: 'artifact', artifact: art };
              }
            }
            convo.push({
              role: 'assistant',
              content: JSON.stringify({
                thought: plan.thought ?? '',
                actions: [action],
              }),
            });
            convo.push({
              role: 'user',
              content: `TOOL RESULT (${toolId}, ${durationMs}ms):\n${truncate(out.summary, OBSERVATION_CAP)}`,
            });
          } catch (err) {
            const durationMs = Date.now() - t0;
            const detail = `error: ${err instanceof Error ? err.message : String(err)}`;
            steps.push({ kind: 'observation', step: turn, tool: toolId, text: detail, ok: false, durationMs });
            yield { type: 'humain_result', step: turn, tool: toolId, ok: false, detail, durationMs };
            convo.push({ role: 'user', content: `TOOL RESULT (${toolId}): ${detail}` });
          }
        }
      }

      if (plan.final) {
        finalText = plan.final;
      } else if (turn === MAX_TURNS) {
        // Budget exhausted — force a synthesis from gathered evidence.
        convo.push({
          role: 'user',
          content:
            'Turn budget exhausted. Synthesize the final answer now from all tool evidence above. ' +
            'Return the JSON with "final" set.',
        });
        const synth = await chatJSON<TurnPlan>(convo, { maxAttempts: 1 });
        llmCalls += 1;
        finalText = coercePlan(synth).final ?? '';
      } else {
        convo.push({
          role: 'user',
          content: 'Continue. Reply with the next JSON turn (thought + actions, or final).',
        });
      }
    }

    /* ── 2. final answer (streamed) ── */
    yield { type: 'humain_final' };
    if (finalText) {
      // Streamed token-by-token for the real-time console feel.
      const queue = new DeltaQueue();
      let streamed = '';
      const chained = chatStream(
        [
          {
            role: 'system',
            content:
              'You are HUMAIN giving its final answer to the operator. Reproduce and lightly polish ' +
              'this answer (keep every number and citation intact, keep it under 220 words). Output ' +
              'ONLY the answer text.',
          },
          { role: 'user', content: finalText },
        ],
        (d) => {
          streamed += d;
          answer += d;
          queue.push(d);
        }
      ).finally(() => queue.close());
      for await (const delta of queue.drain()) yield { type: 'delta', text: delta };
      await chained;
      llmCalls += 1;
      if (!streamed) {
        answer = finalText;
        for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
      }
    } else {
      answer =
        'I worked through the mission but could not assemble a final answer — the model link was ' +
        'interrupted. Everything I observed is preserved in the reasoning timeline above.';
      for (const chunk of chunkAnswer(answer)) yield { type: 'delta', text: chunk };
    }

    /* ── 3. self-improvement: autonomous skill creation after complex missions ── */
    const usedTools = toolTraces.map((t) => t.name);
    const uniqueTools = Array.from(new Set(usedTools));
    if (uniqueTools.length >= 3) {
      try {
        const skill = await chatJSON<{
          name?: string; description?: string; steps?: string[];
        }>(
          [
            {
              role: 'system',
              content:
                'You distill completed agent missions into reusable procedures. Return JSON only.',
            },
            {
              role: 'user',
              content:
                `Mission: ${truncate(message, 400)}\nTools used in order: ${uniqueTools.join(' → ')}\n` +
                `Turn the successful strategy into a reusable skill. JSON: {"name": "Title Case Name", ` +
                `"description": "one line", "steps": ["step 1", "...", "step N"]} — 3-6 concrete steps.`,
            },
          ],
          { maxAttempts: 1 }
        );
        llmCalls += 1;
        if (skill?.name && Array.isArray(skill.steps) && skill.steps.length >= 2) {
          const saved = await saveSkill({
            name: skill.name.slice(0, 60),
            description: (skill.description ?? '').slice(0, 300),
            steps: skill.steps.map(String).slice(0, 8),
            tools: uniqueTools,
            origin: 'self',
          });
          yield {
            type: 'humain_skill',
            action: 'created',
            name: saved.name,
            description: saved.description,
          };
        }
      } catch {
        // Skill synthesis is opportunistic — never fails the mission.
      }
    }

    /* ── 4. persist ── */
    const durationMs = Date.now() - started;
    let messageId: string | undefined;
    try {
      const saved = await db.humainMessage.create({
        data: {
          sessionId: session.id,
          role: 'assistant',
          content: answer.slice(0, 8000),
          stepsJson: JSON.stringify(steps).slice(0, 24_000),
          artifactsJson: JSON.stringify(artifacts).slice(0, 60_000),
          toolCallsJson: JSON.stringify(toolTraces).slice(0, 8000),
          llmCalls,
          durationMs,
        },
      });
      messageId = saved.id;
      await db.humainSession.update({
        where: { id: session.id },
        data: { updatedAt: new Date() },
      });
    } catch (err) {
      console.error('[makos:humain] persist failed:', err instanceof Error ? err.message : err);
    }

    yield { type: 'done', messageId, usage: {} };
  } catch (err) {
    console.error('[makos:humain] run failed:', err instanceof Error ? err.message : err);
    yield {
      type: 'error',
      message: err instanceof Error ? err.message : 'HUMAIN hit an unexpected fault.',
    };
  }
}

/* ------------------------------- session views ------------------------------- */

export async function listSessionSummaries() {
  const sessions = await db.humainSession.findMany({
    orderBy: { updatedAt: 'desc' },
    take: 40,
  });
  const counts = await Promise.all(
    sessions.map((s) =>
      db.humainMessage
        .count({ where: { sessionId: s.id, role: { in: ['user', 'assistant'] } } })
        .catch(() => 0)
    )
  );
  return sessions.map((s, i) => ({
    id: s.id,
    title: s.title,
    topic: s.topic,
    messageCount: counts[i],
    updatedAt: s.updatedAt.toISOString(),
  }));
}

export async function getSessionDetail(id: string) {
  const session = await db.humainSession.findUnique({ where: { id } });
  if (!session) return null;
  const messages = await db.humainMessage.findMany({
    where: { sessionId: id },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  return {
    id: session.id,
    title: session.title,
    topic: session.topic,
    messages: messages.map((m) => {
      let steps: HumainStep[] = [];
      let artifacts: Artifact[] = [];
      try {
        const s = JSON.parse(m.stepsJson) as unknown;
        if (Array.isArray(s)) steps = s as HumainStep[];
      } catch { /* empty */ }
      try {
        const a = JSON.parse(m.artifactsJson) as unknown;
        if (Array.isArray(a)) artifacts = a as Artifact[];
      } catch { /* empty */ }
      return {
        id: m.id,
        role: (m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user') as
          | 'user' | 'assistant' | 'system',
        content: m.content,
        steps,
        artifacts,
        llmCalls: m.llmCalls,
        durationMs: m.durationMs,
        createdAt: m.createdAt.toISOString(),
      };
    }),
    createdAt: session.createdAt.toISOString(),
    updatedAt: session.updatedAt.toISOString(),
  };
}
