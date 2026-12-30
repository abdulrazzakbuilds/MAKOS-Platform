/**
 * ═══════════════════════════════════════════════════════════════════════════
 * MAKOS Super RAG — Spider adapter (v0.9).
 *
 * The knowledge collector. Spider acquires knowledge from the outside
 * world so Super RAG can retrieve it:
 *   1. DISCOVER — find candidate URLs via the search provider
 *   2. FETCH    — pull the page through the page reader
 *   3. EXTRACT  — strip navigation clutter → clean text, headings, links
 *   4. IDENTIFY — original URL, canonical URL, title, source, timestamp
 *   5. HASH     — SHA-256 fingerprint (Hash Registry) → dedup + versioning
 *   6. INDEX    — chunk into meaningful units → lexical index (KnowledgeDoc)
 *   7. RETRIEVE — pages become available to Super RAG retrieval
 *
 * Spider is a crawler, not a search engine: the search provider discovers
 * candidate URLs; Spider fetches and extracts their content. Both are wired.
 * ═════════════════════════════════════════════════════════════════════════
 */
import { db } from '@/lib/db';
import { getZAI } from '../core/llm';
import { chunkText } from './chunker';
import { contentHash, hashVerdict, type HashVerdict } from './hashmap';

/* ─────────────────────────── extraction ─────────────────────────── */

export interface PageMap {
  url: string;
  finalUrl: string;
  title: string;
  text: string;
  headings: string[];
  links: Array<{ text: string; href: string }>;
  fetchedAt: string;
  chars: number;
}

function decodeEntities(html: string): string {
  return html
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

/** Extract a readable page map from raw HTML (the DOM strategy lane). */
export function extractPageMap(html: string, url: string, finalUrl?: string): PageMap {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeEntities(titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim() || url;

  const headings: string[] = [];
  const headingRe = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let hm: RegExpExecArray | null;
  while ((hm = headingRe.exec(withoutNoise)) !== null && headings.length < 30) {
    const h = decodeEntities(hm[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (h) headings.push(h);
  }

  const links: Array<{ text: string; href: string }> = [];
  const linkRe = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let lm: RegExpExecArray | null;
  while ((lm = linkRe.exec(html)) !== null && links.length < 60) {
    const href = lm[1].trim();
    if (!/^https?:\/\//i.test(href)) continue;
    const text = decodeEntities(lm[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (text && text.length > 1) links.push({ text: text.slice(0, 90), href });
  }

  const text = decodeEntities(withoutNoise.replace(/<[^>]+>/g, '\n'))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join('\n')
    .trim();

  return {
    url,
    finalUrl: finalUrl ?? url,
    title,
    text,
    headings,
    links,
    fetchedAt: new Date().toISOString(),
    chars: text.length,
  };
}

/* ─────────────────────────── fetch + discover ─────────────────────────── */

/** FETCH: pull a page through the Z.ai page reader and extract a PageMap. */
export async function fetchPage(url: string): Promise<PageMap> {
  if (!/^https?:\/\//i.test(url)) throw new Error('A valid http(s) url is required.');
  const zai = await getZAI();
  const page = (await zai.functions.invoke('page_reader', { url })) as {
    data?: { html?: string; title?: string; url?: string };
  };
  const html = page?.data?.html ?? '';
  if (!html) throw new Error('The page reader returned no content.');
  const map = extractPageMap(html, url, page?.data?.url ?? url);
  if (page?.data?.title && map.title === url) map.title = page.data.title;
  return map;
}

/** DISCOVER: candidate URLs for a query via the search provider. */
export async function discoverWeb(
  query: string,
  num = 6
): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const zai = await getZAI();
  const results = (await zai.functions.invoke('web_search', { query, num })) as Array<{
    name: string;
    url: string;
    snippet: string;
  }>;
  if (!Array.isArray(results)) return [];
  return results.map((r) => ({ title: r.name, url: r.url, snippet: r.snippet ?? '' }));
}

/* ─────────────────────────── hash + index ─────────────────────────── */

export interface SpiderIngestReport {
  page: { url: string; title: string; chars: number };
  hash: string;
  verdict: HashVerdict['status'];
  version: number;
  docId: string;
  chunkCount: number;
  skipped?: boolean;
  linksFound: number;
  relatedLinked: number;
}

/**
 * IDENTIFY + HASH + INDEX a page into the knowledge registry.
 * Version-aware and idempotent: unchanged content is skipped; changed
 * content becomes a new version (old chunks replaced, history kept in hash).
 */
export async function spiderIngest(args: {
  url: string;
  titleOverride?: string;
  kind?: string;
  maxChars?: number;
}): Promise<SpiderIngestReport> {
  const map = await fetchPage(args.url);
  if (map.chars < 80) throw new Error('Page has no extractable content.');

  const maxChars = args.maxChars ?? 48_000;
  const body = map.text.slice(0, maxChars);
  const hash = contentHash(body);

  const verdict = await hashVerdict({ hash, sourceUrl: args.url, canonicalUrl: map.finalUrl });
  if (verdict.status === 'unchanged' && verdict.existingDocId) {
    // Refresh fetch timestamp only — no phantom versions, no duplicate chunks.
    await db.knowledgeDoc.update({
      where: { id: verdict.existingDocId },
      data: { fetchedAt: new Date() },
    });
    return {
      page: { url: args.url, title: map.title, chars: map.chars },
      hash,
      verdict: 'unchanged',
      version: verdict.nextVersion,
      docId: verdict.existingDocId,
      chunkCount: 0,
      skipped: true,
      linksFound: map.links.length,
      relatedLinked: 0,
    };
  }

  const chunks = chunkText(
    `# ${args.titleOverride ?? map.title}\n\n${body}`
  );

  let docId: string;
  let version: number;
  if (verdict.status === 'changed' && verdict.existingDocId) {
    // New version of a known source: replace the indexed chunks.
    docId = verdict.existingDocId;
    version = verdict.nextVersion;
    await db.knowledgeChunk.deleteMany({ where: { docId } });
    await db.knowledgeDoc.update({
      where: { id: docId },
      data: {
        title: args.titleOverride ?? map.title,
        sourceUrl: args.url,
        canonicalUrl: map.finalUrl,
        contentHash: hash,
        version,
        fetchedAt: new Date(),
        metaJson: JSON.stringify({
          charCount: body.length,
          chunkCount: chunks.length,
          headings: map.headings.slice(0, 12),
          acquiredBy: 'spider',
        }),
      },
    });
  } else {
    version = 1;
    const row = await db.knowledgeDoc.create({
      data: {
        title: args.titleOverride ?? map.title,
        source: `spider:${safeHost(args.url)}`,
        status: 'indexed',
        sourceUrl: args.url,
        canonicalUrl: map.finalUrl,
        contentHash: hash,
        version,
        fetchedAt: new Date(),
        metaJson: JSON.stringify({
          charCount: body.length,
          chunkCount: chunks.length,
          headings: map.headings.slice(0, 12),
          acquiredBy: 'spider',
        }),
      },
    });
    docId = row.id;
  }

  if (chunks.length > 0) {
    await db.knowledgeChunk.createMany({
      data: chunks.map((c, i) => ({
        docId,
        idx: i,
        text: c.text,
        tokens: c.tokens,
        tfJson: JSON.stringify(c.tf),
      })),
    });
  }

  // Graph lane: relate pages from the same host + same-topic links.
  let relatedLinked = 0;
  try {
    const host = safeHost(args.url);
    const siblings = await db.knowledgeDoc.findMany({
      where: { source: `spider:${host}` },
      select: { id: true },
      take: 8,
    });
    for (const sib of siblings) {
      if (sib.id === docId) continue;
      const exists = await db.knowledgeEdge.findFirst({
        where: { fromDocId: docId, toDocId: sib.id },
      });
      if (!exists) {
        await db.knowledgeEdge.create({
          data: { fromDocId: docId, toDocId: sib.id, relation: 'related', weight: 0.6 },
        });
        relatedLinked++;
      }
    }
  } catch { /* graph linking is best-effort */ }

  // MCTX compile-on-ingest hook (v0.12): the acquired page is compiled into
  // the .mctx artifact. Fire-and-forget with error containment — a failure
  // here must NEVER break the Spider acquisition path.
  try {
    const { onKnowledgeDocIngested } = await import('../mctx/service');
    void onKnowledgeDocIngested(docId).catch(() => undefined);
  } catch { /* MCTX unavailable — Spider proceeds unchanged */ }

  return {
    page: { url: args.url, title: args.titleOverride ?? map.title, chars: map.chars },
    hash,
    verdict: verdict.status,
    version,
    docId,
    chunkCount: chunks.length,
    linksFound: map.links.length,
    relatedLinked,
  };
}

function safeHost(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return 'unknown';
  }
}

/* ─────────────────────────── approved sources ─────────────────────────── */

export interface SpiderSourceView {
  id: string;
  label: string;
  url: string;
  kind: string;
  status: string;
  lastCrawledAt: string | null;
  lastHash: string | null;
  lastVersion: number;
  notes: string;
}

export async function listSpiderSources(): Promise<SpiderSourceView[]> {
  const rows = await db.spiderSource.findMany({ orderBy: { createdAt: 'desc' } });
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    url: r.url,
    kind: r.kind,
    status: r.status,
    lastCrawledAt: r.lastCrawledAt?.toISOString() ?? null,
    lastHash: r.lastHash,
    lastVersion: r.lastVersion,
    notes: r.notes,
  }));
}

export async function addSpiderSource(args: {
  label: string;
  url: string;
  kind?: string;
  notes?: string;
}): Promise<SpiderSourceView> {
  if (!/^https?:\/\//i.test(args.url)) throw new Error('A valid http(s) url is required.');
  const row = await db.spiderSource.upsert({
    where: { url: args.url },
    update: { label: args.label, kind: args.kind ?? 'reference', status: 'approved', notes: args.notes ?? '' },
    create: {
      label: args.label,
      url: args.url,
      kind: args.kind ?? 'reference',
      status: 'approved',
      notes: args.notes ?? '',
    },
  });
  return {
    id: row.id, label: row.label, url: row.url, kind: row.kind, status: row.status,
    lastCrawledAt: row.lastCrawledAt?.toISOString() ?? null,
    lastHash: row.lastHash, lastVersion: row.lastVersion, notes: row.notes,
  };
}

/** Crawl one approved source now — records hash + version on the source row. */
export async function crawlSource(sourceId: string): Promise<SpiderIngestReport> {
  const src = await db.spiderSource.findUnique({ where: { id: sourceId } });
  if (!src) throw new Error('Spider source not found.');
  const report = await spiderIngest({ url: src.url, kind: src.kind });
  await db.spiderSource.update({
    where: { id: sourceId },
    data: {
      lastCrawledAt: new Date(),
      lastHash: report.hash,
      lastVersion: report.version,
      status: 'approved',
    },
  });
  return report;
}
