/**
 * MAKOS AI HQ API - POST /api/makos/hq/bootstrap → seed the ready-made team
 * + the Super RAG registries (Key Map, graph, Spider sources, demo mission).
 */
import { seedHq } from '@/lib/makos/hq/bootstrap';
import { seedSuperRag } from '@/lib/makos/venus/superrag-bootstrap';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST() {
  try {
    const result = await seedHq();
    let superrag: Awaited<ReturnType<typeof seedSuperRag>> | null = null;
    try {
      superrag = await seedSuperRag();
    } catch (err) {
      console.error('[hq:bootstrap] seedSuperRag failed:', err instanceof Error ? err.stack : err);
    }
    return Response.json({ ok: true, data: { ...result, superrag } });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : 'Bootstrap failed' },
      { status: 500 }
    );
  }
}
