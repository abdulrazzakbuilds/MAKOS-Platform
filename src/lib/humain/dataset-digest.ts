/**
 * HUMAIN - live dataset digest for the system prompt context tier.
 * Compact schema of every Mercury table so the model can write SQL blind.
 */
import { listTablesMeta } from '@/lib/makos/mercury/schema';

export async function datasetDigest(): Promise<string> {
  const tables = await listTablesMeta();
  if (tables.length === 0) return '(no datasets connected)';
  return tables
    .slice(0, 20)
    .map(
      (t) =>
        `- ${t.name} (${t.rowCount} rows): ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')}`
    )
    .join('\n');
}
