// MAKOS model connections - the operator's real provider lanes.
// GET: provider catalog + saved connections. POST: connect / update / remove.

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { PROVIDERS, PROVIDER_BY_ID, probeProvider } from '@/lib/makos/hq/providers';

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    const rows = await db.modelConnection.findMany({ orderBy: { createdAt: 'asc' } });
    return {
      providers: PROVIDERS.map((p) => ({
        id: p.id,
        label: p.label,
        brand: p.brand,
        driver: p.driver,
        defaultBaseUrl: p.baseUrl,
        defaultModel: p.defaultModel,
        models: p.models,
        keyless: p.keyless ?? false,
        keyUrl: p.keyUrl ?? null,
        note: p.note,
      })),
      connections: rows.map((r) => ({
        id: r.id,
        providerId: r.providerId,
        label: r.label,
        baseUrl: r.baseUrl,
        // never ship the key back to the client
        hasKey: r.apiKey.length > 0,
        status: r.status,
        latencyMs: r.latencyMs,
        models: JSON.parse(r.modelsJson || '[]') as string[],
        defaultModel: r.defaultModel,
        lastProbeAt: r.lastProbeAt?.toISOString() ?? null,
        lastError: r.lastError,
      })),
    };
  });
}

interface ConnectBody {
  action: 'save' | 'remove' | 'test';
  providerId: string;
  label?: string;
  apiKey?: string;
  baseUrl?: string;
  defaultModel?: string;
}

export async function POST(req: NextRequest) {
  const body = await readJson<ConnectBody>(req);
  return withMakos(req, async () => {
    const def = PROVIDER_BY_ID[body.providerId];
    if (!def) throw new Error('Unknown provider.');

    if (body.action === 'remove') {
      await db.modelConnection.deleteMany({ where: { providerId: body.providerId } });
      return { removed: body.providerId };
    }

    if (body.action === 'test') {
      const existing = await db.modelConnection.findFirst({ where: { providerId: body.providerId } });
      const probeInput = {
        providerId: body.providerId,
        apiKey: body.apiKey ?? existing?.apiKey ?? '',
        baseUrl: body.baseUrl ?? existing?.baseUrl ?? def.baseUrl,
      };
      const probe = await probeProvider(probeInput);
      if (existing) {
        await db.modelConnection.update({
          where: { id: existing.id },
          data: {
            status: probe.ok ? 'live' : 'down',
            latencyMs: probe.latencyMs,
            modelsJson: JSON.stringify(probe.models),
            lastProbeAt: new Date(),
            lastError: probe.error,
          },
        });
      }
      return { providerId: body.providerId, ...probe };
    }

    // action: save - create or update the connection, then probe immediately.
    const apiKey = (body.apiKey ?? '').trim();
    const baseUrl = (body.baseUrl ?? '').trim() || def.baseUrl;
    const defaultModel = (body.defaultModel ?? '').trim() || def.defaultModel;
    if (def.driver !== 'house' && !def.keyless && apiKey.length === 0) {
      throw new Error('This provider needs an API key.');
    }

    const probe = await probeProvider({ providerId: body.providerId, apiKey, baseUrl });
    const data = {
      providerId: body.providerId,
      label: (body.label ?? '').trim() || def.label,
      apiKey,
      baseUrl,
      defaultModel,
      status: probe.ok ? 'live' : 'down',
      latencyMs: probe.latencyMs,
      modelsJson: JSON.stringify(probe.models),
      lastProbeAt: new Date(),
      lastError: probe.error,
    };

    const existing = await db.modelConnection.findFirst({ where: { providerId: body.providerId } });
    const row = existing
      ? await db.modelConnection.update({ where: { id: existing.id }, data })
      : await db.modelConnection.create({ data });

    if (probe.ok) {
      await db.hqActivity.create({
        data: {
          kind: 'connection',
          actor: 'operator',
          message: `${data.label} connected - live in ${probe.latencyMs}ms.`,
        },
      });
    }

    return {
      id: row.id,
      providerId: row.providerId,
      status: row.status,
      latencyMs: row.latencyMs,
      models: probe.models,
      error: probe.error,
    };
  });
}

export const dynamic = 'force-dynamic';
