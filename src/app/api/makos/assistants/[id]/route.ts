// MAKOS assistants/[id] — Single-assistant CRUD (the orchestration-plane Assistant DNA).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { audit } from '@/lib/makos/core/security';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    const a = await db.assistant.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!a) throw new Error('Assistant not found.');
    // Thread count via groupBy aggregate — no N+1.
    const threadAgg = await db.thread.groupBy({
      by: ['assistantId'],
      where: { assistantId: a.id },
      _count: { _all: true },
    });
    const threadCount = threadAgg.find((r) => r.assistantId === a.id)?._count?._all ?? 0;
    return {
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
      threadCount,
      createdAt: a.createdAt.toISOString(),
      updatedAt: a.updatedAt.toISOString(),
    };
  });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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
      enabled?: boolean;
    }>(req);

    const existing = await db.assistant.findFirst({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (!existing) throw new Error('Assistant not found.');

    // If renaming, ensure uniqueness inside the workspace.
    if (body.name !== undefined && body.name !== existing.name) {
      const name = body.name.trim();
      if (!name) throw new Error('Assistant name cannot be empty.');
      const dup = await db.assistant.findFirst({
        where: { workspaceId: ctx.workspaceId, name, NOT: { id } },
      });
      if (dup) throw new Error(`An assistant named "${name}" already exists.`);
    }

    const updated = await db.assistant.update({
      where: { id },
      data: {
        name: body.name?.trim() ?? undefined,
        description: body.description?.trim() ?? undefined,
        icon: body.icon?.trim() || undefined,
        model: body.model?.trim() || undefined,
        systemPrompt: body.systemPrompt ?? undefined,
        memoryType: clampMemoryType(body.memoryType) ?? undefined,
        memoryWindow: clampInt(body.memoryWindow, 1, 50, 10) ?? undefined,
        temperature: clampFloat(body.temperature, 0, 2, 0.7) ?? undefined,
        toolsJson: body.tools !== undefined ? JSON.stringify(body.tools) : undefined,
        retrievalsJson: body.retrievals !== undefined ? JSON.stringify(body.retrievals) : undefined,
        enabled: body.enabled ?? undefined,
      },
    });

    await audit({
      workspaceId: ctx.workspaceId,
      plane: 'core',
      action: 'assistant.update',
      resourceType: 'assistant',
      resourceId: id,
      status: 'ok',
      details: { fields: Object.keys(body) },
    });

    return { id: updated.id, name: updated.name, updatedAt: updated.updatedAt.toISOString() };
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMakos(req, async (ctx) => {
    // Detach threads first so they don't cascade-delete (the orchestration-plane semantics).
    await db.thread.updateMany({
      where: { assistantId: id, workspaceId: ctx.workspaceId },
      data: { assistantId: null },
    });
    const deleted = await db.assistant.deleteMany({
      where: { id, workspaceId: ctx.workspaceId },
    });
    if (deleted.count === 0) throw new Error('Assistant not found.');
    await audit({
      workspaceId: ctx.workspaceId,
      plane: 'core',
      action: 'assistant.delete',
      resourceType: 'assistant',
      resourceId: id,
      status: 'ok',
      details: { detachedThreads: true },
    });
    return { deleted: id };
  });
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return [];
  }
}
function clampMemoryType(t?: string): string | undefined {
  if (t === undefined) return undefined;
  return ['naive', 'window', 'summary', 'vector'].includes(t) ? t : 'window';
}
function clampInt(v: unknown, min: number, max: number, dflt: number): number | undefined {
  if (v === undefined) return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.round(n)));
}
function clampFloat(v: unknown, min: number, max: number, dflt: number): number | undefined {
  if (v === undefined) return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, n));
}

export const dynamic = 'force-dynamic';
