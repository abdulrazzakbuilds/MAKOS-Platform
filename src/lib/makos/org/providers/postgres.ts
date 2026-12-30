/**
 * PostgreSQL adapter - real live connections via the `pg` driver.
 * Read-only: statement allowlist enforced before any driver call.
 */
import type { ProviderAdapter, ProviderAsset, ProviderConfig, ProviderRows, ProviderTestResult } from './types';
import { assertReadOnlySql, cell, clampLimit, withTimeout } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

async function clientFor(config: ProviderConfig): Promise<any> {
  const { Client } = await import('pg');
  const client = new Client({
    host: config.host || '127.0.0.1',
    port: config.port || 5432,
    database: config.database || 'postgres',
    user: config.username || 'postgres',
    password: config.password || '',
    ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
    statement_timeout: 12_000,
    connectionTimeoutMillis: 8_000,
  });
  await withTimeout(client.connect(), 10_000, 'connect');
  return client;
}

export const postgresAdapter: ProviderAdapter = {
  kind: 'postgres',
  label: 'PostgreSQL',
  brandColor: '#336791',
  defaultPort: 5432,
  fields: [
    { key: 'host', label: 'Host', placeholder: 'db.company.internal' },
    { key: 'port', label: 'Port', placeholder: '5432' },
    { key: 'database', label: 'Database', placeholder: 'business' },
    { key: 'username', label: 'User', placeholder: 'makos_reader' },
    { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
    { key: 'ssl', label: 'SSL', placeholder: 'true', optional: true },
  ],
  async test(config): Promise<ProviderTestResult> {
    const t0 = Date.now();
    let client: any;
    try {
      client = await clientFor(config);
      const r = await client.query('SELECT version()');
      return {
        ok: true,
        message: 'Connected',
        serverVersion: String(r.rows?.[0]?.version ?? '').split(' ').slice(0, 2).join(' '),
        latencyMs: Date.now() - t0,
      };
    } catch (e: any) {
      return { ok: false, message: e.message ?? 'Connection failed', latencyMs: Date.now() - t0 };
    } finally {
      try { await client?.end(); } catch { /* noop */ }
    }
  },
  async discover(config): Promise<ProviderAsset[]> {
    let client: any;
    try {
      client = await clientFor(config);
      const r = await client.query(
        `SELECT table_name, table_type FROM information_schema.tables
         WHERE table_schema = 'public' ORDER BY table_name`
      );
      const assets: ProviderAsset[] = [];
      for (const row of r.rows) {
        const cols = await client.query(
          `SELECT column_name, data_type FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`,
          [row.table_name]
        );
        assets.push({
          name: row.table_name,
          kind: row.table_type === 'VIEW' ? 'view' : 'table',
          columns: cols.rows.map((c: any) => ({ name: c.column_name, type: c.data_type })),
          engine: 'postgres',
        });
      }
      return assets;
    } finally {
      try { await client?.end(); } catch { /* noop */ }
    }
  },
  async preview(config, asset, limit): Promise<ProviderRows> {
    const gate = assertReadOnlySql(`SELECT * FROM "${asset}"`);
    if (!gate.ok) throw new Error(gate.reason);
    return this.query!(config, `SELECT * FROM "${asset}"`, limit);
  },
  async query(config, statement, limit): Promise<ProviderRows> {
    const gate = assertReadOnlySql(statement);
    if (!gate.ok) throw new Error(gate.reason);
    const lim = clampLimit(limit);
    let client: any;
    try {
      client = await clientFor(config);
      const t0 = Date.now();
      const r: any = await withTimeout(client.query(gate.normalized), 15_000, 'query');
      const rows = (r.rows ?? []).slice(0, lim).map((row: any) =>
        r.fields ? r.fields.map((f: any) => cell(row[f.name])) : Object.values(row).map(cell)
      );
      return {
        columns: (r.fields ?? []).map((f: any) => f.name),
        rows,
        rowCount: r.rowCount ?? rows.length,
        truncated: (r.rows?.length ?? 0) > lim,
        command: 'SELECT',
        ms: Date.now() - t0,
      };
    } finally {
      try { await client?.end(); } catch { /* noop */ }
    }
  },
};
