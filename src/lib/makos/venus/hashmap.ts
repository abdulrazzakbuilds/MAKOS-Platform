/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Super RAG — Hash Registry (v0.9).
 *
 * Stable content fingerprints and version detection, exactly per the Super
 * RAG architecture: SHA-256 over NORMALIZED content gives every knowledge
 * node a stable identity; comparing hashes detects duplicates and changes;
 * a changed hash produces a new document VERSION (never a silent overwrite).
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { createHash } from 'node:crypto';
import { db } from '@/lib/db';

/** Normalize content so cosmetic drift does not create phantom versions. */
export function normalizeForHash(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/[\t ]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .toLowerCase()
    .trim();
}

/** SHA-256 fingerprint of normalized content (hex, first 16 chars shown in UI). */
export function contentHash(raw: string): string {
  return createHash('sha256').update(normalizeForHash(raw), 'utf8').digest('hex');
}

export interface HashVerdict {
  status: 'new' | 'unchanged' | 'changed';
  existingDocId?: string;
  existingVersion?: number;
  existingHash?: string;
  nextVersion: number;
}

/**
 * Compare an incoming (hash, url) pair against the registry.
 *  - `new`       → no document with this sourceUrl/canonicalUrl yet
 *  - `unchanged` → same content hash — safe to skip (idempotent acquisition)
 *  - `changed`   → hash differs → new version of the same source
 */
export async function hashVerdict(args: {
  hash: string;
  sourceUrl: string;
  canonicalUrl?: string;
}): Promise<HashVerdict> {
  const existing = await db.knowledgeDoc.findFirst({
    where: {
      OR: [
        { sourceUrl: args.sourceUrl },
        ...(args.canonicalUrl ? [{ canonicalUrl: args.canonicalUrl }] : []),
      ],
    },
    orderBy: { version: 'desc' },
    select: { id: true, version: true, contentHash: true },
  });

  if (!existing) return { status: 'new', nextVersion: 1 };

  if (existing.contentHash === args.hash) {
    return {
      status: 'unchanged',
      existingDocId: existing.id,
      existingVersion: existing.version,
      existingHash: existing.contentHash ?? undefined,
      nextVersion: existing.version,
    };
  }

  return {
    status: 'changed',
    existingDocId: existing.id,
    existingVersion: existing.version,
    existingHash: existing.contentHash ?? undefined,
    nextVersion: existing.version + 1,
  };
}

/** Short display form for chips: `a1b2c3…` */
export function shortHash(hash: string | null | undefined): string {
  return hash ? `${hash.slice(0, 6)}…` : '—';
}
