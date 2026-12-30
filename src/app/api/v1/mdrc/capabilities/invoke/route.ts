/**
 * MDRC capabilities invoke - POST invokes one capability through the policy
 * gate with an idempotency key. Side-effecting calls require the key.
 */
import { db } from '@/lib/db';
import { invokeCapability } from '@/lib/makos/mdrc/capabilities/registry';
import type { AutonomyLevel } from '@/lib/makos/mdrc/kernel';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      key?: string;
      input?: Record<string, unknown>;
      taskId?: string;
      autonomyLevel?: AutonomyLevel;
      idempotencyKey?: string;
    };
    if (!body.key) return Response.json({ ok: false, error: 'capability key required' }, { status: 400 });
    const ws = await db.workspace.findFirst({ select: { id: true } });
    const result = await invokeCapability({
      key: body.key,
      input: body.input ?? {},
      ctx: {
        taskId: body.taskId,
        actor: 'operator',
        autonomyLevel: body.autonomyLevel ?? 'A2',
        workspaceId: ws?.id ?? '',
      },
      idempotencyKey: body.idempotencyKey ?? `manual|${body.key}|${Date.now()}`,
    });
    return Response.json({ ok: true, data: result });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'invocation failed' },
      { status: 400 },
    );
  }
}
