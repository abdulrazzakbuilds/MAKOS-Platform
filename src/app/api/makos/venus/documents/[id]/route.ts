// MAKOS venus/documents/[id] - Document detail (chunks + vectors) + delete.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos } from '@/lib/makos/api-helpers';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    const doc = await db.document.findUnique({
      where: { id },
      include: {
        chunks: { orderBy: { ordinal: 'asc' }, take: 60 },
      },
    });
    if (!doc) throw new Error('Document not found.');
    return {
      id: doc.id,
      title: doc.title,
      status: doc.status,
      sourceType: doc.sourceType,
      sourceUrl: doc.sourceUrl,
      extension: doc.extension,
      charCount: doc.charCount,
      chunkCount: doc.chunkCount,
      metadata: safeParse(doc.metadata),
      createdAt: doc.createdAt.toISOString(),
      chunks: doc.chunks.map((c) => ({
        id: c.id,
        ordinal: c.ordinal,
        content: c.content.slice(0, 1200),
        tokenCount: c.tokenCount,
        vectorPreview: JSON.parse(`[${c.vector.split('.').slice(0, 12).map((v) => parseInt(v, 36) / 32000).join(',')}]`),
        vectorDim: c.vector.split('.').length,
      })),
    };
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async () => {
    await db.document.delete({ where: { id } });
    return { deleted: id };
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
