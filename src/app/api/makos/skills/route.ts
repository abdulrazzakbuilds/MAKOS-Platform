// MAKOS skills — Skill registry + execution (the data-plane skills port).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { mercuryEngine } from '@/lib/makos/mercury/engine';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    const skills = await db.skill.findMany({ orderBy: [{ isBuiltin: 'desc' }, { name: 'asc' }] });
    return skills.map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      description: s.description,
      category: s.category,
      plane: s.plane,
      icon: s.icon,
      version: s.version,
      isBuiltin: s.isBuiltin,
      usageCount: s.usageCount,
      definition: JSON.parse(s.definitionJson),
    }));
  });
}

export async function POST(req: NextRequest) {
  const body = await readJson<{ slug?: string; inputs?: Record<string, string | number>; context?: Record<string, unknown>; threadId?: string }>(req);
  return withMakos(req, async () => {
    if (!body.slug) throw new Error('Provide a skill slug.');
    return mercuryEngine.skill({
      slug: body.slug,
      inputs: body.inputs ?? {},
      context: body.context,
      threadId: body.threadId,
    });
  });
}

export const dynamic = 'force-dynamic';
export const maxDuration = 120;
