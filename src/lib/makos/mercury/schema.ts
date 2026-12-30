/**
 * MAKOS Mercury (data plane) - dataset introspection.
 * Dataset tables live in the main SQLite database with the `ds_` prefix.
 * Column metadata comes from PRAGMA (with a sample-based fallback).
 */
import { db } from '@/lib/db';
import type { ColumnMeta, TableMeta } from '@/types/makos';

export const TABLE_PREFIX = 'ds_';
const VALID_TABLE_RE = /^ds_[a-z0-9_]{1,60}$/;

/** Assert a table name is an internal dataset identifier (prevents injection). */
export function assertDatasetTable(table: string): string {
  const name = table.trim().toLowerCase();
  if (!VALID_TABLE_RE.test(name)) {
    throw new Error(`Invalid dataset table name: "${table}"`);
  }
  return name;
}

/** List all user dataset tables (ds_*). */
export async function listDatasetTables(): Promise<string[]> {
  const rows = (await db.$queryRawUnsafe(
    "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ds_%' ORDER BY name"
  )) as { name: string }[];
  return rows.map((r) => String(r.name));
}

function normalizeValue(v: unknown): string | number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** Internal trusted row normalizer (BigInt/Date/objects → contract-safe values). */
export function normalizeRow(row: Record<string, unknown>): Record<string, string | number | null> {
  const out: Record<string, string | number | null> = {};
  for (const [k, v] of Object.entries(row)) out[k] = normalizeValue(v);
  return out;
}

async function rowCount(table: string): Promise<number> {
  const rows = (await db.$queryRawUnsafe(
    `SELECT COUNT(*) AS c FROM "${table}"`
  )) as { c: number | bigint }[];
  return Number(rows[0]?.c ?? 0);
}

/**
 * Column metadata for one table. PRAGMA is preferred; falls back to a
 * LIMIT 5 sample when PRAGMA is unavailable.
 */
export async function tableColumns(table: string): Promise<ColumnMeta[]> {
  try {
    const pragma = (await db.$queryRawUnsafe(`PRAGMA table_info("${table}")`)) as {
      name?: unknown;
      type?: unknown;
    }[];
    if (Array.isArray(pragma) && pragma.length > 0) {
      return pragma.map((c) => ({
        name: String(c.name),
        type: c.type ? String(c.type) : inferTypeFromName(String(c.name)),
      }));
    }
  } catch {
    // fall through to sample-based inference
  }
  // Fallback: read a small sample and infer from values.
  const sample = (await db.$queryRawUnsafe(
    `SELECT * FROM "${table}" LIMIT 5`
  )) as Record<string, unknown>[];
  if (sample.length === 0) return [];
  const cols: ColumnMeta[] = Object.keys(sample[0]).map((name) => ({
    name,
    type: inferTypeFromValues(sample, name) ?? 'TEXT',
  }));
  return cols;
}

function inferTypeFromName(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith('_id') || n === 'id' || n.includes('count') || n.includes('units')) return 'INTEGER';
  if (n.includes('date') || n.includes('time') || n.includes('week')) return 'TEXT';
  if (n.includes('rate') || n.includes('value') || n.includes('price') || n.includes('revenue'))
    return 'REAL';
  return 'TEXT';
}

function inferTypeFromValues(rows: Record<string, unknown>[], col: string): string | null {
  let sawFloat = false;
  let sawInt = false;
  let sawOther = false;
  for (const row of rows) {
    const v = row[col];
    if (v === null || v === undefined) continue;
    if (typeof v === 'number' || typeof v === 'bigint') {
      if (Number.isInteger(Number(v))) sawInt = true;
      else sawFloat = true;
    } else {
      sawOther = true;
    }
  }
  if (sawOther) return 'TEXT';
  if (sawFloat) return 'REAL';
  if (sawInt) return 'INTEGER';
  return null;
}

/** Full TableMeta for one dataset table. */
export async function introspectTable(table: string): Promise<TableMeta> {
  const name = assertDatasetTable(table);
  const [columns, count] = await Promise.all([tableColumns(name), rowCount(name)]);
  return { name, rowCount: count, columns };
}

/** TableMeta[] for every dataset table. */
export async function listTablesMeta(): Promise<TableMeta[]> {
  const tables = await listDatasetTables();
  const metas: TableMeta[] = [];
  for (const t of tables) {
    try {
      metas.push(await introspectTable(t));
    } catch (err) {
      console.error(`[makos:mercury] introspection failed for ${t}:`, err);
    }
  }
  return metas;
}
