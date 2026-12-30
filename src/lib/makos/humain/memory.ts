/**
 * HUMAIN memory layer — agent-curated long-term memory + procedural skills.
 * Mirrors the self-improving loop: remember facts, recall them into context,
 * and persist reusable procedures (skills) that improve with use.
 */
import { db } from '@/lib/db';
import type { HumainMemoryEntry, HumainSkillDef } from '@/types/makos';

/* --------------------------------- memories --------------------------------- */

export async function listMemories(scope?: string): Promise<HumainMemoryEntry[]> {
  const rows = await db.humainMemory.findMany({
    where: scope ? { scope } : undefined,
    orderBy: [{ importance: 'desc' }, { createdAt: 'desc' }],
    take: 100,
  });
  return rows.map(toMemory);
}

export async function saveMemory(input: {
  content: string;
  scope?: string;
  kind?: string;
  tags?: string[];
  importance?: number;
  sourceTurn?: string;
}): Promise<HumainMemoryEntry> {
  const row = await db.humainMemory.create({
    data: {
      content: input.content.slice(0, 2000),
      scope: (input.scope ?? 'operator').slice(0, 40),
      kind: (input.kind ?? 'fact').slice(0, 40),
      tags: JSON.stringify((input.tags ?? []).map(String).slice(0, 8)),
      importance: Math.min(1, Math.max(0, input.importance ?? 0.6)),
      sourceTurn: input.sourceTurn ?? null,
    },
  });
  return toMemory(row);
}

export async function deleteMemory(id: string): Promise<boolean> {
  const res = await db.humainMemory.deleteMany({ where: { id } });
  return res.count > 0;
}

/** Keyword recall (the kernel's lexical lane — deterministic, no LLM). */
export async function recallMemories(query: string, limit = 5): Promise<HumainMemoryEntry[]> {
  const words = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);
  if (words.length === 0) return [];
  const rows = await db.humainMemory.findMany({
    orderBy: [{ importance: 'desc' }, { createdAt: 'desc' }],
    take: 200,
  });
  const scored = rows
    .map((row) => {
      const hay = `${row.content} ${row.scope} ${row.kind}`.toLowerCase();
      let score = 0;
      for (const w of words) {
        if (hay.includes(w)) score += 1;
        // Whole-word match counts double.
        if (new RegExp(`\\b${w}\\b`).test(hay)) score += 1;
      }
      return { row, score: score + row.importance };
    })
    .filter((s) => s.score >= 1.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored.map((s) => toMemory(s.row));
}

function toMemory(row: {
  id: string; scope: string; kind: string; content: string;
  tags: string; importance: number; createdAt: Date;
}): HumainMemoryEntry {
  let tags: string[] = [];
  try {
    const parsed = JSON.parse(row.tags) as unknown;
    if (Array.isArray(parsed)) tags = parsed.map(String);
  } catch {
    tags = [];
  }
  return {
    id: row.id,
    scope: row.scope,
    kind: row.kind,
    content: row.content,
    tags,
    importance: row.importance,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Compact memory digest for the system prompt. */
export async function memoryDigest(limit = 8): Promise<string> {
  const memories = await listMemories();
  if (memories.length === 0) return '(no long-term memories yet)';
  return memories
    .slice(0, limit)
    .map((m) => `- [${m.scope}/${m.kind}] ${m.content}`)
    .join('\n');
}

/* ---------------------------------- skills ---------------------------------- */

export async function listSkills(): Promise<HumainSkillDef[]> {
  const rows = await db.humainSkill.findMany({ orderBy: { createdAt: 'asc' } });
  return rows.map(toSkill);
}

export async function saveSkill(input: {
  name: string;
  description?: string;
  steps: string[];
  tools?: string[];
  origin?: 'self' | 'operator' | 'builtin';
}): Promise<HumainSkillDef> {
  const slugBase = input.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || 'skill';
  // Unique slug with numeric suffix.
  let slug = slugBase;
  let n = 2;
  for (;;) {
    const clash = await db.humainSkill.findUnique({ where: { slug } });
    if (!clash) break;
    slug = `${slugBase}-${n++}`;
  }
  const row = await db.humainSkill.create({
    data: {
      slug,
      name: input.name.slice(0, 80),
      description: (input.description ?? '').slice(0, 400),
      stepsJson: JSON.stringify(input.steps.map(String).slice(0, 12)),
      toolsJson: JSON.stringify((input.tools ?? []).map(String).slice(0, 12)),
      origin: input.origin ?? 'self',
    },
  });
  return toSkill(row);
}

export async function bumpSkillUsage(slug: string): Promise<void> {
  try {
    await db.humainSkill.update({
      where: { slug },
      data: { usageCount: { increment: 1 }, updatedAt: new Date() },
    });
  } catch {
    // Skill may have been removed mid-run — usage telemetry is best-effort.
  }
}

export async function deleteSkill(id: string): Promise<boolean> {
  const res = await db.humainSkill.deleteMany({ where: { id } });
  return res.count > 0;
}

function toSkill(row: {
  id: string; slug: string; name: string; description: string;
  stepsJson: string; toolsJson: string; origin: string;
  usageCount: number; createdAt: Date;
}): HumainSkillDef {
  let steps: string[] = [];
  let tools: string[] = [];
  try {
    const s = JSON.parse(row.stepsJson) as unknown;
    if (Array.isArray(s)) steps = s.map(String);
    const t = JSON.parse(row.toolsJson) as unknown;
    if (Array.isArray(t)) tools = t.map(String);
  } catch {
    /* keep empty */
  }
  const origin = (['self', 'operator', 'builtin'] as const).includes(
    row.origin as HumainSkillDef['origin']
  )
    ? (row.origin as HumainSkillDef['origin'])
    : 'self';
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    steps,
    tools,
    origin,
    usageCount: row.usageCount,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Compact skill digest for the system prompt. */
export async function skillDigest(): Promise<string> {
  const skills = await listSkills();
  if (skills.length === 0) return '(no skills yet)';
  return skills
    .map((s) => `- /${s.slug} "${s.name}": ${s.description} [steps: ${s.steps.length}, used ${s.usageCount}x, ${s.origin}]`)
    .join('\n');
}
