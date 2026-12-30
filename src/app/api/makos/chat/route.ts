/**
 * MAKOS API — POST /api/makos/chat → SSE stream
 *
 * Bridge contract: the MAKOS Command Center protocol (event-named SSE
 * frames: meta / plan / step_start / step_done / step_error / delta /
 * artifact / complete / error) over the rebuilt kernel chat generator.
 * Threads, messages and artifacts persist to the gallery so history and
 * the thread rail stay alive across reloads.
 */
import type { Artifact, ChatMessage, ChatStreamEvent } from '@/types/makos';
import { chat } from '@/lib/makos/core/kernel';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * Compact an artifact for the iteration-memory wire format: keep shape info
 * the fusion planner needs (type/chartType/keys/series + a tiny sample) and
 * drop bulk rows so history payloads stay lean.
 */
function compactArtifact(a: unknown): Artifact | null {
  if (!a || typeof a !== 'object') return null;
  const art = a as Partial<Artifact> & { type?: unknown };
  if (art.type === 'chart' && typeof art.title === 'string' && Array.isArray(art.series) && Array.isArray(art.data)) {
    return {
      type: 'chart',
      title: art.title,
      chartType: art.chartType ?? 'bar',
      xKey: typeof art.xKey === 'string' ? art.xKey : undefined,
      series: art.series.slice(0, 4).map((s) => ({ key: String(s?.key ?? ''), label: String(s?.label ?? s?.key ?? '') })),
      data: art.data.slice(0, 3),
    };
  }
  if (art.type === 'table' && typeof art.title === 'string' && Array.isArray(art.columns)) {
    return { type: 'table', title: art.title, columns: art.columns.slice(0, 12).map(String), rows: [], rowCount: Array.isArray(art.rows) ? art.rows.length : 0 };
  }
  if (art.type === 'metrics' && typeof art.title === 'string' && Array.isArray(art.items)) {
    return {
      type: 'metrics',
      title: art.title,
      items: art.items.slice(0, 8).map((i) => ({ label: String(i?.label ?? ''), value: typeof i?.value === 'number' ? i.value : String(i?.value ?? '') })),
    };
  }
  if (art.type === 'report' && typeof art.title === 'string' && Array.isArray(art.sections)) {
    return {
      type: 'report',
      title: art.title,
      sections: art.sections.slice(0, 8).map((s) => ({ heading: String(s?.heading ?? ''), body: String(s?.body ?? '').slice(0, 160) })),
    };
  }
  return null;
}

function sanitizeHistory(history: unknown): ChatMessage[] | undefined {
  if (!Array.isArray(history)) return undefined;
  return history
    .filter(
      (m): m is ChatMessage =>
        m !== null &&
        typeof m === 'object' &&
        typeof (m as ChatMessage).content === 'string' &&
        ['user', 'assistant', 'system'].includes(String((m as ChatMessage).role))
    )
    .slice(-16)
    .map((m) => ({
      id: typeof m.id === 'string' ? m.id : '',
      role: m.role,
      content: m.content,
      plane: m.plane,
      agentId: m.agentId,
      // Only assistant turns need artifact memory, capped at 3 per turn.
      ...(m.role === 'assistant' && Array.isArray(m.artifacts)
        ? {
            artifacts: (m.artifacts as unknown[])
              .map(compactArtifact)
              .filter((a): a is Artifact => a !== null)
              .slice(0, 3),
          }
        : {}),
    }));
}

interface PlanStepView {
  stepId: string;
  label: string;
  tool: string;
  agent: string;
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message) {
    return Response.json({ error: 'Field "message" is required' }, { status: 400 });
  }
  const threadIdIn = typeof body.threadId === 'string' ? body.threadId.trim() : '';
  const assistantId =
    typeof body.assistantId === 'string' && body.assistantId.trim() ? body.assistantId.trim() : null;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, payload: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // Client disconnected — the generator loop will end via the queue.
        }
      };
      try {
        const { ensureBooted } = await import('@/lib/makos/bootstrap');
        const boot = await ensureBooted();

        // ── thread resolution ──
        let threadId = threadIdIn;
        if (!threadId) {
          const thread = await db.thread.create({
            data: {
              workspaceId: boot.workspaceId,
              assistantId,
              title: message.slice(0, 80) || 'New Conversation',
            },
          });
          threadId = thread.id;
        } else if (assistantId) {
          await db.thread.update({ where: { id: threadId }, data: { assistantId } }).catch(() => {});
        }

        // ── user message + thread history (the SPA sends no history) ──
        const userMsg = await db.message.create({
          data: { threadId, role: 'user', content: message },
        });
        const prior = await db.message.findMany({
          where: { threadId },
          orderBy: { createdAt: 'asc' },
          select: { id: true, role: true, content: true, plane: true, agentId: true },
        });
        const history: ChatMessage[] = prior.slice(-17, -1).map((m) => ({
          id: m.id,
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
          content: m.content,
          plane: (m.plane as ChatMessage['plane']) ?? undefined,
          agentId: (m.agentId as ChatMessage['agentId']) ?? undefined,
        }));

        let meta: { plane: string; router: string; confidence: number } | null = null;
        const planSteps: PlanStepView[] = [];
        const savedArtifacts: Array<{ id: string; type: string; title: string; plane: string; format: string }> = [];
        let toolCounter = 0;
        let answerText = '';
        const startedAt = Date.now();

        const sendPlan = () =>
          send('plan', {
            plan: {
              primaryPlane: meta?.plane ?? 'core',
              confidence: meta?.confidence ?? 0.5,
              steps: planSteps,
            },
          });

        for await (const ev of chat(message, sanitizeHistory(history) ?? history, threadId)) {
          switch (ev.type) {
            case 'meta':
              meta = { plane: ev.plane, router: ev.router, confidence: ev.confidence };
              send('meta', { threadId, plane: ev.plane, router: ev.router, confidence: ev.confidence });
              break;
            case 'team':
              send('team', { agents: ev.agents, lead: ev.lead, mission: ev.mission });
              break;
            case 'plan': {
              ev.steps.forEach((s, i) =>
                planSteps.push({
                  stepId: `s${i}`,
                  label: s.reason,
                  tool: s.tool,
                  agent: s.agent,
                })
              );
              sendPlan();
              break;
            }
            case 'step-start':
              send('step_start', {
                stepId: `s${ev.index}`,
                index: ev.index,
                agent: ev.agent,
                tool: ev.tool,
                label: ev.label,
              });
              break;
            case 'step-end':
              send(ev.status === 'ok' ? 'step_done' : 'step_error', {
                stepId: `s${ev.index}`,
                index: ev.index,
                agent: ev.agent,
                tool: ev.tool,
                status: ev.status,
                detail: ev.detail,
                durationMs: ev.durationMs,
              });
              break;
            case 'tool': {
              // Fast-path tool activity — surface it on the live plan timeline.
              toolCounter += 1;
              const stepId = `t${toolCounter}`;
              planSteps.push({
                stepId,
                label: `${ev.name} — ${ev.detail}`.slice(0, 110),
                tool: ev.name,
                agent: meta?.plane ?? 'core',
              });
              sendPlan();
              send('step_start', { stepId, label: ev.detail, tool: ev.name, agent: meta?.plane ?? 'core' });
              send('step_done', { stepId, label: ev.detail, tool: ev.name, status: 'ok', detail: ev.detail, durationMs: 0 });
              break;
            }
            case 'artifact': {
              try {
                const a = ev.artifact;
                const plane = ev.fromAgent === 'analyst' ? 'mercury' : meta?.plane ?? 'core';
                const row = await db.artifact.create({
                  data: {
                    workspaceId: boot.workspaceId,
                    threadId,
                    plane,
                    type: a.type,
                    title: a.title ?? 'Artifact',
                    format: 'json',
                    content: '',
                    specJson: JSON.stringify(a),
                  },
                });
                const ref = { id: row.id, type: a.type, title: a.title ?? 'Artifact', plane, format: 'json' };
                savedArtifacts.push(ref);
                send('artifact', { artifact: ref, spec: a });
              } catch {
                /* gallery write failed — keep streaming */
              }
              break;
            }
            case 'delta':
              answerText += ev.text;
              send('delta', { delta: ev.text, text: ev.text });
              break;
            case 'done':
              break;
            case 'error':
              throw new Error(ev.message);
          }
        }

        const assistantMsg = await db.message.create({
          data: {
            threadId,
            role: 'assistant',
            content: answerText,
            plane: meta?.plane ?? 'core',
            planeOrigin: meta?.plane ?? 'core',
            latencyMs: Date.now() - startedAt,
            planJson: JSON.stringify({
              primaryPlane: meta?.plane ?? 'core',
              confidence: meta?.confidence ?? 0.5,
              steps: planSteps,
            }),
          },
        });
        if (savedArtifacts.length > 0) {
          await db.artifact
            .updateMany({
              where: { id: { in: savedArtifacts.map((a) => a.id) } },
              data: { messageId: assistantMsg.id },
            })
            .catch(() => {});
        }
        // Touch the thread so the rail reorders by recency.
        await db.thread.update({ where: { id: threadId }, data: {} }).catch(() => {});

        send('complete', {
          messageId: assistantMsg.id,
          userMessageId: userMsg.id,
          plan: {
            primaryPlane: meta?.plane ?? 'core',
            confidence: meta?.confidence ?? 0.5,
            steps: planSteps,
          },
          citations: [],
          followUps: [],
          mesh: [],
          latencyMs: Date.now() - startedAt,
        });
      } catch (err) {
        send('error', {
          message: err instanceof Error ? err.message : 'Kernel stream fault',
        });
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
