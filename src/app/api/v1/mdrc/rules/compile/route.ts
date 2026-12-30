/**
 * MDRC rules compile — POST compiles a rule definition (restricted AST checks)
 * and publishes it as an immutable version. High-impact rules must pass the
 * test bench first (benchFixtures in the body).
 */
import { compileRule, publishRule, type RuleDefinition } from '@/lib/makos/mdrc/rules/schema';
import { runBench } from '@/lib/makos/mdrc/rules/bench';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      rule?: RuleDefinition;
      benchFixtures?: Parameters<typeof runBench>[2];
      activate?: boolean;
    };
    if (!body.rule) return Response.json({ ok: false, error: 'rule definition required' }, { status: 400 });
    const compiled = compileRule({ ...body.rule, domainKey: body.rule.domainKey ?? 'procurement' });

    let bench: Awaited<ReturnType<typeof runBench>> | null = null;
    if (body.benchFixtures && body.benchFixtures.length > 0) {
      bench = await runBench(compiled.domainKey, [compiled], body.benchFixtures);
      if (!bench.passed) {
        return Response.json(
          { ok: false, error: 'rule failed its regression bench — not published', data: { bench: bench.results } },
          { status: 422 },
        );
      }
    }
    const published = await publishRule(compiled, { activate: body.activate !== false });
    return Response.json({ ok: true, data: { published, bench: bench?.results ?? null } }, { status: 201 });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'compile failed' },
      { status: 400 },
    );
  }
}
