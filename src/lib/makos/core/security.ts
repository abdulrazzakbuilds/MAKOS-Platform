// ═══════════════════════════════════════════════════════════════════════════
// MAKOS core/security.ts — RBAC, audit logging, rate limiting.
// Merge of the orchestration-plane auth services, the knowledge-plane multi-user roles
// (admin/manager/default) and the MAKOS enterprise mandate: plane-level
// permissions + workspace isolation + structured audit trail.
// ═══════════════════════════════════════════════════════════════════════════

import { db } from '@/lib/db';
import type { AuditStatus, Plane, UserRole } from './types';
import { createHmac } from 'node:crypto';

/** Role capability matrix — the knowledge-plane role model extended to planes. */
export const ROLE_MATRIX: Record<UserRole, {
  manageUsers: boolean;
  manageWorkspaces: boolean;
  useMercury: boolean;
  useVenus: boolean;
  useMars: boolean;
  viewAudit: boolean;
}> = {
  admin: { manageUsers: true, manageWorkspaces: true, useMercury: true, useVenus: true, useMars: true, viewAudit: true },
  manager: { manageUsers: false, manageWorkspaces: true, useMercury: true, useVenus: true, useMars: true, viewAudit: true },
  default: { manageUsers: false, manageWorkspaces: false, useMercury: true, useVenus: true, useMars: true, viewAudit: false },
  viewer: { manageUsers: false, manageWorkspaces: false, useMercury: false, useVenus: false, useMars: false, viewAudit: false },
};

export async function audit(args: {
  userId?: string;
  workspaceId?: string;
  plane?: Plane;
  action: string;
  resourceType?: string;
  resourceId?: string;
  status?: AuditStatus;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        userId: args.userId,
        workspaceId: args.workspaceId,
        plane: args.plane ?? 'core',
        action: args.action,
        resourceType: args.resourceType ?? '',
        resourceId: args.resourceId ?? '',
        status: args.status ?? 'ok',
        detailsJson: JSON.stringify((args.details ?? {}).constructor === Object ? args.details : {}),
      },
    });
  } catch {
    /* audit best-effort */
  }
}

/** Plane permission gate — single source of truth for authorization. */
export function canUsePlane(role: UserRole, plane: Exclude<Plane, 'mesh'>): boolean {
  const matrix = ROLE_MATRIX[role] ?? ROLE_MATRIX.default;
  switch (plane) {
    case 'mercury': return matrix.useMercury;
    case 'venus': return matrix.useVenus;
    case 'mars': return matrix.useMars;
    default: return true;
  }
}

// ── Request rate limiting (per-IP token buckets) ────────────────────────────

interface LimitBucket {
  tokens: number;
  lastRefill: number;
}

const globalForLimiter = globalThis as unknown as {
  __makosHttpLimiter?: Map<string, LimitBucket>;
};
const buckets = globalForLimiter.__makosHttpLimiter ?? new Map<string, LimitBucket>();
globalForLimiter.__makosHttpLimiter = buckets;

export function rateLimit(key: string, capacity = 60, refillPerSec = 1): boolean {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { tokens: capacity, lastRefill: now };
    buckets.set(key, bucket);
  }
  bucket.tokens = Math.min(capacity, bucket.tokens + ((now - bucket.lastRefill) / 1000) * refillPerSec);
  bucket.lastRefill = now;
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return true;
  }
  return false;
}

/** Resolve the demo principal (single-tenant SaaS bootstrap user). */
export async function getPrincipalUser(): Promise<{ id: string; role: UserRole; name: string; email: string }> {
  let user = await db.user.findFirst({ where: { email: 'commander@makos.os' } });
  if (!user) {
    user = await db.user.create({
      data: { email: 'commander@makos.os', name: 'Mission Commander', role: 'admin' },
    });
    // Brand migration: retire the pre-MAKOS principal row if this DB predates it.
    const legacy = await db.user.findFirst({ where: { email: 'commander@makos.ai' } });
    if (legacy && legacy.id !== user.id) {
      await db.user.delete({ where: { id: legacy.id } }).catch(() => undefined);
    }
  }
  return { id: user.id, role: user.role as UserRole, name: user.name ?? 'Mission Commander', email: user.email };
}

// ── API-key authentication (programmatic SaaS surface) ───────────────────────
// the knowledge-plane `api_keys` + the orchestration-plane `api_keys` DNA: Bearer-token auth for
// every /api/makos/* route. Keys are HMAC-SHA256 hashed at rest; the plaintext
// exists only once at mint time. Scopes gate plane-level access.

/** HMAC-SHA256 hash for storage — never store the plaintext. */
export function hashApiKey(raw: string): string {
  return createHmac('sha256', 'makos-key-mac-v1').update(raw).digest('hex');
}

export interface ApiKeyAuthResult {
  ok: boolean;
  status: number;
  error?: string;
  keyId?: string;
  userId?: string;
  prefix?: string;
  scopes?: string[];
}

/**
 * Authenticate a Bearer token against the ApiKey registry and enforce the
 * scope required for the requested route. Audits denials.
 */
export async function authenticateApiKey(
  raw: string,
  requiredScope: string | null
): Promise<ApiKeyAuthResult> {
  if (!raw.startsWith('makos_')) {
    return { ok: false, status: 401, error: 'Malformed API key — expected makos_ prefix.' };
  }
  const keyHash = hashApiKey(raw);
  const key = await db.apiKey.findUnique({ where: { keyHash } });
  if (!key) {
    return { ok: false, status: 401, error: 'Invalid API key.' };
  }
  if (key.revoked) {
    return { ok: false, status: 401, error: 'API key has been revoked.' };
  }
  let scopes: string[] = [];
  try {
    const parsed = JSON.parse(key.scopes);
    if (Array.isArray(parsed)) scopes = parsed.filter((s) => typeof s === 'string');
  } catch {
    scopes = [];
  }
  if (requiredScope && !scopes.includes(requiredScope)) {
    await audit({
      userId: key.userId,
      plane: 'core',
      action: 'apikey.auth.denied',
      resourceType: 'ApiKey',
      resourceId: key.id,
      status: 'denied',
      details: { prefix: key.prefix, requiredScope, granted: scopes },
    });
    return {
      ok: false,
      status: 403,
      error: `API key lacks the required scope "${requiredScope}" (granted: ${scopes.join(', ') || 'none'}).`,
    };
  }
  return { ok: true, status: 200, keyId: key.id, userId: key.userId, prefix: key.prefix, scopes };
}

/**
 * Bump lastUsedAt — throttled to one write per 60s per key to avoid write
 * amplification on hot programmatic loops.
 */
export async function bumpApiKeyLastUsed(keyId: string): Promise<void> {
  try {
    const key = await db.apiKey.findUnique({
      where: { id: keyId },
      select: { lastUsedAt: true },
    });
    if (!key) return;
    const now = Date.now();
    if (key.lastUsedAt && now - key.lastUsedAt.getTime() < 60_000) return;
    await db.apiKey.update({
      where: { id: keyId },
      data: { lastUsedAt: new Date() },
    });
  } catch {
    /* best-effort telemetry */
  }
}

/** POST endpoints that are semantically READS (execute but don't mutate). */
const POST_READ_ROUTES: Array<{ pattern: RegExp; scope: string }> = [
  { pattern: /^\/api\/makos\/mercury\/query$/, scope: 'data:read' },
  { pattern: /^\/api\/makos\/mercury\/analyze$/, scope: 'data:read' },
  { pattern: /^\/api\/makos\/mercury\/saved-queries\/[^/]+\/run$/, scope: 'data:read' },
  { pattern: /^\/api\/makos\/venus\/query$/, scope: 'knowledge:read' },
  { pattern: /^\/api\/makos\/venus\/documents\/[^/]+\/chunks$/, scope: 'knowledge:read' },
  { pattern: /^\/api\/makos\/workflows\/[^/]+\/run$/, scope: 'workflows:run' },
  { pattern: /^\/api\/makos\/chat\/threads\/[^/]+\/truncate$/, scope: 'chat:write' },
  { pattern: /^\/api\/makos\/assistants\/[^/]+\/test$/, scope: 'chat:write' },
  { pattern: /^\/api\/makos\/assistants\/compare$/, scope: 'chat:write' },
  { pattern: /^\/api\/makos\/chat\/commands$/, scope: 'chat:read' },
];

/**
 * Resolve the scope a route demands for a given method. Returns null for
 * routes any valid key may call (system telemetry). Semantic mapping:
 *   mercury → data:read/write · venus → knowledge:read/write ·
 *   mars → action:files/execute · workflows → workflows:run/write ·
 *   chat/assistants → chat:read/write · mcp → mcp:call · admin → admin:read
 */
export function resolveRequiredScope(pathname: string, method: string): string | null {
  const m = method.toUpperCase();
  const path = pathname.replace(/\/*$/, '') || '/api/makos';

  // POST endpoints that execute without mutating get read-scoped.
  if (m === 'POST') {
    for (const route of POST_READ_ROUTES) {
      if (route.pattern.test(path)) return route.scope;
    }
  }

  const write = m !== 'GET' && m !== 'HEAD';

  if (path.startsWith('/api/makos/chat')) return write ? 'chat:write' : 'chat:read';
  if (path.startsWith('/api/makos/mercury')) return write ? 'data:write' : 'data:read';
  if (path.startsWith('/api/makos/venus')) return write ? 'knowledge:write' : 'knowledge:read';
  if (path.startsWith('/api/makos/mars')) return write ? 'action:execute' : 'action:files';
  if (path.startsWith('/api/makos/workflows')) {
    // Creating / editing / deleting DAGs is a write; reading + running is run-scope.
    if (m === 'GET') return 'workflows:run';
    if (path.endsWith('/clone')) return 'workflows:write';
    return 'workflows:write';
  }
  if (path.startsWith('/api/makos/mcp')) return 'mcp:call';
  if (path.startsWith('/api/makos/admin')) return 'admin:read';
  if (path.startsWith('/api/makos/artifacts')) return write ? 'data:write' : 'data:read';
  if (path.startsWith('/api/makos/skills')) return write ? 'data:write' : 'data:read';
  if (path.startsWith('/api/makos/assistants')) return write ? 'chat:write' : 'chat:read';
  if (path.startsWith('/api/makos/system')) return null; // any valid key
  return null;
}
