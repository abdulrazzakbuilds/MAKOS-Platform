/**
 * Mission plan API — POST compiles the typed Plan DAG from the approved
 * Task Contract (deterministic validation gate included), then walks
 * planned → approval_pending.
 */
import { db } from '@/lib/db';
import { compilePlan, PlanValidationError } from '@/lib/makos/mission/planner';
import type { TaskContract } from '@/lib/makos/mission/contracts';
import { transition } from '@/lib/makos/mission/state';
import { datasetDigest } from '@/lib/humain/dataset-digest';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const mission = await db.makosMission.findUnique({ where: { id } });
  if (!mission) return Response.json({ error: 'mission not found' }, { status: 404 });
  if (mission.state !== 'contracted' && mission.state !== 'planned') {
    return Response.json(
      { error: `mission is ${mission.state} — only contracted missions can be planned` },
      { status: 409 }
    );
  }

  try {
    const contract = JSON.parse(mission.contractJson || '{}') as TaskContract;
    // Ground the planner in the live dataset schemas so SQL nodes reference
    // real tables and columns (prevents blind-SQL failures).
    const schemaDigest = await datasetDigest().catch(() => undefined);
    const plan = await compilePlan(contract, schemaDigest ?? undefined);

    // Persist plan + node rows.
    await db.makosMission.update({
      where: { id },
      data: { planJson: JSON.stringify(plan) },
    });
    await db.missionNode.deleteMany({ where: { missionId: id } });
    await db.missionNode.createMany({
      data: plan.nodes.map((n, i) => ({
        missionId: id,
        key: n.key,
        idx: i,
        capabilityId: n.capabilityId,
        title: n.title,
        description: n.description,
        dependsOnJson: JSON.stringify(n.dependsOn),
        inputJson: JSON.stringify(n.input),
        riskTier: n.riskTier,
        status: 'pending',
      })),
    });

    if (mission.state === 'contracted') await transition(id, 'planned');
    await transition(id, 'approval_pending');

    const detail = await db.makosMission.findUnique({
      where: { id },
      include: { nodes: { orderBy: { idx: 'asc' } } },
    });
    return Response.json({ mission: detail });
  } catch (err) {
    if (err instanceof PlanValidationError) {
      return Response.json({ error: err.message }, { status: 422 });
    }
    return Response.json(
      { error: err instanceof Error ? err.message : 'plan compile failed' },
      { status: 500 }
    );
  }
}
