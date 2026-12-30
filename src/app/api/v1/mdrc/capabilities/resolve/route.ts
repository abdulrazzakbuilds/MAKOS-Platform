/** MDRC capabilities resolve - POST matches capabilities to a needed
 *  postcondition; GET lists the registry (typed contracts + risk). */
import { listCapabilities, matchCapabilities } from '@/lib/makos/mdrc/capabilities/registry';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { postcondition?: string };
    if (!body.postcondition) return Response.json({ ok: false, error: 'postcondition required' }, { status: 400 });
    const [matches, all] = await Promise.all([matchCapabilities(body.postcondition), listCapabilities()]);
    return Response.json({
      ok: true,
      data: matches.map((m) => {
        const cap = all.find((c) => c.key === m.key);
        return { ...m, riskClass: cap?.riskClass, label: cap?.label, deterministic: cap?.deterministic };
      }),
    });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'resolve failed' },
      { status: 400 },
    );
  }
}

export async function GET() {
  return Response.json({
    ok: true,
    data: (await listCapabilities()).map((c) => ({
      key: c.key,
      label: c.label,
      kind: c.kind,
      description: c.description,
      riskClass: c.riskClass,
      autonomyLevel: c.autonomyLevel,
      deterministic: c.deterministic,
      sideEffects: c.sideEffects,
      inputSchema: c.inputSchema,
      outputSchema: c.outputSchema,
      postconditions: c.postconditions,
    })),
  });
}
