/**
 * MAKOS Super RAG API - /api/makos/venus/spider
 *
 * GET          → approved external sources + hash/version status.
 * POST {url}   → add a source to the approved list.
 * POST {sourceId, action:"crawl"} → crawl now: fetch → extract → hash → index.
 */
import { listSpiderSources, addSpiderSource, crawlSource } from '@/lib/makos/venus/spider';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;

export async function GET() {
  const sources = await listSpiderSources();
  return Response.json({ ok: true, data: { sources } });
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      url?: string;
      label?: string;
      kind?: string;
      notes?: string;
      sourceId?: string;
      action?: string;
    };

    if (body.action === 'crawl' && body.sourceId) {
      const report = await crawlSource(body.sourceId);
      return Response.json({ ok: true, data: { report } });
    }

    if (!body.url || !body.label) {
      return Response.json({ ok: false, error: 'url and label are required' }, { status: 400 });
    }
    const source = await addSpiderSource({
      url: body.url,
      label: body.label,
      kind: body.kind,
      notes: body.notes,
    });
    return Response.json({ ok: true, data: { source } });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Spider failed' },
      { status: 400 }
    );
  }
}
