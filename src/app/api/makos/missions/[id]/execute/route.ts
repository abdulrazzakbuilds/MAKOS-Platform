/**
 * Mission execute API - POST runs the approved plan and streams progress as
 * SSE (mission_state, node_start, node_done, node_fail, summary events).
 * The response closes when the mission reaches verification/acceptance or
 * fails. Evidence is persisted durably as it is produced.
 */
import { executeMission } from '@/lib/makos/mission/executor';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {
          // client disconnected - generator ends on next yield
        }
      };
      try {
        for await (const event of executeMission(id)) {
          send(event);
        }
      } catch (err) {
        send({
          type: 'mission_state',
          state: 'failed',
          message: err instanceof Error ? err.message : 'execution fault',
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
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
