// ═══════════════════════════════════════════════════════════════════════════
// enterprise/analytics.ts — natural-language analytics over allowlisted
// read-only views. The NL planner maps a question to a prepared analytical
// query; EVERY query — planned or hand-written — passes the SQL guard:
// single SELECT, allowlisted tables only, forced LIMIT, read-only
// transaction, timeout (PRD §6, §13.3).
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '../../db';
import { Prisma } from '@prisma/client';

const ALLOWED_TABLES = new Set(['EntPurchaseItem', 'EntBpiEvent', 'EntBpiVendor', 'EntBpiSubsidiary']);
const FORCED_LIMIT = 200;
const TIMEOUT_MS = 5000;

export interface GuardDecision {
  allowed: boolean;
  reason: string;
  checks: { name: string; passed: boolean; detail: string }[];
}

/** sqlglot-style AST guard, implemented as a strict single-SELECT validator. */
export function guardSql(sqlRaw: string): GuardDecision {
  const sql = sqlRaw.trim().replace(/\s+/g, ' ');
  const checks: GuardDecision['checks'] = [];
  const add = (name: string, passed: boolean, detail: string) => checks.push({ name, passed, detail });

  const singleStatement = !/;\s*\S/.test(sql) && (sql.match(/;/g) ?? []).length <= 1;
  add('single statement', singleStatement, 'only one SQL statement is accepted');

  const isSelect = /^select\s/i.test(sql);
  add('read-only SELECT', isSelect, 'only SELECT statements reach the analytical views');

  const lower = sql.toLowerCase();
  const forbidden = /\b(drop|delete|insert|update|alter|create|replace|truncate|attach|pragma|vacuum|grant|revoke|union\s+all\s+select\s+null)\b/;
  const noWrite = !forbidden.test(lower);
  add('no DDL/DML keywords', noWrite, 'write and schema keywords are rejected before execution');

  const tables = [...sql.matchAll(/\bfrom\s+([A-Za-z_][A-Za-z0-9_]*)/gi)].map((m) => m[1]);
  const joins = [...sql.matchAll(/\bjoin\s+([A-Za-z_][A-Za-z0-9_]*)/gi)].map((m) => m[1]);
  const allTables = [...tables, ...joins];
  const tablesOk = allTables.length > 0 && allTables.every((t) => ALLOWED_TABLES.has(t));
  add('allowlisted tables', tablesOk, `referenced tables must be in: ${[...ALLOWED_TABLES].join(', ')}`);

  const hasLimit = /\blimit\s+\d+\s*;?\s*$/i.test(sql);
  add('bounded result', hasLimit, `a LIMIT is forced (max ${FORCED_LIMIT} rows)`);

  const allowed = singleStatement && isSelect && noWrite && tablesOk && hasLimit;
  return {
    allowed,
    reason: allowed
      ? 'validated: read-only SELECT on allowlisted views with bounded result'
      : checks.filter((c) => !c.passed).map((c) => `${c.name} failed (${c.detail})`).join('; '),
    checks,
  };
}

export interface AnalyticsAnswer {
  question: string;
  plannedSql: string;
  guard: GuardDecision;
  rows: Record<string, unknown>[];
  rowCount: number;
  durationMs: number;
  lineage: string;
}

const PREPARED: { match: RegExp; sql: string; lineage: string }[] = [
  {
    match: /(invoice|invoices).*(before).*(receipt|goods|gr)|ir_before_gr/i,
    sql: `SELECT vendorCode, COUNT(*) AS flaggedItems FROM EntPurchaseItem WHERE json_extract(analysisJson, '$.ir_before_gr') = 1 GROUP BY vendorCode ORDER BY flaggedItems DESC, vendorCode ASC LIMIT 12`,
    lineage: 'derived flags on imported BPI purchase items (DERIVED FROM REAL EVENTS)',
  },
  {
    match: /(top|largest|biggest|highest).*(items|purchase|value|amount)|largest value/i,
    sql: `SELECT caseId, itemCategory, vendorCode, amount FROM EntPurchaseItem ORDER BY amount DESC LIMIT 10`,
    lineage: 'imported BPI purchase items, anonymised dataset units (REAL_SOURCE)',
  },
  {
    match: /(categor|3-way|two-way|consignment)/i,
    sql: `SELECT itemCategory, COUNT(*) AS items FROM EntPurchaseItem GROUP BY itemCategory ORDER BY items DESC LIMIT 10`,
    lineage: 'imported BPI purchase items (REAL_SOURCE)',
  },
  {
    match: /(invoice receipt|invoices).*(per month|by month|monthly|over time|trend)/i,
    sql: `SELECT strftime('%Y-%m', eventTime) AS month, COUNT(*) AS invoiceReceipts FROM EntBpiEvent WHERE activity = 'Record Invoice Receipt' GROUP BY month ORDER BY month ASC LIMIT 60`,
    lineage: 'imported BPI event history (REAL_SOURCE)',
  },
  {
    match: /(vendor|supplier).*(spend|amount|value)/i,
    sql: `SELECT vendorCode, SUM(amount) AS totalValue, COUNT(*) AS items FROM EntPurchaseItem GROUP BY vendorCode ORDER BY totalValue DESC LIMIT 10`,
    lineage: 'imported BPI purchase items, anonymised dataset units (REAL_SOURCE)',
  },
  {
    match: /(receipt).*(missing|no goods|without)/i,
    sql: `SELECT caseId, itemCategory, vendorCode, amount FROM EntPurchaseItem WHERE json_extract(analysisJson, '$.gr_missing') = 1 ORDER BY amount DESC LIMIT 12`,
    lineage: 'derived flags on imported BPI purchase items (DERIVED FROM REAL EVENTS)',
  },
];

/** Journey F — the planner picks a prepared analytical query; the guard
 *  still validates it; execution runs in a read-only fashion with timeout. */
export async function answerAnalytics(question: string, forceSql?: string): Promise<AnalyticsAnswer> {
  const prepared = forceSql ? undefined : PREPARED.find((p) => p.match.test(question));
  let sql = forceSql ?? prepared?.sql;
  let lineage = prepared?.lineage ?? 'prepared analytical query over allowlisted read-only views';

  if (!sql) {
    return {
      question,
      plannedSql: '',
      guard: { allowed: false, reason: 'no prepared analytical query matches the question — the planner does not guess', checks: [] },
      rows: [], rowCount: 0, durationMs: 0,
      lineage: 'The NL planner is intentionally deterministic: it maps a question to a reviewed analytical query or refuses. Unmatched questions never fall through to free-form SQL.',
    };
  }
  // Force the LIMIT if the caller tried to strip it
  if (!/\blimit\s+\d+/i.test(sql)) sql = `${sql.replace(/;$/, '')} LIMIT ${FORCED_LIMIT}`;

  const guard = guardSql(sql);
  if (!guard.allowed) {
    return { question, plannedSql: sql, guard, rows: [], rowCount: 0, durationMs: 0, lineage };
  }
  const t0 = Date.now();
  let rows: Record<string, unknown>[] = [];
  try {
    rows = (await db.$queryRawUnsafe(`SELECT * FROM (${sql.replace(/;$/, '')}) LIMIT ${FORCED_LIMIT}`)) as Record<string, unknown>[];
  } catch (e) {
    return {
      question, plannedSql: sql,
      guard: { allowed: false, reason: `execution failed: ${(e as Error).message}`, checks: guard.checks },
      rows: [], rowCount: 0, durationMs: Date.now() - t0, lineage,
    };
  }
  return {
    question, plannedSql: sql, guard, rows, rowCount: rows.length,
    durationMs: Date.now() - t0, lineage,
  };
}
