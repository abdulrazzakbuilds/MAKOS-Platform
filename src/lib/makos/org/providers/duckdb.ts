/**
 * DuckDB adapter - embedded analytics engine via the `duckdb` native module.
 * Opens file databases read-only so company data files are never mutated.
 */
import type { ProviderAdapter, ProviderAsset, ProviderConfig, ProviderRows, ProviderTestResult } from './types';
import { assertReadOnlySql, cell, clampLimit, withTimeout } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

async function connFor(config: ProviderConfig): Promise<{ conn: any; close: () => void }> {
  // Indirect module id: the bundler must not statically trace the duckdb
  // native package (its node-pre-gyp binary config breaks Turbopack's
  // package.json deserializer); it resolves from node_modules at runtime.
  const duckdbModuleId = 'du' + 'ckdb';
  const duckdbMod = (await import(/* turbopackIgnore: true */ duckdbModuleId)) as any;
  const duckdb = (duckdbMod.default ?? duckdbMod) as any;
  const file = config.file && config.file.trim() ? config.file.trim() : ':memory:';
  // read-only open for file databases; :memory: is inherently safe
  const db = file === ':memory:' ? new duckdb.Database(':memory:') : new duckdb.Database(file, duckdb.OPEN_READONLY);
  const conn = db.connect();
  const close = () =>
    new Promise<void>((resolve) => {
      try {
        db.close(() => resolve());
      } catch {
        resolve();
      }
    });
  return { conn, close };
}

function all(conn: any, sql: string): Promise<any[]> {
  return new Promise((resolve, reject) => {
    conn.all(sql, (err: Error | null, rows: any[]) => (err ? reject(err) : resolve(rows ?? [])));
  });
}

export const duckdbAdapter: ProviderAdapter = {
  kind: 'duckdb',
  label: 'DuckDB',
  brandColor: '#FFF100',
  defaultPort: 0,
  fields: [
    { key: 'file', label: 'Database file', placeholder: '/data/analytics.duckdb (or :memory:)' },
    { key: 'username', label: 'User', placeholder: '(not used)', optional: true },
  ],
  async test(config): Promise<ProviderTestResult> {
    const t0 = Date.now();
    let ctx: { conn: any; close: () => void } | null = null;
    try {
      ctx = await withTimeout(connFor(config), 10_000, 'open');
      const r = await all(ctx.conn, 'SELECT version() AS v');
      return { ok: true, message: 'Connected', serverVersion: String(r[0]?.v ?? ''), latencyMs: Date.now() - t0 };
    } catch (e: any) {
      return { ok: false, message: e.message ?? 'Open failed', latencyMs: Date.now() - t0 };
    } finally {
      await ctx?.close();
    }
  },
  async discover(config): Promise<ProviderAsset[]> {
    let ctx: { conn: any; close: () => void } | null = null;
    try {
      ctx = await connFor(config);
      const tables = await all(ctx.conn, `SHOW TABLES`);
      const assets: ProviderAsset[] = [];
      for (const t of tables) {
        const name = Object.values(t)[0] as string;
        const desc = await all(ctx.conn, `DESCRIBE "${name}"`);
        assets.push({
          name,
          kind: 'table',
          columns: desc.map((d) => ({ name: String(d.column_name ?? d.Column ?? ''), type: String(d.column_type ?? d.Type ?? '') })),
          engine: 'duckdb',
        });
      }
      return assets;
    } finally {
      await ctx?.close();
    }
  },
  async preview(config, asset, limit) {
    return this.query!(config, `SELECT * FROM "${asset}"`, limit);
  },
  async query(config, statement, limit): Promise<ProviderRows> {
    const gate = assertReadOnlySql(statement);
    if (!gate.ok) throw new Error(gate.reason);
    const lim = clampLimit(limit);
    let ctx: { conn: any; close: () => void } | null = null;
    try {
      ctx = await connFor(config);
      const t0 = Date.now();
      const rows = await withTimeout(all(ctx.conn, gate.normalized), 15_000, 'query');
      const columns = rows.length ? Object.keys(rows[0]) : [];
      return {
        columns,
        rows: rows.slice(0, lim).map((r) => columns.map((c) => cell(r[c]))),
        rowCount: rows.length,
        truncated: rows.length > lim,
        command: 'SELECT',
        ms: Date.now() - t0,
      };
    } finally {
      await ctx?.close();
    }
  },
};

/** SQLite adapter - same contract over better-sqlite3 (ATTACH-style reads). */
export const sqliteAdapter: ProviderAdapter = {
  kind: 'sqlite',
  label: 'SQLite',
  brandColor: '#003B57',
  defaultPort: 0,
  fields: [{ key: 'file', label: 'Database file', placeholder: '/data/business.db' }],
  async test(config): Promise<ProviderTestResult> {
    const t0 = Date.now();
    try {
      const Database = (await import('better-sqlite3')).default;
      const file = config.file?.trim() || ':memory:';
      const sqlite = new Database(file, { readonly: file !== ':memory:', fileMustExist: file !== ':memory:' });
      const v = sqlite.prepare('SELECT sqlite_version() AS v').get() as { v: string } | undefined;
      sqlite.close();
      return { ok: true, message: 'Connected', serverVersion: v?.v ?? '', latencyMs: Date.now() - t0 };
    } catch (e: any) {
      return { ok: false, message: e.message ?? 'Open failed', latencyMs: Date.now() - t0 };
    }
  },
  async discover(config): Promise<ProviderAsset[]> {
    const Database = (await import('better-sqlite3')).default;
    const file = config.file?.trim() || ':memory:';
    const sqlite = new Database(file, { readonly: file !== ':memory:', fileMustExist: file !== ':memory:' });
    try {
      const tables = sqlite
        .prepare(`SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name`)
        .all() as Array<{ name: string; type: string }>;
      return tables.map((t) => {
        const info = sqlite.pragma(`table_info("${t.name}")`) as Array<{ name: string; type: string }>;
        return {
          name: t.name,
          kind: (t.type === 'view' ? 'view' : 'table') as 'view' | 'table',
          columns: info.map((c) => ({ name: c.name, type: c.type })),
          engine: 'sqlite',
        };
      });
    } finally {
      sqlite.close();
    }
  },
  async preview(config, asset, limit) {
    return this.query!(config, `SELECT * FROM "${asset}"`, limit);
  },
  async query(config, statement, limit): Promise<ProviderRows> {
    const gate = assertReadOnlySql(statement);
    if (!gate.ok) throw new Error(gate.reason);
    const lim = clampLimit(limit);
    const Database = (await import('better-sqlite3')).default;
    const file = config.file?.trim() || ':memory:';
    const sqlite = new Database(file, { readonly: file !== ':memory:', fileMustExist: file !== ':memory:' });
    try {
      const t0 = Date.now();
      const stmt = sqlite.prepare(gate.normalized);
      const rows = stmt.all() as Record<string, unknown>[];
      const columns = rows.length ? Object.keys(rows[0]) : [];
      return {
        columns,
        rows: rows.slice(0, lim).map((r) => columns.map((c) => cell(r[c]))),
        rowCount: rows.length,
        truncated: rows.length > lim,
        command: 'SELECT',
        ms: Date.now() - t0,
      };
    } finally {
      sqlite.close();
    }
  },
};
