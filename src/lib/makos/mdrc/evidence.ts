/**
 * MDRC evidence - source-backed records that support or challenge claims.
 * PRD §6.4: evidence is not the claim; it carries locator, hash, authority class,
 * validation status and origin. Authority is predicate/domain-specific (no single
 * universal ranking).
 */

import { db } from '@/lib/db';
import { evidenceId, sha256, type AuthorityClass } from './kernel';

export interface EvidenceInput {
  claimRef?: string;
  sourceId: string; // e.g. source:procurement-policy-v7
  sourceVersion?: string;
  locator?: {
    documentId?: string;
    page?: number;
    section?: string;
    offsetStart?: number;
    offsetEnd?: number;
    url?: string;
    rowRef?: string;
    kind?: string;
    question?: string;
    excerpt?: string;
  };
  excerpt?: string; // exact source excerpt supporting the claim
  authorityClass: AuthorityClass;
  validationStatus?: 'VALIDATED' | 'PENDING' | 'REJECTED';
  permissionLabel?: string;
  origin?: 'SUPER_RAG' | 'USER' | 'DATA' | 'AGENT' | 'SYSTEM';
}

export interface StoredEvidence {
  id: string;
  claimRef: string;
  sourceId: string;
  sourceVersion: string;
  locator: Record<string, unknown>;
  contentHash: string;
  observedAt: string;
  authorityClass: AuthorityClass;
  validationStatus: string;
  permissionLabel: string;
  origin: string;
}

export async function recordEvidence(input: EvidenceInput): Promise<StoredEvidence> {
  const id = evidenceId();
  const contentHash = sha256(
    JSON.stringify({
      s: input.sourceId,
      v: input.sourceVersion ?? '',
      l: input.locator ?? {},
      x: (input.excerpt ?? '').slice(0, 2000),
    }),
  );
  const row = await db.mdrcEvidence.create({
    data: {
      id,
      claimRef: input.claimRef ?? '',
      sourceId: input.sourceId,
      sourceVersion: input.sourceVersion ?? '',
      locatorJson: JSON.stringify(input.locator ?? {}),
      contentHash,
      authorityClass: input.authorityClass,
      validationStatus: input.validationStatus ?? 'VALIDATED',
      permissionLabel: input.permissionLabel ?? '',
      origin: input.origin ?? 'USER',
    },
  });
  return {
    id: row.id,
    claimRef: row.claimRef,
    sourceId: row.sourceId,
    sourceVersion: row.sourceVersion,
    locator: JSON.parse(row.locatorJson) as Record<string, unknown>,
    contentHash: row.contentHash,
    observedAt: row.observedAt.toISOString(),
    authorityClass: row.authorityClass as AuthorityClass,
    validationStatus: row.validationStatus,
    permissionLabel: row.permissionLabel,
    origin: row.origin,
  };
}

export async function listEvidence(claimRef?: string): Promise<StoredEvidence[]> {
  const rows = claimRef
    ? await db.mdrcEvidence.findMany({ where: { claimRef }, orderBy: { observedAt: 'desc' } })
    : await db.mdrcEvidence.findMany({ orderBy: { observedAt: 'desc' }, take: 200 });
  return rows.map(deserialize);
}

export async function getEvidence(id: string): Promise<StoredEvidence | null> {
  const row = await db.mdrcEvidence.findUnique({ where: { id } });
  return row ? deserialize(row) : null;
}

function deserialize(row: {
  id: string;
  claimRef: string;
  sourceId: string;
  sourceVersion: string;
  locatorJson: string;
  contentHash: string;
  observedAt: Date;
  authorityClass: string;
  validationStatus: string;
  permissionLabel: string;
  origin: string;
}): StoredEvidence {
  return {
    id: row.id,
    claimRef: row.claimRef,
    sourceId: row.sourceId,
    sourceVersion: row.sourceVersion,
    locator: JSON.parse(row.locatorJson) as Record<string, unknown>,
    contentHash: row.contentHash,
    observedAt: row.observedAt.toISOString(),
    authorityClass: row.authorityClass as AuthorityClass,
    validationStatus: row.validationStatus,
    permissionLabel: row.permissionLabel,
    origin: row.origin,
  };
}
