/**
 * MAKOS AI HQ API - AI connections.
 * GET  → list connected providers / gateways
 * POST → connect a new provider (scoped)
 */
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const KINDS = ['zai', 'openai', 'anthropic', 'google', 'moonshot', 'mcp', 'webhook', 'custom'];

export async function GET() {
  const connections = await db.hqConnection.findMany({ orderBy: { createdAt: 'asc' } });
  return Response.json({ ok: true, data: connections });
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }
  const label = typeof body.label === 'string' ? body.label.trim() : '';
  const kind = typeof body.kind === 'string' && KINDS.includes(body.kind) ? body.kind : 'custom';
  if (!label) return Response.json({ ok: false, error: 'Field "label" is required' }, { status: 400 });

  const scopes = Array.isArray(body.scopes)
    ? body.scopes.filter((x): x is string => typeof x === 'string').slice(0, 8)
    : [];

  const connection = await db.hqConnection.create({
    data: {
      kind,
      label,
      detail: typeof body.detail === 'string' ? body.detail : '',
      status: 'connected',
      scopesJson: JSON.stringify(scopes),
    },
  });
  await db.hqActivity.create({
    data: {
      kind: 'connection',
      actor: 'operator',
      color: '#5eead4',
      message: `Connected ${label} (${kind}).`,
    },
  });
  return Response.json({ ok: true, data: connection });
}
