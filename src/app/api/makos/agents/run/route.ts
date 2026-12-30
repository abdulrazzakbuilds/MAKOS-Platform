/**
 * MAKOS API - POST /api/makos/agents/run → AgentRunResult
 */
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

  try {
    const result =
      agentId === 'scientist'
        ? await runScientist(message, sessionId)
        : await runAnalyst(message, sessionId);
    return Response.json(result);
  } catch (err) {
    console.error('[makos:agents/run] failed:', err);
    return Response.json(
      { error: err instanceof Error ? err.message : 'Agent run failed' },
      { status: 500 }
    );
  }
}
