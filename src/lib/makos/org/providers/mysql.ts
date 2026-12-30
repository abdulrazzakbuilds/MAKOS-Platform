/**
 * MySQL / MariaDB adapter — real live connections via `mysql2`.
 * Same read-only contract as postgres.
 */
import type { ProviderAdapter, ProviderAsset, ProviderConfig, ProviderRows, ProviderTestResult } from './types';
import { assertReadOnlySql, cell, clampLimit, withTimeout } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

async function connFor(config: ProviderConfig): Promise<any> {
  const mysql = await import('mysql2/promise');
  const conn = await mysql.createConnection({
    host: config.host || '127.0.0.1',
    port: config.port || 3306,
    database: config.database || undefined,
    user: config.username || 'root',
    password: config.password || '',
    ssl: config.ssl ? { rejectUnauthorized: false } : undefined,
    connectTimeout: 8_000,
  });
  return conn;
}

function buildAdapter(kind: 'mysql' | 'mariadb', label: string, color: string, port: number): ProviderAdapter {
  return {
    kind,
    label,
    brandColor: color,
    defaultPort: port,
    fields: [
      { key: 'host', label: 'Host', placeholder: 'db.company.internal' },
      { key: 'port', label: 'Port', placeholder: String(port) },
      { key: 'database', label: 'Database', placeholder: 'business' },
      { key: 'username', label: 'User', placeholder: 'makos_reader' },
      { key: 'password', label: 'Password', placeholder: '••••••••', secret: true },
      { key: 'ssl', label: 'SSL', placeholder: 'true', optional: true },
    ],
    async test(config): Promise<ProviderTestResult> {
      const t0 = Date.now();
      let conn: any;
      try {
        conn = await withTimeout(connFor(config), 10_000, 'connect');
        const [rows] = await conn.query('SELECT VERSION() AS v');
        return {
          ok: true,
          message: 'Connected',
          serverVersion: String(rows?.[0]?.v ?? ''),
          latencyMs: Date.now() - t0,
        };
      } catch (e: any) {
        return { ok: false, message: e.message ?? 'Connection failed', latencyMs: Date.now() - t0 };
      } finally {
        try { await conn?.end(); } catch { /* noop */ }
      }
    },
    async discover(config): Promise<ProviderAsset[]> {
      let conn: any;
      try {
        conn = await connFor(config);
        const [tables] = await conn.query(
          `SELECT table_name, table_type FROM information_schema.tables
           WHERE table_schema = ? ORDER BY table_name`,
          [config.database || 'mysql']
        );
        const assets: ProviderAsset[] = [];
        for (const row of tables as any[]) {
          const [cols] = await conn.query(
            `SELECT column_name, data_type FROM information_schema.columns
             WHERE table_schema = ? AND table_name = ? ORDER BY ordinal_position`,
            [config.database || 'mysql', row.TABLE_NAME ?? row.table_name]
          );
          const name = row.TABLE_NAME ?? row.table_name;
          assets.push({
            name,
            kind: String(row.TABLE_TYPE ?? row.table_type).includes('VIEW') ? 'view' : 'table',
            columns: (cols as any[]).map((c) => ({ name: c.COLUMN_NAME ?? c.column_name, type: c.DATA_TYPE ?? c.data_type })),
            engine: kind,
          });
        }
        return assets;
      } finally {
        try { await conn?.end(); } catch { /* noop */ }
      }
    },
    async preview(config, asset, limit) {
      return this.query!(config, `SELECT * FROM \`${asset}\``, limit);
    },
    async query(config, statement, limit): Promise<ProviderRows> {
      const gate = assertReadOnlySql(statement);
      if (!gate.ok) throw new Error(gate.reason);
      const lim = clampLimit(limit);
      let conn: any;
      try {
        conn = await connFor(config);
        const t0 = Date.now();
        const [result] = (await withTimeout(conn.query(gate.normalized), 15_000, 'query')) as [any];
        const fields: any[] = result?.fields ?? [];
        const arr: any[] = Array.isArray(result) ? result : [];
        const rows = arr.slice(0, lim).map((row) => (fields.length ? fields.map((f: any) => cell(row[f.name])) : Object.values(row).map(cell)));
        return {
          columns: fields.map((f: any) => f.name),
          rows,
          rowCount: rows.length,
          truncated: arr.length > lim,
          command: 'SELECT',
          ms: Date.now() - t0,
        };
      } finally {
        try { await conn?.end(); } catch { /* noop */ }
      }
    },
  };
}

export const mysqlAdapter = buildAdapter('mysql', 'MySQL', '#4479A1', 3306);
export const mariadbAdapter = buildAdapter('mariadb', 'MariaDB', '#003545', 3306);
