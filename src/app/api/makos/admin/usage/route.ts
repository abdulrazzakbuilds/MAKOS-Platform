// MAKOS admin/usage — Token usage metering (SaaS billing analytics).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    const [byPlane, byModel, recent] = await Promise.all([
      db.tokenUsage.groupBy({
        by: ['plane'],
        _sum: { totalTokens: true, costMicroUsd: true },
        _count: true,
      }),
      db.tokenUsage.groupBy({
        by: ['model'],
        _sum: { totalTokens: true, costMicroUsd: true },
        _count: true,
      }),
      db.tokenUsage.findMany({ orderBy: { createdAt: 'desc' }, take: 40 }),
    ]);
    return {
      byPlane: byPlane.map((p) => ({
        plane: p.plane,
        tokens: p._sum.totalTokens ?? 0,
        calls: p._count,
        costUsd: Number(((p._sum.costMicroUsd ?? 0) / 1e6).toFixed(6)),
      })),
      byModel: byModel.map((m) => ({
        model: m.model,
        tokens: m._sum.totalTokens ?? 0,
        calls: m._count,
        costUsd: Number(((m._sum.costMicroUsd ?? 0) / 1e6).toFixed(6)),
      })),
      recent: recent.map((r) => ({
        plane: r.plane,
        model: r.model,
        promptTokens: r.promptTokens,
        completionTokens: r.completionTokens,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });
}

export const dynamic = 'force-dynamic';
