/**
 * MAKOS Super RAG - bootstrap seeds (v0.9).
 *
 * Idempotent boot wiring for the Super RAG architecture: Key Map entries,
 * the knowledge graph, approved Spider sources, and one seeded long-task
 * mission so the Memory Core checkpoint flow is demonstrable immediately.
 */
import { db } from '@/lib/db';
import { seedKeyMap } from './keymap';
import { seedGraph } from './graph';

const SEED_SPIDER_SOURCES = [
  {
    label: 'MAKOS platform guide',
    url: 'https://makos.local/docs/platform-guide',
    kind: 'docs',
    notes: 'The internal platform reference - deployment, surfaces and governance.',
  },
  {
    label: 'Procurement policy library',
    url: 'https://makos.local/docs/procurement-policy',
    kind: 'docs',
    notes: 'The governed policy corpus used by the reasoning core (R1–R10).',
  },
  {
    label: 'Partner API reference',
    url: 'https://makos.local/docs/partner-api',
    kind: 'docs',
    notes: 'External partner integration reference for connector packs.',
  },
  {
    label: 'Compliance wiki mirror',
    url: 'https://makos.local/docs/compliance-wiki',
    kind: 'docs',
    notes: 'Mirrored compliance articles - hashed and versioned on every crawl.',
  },
];

export async function seedSuperRag(): Promise<{
  keyMapEntries: number;
  graphEdges: number;
  spiderSources: number;
  longTaskSeeded: boolean;
}> {
  // 1. Key Map - exact identifier resolution.
  const keyMapEntries = await seedKeyMap();

  // 2. Knowledge graph - typed relationships.
  const graphEdges = await seedGraph();

  // 3. Approved Spider sources (never crawled until the operator or an
  //    external-route plan triggers them - no surprise web traffic).
  let spiderSources = 0;
  for (const src of SEED_SPIDER_SOURCES) {
    await db.spiderSource.upsert({
      where: { url: src.url },
      update: { label: src.label },
      create: src,
    });
    spiderSources++;
  }

  // 4. One long-task mission so the checkpoint/resume flow is live on day one.
  let longTaskSeeded = false;
  const existing = await db.hqTask.findFirst({
    where: { totalSteps: { gt: 0 } },
    select: { id: true },
  });
  if (!existing) {
    const atlas = await db.hqEmployee.findFirst({ where: { name: 'Atlas' } });
    await db.hqTask.create({
      data: {
        title: 'Build the Q1 competitive intelligence dossier (30 steps)',
        description:
          'A long-running mission: research the AI agent platform landscape across multiple sessions. ' +
          'Each step should gather one fact (web search, page read, or SQL check) about a competitor or the market, ' +
          'and record it. The Memory Core checkpoints after every step - if interrupted, a new AI resumes exactly ' +
          'where this one stopped. Finish with a synthesis report of everything found.',
        status: 'queued',
        priority: 'medium',
        totalSteps: 30,
        assigneeId: atlas?.id ?? null,
        tagsJson: JSON.stringify(['research', 'long-task', 'memory-core']),
      },
    });
    longTaskSeeded = true;
  }

  return { keyMapEntries, graphEdges, spiderSources, longTaskSeeded };
}
