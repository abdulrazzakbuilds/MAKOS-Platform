/**
 * MAKOS API - GET /api/makos/viz/meta → { datasets: DatasetMeta[] }
 * Thin proxy to the Mercury dataset introspection (field pickers for the studio).
 */
import type { DatasetMeta } from '@/types/makos';
import { listTablesMeta } from '@/lib/makos/mercury/schema';
import { DEMO_TABLE_INFO } from '@/lib/makos/mercury/connectors';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const tables = await listTablesMeta();
    const datasets: DatasetMeta[] = tables.map((t) => ({
      id: t.name,
      name:
        DEMO_TABLE_INFO[t.name]?.name ??
        t.name.replace(/^ds_/, '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      table: t.name,
      description:
        DEMO_TABLE_INFO[t.name]?.description ??
        (t.name.startsWith('ds_fe_')
          ? `Engineered feature view derived from ${t.name.replace(/^ds_fe_/, 'ds_')}.`
          : `Live dataset table with ${t.columns.length} columns.`),
      rowCount: t.rowCount,
      columns: t.columns,
    }));
    return Response.json({ datasets });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list viz datasets' },
      { status: 500 }
    );
  }
}
