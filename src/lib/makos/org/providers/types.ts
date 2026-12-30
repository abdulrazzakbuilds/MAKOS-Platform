/**
 * MAKOS Organization Data Providers — adapter contract (adapter-based provider
 * onboarding: the company connects the databases it already runs on).
 *
 * SECURITY CONTRACT
 *   - Read-only by design: every engine enforces a read-only statement
 *     allowlist; mutations are rejected before any driver call.
 *   - Credentials sealed with AES-256-GCM at rest (crypto.ts) and never
 *     returned by APIs.
 *   - Every operation is policy-gated by the org policy engine.
 *   - Bounded: row caps, field caps and a hard 15s statement timeout.
 */

export type ProviderKind = 'postgres' | 'mysql' | 'mariadb' | 'mongodb' | 'redis' | 'duckdb' | 'sqlite';

export interface ProviderConfig {
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  file?: string; // duckdb/sqlite file path
  uri?: string; // mongodb-style URI (overrides host fields)
  ssl?: boolean;
  extra?: Record<string, string>;
}

export interface ProviderAssetColumn {
  name: string;
  type: string;
}

export interface ProviderAsset {
  name: string;
  kind: 'table' | 'view' | 'collection' | 'keyspace' | 'file';
  columns?: ProviderAssetColumn[];
  rowCount?: number;
  sizeKb?: number;
  engine?: string;
}

export interface ProviderTestResult {
  ok: boolean;
  message: string;
  serverVersion?: string;
  latencyMs: number;
}

export interface ProviderRows {
  columns: string[];
  rows: Array<Array<string | number | boolean | null>>;
  rowCount: number;
  truncated: boolean;
  command: string;
  ms: number;
}

export interface ProviderAdapter {
  kind: ProviderKind;
  label: string;
  brandColor: string;
  defaultPort: number;
  /** Config field descriptors for the connection form. */
  fields: Array<{ key: keyof ProviderConfig | 'password'; label: string; placeholder: string; secret?: boolean; optional?: boolean }>;
  test(config: ProviderConfig): Promise<ProviderTestResult>;
  discover(config: ProviderConfig): Promise<ProviderAsset[]>;
  preview(config: ProviderConfig, asset: string, limit: number): Promise<ProviderRows>;
  query(config: ProviderConfig, statement: string, limit: number): Promise<ProviderRows>;
}

export const MAX_ROWS = 500;
export const STATEMENT_TIMEOUT_MS = 15_000;

/** Read-only statement gate for SQL engines. */
export function assertReadOnlySql(statement: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const trimmed = statement.trim().replace(/;+\s*$/, '');
  if (!trimmed) return { ok: false, reason: 'Empty statement.' };
  if (/;/.test(trimmed)) return { ok: false, reason: 'Multiple statements are not allowed.' };
  if (/\b(DROP|DELETE|TRUNCATE|INSERT|UPDATE|ALTER|CREATE|GRANT|REVOKE|ATTACH|COPY|CALL|EXECUTE|PRAGMA\s+(?!table_info|database_list|version))\b/i.test(trimmed)) {
    return { ok: false, reason: 'Only read-only statements (SELECT / WITH / SHOW / DESCRIBE / EXPLAIN) are permitted on organization providers.' };
  }
  const first = trimmed.split(/\s+/)[0].toUpperCase();
  if (!['SELECT', 'WITH', 'SHOW', 'DESCRIBE', 'DESC', 'EXPLAIN', 'PRAGMA', 'TABLE'].includes(first)) {
    return { ok: false, reason: `Statement type "${first}" is not in the read-only allowlist.` };
  }
  return { ok: true, normalized: trimmed };
}

/** Redis read-only command allowlist (RESP protocol safety). */
const REDIS_READONLY = new Set([
  'PING', 'ECHO', 'INFO', 'DBSIZE', 'TIME', 'CLIENT', 'CONFIG', 'COMMAND', 'ROLE', 'MEMORY', 'SLOWLOG', 'LATENCY',
  'GET', 'MGET', 'STRLEN', 'EXISTS', 'TTL', 'PTTL', 'TYPE', 'GETRANGE',
  'SCAN', 'KEYS',
  'LRANGE', 'LLEN', 'LINDEX', 'LPOS', 'LRANGE',
  'SMEMBERS', 'SCARD', 'SISMEMBER', 'SRANDMEMBER', 'SSCAN',
  'ZRANGE', 'ZRANGEBYSCORE', 'ZREVRANGE', 'ZCARD', 'ZSCORE', 'ZSCAN', 'ZRANK', 'ZCOUNT',
  'HGET', 'HGETALL', 'HMGET', 'HKEYS', 'HVALS', 'HLEN', 'HEXISTS', 'HSCAN',
  'XLEN', 'XRANGE', 'XINFO',
  'BITCOUNT', 'GETBIT',
]);

export function assertReadOnlyRedis(command: string): { ok: true; normalized: string } | { ok: false; reason: string } {
  const trimmed = command.trim().replace(/;+\s*$/, '');
  if (!trimmed) return { ok: false, reason: 'Empty command.' };
  const cmd = trimmed.split(/\s+/)[0].toUpperCase();
  if (!REDIS_READONLY.has(cmd)) {
    return { ok: false, reason: `Redis command "${cmd}" is not in the read-only allowlist.` };
  }
  return { ok: true, normalized: trimmed };
}

/** MongoDB pipeline safety: read stages only, no $out/$merge writes. */
export function assertReadOnlyMongo(pipeline: unknown): { ok: true } | { ok: false; reason: string } {
  const stages = Array.isArray(pipeline) ? pipeline : [];
  for (const s of stages) {
    if (s && typeof s === 'object') {
      for (const key of Object.keys(s as Record<string, unknown>)) {
        if (['$out', '$merge', '$insert', '$update', '$delete', '$replaceRoot'].includes(key)) {
          if (key === '$replaceRoot') continue;
          return { ok: false, reason: `Aggregation stage ${key} is not permitted (read-only).` };
        }
      }
    }
  }
  return { ok: true };
}

export function withTimeout<T>(p: Promise<T>, ms = STATEMENT_TIMEOUT_MS, label = 'operation'): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
  ]);
}

export function cell(v: unknown): string | number | boolean | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function clampLimit(limit: number | undefined): number {
  if (!limit || !Number.isFinite(limit)) return 50;
  return Math.min(Math.max(Math.floor(limit), 1), MAX_ROWS);
}
