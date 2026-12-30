// MAKOS venus/documents — Knowledge base management (the knowledge-plane docs port).
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { withMakos, readJson } from '@/lib/makos/api-helpers';
import { venusEngine } from '@/lib/makos/venus/engine';

export async function GET(req: NextRequest) {
  return withMakos(req, async (ctx) => {
    const documents = await db.document.findMany({
      where: { workspaceId: ctx.workspaceId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { _count: { select: { chunks: true } } },
    });
    return documents.map((d) => ({
      id: d.id,
      title: d.title,
      sourceType: d.sourceType,
      sourceUrl: d.sourceUrl,
      extension: d.extension,
      status: d.status,
      error: d.error,
      charCount: d.charCount,
      chunkCount: d._count.chunks,
      sizeBytes: d.sizeBytes,
      metadata: safeParse(d.metadata),
      createdAt: d.createdAt.toISOString(),
    }));
  });
}

export async function POST(req: NextRequest) {
  const contentType = req.headers.get('content-type') ?? '';

  // ── Multipart upload lane (real files) ──
  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ ok: false, error: 'No file provided.' }, { status: 400 });
    }
    const boot = await ensureBoot();
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const result = await venusEngine.ingest({
      workspaceId: boot.workspaceId,
      filename: file.name,
      content: decoded,
      sourceType: 'upload',
    });
    return NextResponse.json({ ok: true, data: result });
  }

  // ── JSON lane (text / URL ingestion) ──
  const body = await readJson<{
    mode?: 'text' | 'url';
    title?: string;
    text?: string;
    url?: string;
  }>(req);
  return withMakos(req, async (ctx) => {
    if (body.mode === 'url' && body.url) {
      // Mars browser reads the page → Venus ingests it (mesh edge mars→venus)
      const { marsEngine } = await import('@/lib/makos/mars/engine');
      const page = await marsEngine.browserRead(body.url);
      return venusEngine.ingest({
        workspaceId: ctx.workspaceId,
        filename: `${page.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 50)}.md`,
        content: `# ${page.title}\nSource: ${page.url}${page.publishedTime ? `\nPublished: ${page.publishedTime}` : ''}\n\n${page.text}`,
        sourceType: 'web',
        sourceUrl: page.url,
        titleOverride: body.title ?? page.title,
      });
    }
    if (!body.text || !body.text.trim()) throw new Error('Provide text or a URL to ingest.');
    return venusEngine.ingest({
      workspaceId: ctx.workspaceId,
      filename: body.title ? `${body.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.md` : `note-${Date.now().toString(36)}.md`,
      content: body.text,
      sourceType: 'text',
      titleOverride: body.title,
    });
  });
}

async function ensureBoot() {
  const { ensureBooted } = await import('@/lib/makos/bootstrap');
  return ensureBooted();
}

function safeParse(json: string): Record<string, unknown> {
  try {
    return JSON.parse(json) ?? {};
  } catch {
    return {};
  }
}

export const dynamic = 'force-dynamic';
