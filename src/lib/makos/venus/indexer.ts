/**
 * MAKOS Venus (knowledge plane) — document indexing.
 */
import { db } from '@/lib/db';
import type { KnowledgeDoc } from '@/types/makos';
import { chunkText } from './chunker';

function toDoc(row: {
  id: string;
  title: string;
  source: string;
  status: string;
  createdAt: Date;
  _count?: { chunks: number };
}): KnowledgeDoc {
  return {
    id: row.id,
    title: row.title,
    source: row.source,
    chunkCount: row._count?.chunks ?? 0,
    status: row.status as KnowledgeDoc['status'],
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listDocs(): Promise<KnowledgeDoc[]> {
  const rows = await db.knowledgeDoc.findMany({
    orderBy: { createdAt: 'asc' },
    include: { _count: { select: { chunks: true } } },
  });
  return rows.map(toDoc);
}

/** Ingest a document: chunk + index every chunk with term frequencies. */
export async function addDoc(
  title: string,
  content: string,
  source = 'manual'
): Promise<KnowledgeDoc> {
  if (!title?.trim()) throw new Error('Document title is required.');
  if (!content?.trim()) throw new Error('Document content is required.');

  const chunks = chunkText(content);
  const row = await db.knowledgeDoc.create({
    data: {
      title: title.trim(),
      source: source?.trim() || 'manual',
      status: 'indexed',
      metaJson: JSON.stringify({ charCount: content.length, chunkCount: chunks.length }),
    },
  });

  if (chunks.length > 0) {
    await db.knowledgeChunk.createMany({
      data: chunks.map((c, i) => ({
        docId: row.id,
        idx: i,
        text: c.text,
        tokens: c.tokens,
        tfJson: JSON.stringify(c.tf),
      })),
    });
  }

  return {
    id: row.id,
    title: row.title,
    source: row.source,
    chunkCount: chunks.length,
    status: 'indexed',
    createdAt: row.createdAt.toISOString(),
  };
}

export async function removeDoc(id: string): Promise<{ ok: boolean }> {
  const existing = await db.knowledgeDoc.findUnique({ where: { id } });
  if (!existing) throw new Error('Document not found.');
  await db.knowledgeDoc.delete({ where: { id } });
  return { ok: true };
}
