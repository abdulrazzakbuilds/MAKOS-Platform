// MAKOS assistants — the orchestration-plane Assistant DNA, first-class registry.
// Lists, creates, and seeds builtin assistants bound to the workspace.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { audit } from '@/lib/makos/core/security';

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const rows = await db.assistant.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { createdAt: 'asc' },
      include: { _count: { select: { threads: true } } },
    });
    return {
      assistants: rows.map((a) => ({
        id: a.id,
        name: a.name,
        description: a.description,
        icon: a.icon,
        model: a.model,
        systemPrompt: a.systemPrompt,
        memoryType: a.memoryType,
        memoryWindow: a.memoryWindow,
        temperature: a.temperature,
        tools: safeParse(a.toolsJson),
        retrievals: safeParse(a.retrievalsJson),
        enabled: a.enabled,
        threadCount: a._count.threads,
        createdAt: a.createdAt.toISOString(),
        updatedAt: a.updatedAt.toISOString(),
      })),
    };
  });
}

export async function POST(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const body = await readJson<{
      name?: string;
      description?: string;
      icon?: string;
      model?: string;
      systemPrompt?: string;
      memoryType?: string;
      memoryWindow?: number;
      temperature?: number;
      tools?: string[];
      retrievals?: Array<{ topK: number }>;
    }>(req);

    const name = (body.name ?? '').trim();
    if (!name) throw new Error('Assistant name is required.');
    if (name.length > 80) throw new Error('Assistant name must be ≤ 80 characters.');

    const dup = await db.assistant.findFirst({
      where: { workspaceId: ctx.workspaceId, name },
    });
    if (dup) throw new Error(`An assistant named "${name}" already exists.`);

    const created = await db.assistant.create({
      data: {
        workspaceId: ctx.workspaceId,
        name,
        description: body.description?.trim() ?? '',
        icon: body.icon?.trim() || '✦',
        model: body.model?.trim() || 'glm-4.6',
        systemPrompt: body.systemPrompt ?? '',
        memoryType: clampMemoryType(body.memoryType),
        memoryWindow: clampInt(body.memoryWindow, 1, 50, 10),
        temperature: clampFloat(body.temperature, 0, 2, 0.7),
        toolsJson: JSON.stringify(body.tools ?? []),
        retrievalsJson: JSON.stringify(body.retrievals ?? []),
        enabled: true,
      },
    });

    await audit({
      workspaceId: ctx.workspaceId,
      plane: 'core',
      action: 'assistant.create',
      resourceType: 'assistant',
      resourceId: created.id,
      status: 'ok',
      details: { name },
    });

    return {
      id: created.id,
      name: created.name,
      icon: created.icon,
    };
  });
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return [];
  }
}
function clampMemoryType(t?: string): string {
  return ['naive', 'window', 'summary', 'vector'].includes(t ?? '') ? t! : 'window';
}
function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}
function clampFloat(v: unknown, min: number, max: number, dflt: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

export const dynamic = 'force-dynamic';
