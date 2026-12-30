/**
 * MAKOS Super RAG API - /api/makos/venus/keymap
 * GET ?q= → exact identifier resolution (the Key Map lane).
 */
import { resolveKeys } from '@/lib/makos/venus/keymap';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const q = new URL(request.url).searchParams.get('q') ?? '';
  if (!q.trim()) return Response.json({ ok: true, data: { resolutions: [] } });
  const resolutions = await resolveKeys(q);
  return Response.json({ ok: true, data: { resolutions } });
}
