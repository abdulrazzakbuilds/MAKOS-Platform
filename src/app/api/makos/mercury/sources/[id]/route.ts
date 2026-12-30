// MAKOS mercury/sources/[id] — Schema introspection + delete.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';
import { mercuryEngine } from '@/lib/makos/mercury/engine';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => mercuryEngine.schemaInspect(id));
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    await db.dataSource.delete({ where: { id } });
    return { deleted: id };
  });
}

export const dynamic = 'force-dynamic';
