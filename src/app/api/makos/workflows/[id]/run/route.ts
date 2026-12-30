// ═══════════════════════════════════════════════════════════════════════════
// MAKOS workflows/[id]/run — Execute an AWEL DAG with live SSE node states.
// ═══════════════════════════════════════════════════════════════════════════

import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { ensureBooted } from '@/lib/makos/bootstrap';
import { readJson, sseStream } from '@/lib/makos/api-helpers';
import { mercuryEngine } from '@/lib/makos/mercury/engine';
import type { AwelRunState } from '@/lib/makos/core/types';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await readJson(req); // drain body
  const boot = await ensureBooted();

  const workflow = await db.workflow.findUnique({ where: { id } });
  if (!workflow) {
    return new Response(JSON.stringify({ ok: false, error: 'Workflow not found.' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }
  const dag = JSON.parse(workflow.dagJson);
  const run = await db.workflowRun.create({
    data: { workflowId: workflow.id, status: 'running', threadId: null },
  });

  const { response, send, close } = sseStream();
  send('meta', { runId: run.id, workflowId: workflow.id, name: workflow.name });

  (async () => {
    const t0 = Date.now();
    try {
      const state = (await mercuryEngine.runWorkflow({
        workflowId: workflow.id,
        runId: run.id,
        graph: dag,
        hooks: {
          onNodeState: (nodeId: string, nodeState: unknown) => {
            const ns = (nodeState ?? {}) as Record<string, unknown>;
            send('node', {
              nodeId,
              status: ns.status,
              output: ns.output,
              error: ns.error,
              attempts: ns.attempts,
            });
          },
          onLog: (entry: { nodeId: string; label: string; status: string; message: string }) =>
            send('log', entry),
        },
      })) as AwelRunState;

      const durationMs = Date.now() - t0;
      await db.workflowRun.update({
        where: { id: run.id },
        data: {
          status: state.status,
          durationMs,
          error: state.error,
          finishedAt: new Date(),
          stateJson: JSON.stringify({ nodes: state.nodes, context: state.context }),
          stepsLog: JSON.stringify(state.stepsLog),
        },
      });
      send('done', {
        runId: run.id,
        status: state.status,
        durationMs,
        error: state.error,
        context: state.context,
        stepsLog: state.stepsLog,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await db.workflowRun.update({
        where: { id: run.id },
        data: { status: 'failed', error: message, finishedAt: new Date(), durationMs: Date.now() - t0 },
      });
      send('error', { message });
    } finally {
      close();
    }
  })();

  void boot;
  return response;
}

export const dynamic = 'force-dynamic';
export const maxDuration = 180;
