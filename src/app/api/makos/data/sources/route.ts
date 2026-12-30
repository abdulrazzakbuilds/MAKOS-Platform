/**
 * MAKOS API - /api/makos/data/sources
 * GET → DataSource[] | POST {name, type, config} → DataSource | DELETE ?id= → {ok}
 */
import type { ConnectorType } from '@/types/makos';
import { deleteSource, listSources, registerSource } from '@/lib/makos/mercury/connectors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Full connector catalog - the widened registry the Mercury plane supports. */
const VALID_TYPES: string[] = [
  'sqlite', 'csv', 'json', 'excel', 'postgres', 'mysql', 'mariadb', 'clickhouse', 'mongodb',
  'duckdb', 'doris', 'starrocks', 'databend', 'hive', 'spark', 'trino', 'oracle', 'sqlserver',
  'snowflake', 'bigquery', 'elasticsearch',
];

export async function GET() {
  try {
    return Response.json(await listSources());
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list sources' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const name = typeof body.name === 'string' ? body.name : '';
  const type = typeof body.type === 'string' ? body.type : '';
  const config =
    body.config && typeof body.config === 'object'
      ? (body.config as Record<string, string>)
      : {};

  if (!name.trim()) return Response.json({ error: 'Field "name" is required' }, { status: 400 });
  if (!VALID_TYPES.includes(type)) {
    return Response.json({ error: `Unknown connector type "${type}"` }, { status: 400 });
  }

  try {
    const source = await registerSource(name, type as Parameters<typeof registerSource>[1], config);
    return Response.json(source, { status: 201 });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Registration failed' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  if (!id) return Response.json({ error: 'Query param "id" is required' }, { status: 400 });
  try {
    return Response.json(await deleteSource(id));
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Deletion failed' },
      { status: 400 }
    );
  }
}
