/**
 * MAKOS API - GET /api/makos/agents/models → recent MiningModels
 * Every mining tool with a fit + metrics outcome (logistic, CART, k-NN, Naive
 * Bayes, k-means, PCA, hierarchical, OLS) persists a model row at execution time.
 */
import { db } from '@/lib/db';
import type { Artifact, MiningModelDef } from '@/types/makos';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const limitParam = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
    const limit = Number.isFinite(limitParam) ? Math.min(50, Math.max(1, limitParam)) : 20;

    const models = await db.miningModel.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    const view: MiningModelDef[] = models.map((m) => ({
      id: m.id,
      name: m.name,
      algorithm: m.algorithm,
      dataset: m.dataset,
      params: JSON.parse(m.paramsJson || '{}') as Record<string, unknown>,
      metrics: JSON.parse(m.metricsJson || '{}') as Record<string, number | string>,
      artifacts: JSON.parse(m.artifactsJson || '[]') as Artifact[],
      createdAt: m.createdAt.toISOString(),
    }));

    return Response.json(view);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list mining models' },
      { status: 500 }
    );
  }
}
