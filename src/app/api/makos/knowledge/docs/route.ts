/**
 * MAKOS API - /api/makos/knowledge/docs
 * GET → KnowledgeDoc[] | POST {title, content, source?} | DELETE ?id=
 */
import { addDoc, listDocs, removeDoc } from '@/lib/makos/venus/indexer';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    return Response.json(await listDocs());
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Failed to list documents' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const title = typeof body.title === 'string' ? body.title : '';
  const content = typeof body.content === 'string' ? body.content : '';
  const source = typeof body.source === 'string' ? body.source : 'manual';

  if (!title.trim() || !content.trim()) {
    return Response.json({ error: 'Fields "title" and "content" are required' }, { status: 400 });
  }

  try {
    const doc = await addDoc(title, content, source);
    return Response.json(doc, { status: 201 });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Ingestion failed' },
      { status: 400 }
    );
  }
}

export async function DELETE(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');
  if (!id) return Response.json({ error: 'Query param "id" is required' }, { status: 400 });
  try {
    return Response.json(await removeDoc(id));
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Deletion failed' },
      { status: 400 }
    );
  }
}
