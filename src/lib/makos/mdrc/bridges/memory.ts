/**
 * MDRC → memory bridge. PRD §31/§15: verified conclusions become memory
 * PROPOSALS (approval-gated) — never autonomous knowledge mutation.
 */

import { db } from '@/lib/db';
import { trace } from '../trace';

export async function proposeMemory(args: {
  taskId: string;
  content: string;
  kind?: string;
  plane?: string;
}): Promise<{ proposalId: string; status: string }> {
  const existing = await db.memoryProposal.findFirst({
    where: { content: args.content, status: 'pending' },
  });
  if (existing) return { proposalId: existing.id, status: 'pending' };

  const proposal = await db.memoryProposal.create({
    data: {
      kind: args.kind ?? 'decision',
      content: args.content,
      sourceRefsJson: JSON.stringify([`mdrc:${args.taskId}`]),
      originRunId: args.taskId,
    },
  });
  await trace({
    taskId: args.taskId,
    layer: 'memory',
    eventType: 'memory.proposal.created',
    payload: { proposalId: proposal.id, kind: proposal.kind },
  });
  return { proposalId: proposal.id, status: 'pending' };
}
