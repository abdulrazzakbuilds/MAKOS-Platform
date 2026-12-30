/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Super RAG — Key Map (v0.9).
 *
 * Exact record and identifier resolution BEFORE ranking runs. Resolves
 * aliases ("Acme", "Acme API", "acme_api") and identifiers (ds_mer_*,
 * cc-*) to canonical records so the exact lane beats fuzzy ranking for
 * identifier-shaped questions, and so evidence carries canonical names.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { db } from '@/lib/db';

export interface KeyResolution {
  canonicalKey: string;
  displayName: string;
  kind: string;
  aliases: string[];
  resolution: Record<string, unknown>;
}

interface KeyMapRow {
  id: string;
  canonicalKey: string;
  displayName: string;
  kind: string;
  aliasesJson: string;
  resolutionJson: string;
}

function toResolution(row: KeyMapRow): KeyResolution {
  let aliases: string[] = [];
  let resolution: Record<string, unknown> = {};
  try {
    aliases = JSON.parse(row.aliasesJson) as string[];
  } catch { /* default */ }
  try {
    resolution = JSON.parse(row.resolutionJson) as Record<string, unknown>;
  } catch { /* default */ }
  return {
    canonicalKey: row.canonicalKey,
    displayName: row.displayName,
    kind: row.kind,
    aliases,
    resolution,
  };
}

/** Normalize any identifier for matching: acme_api / Acme API / Acme-API → acme-api. */
function normalizeKey(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '');
}

/**
 * Resolve a raw query fragment to canonical records. Checks:
 *  1. direct canonicalKey match (normalized)
 *  2. alias match (normalized, exact)
 *  3. alias contains (for "the Acme API rate limit" style queries)
 */
export async function resolveKeys(query: string, limit = 4): Promise<KeyResolution[]> {
  const rows = await db.keyMapEntry.findMany({ take: 500 });
  if (rows.length === 0) return [];

  const q = normalizeKey(query);
  if (!q) return [];

  const hits: KeyResolution[] = [];
  const seen = new Set<string>();

  // Pass 1 — canonical key / exact alias.
  for (const row of rows) {
    const res = toResolution(row);
    const cKey = normalizeKey(res.canonicalKey);
    const aliasHit = res.aliases.some((a) => normalizeKey(a) === q);
    if (cKey === q || aliasHit) {
      if (!seen.has(row.id)) { seen.add(row.id); hits.push(res); }
    }
  }
  if (hits.length >= limit) return hits.slice(0, limit);

  // Pass 2 — query contains an alias / canonical key as a word.
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    const res = toResolution(row);
    const cKey = normalizeKey(res.canonicalKey);
    const aliasHit = res.aliases.some((a) => {
      const na = normalizeKey(a);
      return na.length >= 3 && q.includes(na);
    });
    if ((cKey.length >= 4 && q.includes(cKey)) || aliasHit) {
      seen.add(row.id); hits.push(res);
    }
  }

  return hits.slice(0, limit);
}

/** Register or refresh a key-map entry (idempotent by canonicalKey). */
export async function upsertKeyEntry(args: {
  canonicalKey: string;
  displayName: string;
  kind?: string;
  aliases?: string[];
  resolution?: Record<string, unknown>;
}): Promise<KeyResolution> {
  const canonicalKey = normalizeKey(args.canonicalKey);
  const row = await db.keyMapEntry.upsert({
    where: { canonicalKey },
    update: {
      displayName: args.displayName,
      kind: args.kind ?? 'entity',
      aliasesJson: JSON.stringify(args.aliases ?? []),
      resolutionJson: JSON.stringify(args.resolution ?? {}),
    },
    create: {
      canonicalKey,
      displayName: args.displayName,
      kind: args.kind ?? 'entity',
      aliasesJson: JSON.stringify(args.aliases ?? []),
      resolutionJson: JSON.stringify(args.resolution ?? {}),
    },
  });
  return toResolution(row as KeyMapRow);
}

/** Seed the default MAKOS key map (idempotent — safe on every boot). */
export async function seedKeyMap(): Promise<number> {
  const seeds: Array<Parameters<typeof upsertKeyEntry>[0]> = [
    {
      canonicalKey: 'acme-api',
      displayName: 'Acme API integration',
      kind: 'integration',
      aliases: ['Acme', 'Acme API', 'acme_api', 'acme-api', 'the Acme integration'],
      resolution: {
        vendor: 'Acme',
        internalId: 'intg_acme_001',
        configuredRate: '8 req/s',
        docsUrl: 'https://docs.acme.example/rate-limits',
        owner: 'integrations-team',
      },
    },
    {
      canonicalKey: 'qdrant',
      displayName: 'Qdrant vector database',
      kind: 'entity',
      aliases: ['Qdrant', 'qdrant db', 'qdrant vector database'],
      resolution: { vendor: 'Qdrant', category: 'vector database', docsUrl: 'https://qdrant.tech/documentation' },
    },
    {
      canonicalKey: 'meridian-group',
      displayName: 'Meridian Group (demo company universe)',
      kind: 'entity',
      aliases: ['Meridian', 'Meridian Group', 'the company', 'our company'],
      resolution: {
        role: 'MAKOS demo data universe',
        divisions: ['Hardware', 'Professional Services', 'Software', 'Telecom Equipment'],
        fy2024Revenue: 138_174_045,
      },
    },
    {
      canonicalKey: 'makos',
      displayName: 'MAKOS — Multi-Agent Knowledge Operating System',
      kind: 'entity',
      aliases: ['MAKOS', 'makos', 'the operating system', 'this system'],
      resolution: {
        product: 'Multi-Agent Knowledge Operating System',
        positioning: 'The bridge between software and AI — AI + Data + Knowledge + full automation, local-first.',
        partner: 'Z.ai (models, hosting, business share)',
      },
    },
  ];
  for (const seed of seeds) {
    await upsertKeyEntry(seed);
  }
  return seeds.length;
}
