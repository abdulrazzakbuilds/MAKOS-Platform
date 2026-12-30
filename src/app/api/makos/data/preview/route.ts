/**
 * MAKOS API — POST /api/makos/data/preview → QueryResult (SELECT * LIMIT n)
 */
import { previewTable, SqlGuardError } from '@/lib/makos/mercury/engine';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const table = typeof body.table === 'string' ? body.table : '';
  const limit = typeof body.limit === 'number' ? body.limit : 50;
  if (!table.trim()) return Response.json({ error: 'Field "table" is required' }, { status: 400 });

  try {
    const result = await previewTable(table, limit);
    return Response.json(result);
  } catch (err) {
    if (err instanceof SqlGuardError) {
      return Response.json({ error: err.message }, { status: 400 });
    }
    return Response.json(
      { error: err instanceof Error ? err.message : 'Preview failed' },
      { status: 400 }
    );
  }
}
