/**
 * MAKOS Mercury (data plane) — natural language → SQL.
 * One model call per request; output is sanitized to a single SELECT.
 */
import type { TableMeta } from '@/types/makos';
import { chatComplete } from '../core/llm';
import { guardSql } from './engine';

export interface TextToSqlResult {
  sql: string;
  explanation: string;
}

function compactSchema(tables: TableMeta[]): string {
  return tables
    .map(
      (t) =>
        `${t.name} (${t.rowCount} rows): ${t.columns.map((c) => `${c.name} ${c.type}`).join(', ')}`
    )
    .join('\n');
}

function sanitizeSql(raw: string): string | null {
  let text = raw.trim();
  // Strip markdown fences.
  text = text.replace(/```(?:sql|SQL)?/g, '').replace(/```/g, '').trim();
  // Take the first line that looks like SQL, joined until a terminating ';'.
  const lines = text.split('\n').map((l) => l.trim());
  const startIdx = lines.findIndex((l) => /^(SELECT|WITH)\b/i.test(l));
  if (startIdx >= 0) {
    const collected: string[] = [];
    for (let i = startIdx; i < lines.length; i++) {
      const line = lines[i];
      if (i > startIdx && /^(--|\/\/|#)/.test(line)) continue;
      collected.push(line);
      if (line.endsWith(';')) break;
    }
    text = collected.join(' ');
  }
  text = text.replace(/;\s*$/, '').trim();
  if (!/^(SELECT|WITH)\b/i.test(text)) return null;
  return text;
}

/** Turn a natural-language question into a read-only SQLite SELECT. */
export async function textToSql(
  question: string,
  tables: TableMeta[]
): Promise<TextToSqlResult> {
  if (tables.length === 0) {
    throw new Error('No datasets are connected. Register a data source first.');
  }
  const raw = await chatComplete(
    [
      {
        role: 'system',
        content:
          'You are the Mercury data-plane SQL generator of the MAKOS platform. You write SQLite. ' +
          'Return ONLY one single SQLite SELECT statement on a single logical line. ' +
          'No explanations, no markdown, no comments, no semicolons needed. ' +
          'Use only the tables and columns listed. Aggregate and alias result columns clearly (e.g. AS total_revenue).',
      },
      {
        role: 'user',
        content: `Schema:\n${compactSchema(tables)}\n\nQuestion: ${question}`,
      },
    ],
    { fallback: '', temperature: 0.1 }
  );

  const sql = sanitizeSql(raw);
  if (!sql) {
    throw new Error('Could not generate a valid SQL statement for that question.');
  }
  // Final gate through the engine guard — generated SQL must obey the same rules.
  const guarded = guardSql(sql);

  const tableNames = tables.map((t) => t.name).join(', ');
  return {
    sql: guarded,
    explanation: `Generated a read-only SQLite query over ${tables.length} dataset(s) [${tableNames}] answering: "${question}"`,
  };
}
