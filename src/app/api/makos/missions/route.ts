/**
 * Missions API — POST create (intent → contract → demand graph), GET list.
 * The governed mission lifecycle entry point.
 */
import { db } from '@/lib/db';
import { compileContract, hashContract } from '@/lib/makos/mission/contracts';
import { compileDemandGraph } from '@/lib/makos/mission/demand';
import { transition } from '@/lib/makos/mission/state';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function GET() {
  const missions = await db.makosMission.findMany({
    orderBy: { updatedAt: 'desc' },
    take: 50,
    select: {
      id: true,
      intent: true,
      state: true,
      riskTier: true,
      summary: true,
      verdict: true,
      durationMs: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  return Response.json({ missions });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }
  const intent = typeof body.intent === 'string' ? body.intent.trim() : '';
  if (!intent) return Response.json({ error: 'Field "intent" is required' }, { status: 400 });
  if (intent.length > 4000) return Response.json({ error: 'Intent too long (4k cap)' }, { status: 400 });

  try {
    // 1. Draft mission row.
    const created = await db.makosMission.create({
      data: { intent, state: 'draft' },
    });

    // 2. Compile the versioned, hash-sealed Task Contract.
    const contract = await compileContract(intent, created.id);
    const contractHash = hashContract(contract);
    await db.makosMission.update({
      where: { id: created.id },
      data: { contractJson: JSON.stringify(contract), contractHash, riskTier: contract.riskTier },
    });

    // 3. Compile the demand graph snapshot.
    let demandError = '';
    const demand = await compileDemandGraph(intent).catch((e: unknown) => {
      demandError = e instanceof Error ? e.message : String(e);
      return null;
    });
    if (demand) {
      await db.makosMission.update({
        where: { id: created.id },
        data: { demandJson: JSON.stringify(demand) },
      });
    }

    // 4. Walk draft → qualified → authorisation_pending → contracted.
    await transition(created.id, 'qualified');
    await transition(created.id, 'authorisation_pending');
    await transition(created.id, 'contracted', {
      patch: demandError
        ? { summary: `Contract compiled. Demand graph unavailable (${demandError}).` }
        : { summary: `Contract compiled · risk ${contract.riskTier} · demand graph ready.` },
    });

    const mission = await db.makosMission.findUnique({ where: { id: created.id } });
    return Response.json({ mission }, { status: 201 });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'mission compile failed' },
      { status: 500 }
    );
  }
}
