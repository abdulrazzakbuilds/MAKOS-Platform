// MAKOS venus/documents/[id]/chunks - Paginated chunk reader (the knowledge plane
// doc-reader DNA). Returns chunks in reading order with the full content
// (not the truncated 1200-char preview the detail endpoint ships).
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';

interface ReaderBody {
  /** Optional: query string for semantic-match highlight within chunks. */
  query?: string;
  /** Optional: limit (default 40, max 200). */
  limit?: number;
  /** Optional: offset for paginated reading. */
  offset?: number;
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  return withMakos(req, async () => {
    const body = await readJson<ReaderBody>(req);
    const limit = Math.max(1, Math.min(200, body.limit ?? 40));
    const offset = Math.max(0, body.offset ?? 0);

    const doc = await db.document.findUnique({
      where: { id },
      select: {
        id: true,
        title: true,
        status: true,
        sourceType: true,
        sourceUrl: true,
        extension: true,
        charCount: true,
        chunkCount: true,
        mimeType: true,
        metadata: true,
        createdAt: true,
      },
    });
    if (!doc) throw new Error('Document not found.');

    const chunksRaw = await db.documentChunk.findMany({
      where: { documentId: id },
      orderBy: { ordinal: 'asc' },
      skip: offset,
      take: limit,
      select: {
        id: true,
        ordinal: true,
        content: true,
        tokenCount: true,
        vector: true,
        metadata: true,
      },
    });

    // Highlight matches if a query string was provided (case-insensitive).
    const q = (body.query ?? '').trim().toLowerCase();
    const queryTokens = q
      ? Array.from(new Set(q.split(/\s+/).filter((t) => t.length > 2)))
      : [];

    let totalMatches = 0;
    const chunks = chunksRaw.map((c) => {
      if (!queryTokens.length) {
        return {
          id: c.id,
          ordinal: c.ordinal,
          content: c.content,
          tokenCount: c.tokenCount,
          matches: 0,
        };
      }
      const lower = c.content.toLowerCase();
      let matches = 0;
      for (const tok of queryTokens) {
        let idx = lower.indexOf(tok);
        while (idx >= 0) {
          matches++;
          idx = lower.indexOf(tok, idx + tok.length);
        }
      }
      totalMatches += matches;
      return {
        id: c.id,
        ordinal: c.ordinal,
        content: c.content,
        tokenCount: c.tokenCount,
        matches,
        queryTokens,
      };
    });

    return {
      document: {
        id: doc.id,
        title: doc.title,
        status: doc.status,
        sourceType: doc.sourceType,
        sourceUrl: doc.sourceUrl,
        extension: doc.extension,
        charCount: doc.charCount,
        chunkCount: doc.chunkCount,
        mimeType: doc.mimeType,
        metadata: safeParse(doc.metadata),
        createdAt: doc.createdAt.toISOString(),
      },
      chunks,
      offset,
      limit,
      total: doc.chunkCount,
      totalMatches,
      query: q || null,
    };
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
