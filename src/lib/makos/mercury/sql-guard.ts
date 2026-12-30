// ═══════════════════════════════════════════════════════════════════════════
// MAKOS mercury/sql-guard.ts — Read-only SQL validation.
// Port of the data-plane's sqlparse-based safety layer: every generated SQL statement
// must pass this guard before execution. DML/DDL/PRAGMA and multi-statement
// injections are rejected unless explicitly allow-listed by an admin.
// ═══════════════════════════════════════════════════════════════════════════

/** Statements that mutate state — rejected in read-only mode. */
const FORBIDDEN_KEYWORDS = [
  'insert', 'update', 'delete', 'drop', 'alter', 'create', 'replace',
  'truncate', 'merge', 'grant', 'revoke', 'attach', 'detach', 'pragma',
  'vacuum', 'reindex', 'analyze',
];

export interface SqlGuardResult {
  allowed: boolean;
  reason?: string;
  /** Normalized single statement (comments stripped, whitespace collapsed) */
  normalized: string;
}

/**
 * Validate a SQL statement for read-only execution.
 * Port of the data-plane's `sql_parse` + judgement flow with additional protections:
 *   • multi-statement injection (`;` chaining) rejected
 *   • comment-stripping before analysis (no `-- DROP TABLE` evasion)
 *   • string literals preserved during keyword scan (no `'DROP'` false-positives)
 */
export function guardSql(rawSql: string, readOnly = true): SqlGuardResult {
  // Strip comments (line + block)
  const noComments = rawSql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .trim();
  const normalized = noComments.replace(/\s+/g, ' ').trim();

  if (!normalized) {
    return { allowed: false, reason: 'Empty SQL statement.', normalized };
  }

  // Multi-statement guard — exactly one statement permitted
  const literalStripped = stripStringLiterals(normalized);
  const statementCount = (literalStripped.match(/;/g) ?? []).length;
  const endsWithSemicolon = literalStripped.trimEnd().endsWith(';');
  const effectiveCount = statementCount - (endsWithSemicolon ? 1 : 0);
  if (effectiveCount > 0) {
    return {
      allowed: false,
      reason: 'Multiple SQL statements are not permitted (injection guard).',
      normalized,
    };
  }

  if (readOnly) {
    const first = firstWord(literalStripped);
    if (first !== 'select' && first !== 'with' && first !== 'explain' && first !== 'values') {
      return {
        allowed: false,
        reason: `Read-only enforcement: "${first}" statements are blocked. Only SELECT queries are permitted.`,
        normalized,
      };
    }
    for (const kw of FORBIDDEN_KEYWORDS) {
      // Word-boundary scan over literal-stripped text
      const re = new RegExp(`\\b${kw}\\b`, 'i');
      if (re.test(literalStripped)) {
        return {
          allowed: false,
          reason: `Read-only enforcement: forbidden keyword "${kw.toUpperCase()}" detected.`,
          normalized,
        };
      }
    }
  }

  return { allowed: true, normalized };
}

function firstWord(sql: string): string {
  const m = sql.match(/^\s*([a-zA-Z]+)/);
  return (m?.[1] ?? '').toLowerCase();
}

/** Replace string literals with placeholders so keyword scans can't be evaded. */
function stripStringLiterals(sql: string): string {
  let out = '';
  let inString = false;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (c === "'" && sql[i + 1] === "'") {
      if (inString) out += ' ';
      i += 2;
      continue;
    }
    if (c === "'") {
      inString = !inString;
      out += inString ? ' ' : ' ';
      i++;
      continue;
    }
    out += inString ? ' ' : c;
    i++;
  }
  return out;
}
