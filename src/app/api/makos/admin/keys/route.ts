// MAKOS admin/keys — Per-plane API key management (SaaS service-account surface).
// the knowledge-plane `api_keys` + the orchestration-plane `api_keys` DNA: list, mint, revoke.
// Keys are SHA-256 hashed at rest; the plaintext is shown ONCE on creation.
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { getPrincipalUser, audit, hashApiKey } from '@/lib/makos/core/security';
import { randomBytes } from 'node:crypto';

/** Generate a MAKOS-prefixed API key with a 24-byte random tail. */
function mintRawKey(): string {
  return `makos_${randomBytes(24).toString('hex')}`;
}

const VALID_SCOPES = new Set([
  'chat:write', 'chat:read',
  'data:read', 'data:write',
  'knowledge:read', 'knowledge:write',
  'action:execute', 'action:files',
  'workflows:run', 'workflows:write',
  'mcp:call',
  'admin:read',
]);

export async function GET(req: NextRequest) {
  return withMakos(req, async () => {
    const principal = await getPrincipalUser();
    const keys = await db.apiKey.findMany({
      where: { userId: principal.id },
      orderBy: { createdAt: 'desc' },
    });
    return {
      keys: keys.map((k) => ({
        id: k.id,
        name: k.name,
        prefix: k.prefix,
        scopes: safeParseScopes(k.scopes),
        lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
        revoked: k.revoked,
        createdAt: k.createdAt.toISOString(),
      })),
    };
  });
}

export async function POST(req: NextRequest) {
  return withMakos(req, async () => {
    const body = await readJson<{ name?: string; scopes?: string[] }>(req);
    const name = (body.name ?? '').trim();
    if (!name) throw new Error('name is required');
    if (name.length > 80) throw new Error('name must be ≤ 80 chars');
    const requestedScopes = Array.isArray(body.scopes) ? body.scopes : ['chat:write'];
    const invalid = requestedScopes.filter((s) => !VALID_SCOPES.has(s));
    if (invalid.length > 0) throw new Error(`unknown scopes: ${invalid.join(', ')}`);

    const principal = await getPrincipalUser();
    const raw = mintRawKey();
    const keyHash = hashApiKey(raw);
    const prefix = raw.slice(0, 12);
    const created = await db.apiKey.create({
      data: {
        userId: principal.id,
        name,
        keyHash,
        prefix,
        scopes: JSON.stringify(requestedScopes),
      },
    });
    await audit({
      userId: principal.id,
      plane: 'core',
      action: 'apikey.mint',
      resourceType: 'ApiKey',
      resourceId: created.id,
      status: 'ok',
      details: { name, prefix, scopes: requestedScopes },
    });

    // The plaintext is returned EXACTLY ONCE — the user must copy it now.
    return {
      id: created.id,
      name,
      prefix,
      scopes: requestedScopes,
      plaintext: raw,
      createdAt: created.createdAt.toISOString(),
      secretShownOnce: true,
    };
  });
}

function safeParseScopes(json: string): string[] {
  try {
    const arr = JSON.parse(json);
    return Array.isArray(arr) ? arr.filter((s) => typeof s === 'string') : [];
  } catch {
    return [];
  }
}

export const dynamic = 'force-dynamic';
