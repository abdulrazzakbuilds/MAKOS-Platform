/**
 * MAKOS API - POST /api/makos/knowledge/search → {results: KnowledgeSearchResult[]}
 */
import { search } from '@/lib/makos/venus/retrieval';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const query = typeof body.query === 'string' ? body.query : '';
  const topK = typeof body.topK === 'number' ? body.topK : 5;
  if (!query.trim()) return Response.json({ error: 'Field "query" is required' }, { status: 400 });

  try {
    const results = await search(query, topK);
    return Response.json({ results });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Search failed' },
      { status: 500 }
    );
  }
}
