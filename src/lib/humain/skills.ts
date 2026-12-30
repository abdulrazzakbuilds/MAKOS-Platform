/**
 * HUMAIN - the skills system (procedural memory).
 *
 * A skill is a reusable procedure the agent distilled from a successful
 * mission: name, one-line description (the trigger class), ordered steps and
 * the tools involved. Skills are listed in the system prompt index, loaded
 * on demand with skill_view, improved with skill_manage, and lifecycle-
 * managed (active → stale → archived) by activity age.
 */
import { db } from '@/lib/db';
import type { SkillRecord } from '@/types/humain';

const STALE_AFTER_DAYS = 14;
const ARCHIVE_AFTER_DAYS = 30;

/* --------------------------------- views ----------------------------------- */

interface SkillRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  stepsJson: string;
  toolsJson: string;
  origin: string;
  viewCount: number;
  usageCount: number;
  status: string;
  pinned: boolean;
  version: number;
  lastActivity: Date;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: SkillRow): SkillRecord {
  let steps: string[] = [];
  let tools: string[] = [];
  try {
    const s = JSON.parse(row.stepsJson) as unknown;
    if (Array.isArray(s)) steps = s.map(String);
  } catch { /* empty */ }
  try {
    const t = JSON.parse(row.toolsJson) as unknown;
    if (Array.isArray(t)) tools = t.map(String);
  } catch { /* empty */ }
  return {
    slug: row.slug,
    name: row.name,
    description: row.description,
    steps,
    tools,
    origin: row.origin === 'operator' ? 'operator' : row.origin === 'builtin' ? 'builtin' : 'self',
    viewCount: row.viewCount,
    usageCount: row.usageCount,
    status: row.status === 'stale' ? 'stale' : row.status === 'archived' ? 'archived' : 'active',
    version: row.version,
    lastActivity: row.lastActivity.toISOString(),
  };
}

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'skill';
}

/* ---------------------------------- reads ----------------------------------- */

export async function listActiveSkills(): Promise<SkillRecord[]> {
  await applyLifecycleTransitions();
  const rows = await db.humainSkill.findMany({
    where: { status: { not: 'archived' } },
    orderBy: [{ pinned: 'desc' }, { usageCount: 'desc' }],
    take: 24,
  });
  return rows.map(toView);
}

export async function listAllSkills(): Promise<SkillRecord[]> {
  await applyLifecycleTransitions();
  const rows = await db.humainSkill.findMany({
    orderBy: [{ status: 'asc' }, { usageCount: 'desc' }],
    take: 100,
  });
  return rows.map(toView);
}

export async function getSkill(name: string): Promise<SkillRecord | null> {
  const slug = slugify(name);
  const row = (await db.humainSkill.findUnique({ where: { slug } })) ?? null;
  if (!row) return null;
  const view = toView(row as SkillRow);
  // Loading a skill counts as a view + activity touch.
  await db.humainSkill.update({
    where: { id: row.id },
    data: { viewCount: { increment: 1 }, lastActivity: new Date(), status: 'active' },
  }).catch(() => undefined);
  return view;
}

/** Render the loaded skill as the model sees it (the SKILL body). */
export function renderSkillBody(skill: SkillRecord): string {
  const lines: string[] = [
    `# ${skill.name}`,
    skill.description,
    '',
    'Procedure:',
    ...skill.steps.map((s, i) => `${i + 1}. ${s}`),
  ];
  if (skill.tools.length > 0) lines.push('', `Tools: ${skill.tools.join(', ')}`);
  lines.push('', '(Apply this procedure to the current task; adapt details where the situation differs.)');
  return lines.join('\n');
}

/* -------------------------------- lifecycle --------------------------------- */

/** Pure automatic transitions by activity age (no LLM): active→stale→archived. */
async function applyLifecycleTransitions(): Promise<void> {
  const now = Date.now();
  const staleCutoff = new Date(now - STALE_AFTER_DAYS * 86_400_000);
  const archiveCutoff = new Date(now - ARCHIVE_AFTER_DAYS * 86_400_000);
  try {
    await db.humainSkill.updateMany({
      where: { status: 'active', pinned: false, lastActivity: { lt: staleCutoff } },
      data: { status: 'stale' },
    });
    await db.humainSkill.updateMany({
      where: { status: 'stale', pinned: false, lastActivity: { lt: archiveCutoff } },
      data: { status: 'archived' },
    });
  } catch {
    /* lifecycle is best-effort */
  }
}

/* -------------------------------- mutations --------------------------------- */

export interface CreateSkillInput {
  name: string;
  description: string;
  steps: string[];
  tools?: string[];
  origin?: 'self' | 'operator' | 'builtin';
}

export async function createSkill(input: CreateSkillInput): Promise<SkillRecord> {
  const name = input.name.trim().slice(0, 64);
  if (!name) throw new Error('skill name required');
  const slug = slugify(name);
  const existing = await db.humainSkill.findUnique({ where: { slug } });
  if (existing) {
    // Version bump: skills self-improve by rewriting in place.
    const updated = await db.humainSkill.update({
      where: { id: existing.id },
      data: {
        description: input.description.slice(0, 300),
        stepsJson: JSON.stringify(input.steps.map(String).slice(0, 12)),
        toolsJson: JSON.stringify((input.tools ?? []).map(String).slice(0, 16)),
        version: { increment: 1 },
        status: 'active',
        lastActivity: new Date(),
      },
    });
    return toView(updated as SkillRow);
  }
  const created = await db.humainSkill.create({
    data: {
      slug,
      name,
      description: input.description.slice(0, 300),
      stepsJson: JSON.stringify(input.steps.map(String).slice(0, 12)),
      toolsJson: JSON.stringify((input.tools ?? []).map(String).slice(0, 16)),
      origin: input.origin ?? 'self',
    },
  });
  return toView(created as SkillRow);
}

export async function patchSkill(
  name: string,
  patch: { description?: string; steps?: string[]; tools?: string[] }
): Promise<SkillRecord> {
  const slug = slugify(name);
  const row = await db.humainSkill.findUnique({ where: { slug } });
  if (!row) throw new Error(`skill "${slug}" not found`);
  const updated = await db.humainSkill.update({
    where: { id: row.id },
    data: {
      ...(patch.description !== undefined ? { description: patch.description.slice(0, 300) } : {}),
      ...(patch.steps !== undefined ? { stepsJson: JSON.stringify(patch.steps.map(String).slice(0, 12)) } : {}),
      ...(patch.tools !== undefined ? { toolsJson: JSON.stringify(patch.tools.map(String).slice(0, 16)) } : {}),
      version: { increment: 1 },
      lastActivity: new Date(),
      status: 'active',
    },
  });
  return toView(updated as SkillRow);
}

export async function deleteSkill(name: string): Promise<string> {
  const slug = slugify(name);
  const row = await db.humainSkill.findUnique({ where: { slug } });
  if (!row) throw new Error(`skill "${slug}" not found`);
  await db.humainSkill.update({
    where: { id: row.id },
    data: { status: 'archived' }, // archive, never hard-delete (recoverable)
  });
  return `archived skill "${slug}"`;
}

/** Mark a skill as actually used (tool overlap heuristic). */
export async function bumpSkillUsage(name: string): Promise<void> {
  const slug = slugify(name);
  await db.humainSkill.updateMany({
    where: { slug },
    data: { usageCount: { increment: 1 }, lastActivity: new Date(), status: 'active' },
  }).catch(() => undefined);
}

export async function skillStats(): Promise<{ total: number; active: number; self: number }> {
  const [total, active, self] = await Promise.all([
    db.humainSkill.count(),
    db.humainSkill.count({ where: { status: 'active' } }),
    db.humainSkill.count({ where: { origin: 'self' } }),
  ]);
  return { total, active, self };
}
