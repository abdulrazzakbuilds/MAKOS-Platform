/**
 * HUMAIN API — POST /api/humain/chat → SSE stream of HumainStreamEvent
 *
 * One operator message in; the full autonomous agent turn streams back:
 * session, memory recall, iterations, working text, tool calls/results,
 * artifacts, todos, delegations, final answer, done.
 */
import { runHumainTurn } from '@/lib/humain/loop';
import '@/lib/humain/tools'; // registers the tool belt on load

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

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
  if (message.length > 16_000) {
    return Response.json({ error: 'Message too long (16k char cap)' }, { status: 400 });
  }
  const sessionId =
    typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim() : undefined;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          // Client disconnected — the generator will end on the next yield.
        }
      };
      try {
        for await (const event of runHumainTurn(message, sessionId)) {
          send(event);
        }
      } catch (err) {
        send({
          type: 'error',
          message: err instanceof Error ? err.message : 'HUMAIN stream faulted.',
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
