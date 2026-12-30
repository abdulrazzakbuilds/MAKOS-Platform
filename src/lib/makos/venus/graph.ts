/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Super RAG — Graph retrieval lane (v0.9).
 *
 * The native merger's typed context graph: knowledge nodes connected by
 * directed, typed relationships (related | cites | supersedes | contradicts
 * | part-of). Retrieval expands from semantically-matched seed documents
 * to their neighbors so evidence includes connected context, not just
 * keyword-similar passages.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { db } from '@/lib/db';
import { tokenize } from './chunker';

export interface GraphNeighbor {
  docId: string;
  docTitle: string;
  relation: string;
  direction: 'out' | 'in';
  weight: number;
}

export interface GraphLaneResult {
  seedDocIds: string[];
  neighbors: GraphNeighbor[];
}

/**
 * Graph retrieval: find seed docs by keyword overlap, then expand along
 * edges one hop (both directions), relation-aware.
 */
export async function graphLane(query: string, limit = 6): Promise<GraphLaneResult> {
  const docs = await db.knowledgeDoc.findMany({
    select: { id: true, title: true },
    take: 400,
    orderBy: { createdAt: 'desc' },
  });
  if (docs.length === 0) return { seedDocIds: [], neighbors: [] };

  const terms = new Set(tokenize(query));
  if (terms.size === 0) return { seedDocIds: [], neighbors: [] };

  const scored = docs
    .map((d) => {
      const titleTerms = tokenize(d.title.toLowerCase());
      const overlap = titleTerms.filter((t) => terms.has(t)).length;
      return { id: d.id, score: overlap };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(2, Math.ceil(limit / 2)));

  if (scored.length === 0) return { seedDocIds: [], neighbors: [] };

  const seedIds = scored.map((s) => s.id);
  const edges = await db.knowledgeEdge.findMany({
    where: { OR: [{ fromDocId: { in: seedIds } }, { toDocId: { in: seedIds } }] },
    take: 40,
  });

  const titles = new Map(docs.map((d) => [d.id, d.title]));
  const neighbors: GraphNeighbor[] = edges
    .map((e) => {
      if (seedIds.includes(e.fromDocId)) {
        return {
          docId: e.toDocId,
          docTitle: titles.get(e.toDocId) ?? 'unknown',
          relation: e.relation,
          direction: 'out' as const,
          weight: e.weight,
        };
      }
      return {
        docId: e.fromDocId,
        docTitle: titles.get(e.fromDocId) ?? 'unknown',
        relation: e.relation,
        direction: 'in' as const,
        weight: e.weight,
      };
    })
    .filter((n) => !seedIds.includes(n.docId));

  return { seedDocIds: seedIds, neighbors: neighbors.slice(0, limit) };
}

/** Link two knowledge docs with a typed relation (idempotent). */
export async function linkDocs(
  fromDocId: string,
  toDocId: string,
  relation = 'related',
  weight = 1
): Promise<void> {
  const exists = await db.knowledgeEdge.findFirst({ where: { fromDocId, toDocId, relation } });
  if (!exists && fromDocId !== toDocId) {
    await db.knowledgeEdge.create({ data: { fromDocId, toDocId, relation, weight } });
  }
}

/** Seed the default knowledge graph (idempotent, runs on boot). */
export async function seedGraph(): Promise<number> {
  const docs = await db.knowledgeDoc.findMany({
    select: { id: true, title: true },
    take: 400,
    orderBy: { createdAt: 'asc' },
  });
  if (docs.length === 0) return 0;

  const byTitleKeyword = (needle: string) =>
    docs.find((d) => d.title.toLowerCase().includes(needle));

  const pairs: Array<[string, string, string]> = [];
  const revenue = byTitleKeyword('revenue');
  const margin = byTitleKeyword('margin');
  const sales = byTitleKeyword('sales');
  const workforce = byTitleKeyword('workforce') ?? byTitleKeyword('attrition');
  const expense = byTitleKeyword('expense');
  const review = byTitleKeyword('business review');

  if (revenue && margin) pairs.push([revenue.id, margin.id, 'related']);
  if (revenue && review) pairs.push([revenue.id, review.id, 'part-of']);
  if (margin && review) pairs.push([margin.id, review.id, 'part-of']);
  if (sales && revenue) pairs.push([sales.id, revenue.id, 'related']);
  if (expense && review) pairs.push([expense.id, review.id, 'part-of']);
  if (workforce && review) pairs.push([workforce.id, review.id, 'related']);

  let linked = 0;
  for (const [from, to, rel] of pairs) {
    const exists = await db.knowledgeEdge.findFirst({ where: { fromDocId: from, toDocId: to } });
    if (!exists) {
      await db.knowledgeEdge.create({ data: { fromDocId: from, toDocId: to, relation: rel } });
      linked++;
    }
  }
  return linked;
}

/** Count + sample for the System view (graph stats). */
export async function graphStats(): Promise<{ nodes: number; edges: number; relations: string[] }> {
  const [nodes, edges] = await Promise.all([
    db.knowledgeDoc.count(),
    db.knowledgeEdge.count(),
  ]);
  const distinct = await db.knowledgeEdge.findMany({
    distinct: ['relation'],
    select: { relation: true },
  });
  return { nodes, edges, relations: distinct.map((d) => d.relation) };
}
