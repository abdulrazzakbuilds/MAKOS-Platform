/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Super RAG — Memory Service (v0.9).
 *
 * MAKOS owns and governs persistent memory. Octopus X proposes; the
 * operator (or an approval policy) approves; only then does the memory
 * become durable, scoped and searchable. Memory records are portable —
 * they survive reasoning-model replacement.
 *
 * Three memory kinds stay distinct (never confuse them):
 *   - context memory   → the model's conversation window (the API owns it)
 *   - working memory   → task state, held by the Memory Core checkpoints
 *   - persistent memory→ THIS service: approved, reusable knowledge
 * ═════════════════════════════════════════════════════════════════════════
 */
import { db } from '@/lib/db';
import { writeMemory } from '../core/memory';

export interface MemoryProposalDraft {
  id: string;
  kind: string;
  scope: string;
  content: string;
  sourceRefs: string[];
  status: string;
}

function toDraft(row: {
  id: string; kind: string; scope: string; content: string; sourceRefsJson: string; status: string;
}): MemoryProposalDraft {
  let refs: string[] = [];
  try { refs = JSON.parse(row.sourceRefsJson) as string[]; } catch { /* noop */ }
  return { id: row.id, kind: row.kind, scope: row.scope, content: row.content, sourceRefs: refs, status: row.status };
}

/** A reasoning engine (or any plane) proposes a memory. Pending until approved. */
export async function proposeMemory(args: {
  kind?: string;
  scope?: string;
  content: string;
  sourceRefs?: string[];
  originRunId?: string;
  autoApprove?: boolean;
}): Promise<MemoryProposalDraft> {
  if (!args.content?.trim()) throw new Error('Memory content is required.');
  const row = await db.memoryProposal.create({
    data: {
      kind: args.kind ?? 'semantic',
      scope: args.scope ?? 'workspace:makos',
      content: args.content.trim().slice(0, 2000),
      sourceRefsJson: JSON.stringify(args.sourceRefs ?? []),
      status: args.autoApprove ? 'approved' : 'pending',
      originRunId: args.originRunId,
      decidedAt: args.autoApprove ? new Date() : null,
    },
  });
  const draft = toDraft(row);
  if (args.autoApprove) await persistApproved(draft);
  return draft;
}

/** Approve a proposal → it becomes durable, embedded, searchable memory. */
export async function approveProposal(id: string): Promise<MemoryProposalDraft> {
  const row = await db.memoryProposal.update({
    where: { id },
    data: { status: 'approved', decidedAt: new Date() },
  });
  const draft = toDraft(row);
  await persistApproved(draft);
  return draft;
}

/** Reject a proposal — kept for audit, never persisted as memory. */
export async function rejectProposal(id: string): Promise<MemoryProposalDraft> {
  const row = await db.memoryProposal.update({
    where: { id },
    data: { status: 'rejected', decidedAt: new Date() },
  });
  return toDraft(row);
}

/** Write the approved memory into the cross-plane hippocampus. */
async function persistApproved(draft: MemoryProposalDraft): Promise<void> {
  const { ensureBooted } = await import('../bootstrap');
  const boot = await ensureBooted();
  await writeMemory({
    threadId: `memory-service:${draft.scope}`,
    workspaceId: boot.workspaceId,
    plane: 'venus',
    entryType: draft.kind as import('../core/types').MemoryType,
    content: draft.content,
    importance: draft.kind === 'decision' ? 0.85 : 0.6,
    metadata: {
      memory_service: true,
      scope: draft.scope,
      source_refs: draft.sourceRefs,
      approval_status: 'approved',
    },
  });
}

export async function listProposals(status?: string): Promise<MemoryProposalDraft[]> {
  const rows = await db.memoryProposal.findMany({
    where: status ? { status } : undefined,
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  return rows.map(toDraft);
}

export async function proposalStats(): Promise<{ pending: number; approved: number; rejected: number }> {
  const [pending, approved, rejected] = await Promise.all([
    db.memoryProposal.count({ where: { status: 'pending' } }),
    db.memoryProposal.count({ where: { status: 'approved' } }),
    db.memoryProposal.count({ where: { status: 'rejected' } }),
  ]);
  return { pending, approved, rejected };
}
