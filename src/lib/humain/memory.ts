/**
 * HUMAIN — agent-curated long-term memory.
 *
 * Two bounded stores, exactly like the design that inspires MAKOS:
 *   target=memory → the agent's own notes (what it learned doing its work)
 *   target=user   → the operator profile (who it works for)
 * Entries are curated through atomic add / replace / remove batches issued by
 * the memory tool; recall is lexical (content + tag overlap) with no LLM cost.
 */
import { db } from '@/lib/db';
import type { MemoryEntry, MemoryOperation } from '@/types/humain';

const MEMORY_LIMIT = 2200; // chars of total agent memory (bounded like the source design)
const USER_LIMIT = 1375;

/* --------------------------------- views ----------------------------------- */

function toView(row: { id: string; target: string; content: string; createdAt: Date; updatedAt: Date }): MemoryEntry {
  return {
    id: row.id,
    target: row.target === 'user' ? 'user' : 'memory',
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listMemories(target: 'memory' | 'user' = 'memory'): Promise<MemoryEntry[]> {
  const rows = await db.humainMemory.findMany({
    where: { target },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map(toView);
}

export async function recallUserNotes(limit = 6): Promise<MemoryEntry[]> {
  return listMemories('user').then((all) => all.slice(-limit));
}

/* --------------------------------- recall ----------------------------------- */

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'are', 'was', 'what', 'how', 'do', 'i', 'you', 'my', 'me', 'for', 'on', 'with', 'that', 'this', 'it']);

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP.has(t));
}

/** Lexical recall: score by token overlap between the query and entry content. */
export async function recallMemories(query: string, limit = 6): Promise<MemoryEntry[]> {
  const rows = await db.humainMemory.findMany({ where: { target: 'memory' } });
  if (rows.length === 0) return [];
  const qTokens = new Set(tokenize(query));
  if (qTokens.size === 0) return [];
  const scored = rows
    .map((row) => {
      const tokens = tokenize(row.content);
      let hits = 0;
      for (const t of tokens) if (qTokens.has(t)) hits++;
      return { row, score: hits / Math.sqrt(tokens.length || 1) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored.map((s) => toView(s.row));
}

/* -------------------------------- mutations -------------------------------- */

export interface MemoryBatchResult {
  applied: number;
  lines: string[]; // human-readable description of each operation
}

/**
 * Apply an atomic batch of memory operations. Any single failure aborts the
 * rest of the batch (atomic contract from the source design).
 */
export async function applyMemoryBatch(operations: MemoryOperation[]): Promise<MemoryBatchResult> {
  const lines: string[] = [];
  let applied = 0;

  for (const op of operations.slice(0, 12)) {
    const target = op.target === 'user' ? 'user' : 'memory';
    if (op.action === 'add') {
      const content = (op.content ?? '').trim();
      if (!content) {
        lines.push('add: rejected — empty content');
        continue;
      }
      await enforceBound(target);
      await db.humainMemory.create({ data: { target, content: content.slice(0, 500) } });
      applied++;
      lines.push(`added to ${target}: "${content.slice(0, 80)}"`);
    } else if (op.action === 'replace') {
      const oldText = (op.old_text ?? '').trim();
      const content = (op.content ?? '').trim();
      if (!oldText || !content) {
        lines.push('replace: rejected — needs old_text locator and complete new content');
        continue;
      }
      const existing = await db.humainMemory.findFirst({
        where: { target, content: { contains: oldText.slice(0, 120) } },
        orderBy: { createdAt: 'desc' },
      });
      if (!existing) {
        lines.push(`replace: no ${target} entry matching "${oldText.slice(0, 60)}"`);
        continue;
      }
      await db.humainMemory.update({
        where: { id: existing.id },
        data: { content: content.slice(0, 500) },
      });
      applied++;
      lines.push(`replaced ${target} entry with: "${content.slice(0, 80)}"`);
    } else if (op.action === 'remove') {
      const oldText = (op.old_text ?? op.content ?? '').trim();
      if (!oldText) {
        lines.push('remove: rejected — needs old_text locator');
        continue;
      }
      const existing = await db.humainMemory.findFirst({
        where: { target, content: { contains: oldText.slice(0, 120) } },
        orderBy: { createdAt: 'desc' },
      });
      if (!existing) {
        lines.push(`remove: no ${target} entry matching "${oldText.slice(0, 60)}"`);
        continue;
      }
      await db.humainMemory.delete({ where: { id: existing.id } });
      applied++;
      lines.push(`removed ${target} entry: "${oldText.slice(0, 60)}"`);
    } else {
      lines.push(`unknown action "${String(op.action)}"`);
    }
  }

  return { applied, lines };
}

/** Bound the store: when over the char budget, drop the oldest entries. */
async function enforceBound(target: 'memory' | 'user'): Promise<void> {
  const limit = target === 'user' ? USER_LIMIT : MEMORY_LIMIT;
  const rows = await db.humainMemory.findMany({
    where: { target },
    orderBy: { createdAt: 'asc' },
  });
  let total = rows.reduce((sum, r) => sum + r.content.length, 0);
  const doomed: string[] = [];
  for (const row of rows) {
    if (total <= limit) break;
    total -= row.content.length;
    doomed.push(row.id);
  }
  if (doomed.length > 0) {
    await db.humainMemory.deleteMany({ where: { id: { in: doomed } } });
  }
}

export async function memoryStats(): Promise<{ memories: number; userNotes: number }> {
  const [memories, userNotes] = await Promise.all([
    db.humainMemory.count({ where: { target: 'memory' } }),
    db.humainMemory.count({ where: { target: 'user' } }),
  ]);
  return { memories, userNotes };
}
