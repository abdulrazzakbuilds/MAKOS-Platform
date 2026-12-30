// MAKOS admin/audit — Enterprise audit trail.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    const logs = await db.auditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    return logs.map((l) => ({
      id: l.id,
      plane: l.plane,
      action: l.action,
      resourceType: l.resourceType,
      status: l.status,
      details: safeParse(l.detailsJson),
      createdAt: l.createdAt.toISOString(),
    }));
  });
}

function safeParse(json: string): Record<string, unknown> {
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
}

export const dynamic = 'force-dynamic';
