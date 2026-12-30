/**
 * MDRC ← Super RAG bridge. PRD §4.2 + ADR-004: Super RAG stays the evidence
 * retrieval authority; MDRC converts evidence into typed CANDIDATE facts only
 * through this controlled pipeline: permission → version/temporal → ontology
 * mapping → shape validation → conflict detection → assert or queue.
 * Retrieval never becomes authority.
 */

import { superRagAnswer } from '../../venus/superrag';
import { db } from '@/lib/db';
import { recordEvidence } from '../evidence';
import { loadOntologySnapshot } from '../ontology';
import { assertFact } from '../facts';
import { trace } from '../trace';

export interface CandidateFact {
  subject: string;
  predicate: string;
  value: string;
  datatype: 'string' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum';
  evidenceId: string;
  status: 'ASSERTED' | 'QUEUED_AS_CANDIDATE' | 'REJECTED';
  reason: string;
}

/** Retrieve evidence for a question and normalize into typed candidates. */
export async function evidenceForQuestion(args: {
  domainKey: string;
  question: string;
  taskId?: string;
}): Promise<{
  answer: string;
  evidenceCount: number;
  candidates: CandidateFact[];
}> {
  const result = await superRagAnswer({ question: args.question, autoApproveMemories: false });
  const candidates = await candidateFactsFromEvidence(args.question, result.evidence, args.taskId, args.domainKey);
  return { answer: result.answer, evidenceCount: result.evidence.length, candidates };
}

/**
 * Controlled normalization: evidence items → candidate typed facts.
 * Candidates are QUEUED unless they map onto a declared ontology predicate —
 * only then are they asserted (as USER-tier claims with SUPER_RAG origin
 * evidence). Nothing is asserted without predicate + shape validation.
 */
export async function candidateFactsFromEvidence(
  question: string,
  evidence: Array<{ source: string; kind: string; text: string; contentHash?: string; sourceUrl?: string; version?: number }>,
  taskId?: string,
  domainKey = 'procurement',
): Promise<CandidateFact[]> {
  const onto = await loadOntologySnapshot(domainKey).catch(() => null);
  const candidates: CandidateFact[] = [];

  for (const item of evidence) {
    const ev = await recordEvidence({
      sourceId: `source:${item.source}`,
      sourceVersion: item.version ? String(item.version) : '',
      locator: {
        url: item.sourceUrl ?? '',
        kind: item.kind,
        excerpt: item.text.slice(0, 300),
      },
      excerpt: item.text.slice(0, 300),
      authorityClass: item.kind === 'web' ? 'OFFICIAL' : 'INTERNAL_DOCUMENT',
      origin: 'SUPER_RAG',
      validationStatus: 'PENDING',
    });

    if (!onto) {
      candidates.push({
        subject: question.slice(0, 80),
        predicate: '(unmapped)',
        value: item.text.slice(0, 160),
        datatype: 'string',
        evidenceId: ev.id,
        status: 'QUEUED_AS_CANDIDATE',
        reason: 'domain not active — evidence preserved as candidate only',
      });
      continue;
    }

    // Predicate mapping: scan for declared predicates mentioned in the excerpt.
    const mapped = Object.values(onto.properties).find((p) => p.kind === 'data' && item.text.toLowerCase().includes(p.key.split('.')[1]?.toLowerCase() ?? '\u0000'));
    if (!mapped) {
      candidates.push({
        subject: question.slice(0, 80),
        predicate: '(unmapped)',
        value: item.text.slice(0, 160),
        datatype: 'string',
        evidenceId: ev.id,
        status: 'QUEUED_AS_CANDIDATE',
        reason: 'no declared ontology predicate matched this excerpt — needs curation',
      });
      continue;
    }

    // Shape-validated assertion as candidate-tier claim (open-world; conflict detection active).
    try {
      const subject = `makos://local/${domainKey}/entity/claim/${stableKey(question)}`;
      await db.mdrcEntity.upsert({
        where: { id: subject },
        create: { id: subject, domainId: onto.domainId, classKey: mapped.domainClass || 'Claim', label: question.slice(0, 60) },
        update: {},
      });
      const asserted = await assertFact({
        domainKey,
        subject,
        predicate: mapped.key,
        object: { datatype: mapped.datatype ?? 'string', value: item.text.slice(0, 200) },
        sourceType: 'SUPER_RAG',
        sourceRef: `source:${item.source}`,
        evidenceRefs: [ev.id],
      });
      await db.mdrcEvidence.update({
        where: { id: ev.id },
        data: { validationStatus: 'VALIDATED', claimRef: asserted.fact.id },
      });
      candidates.push({
        subject: asserted.fact.subject,
        predicate: mapped.key,
        value: item.text.slice(0, 120),
        datatype: mapped.datatype ?? 'string',
        evidenceId: ev.id,
        status: 'ASSERTED',
        reason: `mapped onto declared predicate ${mapped.key} (conflict: ${asserted.contradiction ? 'detected+preserved' : 'none'})`,
      });
    } catch (err) {
      candidates.push({
        subject: question.slice(0, 80),
        predicate: mapped.key,
        value: item.text.slice(0, 160),
        datatype: mapped.datatype ?? 'string',
        evidenceId: ev.id,
        status: 'REJECTED',
        reason: `validation failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  await trace({
    taskId,
    layer: 'knowledge',
    eventType: 'bridge.superrag.normalized',
    payload: {
      question,
      evidenceCount: evidence.length,
      asserted: candidates.filter((c) => c.status === 'ASSERTED').length,
      queued: candidates.filter((c) => c.status === 'QUEUED_AS_CANDIDATE').length,
      rejected: candidates.filter((c) => c.status === 'REJECTED').length,
    },
  });
  return candidates;
}

function stableKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'claim';
}
