/**
 * MAKOS API - POST /api/makos/agents/run/stream → SSE stream of AgentStreamEvent
 * meta (runId) → stage (PLAN/EXECUTE/SYNTHESIZE lifecycle) → tool (per completed
 * step) → artifact (as built) → delta (streamed synthesis) → done (durationMs).
 */
import type { AgentStreamEvent } from '@/types/makos';
import { runAnalyst } from '@/lib/makos/agents/analyst';
import { runScientist } from '@/lib/makos/agents/scientist';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const agentId = typeof body.agentId === 'string' ? body.agentId : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const sessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : 'default';

  if (agentId !== 'analyst' && agentId !== 'scientist') {
    return Response.json({ error: 'agentId must be "analyst" or "scientist"' }, { status: 400 });
  }
  if (!message) {
    return Response.json({ error: 'Field "message" is required' }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: AgentStreamEvent): void => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          closed = true; // client disconnected
        }
      };

      try {
        const result =
          agentId === 'scientist'
            ? await runScientist(message, sessionId, { onEvent: send })
            : await runAnalyst(message, sessionId, { onEvent: send });
        send({ type: 'done', durationMs: result.durationMs });
      } catch (err) {
        console.error('[makos:agents/run/stream] failed:', err);
        send({ type: 'error', message: err instanceof Error ? err.message : 'Agent run failed' });
      } finally {
        closed = true;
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
