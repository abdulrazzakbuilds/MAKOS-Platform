/**
 * MAKOS Runtime API — the Z.ai collaboration surface (v0.4).
 * GET  → model gateway (primary + local endpoints), agentic runtime,
 *        hosting & servers snapshot.
 * POST → { action: 'add' | 'check' | 'remove', ... } to manage local model
 *        endpoints with REAL reachability probes (OpenAI-compatible
 *        /v1/models or Ollama-style /api/tags), 3s timeout, latency recorded.
 */
import { NextRequest } from 'next/server';
import { db } from '@/lib/db';
import { getSystemStatus } from '@/lib/makos/core/kernel';
import { toolCatalogInfo } from '@/lib/humain/tools';
import { memoryStats } from '@/lib/humain/memory';
import { skillStats } from '@/lib/humain/skills';
import type { LocalModelEndpoint, RuntimeSnapshot } from '@/types/makos';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/* ------------------------------ endpoint probe ----------------------------- */

function joinUrl(base: string, path: string): string {
  const b = base.replace(/\/+$/, '');
  return `${b}${path}`;
}

async function probeEndpoint(baseUrl: string): Promise<{ ok: boolean; latencyMs: number }> {
  const started = Date.now();
  const candidates = [joinUrl(baseUrl, '/v1/models'), joinUrl(baseUrl, '/api/tags')];
  for (const url of candidates) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      clearTimeout(timer);
      if (res.ok) return { ok: true, latencyMs: Date.now() - started };
    } catch {
      clearTimeout(timer);
      // try the next candidate shape
    }
  }
  return { ok: false, latencyMs: Date.now() - started };
}

function normalizeBase(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (/^https?:\/\//.test(trimmed)) return trimmed;
  return `http://${trimmed}`;
}

/* ---------------------------------- GET ------------------------------------ */

export async function GET() {
  try {
    const [system, tools, memory, skills, sessions, endpoints] = await Promise.all([
      getSystemStatus(),
      Promise.resolve(toolCatalogInfo()),
      memoryStats().catch(() => ({ memories: 0, userNotes: 0 })),
      skillStats().catch(() => ({ total: 0, active: 0, self: 0 })),
      db.humainSession.count().catch(() => 0),
      db.modelEndpoint.findMany({ orderBy: { createdAt: 'asc' } }).catch(() => []),
    ]);

    const meshAgents = [
      { name: 'ATLAS', role: 'Data & analytics operations', status: 'nominal' },
      { name: 'NOVA', role: 'Data science & synthesis', status: 'nominal' },
    ];

    const snapshot: RuntimeSnapshot = {
      primary: {
        provider: 'zai',
        label: 'Z.ai GLM-4 Plus',
        model: 'glm-4-plus',
        role: 'Reasoning, chat and agent runs',
        status: 'connected',
        via: 'In-process SDK — every HUMAIN turn runs on it',
      },
      local: endpoints.map((e) => ({
        id: e.id,
        name: e.name,
        provider: e.provider,
        baseUrl: e.baseUrl,
        model: e.model,
        status: (e.status as LocalModelEndpoint['status']) ?? 'unknown',
        lastCheckAt: e.lastCheckAt ? e.lastCheckAt.toISOString() : null,
        lastLatencyMs: e.lastLatencyMs,
      })) satisfies LocalModelEndpoint[],
      agentic: {
        master: {
          name: 'HUMAIN',
          status: 'ready',
          tools: tools.length,
          memories: memory.memories,
          skills: skills.active,
          sessions,
          capabilities: ['Deep missions', 'Tool runs', 'Memory & skills'],
        },
        agents: meshAgents,
        planes: system.planes.map((p) => ({
          plane: p.plane,
          name: p.name,
          role: p.role,
          status: p.status,
          load: p.load,
        })),
      },
      hosting: {
        server: {
          name: 'MAKOS app server',
          status: 'nominal',
          uptimeSec: system.uptimeSec,
          port: 3000,
        },
        database: {
          engine: 'SQLite · Prisma',
          status: 'connected',
          endpoints: endpoints.length,
        },
        kernel: { version: system.version, build: 'quiet' },
        totals: system.totals,
      },
    };

    return Response.json(snapshot);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Runtime snapshot unavailable' },
      { status: 500 }
    );
  }
}

/* ---------------------------------- POST ----------------------------------- */

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: string;
      id?: string;
      name?: string;
      baseUrl?: string;
      model?: string;
    };

    /* connect a new local endpoint */
    if (body.action === 'add') {
      const name = (body.name ?? '').trim();
      const baseUrl = normalizeBase(body.baseUrl ?? '');
      const model = (body.model ?? '').trim();
      if (!name || !baseUrl || !model) {
        return Response.json(
          { ok: false, error: 'Name, base URL and model are required.' },
          { status: 400 }
        );
      }
      const probe = await probeEndpoint(baseUrl);
      const created = await db.modelEndpoint.create({
        data: {
          name,
          provider: 'local',
          baseUrl,
          model,
          status: probe.ok ? 'online' : 'offline',
          lastCheckAt: new Date(),
          lastLatencyMs: probe.latencyMs,
        },
      });
      return Response.json({
        ok: true,
        endpoint: { ...created, lastCheckAt: created.lastCheckAt?.toISOString() ?? null },
        reachable: probe.ok,
      });
    }

    /* re-probe an endpoint */
    if (body.action === 'check') {
      if (!body.id) return Response.json({ ok: false, error: 'id required' }, { status: 400 });
      const ep = await db.modelEndpoint.findUnique({ where: { id: body.id } });
      if (!ep) return Response.json({ ok: false, error: 'Endpoint not found' }, { status: 404 });
      const probe = await probeEndpoint(ep.baseUrl);
      const updated = await db.modelEndpoint.update({
        where: { id: body.id },
        data: {
          status: probe.ok ? 'online' : 'offline',
          lastCheckAt: new Date(),
          lastLatencyMs: probe.latencyMs,
        },
      });
      return Response.json({
        ok: true,
        endpoint: { ...updated, lastCheckAt: updated.lastCheckAt?.toISOString() ?? null },
        reachable: probe.ok,
      });
    }

    /* remove */
    if (body.action === 'remove') {
      if (!body.id) return Response.json({ ok: false, error: 'id required' }, { status: 400 });
      await db.modelEndpoint.delete({ where: { id: body.id } }).catch(() => undefined);
      return Response.json({ ok: true });
    }

    return Response.json({ ok: false, error: 'Unknown action' }, { status: 400 });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Runtime action failed' },
      { status: 500 }
    );
  }
}
